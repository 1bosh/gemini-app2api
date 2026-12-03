import test from "node:test";
import assert from "node:assert/strict";
import { identifyGoogleAccount } from "../src/gateway/oauth-identity.mjs";
import { fixture } from "./gateway-fixture.mjs";
const identity = {
  email: "verified@example.invalid",
  sub: "synthetic-subject",
  email_verified: true,
};
const tick = () => new Promise((r) => setImmediate(r));

test("identity uses fixed TLS endpoint, bearer, no redirects and verified email only", async () => {
  const result = await identifyGoogleAccount(
    { accessToken: "SYNTHETIC" },
    {
      fetchImpl: async (url, options) => {
        assert.equal(url, "https://www.googleapis.com/oauth2/v3/userinfo");
        assert.equal(options.headers.Authorization, "Bearer SYNTHETIC");
        assert.equal(options.redirect, "error");
        assert.ok(options.signal);
        return Response.json(identity);
      },
    },
  );
  assert.deepEqual(result, { email: identity.email, subject: identity.sub });
  for (const data of [
    { ...identity, email_verified: false },
    { ...identity, sub: "bad\nsubject" },
    { ...identity, email: "not-email" },
  ]) {
    await assert.rejects(
      identifyGoogleAccount(
        { accessToken: "SYNTHETIC" },
        { fetchImpl: async () => Response.json(data) },
      ),
      (e) => e.code === "GOOGLE_VERIFIED_EMAIL_REQUIRED",
    );
  }
});
test("identity bounds data, hides upstream errors and performs no retries", async () => {
  for (const response of [
    new Response("PRIVATE", { status: 403 }),
    new Response("x".repeat(32769)),
    new Response("PRIVATE_INVALID_JSON"),
  ]) {
    let calls = 0;
    await assert.rejects(
      identifyGoogleAccount(
        { accessToken: "SYNTHETIC" },
        {
          fetchImpl: async () => {
            calls++;
            return response;
          },
        },
      ),
      (e) =>
        e.code === "GOOGLE_IDENTITY_UNAVAILABLE" &&
        !e.message.includes("PRIVATE"),
    );
    assert.equal(calls, 1);
  }
});
test("one-click HTTP login uses verified email, reconnects subject and never exposes subject/tokens", async (t) => {
  const f = await fixture({ accountCount: 0 });
  t.after(f.close);
  let resolve;
  f.app.accounts.login = async () => ({
    authorizationUrl: "https://accounts.google.com/o/oauth2/auth?synthetic",
    done: new Promise((r) => (resolve = r)),
    close() {},
  });
  f.app.accounts.identify = async () => ({
    email: identity.email,
    subject: identity.sub,
  });
  for (let i = 0; i < 2; i++) {
    const response = await f.admin("accounts/login", {
      method: "POST",
      body: {},
    });
    assert.equal(response.status, 201);
    const flow = await response.json();
    resolve({
      accessToken: "SYNTHETIC_ACCESS",
      refreshToken: "SYNTHETIC_REFRESH",
    });
    await tick();
    assert.equal(f.app.accounts.flow(flow.flowId).status, "completed");
    assert.equal(f.store.data.accounts.length, 1);
  }
  const list = await (await f.admin("accounts")).json();
  assert.equal(list.accounts[0].label, identity.email);
  assert.doesNotMatch(
    JSON.stringify(list),
    /synthetic-subject|SYNTHETIC_ACCESS|SYNTHETIC_REFRESH/,
  );
  assert.equal(f.seen.length, 0);
});
test("cancel during asynchronous identity lookup prevents account save", async (t) => {
  const f = await fixture({ accountCount: 0 });
  t.after(f.close);
  let identify;
  f.app.accounts.login = async () => ({
    authorizationUrl: "https://accounts.google.com/o/oauth2/auth?synthetic",
    done: Promise.resolve({
      accessToken: "SYNTHETIC",
      refreshToken: "SYNTHETIC",
    }),
    close() {},
  });
  f.app.accounts.identify = () => new Promise((r) => (identify = r));
  const flow = await f.app.accounts.beginLogin();
  await tick();
  f.app.accounts.cancelFlow(flow.flowId);
  identify({ email: identity.email, subject: identity.sub });
  await tick();
  assert.equal(f.app.accounts.flow(flow.flowId).status, "cancelled");
  assert.equal(f.store.data.accounts.length, 0);
});
test("identity failure is safe; backfill retains accounts and rejects duplicate subjects", async (t) => {
  const f = await fixture();
  t.after(f.close);
  const response = await f.admin("accounts/acc-0/identity", {
    method: "POST",
    body: {},
  });
  assert.equal(response.status, 200);
  assert.equal(f.store.data.accounts[0].label, "synthetic@example.invalid");
  assert.equal(
    (await f.admin("accounts/acc-1/identity", { method: "POST", body: {} }))
      .status,
    409,
  );
  assert.equal(f.store.data.accounts.length, 2);
  f.app.accounts.identify = async () => {
    throw Error("PRIVATE");
  };
  f.app.accounts.login = async () => ({
    authorizationUrl: "https://accounts.google.com/o/oauth2/auth?synthetic",
    done: Promise.resolve({
      accessToken: "SYNTHETIC",
      refreshToken: "SYNTHETIC",
    }),
    close() {},
  });
  const flow = await f.app.accounts.beginLogin();
  await tick();
  assert.equal(f.app.accounts.flow(flow.flowId).status, "failed");
  assert.doesNotMatch(
    JSON.stringify(f.app.accounts.flow(flow.flowId)),
    /PRIVATE/,
  );
  assert.equal(f.store.data.accounts.length, 2);
});

test("targeted reconnect rejects mismatched Google subject, preserves disabled/custom label, and works at 64-account limit", async (t) => {
  const f = await fixture({ accountCount: 0 });
  t.after(f.close);
  // Seed 64 accounts, with acc_target disabled, custom-renamed, and auth_error
  for (let i = 0; i < 64; i++) {
    f.store.data.accounts.push({
      id: i === 0 ? "acc_target" : `acc_seed_${i}`,
      label: i === 0 ? "Custom Work Label" : `seed-${i}@example.invalid`,
      googleSubject: i === 0 ? "sub-target" : `sub-seed-${i}`,
      enabled: i !== 0,
      status: i === 0 ? "auth_error" : "ready",
      refreshToken: `old-refresh-${i}`,
      createdAt: Date.now(),
    });
  }
  f.store.save();

  let nextIdentity = { email: "wrong@example.invalid", subject: "sub-wrong" };
  let termsCalled = 0;
  f.app.accounts.acceptTerms = async () => { termsCalled++; };
  f.app.accounts.login = async () => ({
    authorizationUrl: "https://accounts.google.com/o/oauth2/auth?synthetic",
    done: Promise.resolve({ accessToken: "NEW_ACCESS", refreshToken: "NEW_REFRESH" }),
    close() {},
  });
  f.app.accounts.identify = async () => nextIdentity;

  // 1. Targeted reconnect with wrong Google subject fails closed (OAUTH_ACCOUNT_MISMATCH), writes nothing, and runs no terms acceptance.
  const mismatchRes = await f.admin("accounts/login", {
    method: "POST",
    body: { accountId: "acc_target", acceptTerms: true },
  });
  assert.equal(mismatchRes.status, 201);
  const mismatchFlow = await mismatchRes.json();
  await tick();
  const mismatchStatus = f.app.accounts.flow(mismatchFlow.flowId);
  assert.equal(mismatchStatus.status, "failed");
  assert.equal(mismatchStatus.errorCode, "OAUTH_ACCOUNT_MISMATCH");
  assert.equal(termsCalled, 0);
  assert.equal(f.store.data.accounts.length, 64);
  assert.equal(f.store.data.accounts[0].status, "auth_error");
  assert.equal(f.store.data.accounts[0].refreshToken, "old-refresh-0");

  // 2. Targeted reconnect with matching subject succeeds even at 64 accounts, preserving enabled=false and custom label.
  nextIdentity = { email: "target-original@example.invalid", subject: "sub-target" };
  const okRes = await f.admin("accounts/login", {
    method: "POST",
    body: { accountId: "acc_target", acceptTerms: false },
  });
  assert.equal(okRes.status, 201);
  const okFlow = await okRes.json();
  await tick();
  assert.equal(f.app.accounts.flow(okFlow.flowId).status, "completed");
  assert.equal(f.store.data.accounts.length, 64);
  assert.equal(f.store.data.accounts[0].status, "ready");
  assert.equal(f.store.data.accounts[0].enabled, false);
  assert.equal(f.store.data.accounts[0].label, "Custom Work Label");
  assert.equal(f.store.data.accounts[0].refreshToken, "NEW_REFRESH");

  // 3. Adding a 65th brand-new account (no accountId, new subject) still fails with ACCOUNT_LIMIT.
  nextIdentity = { email: "brand-new-65@example.invalid", subject: "sub-new-65" };
  const limitRes = await f.admin("accounts/login", {
    method: "POST",
    body: { acceptTerms: false },
  });
  assert.equal(limitRes.status, 201);
  const limitFlow = await limitRes.json();
  await tick();
  const limitStatus = f.app.accounts.flow(limitFlow.flowId);
  assert.equal(limitStatus.status, "failed");
  assert.equal(limitStatus.errorCode, "ACCOUNT_LIMIT");
  assert.equal(f.store.data.accounts.length, 64);
});
