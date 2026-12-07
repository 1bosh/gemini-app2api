/** Dual-mode command-line Google OAuth sign-in for Gemini App2API Gateway.
 * Supports both live gateways (via Admin HTTP API, zero restart) and stopped gateways
 * (direct StateStore lock + Accounts, zero duplicated OAuth logic).
 */
import readline from "node:readline";
import { Writable } from "node:stream";
import { StateStore, fault } from "./state.mjs";
import { Accounts } from "./accounts.mjs";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
const RECOVERABLE_CALLBACK_CODES = new Set([
  "INVALID_CALLBACK_URL",
  "INVALID_LOGIN_STATE",
  "REQUEST_TOO_LARGE",
]);
const ALREADY_HANDLED_CALLBACK_CODES = new Set([
  "LOGIN_ALREADY_USED",
  "OAUTH_FLOW_NOT_PENDING",
]);

export function parseGatewayOrigin(raw) {
  if (typeof raw !== "string" || !raw.trim()) {
    throw fault("INVALID_GATEWAY_URL");
  }
  let parsed;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw fault("INVALID_GATEWAY_URL");
  }
  if (
    !["http:", "https:"].includes(parsed.protocol) ||
    parsed.username ||
    parsed.password ||
    parsed.pathname !== "/" ||
    parsed.search ||
    parsed.hash
  ) {
    throw fault("INVALID_GATEWAY_URL");
  }
  if (
    parsed.protocol === "http:" &&
    !LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())
  ) {
    throw fault("INVALID_GATEWAY_URL");
  }
  return parsed.origin;
}

export function parseLoginArgs(args = []) {
  const options = {
    remote: false,
    acceptTerms: false,
    offline: false,
    accountId: undefined,
    url: undefined,
  };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--remote") {
      if (options.remote) throw fault("UNSUPPORTED_ARGUMENT");
      options.remote = true;
    } else if (arg === "--accept-terms") {
      if (options.acceptTerms) throw fault("UNSUPPORTED_ARGUMENT");
      options.acceptTerms = true;
    } else if (arg === "--offline") {
      if (options.offline) throw fault("UNSUPPORTED_ARGUMENT");
      options.offline = true;
    } else if (arg === "--account" || arg.startsWith("--account=")) {
      if (options.accountId !== undefined) throw fault("UNSUPPORTED_ARGUMENT");
      const value = arg === "--account" ? args[++i] : arg.slice("--account=".length);
      if (typeof value !== "string" || !value.trim() || value.trim().length > 128) {
        throw fault("INVALID_ACCOUNT_ID");
      }
      options.accountId = value.trim();
    } else if (arg === "--url" || arg.startsWith("--url=")) {
      if (options.url !== undefined) throw fault("UNSUPPORTED_ARGUMENT");
      const value = arg === "--url" ? args[++i] : arg.slice("--url=".length);
      options.url = parseGatewayOrigin(value);
    } else {
      throw fault("UNSUPPORTED_ARGUMENT");
    }
  }
  if (options.offline && options.url) {
    throw fault("UNSUPPORTED_ARGUMENT");
  }
  return options;
}

export function resolveCallbackBind(env = process.env) {
  const callbackPort = Number(env.GATEWAY_CALLBACK_PORT ?? 18765);
  if (
    !Number.isSafeInteger(callbackPort) ||
    callbackPort < 1 ||
    callbackPort > 65535
  ) {
    throw fault("INVALID_CALLBACK_PORT");
  }
  const callbackHost = env.GATEWAY_CALLBACK_HOST ?? "127.0.0.1";
  if (!["127.0.0.1", "0.0.0.0"].includes(callbackHost)) {
    throw fault("INVALID_CALLBACK_HOST");
  }
  if (callbackHost === "0.0.0.0" && env.GATEWAY_ALLOW_REMOTE !== "1") {
    throw fault("EXPLICIT_REMOTE_CONFIGURATION_REQUIRED");
  }
  return { callbackPort, callbackHost };
}

function extractSessionCookie(headers) {
  const rawList =
    typeof headers?.getSetCookie === "function"
      ? headers.getSetCookie()
      : headers?.get?.("set-cookie")
        ? [headers.get("set-cookie")]
        : [];
  for (const header of rawList) {
    if (typeof header !== "string") continue;
    const first = header.split(";")[0]?.trim() || "";
    if (first.startsWith("gateway_admin=") && first.length > 14) {
      return first;
    }
  }
  return "";
}

function assertGoogleAuthUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw fault("INVALID_RESPONSE", 502);
  }
  if (
    parsed.origin !== "https://accounts.google.com" ||
    parsed.username ||
    parsed.password
  ) {
    throw fault("INVALID_RESPONSE", 502);
  }
  return parsed.href;
}

function promptHiddenPassword(input, output, signal) {
  if (!input?.isTTY) {
    throw fault("ADMIN_PASSWORD_REQUIRED", 401);
  }
  if (typeof input.setRawMode !== "function") {
    throw fault("TTY_RAW_MODE_UNAVAILABLE", 400);
  }
  return new Promise((resolve, reject) => {
    const prevRaw = Boolean(input.isRaw);
    try {
      input.setRawMode(true);
    } catch {
      reject(fault("TTY_RAW_MODE_UNAVAILABLE", 400));
      return;
    }
    output.write("Gateway admin password: ");
    let value = "";
    let settled = false;
    const cleanup = () => {
      input.off?.("data", onData);
      input.off?.("end", onEnd);
      signal?.removeEventListener?.("abort", onAbort);
      try {
        input.setRawMode(prevRaw);
      } catch {}
      input.pause?.();
    };
    const finish = (err, result) => {
      if (settled) return;
      settled = true;
      cleanup();
      output.write("\n");
      if (err) reject(err);
      else resolve(result);
    };
    const onAbort = () => finish(fault("OAUTH_CANCELLED", 499));
    const onEnd = () => finish(fault("ADMIN_PASSWORD_REQUIRED", 401));
    const onData = (chunk) => {
      const text = Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
      for (const ch of text) {
        if (ch === "\u0003") {
          finish(fault("OAUTH_CANCELLED", 499));
          return;
        }
        if (ch === "\u0004") {
          finish(fault("ADMIN_PASSWORD_REQUIRED", 401));
          return;
        }
        if (ch === "\r" || ch === "\n") {
          finish(null, value);
          return;
        }
        if (ch === "\u007f" || ch === "\b") {
          value = value.slice(0, -1);
        } else if (ch >= " ") {
          value += ch;
        }
      }
    };
    if (signal?.aborted) {
      finish(fault("OAUTH_CANCELLED", 499));
      return;
    }
    signal?.addEventListener?.("abort", onAbort, { once: true });
    input.resume?.();
    input.on("data", onData);
    input.once("end", onEnd);
  });
}

function callbackErrorHint(code) {
  if (code === "INVALID_LOGIN_STATE") {
    return "Callback URL state does not match this sign-in flow. Copy the redirect URL from the latest Google sign-in tab and try again.\n";
  }
  if (code === "REQUEST_TOO_LARGE" || code === "INVALID_CALLBACK_URL") {
    return "Invalid callback URL. Paste the full http://localhost/... redirect URL (or ?state=...&code=...) and press Enter.\n";
  }
  return `Callback submission returned ${code || "REQUEST_FAILED"}.\n`;
}

async function waitForOAuthFlow({
  flowId,
  authorizationUrl,
  expiresAt,
  pollFlow,
  submitCallback,
  cancelFlow,
  input,
  output,
  signal,
  pollIntervalMs = 1000,
  remote = false,
}) {
  const safeAuthUrl = assertGoogleAuthUrl(authorizationUrl);
  const deadline = Number.isFinite(Number(expiresAt))
    ? Number(expiresAt)
    : Date.now() + 10 * 60_000;

  output.write("\nGoogle Gemini Gateway OAuth Sign-In\n\n");
  output.write("1. Open this URL in your browser and finish Google sign-in:\n");
  output.write(`   ${safeAuthUrl}\n\n`);
  if (remote) {
    output.write(
      "2. After Google redirects to a localhost error page, copy the full address bar URL\n" +
        "   (or ?state=...&code=...) and paste it below, then press Enter.\n\n",
    );
  } else {
    output.write(
      "2. On this machine, localhost callback completes automatically.\n" +
        "   On SSH / VPS / remote browser: copy the full localhost redirect URL\n" +
        "   (or ?state=...&code=...) and paste it below, then press Enter.\n\n",
    );
  }

  let settled = false;
  let pollTimer = null;
  let polling = false;
  let submitting = false;
  let callbackAccepted = false;
  let rl = null;
  let resolveFinal, rejectFinal;
  const resultPromise = new Promise((resolve, reject) => {
    resolveFinal = resolve;
    rejectFinal = reject;
  });

  const cleanup = () => {
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    signal?.removeEventListener?.("abort", onAbort);
    if (rl) {
      const current = rl;
      rl = null;
      try {
        current.close();
      } catch {}
    }
  };

  const finishSuccess = (result) => {
    if (settled) return;
    settled = true;
    cleanup();
    resolveFinal(result);
  };

  const finishError = (err, { cancelRemote = false } = {}) => {
    if (settled) return;
    settled = true;
    cleanup();
    Promise.resolve(cancelRemote ? cancelFlow(flowId).catch(() => {}) : null).finally(
      () => rejectFinal(err),
    );
  };

  const onAbort = () => {
    output.write("\nCancelling Google sign-in...\n");
    finishError(fault("OAUTH_CANCELLED", 499), { cancelRemote: true });
  };

  if (signal?.aborted) {
    finishError(fault("OAUTH_CANCELLED", 499), { cancelRemote: true });
    return resultPromise;
  }
  signal?.addEventListener?.("abort", onAbort, { once: true });

  const schedulePoll = (delayMs) => {
    if (settled) return;
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = setTimeout(() => {
      pollTimer = null;
      void runPoll();
    }, delayMs);
  };

  const runPoll = async () => {
    if (settled || polling) return;
    if (Date.now() >= deadline) {
      finishError(fault("OAUTH_EXPIRED", 409), { cancelRemote: true });
      return;
    }
    polling = true;
    try {
      const state = await pollFlow(flowId);
      if (settled) return;
      if (state.status === "completed") {
        output.write("Google sign-in completed.\n");
        finishSuccess({
          ok: true,
          status: "completed",
          termsStatus: state.termsStatus || "unknown",
        });
        return;
      }
      if (state.status === "failed") {
        finishError(fault(state.errorCode || "OAUTH_LOGIN_FAILED", 502));
        return;
      }
      if (state.status === "cancelled") {
        finishError(fault("OAUTH_CANCELLED", 499));
        return;
      }
      if (state.status !== "pending") {
        finishError(fault("INVALID_RESPONSE", 502), { cancelRemote: true });
        return;
      }
      if (Date.now() >= deadline) {
        finishError(fault("OAUTH_EXPIRED", 409), { cancelRemote: true });
        return;
      }
      schedulePoll(pollIntervalMs);
    } catch (err) {
      if (!settled) {
        finishError(err, { cancelRemote: true });
      }
    } finally {
      polling = false;
    }
  };

  const promptLine = () => {
    if (settled || callbackAccepted || !rl) return;
    output.write("Callback URL: ");
  };

  if (input) {
    // Muted readline output prevents echoing pasted OAuth callback URLs (code/state) on TTYs or redirected stderr.
    const mutedOutput = new Writable({
      write(_chunk, _encoding, cb) {
        cb();
      },
    });
    rl = readline.createInterface({
      input,
      output: mutedOutput,
      terminal: Boolean(input.isTTY),
    });
    rl.on("SIGINT", () => onAbort());
    rl.on("line", async (line) => {
      if (input.isTTY) output.write("\n");
      if (settled || callbackAccepted || submitting) return;
      const trimmed = line.trim();
      if (!trimmed) {
        promptLine();
        return;
      }
      if (trimmed.length > 4096) {
        output.write(callbackErrorHint("INVALID_CALLBACK_URL"));
        promptLine();
        return;
      }
      submitting = true;
      try {
        await submitCallback(flowId, trimmed);
        if (settled) return;
        callbackAccepted = true;
        output.write("Callback submitted. Verifying Google account...\n");
        schedulePoll(0);
      } catch (err) {
        if (settled) return;
        const code = typeof err?.code === "string" ? err.code : "REQUEST_FAILED";
        if (RECOVERABLE_CALLBACK_CODES.has(code) || code === "GATEWAY_UNREACHABLE") {
          output.write(callbackErrorHint(code));
          promptLine();
        } else if (ALREADY_HANDLED_CALLBACK_CODES.has(code)) {
          callbackAccepted = true;
          output.write("Sign-in flow already received a callback. Checking status...\n");
          schedulePoll(0);
        } else {
          callbackAccepted = true;
          output.write(callbackErrorHint(code));
          schedulePoll(0);
        }
      } finally {
        submitting = false;
      }
    });
    promptLine();
  }

  schedulePoll(pollIntervalMs);
  return resultPromise;
}

async function fetchJson(fetchImpl, url, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 15_000);
  timeout.unref?.();
  const signal = options.signal
    ? AbortSignal.any([options.signal, controller.signal])
    : controller.signal;
  try {
    const res = await fetchImpl(url, {
      method: options.method || "GET",
      headers: options.headers,
      body: options.body,
      redirect: "error",
      signal,
    });
    const text = await res.text();
    let data = null;
    try {
      data = text.trim() ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return { res, data };
  } catch (err) {
    if (options.signal?.aborted) throw fault("OAUTH_CANCELLED", 499);
    const wrapped = fault("GATEWAY_UNREACHABLE", 503);
    wrapped.isConnectionError = true;
    wrapped.cause = err;
    throw wrapped;
  } finally {
    clearTimeout(timeout);
  }
}

export async function runLiveLogin({
  origin,
  acceptTerms = false,
  accountId = undefined,
  remote = false,
  env = process.env,
  input = process.stdin,
  output = process.stderr,
  signal,
  fetchImpl = fetch,
  pollIntervalMs = 1000,
}) {
  let cookie = "";
  let csrf = "";

  let sessionAttempt;
  try {
    sessionAttempt = await fetchJson(
      fetchImpl,
      `${origin}/admin/api/session`,
      {
        method: "GET",
        headers: { Accept: "application/json", Origin: origin },
        signal,
        timeoutMs: 5000,
      },
    );
  } catch (err) {
    if (err?.isConnectionError) err.isInitialProbeFailure = true;
    throw err;
  }

  if (sessionAttempt.res.ok) {
    cookie = extractSessionCookie(sessionAttempt.res.headers);
    csrf = typeof sessionAttempt.data?.csrf === "string" ? sessionAttempt.data.csrf : "";
    if (!cookie || !csrf) throw fault("INVALID_RESPONSE", 502);
  } else if (
    sessionAttempt.res.status === 401 &&
    sessionAttempt.data?.error?.code === "ADMIN_LOGIN_REQUIRED"
  ) {
    const password =
      (typeof env.GATEWAY_ADMIN_PASSWORD === "string" && env.GATEWAY_ADMIN_PASSWORD) ||
      (await promptHiddenPassword(input, output, signal));
    if (!password) throw fault("ADMIN_PASSWORD_REQUIRED", 401);
    if (signal?.aborted) throw fault("OAUTH_CANCELLED", 499);
    // Keep resource-creation login bounded by timeout (not external abort) so we receive the cookie and can always log out cleanly.
    const loginAttempt = await fetchJson(
      fetchImpl,
      `${origin}/admin/api/login`,
      {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          Origin: origin,
        },
        body: JSON.stringify({ password }),
        timeoutMs: 10_000,
      },
    );
    if (!loginAttempt.res.ok) {
      throw fault(
        loginAttempt.data?.error?.code || "INVALID_ADMIN_LOGIN",
        loginAttempt.res.status,
      );
    }
    cookie = extractSessionCookie(loginAttempt.res.headers);
    csrf = typeof loginAttempt.data?.csrf === "string" ? loginAttempt.data.csrf : "";
    if (!cookie || !csrf) throw fault("INVALID_RESPONSE", 502);
  } else {
    throw fault(
      sessionAttempt.data?.error?.code || "UNEXPECTED_GATEWAY_RESPONSE",
      sessionAttempt.res.status >= 400 ? sessionAttempt.res.status : 502,
    );
  }

  const authHeaders = (isMutation = false) => ({
    Accept: "application/json",
    Cookie: cookie,
    ...(isMutation
      ? {
          "Content-Type": "application/json",
          Origin: origin,
          "X-CSRF-Token": csrf,
        }
      : {}),
  });

  const cancelRemoteFlow = async (id) => {
    if (!id) return;
    await fetchJson(
      fetchImpl,
      `${origin}/admin/api/accounts/login/${encodeURIComponent(id)}`,
      {
        method: "DELETE",
        headers: {
          Accept: "application/json",
          Cookie: cookie,
          Origin: origin,
          "X-CSRF-Token": csrf,
        },
        timeoutMs: 5000,
      },
    );
  };

  let flowId = "";
  let flowCompleted = false;
  try {
    if (signal?.aborted) throw fault("OAUTH_CANCELLED", 499);
    // Keep flow creation bounded by timeout (not external abort) so an in-flight cancel still receives flowId and deletes it.
    const startRes = await fetchJson(
      fetchImpl,
      `${origin}/admin/api/accounts/login`,
      {
        method: "POST",
        headers: authHeaders(true),
        body: JSON.stringify({
          acceptTerms,
          ...(accountId !== undefined ? { accountId } : {}),
        }),
        timeoutMs: 15_000,
      },
    );
    if (!startRes.res.ok) {
      throw fault(
        startRes.data?.error?.code || "OAUTH_LOGIN_FAILED",
        startRes.res.status,
      );
    }
    flowId = typeof startRes.data?.flowId === "string" ? startRes.data.flowId : "";
    if (!flowId) throw fault("INVALID_RESPONSE", 502);
    if (signal?.aborted) {
      throw fault("OAUTH_CANCELLED", 499);
    }

    const outcome = await waitForOAuthFlow({
      flowId,
      authorizationUrl: startRes.data.authorizationUrl,
      expiresAt: startRes.data.expiresAt,
      input,
      output,
      signal,
      pollIntervalMs,
      remote,
      pollFlow: async (id) => {
        const res = await fetchJson(
          fetchImpl,
          `${origin}/admin/api/accounts/login/${encodeURIComponent(id)}`,
          { method: "GET", headers: authHeaders(false), signal, timeoutMs: 10_000 },
        );
        if (!res.res.ok) {
          throw fault(res.data?.error?.code || "OAUTH_STATUS_FAILED", res.res.status);
        }
        return res.data || {};
      },
      submitCallback: async (id, callbackUrl) => {
        const res = await fetchJson(
          fetchImpl,
          `${origin}/admin/api/accounts/login/${encodeURIComponent(id)}/callback`,
          {
            method: "POST",
            headers: authHeaders(true),
            body: JSON.stringify({ callbackUrl }),
            signal,
            timeoutMs: 15_000,
          },
        );
        if (!res.res.ok) {
          throw fault(res.data?.error?.code || "OAUTH_LOGIN_FAILED", res.res.status);
        }
        return res.data || {};
      },
      cancelFlow: cancelRemoteFlow,
    });
    flowCompleted = true;
    return { ...outcome, mode: "live" };
  } finally {
    if (flowId && !flowCompleted) {
      try {
        await cancelRemoteFlow(flowId);
      } catch {}
    }
    try {
      await fetchJson(fetchImpl, `${origin}/admin/api/logout`, {
        method: "POST",
        headers: authHeaders(true),
        body: "{}",
        timeoutMs: 5000,
      });
    } catch {}
  }
}

export async function runOfflineLogin({
  acceptTerms = false,
  accountId = undefined,
  remote = false,
  env = process.env,
  input = process.stdin,
  output = process.stderr,
  signal,
  pollIntervalMs = 250,
  storeOptions = {},
  accountsOptions = {},
}) {
  const { callbackPort, callbackHost } = resolveCallbackBind(env);
  const store = new StateStore({ createIfMissing: false, ...storeOptions });
  store.lock();
  let accounts = null;
  try {
    store.reload();
    accounts = new Accounts(store, {
      callbackPort,
      callbackHost,
      ...accountsOptions,
    });
    const flow = await accounts.beginLogin(undefined, {
      acceptTerms,
      ...(accountId !== undefined ? { accountId } : {}),
    });
    const outcome = await waitForOAuthFlow({
      flowId: flow.flowId,
      authorizationUrl: flow.authorizationUrl,
      expiresAt: flow.expiresAt,
      input,
      output,
      signal,
      pollIntervalMs,
      remote,
      pollFlow: async (id) => accounts.flow(id),
      submitCallback: async (id, callbackUrl) =>
        accounts.completeLogin(id, callbackUrl),
      cancelFlow: async (id) => {
        try {
          accounts.cancelFlow(id);
        } catch {}
      },
    });
    return { ...outcome, mode: "offline" };
  } finally {
    try {
      await accounts?.close();
    } finally {
      store.unlock();
    }
  }
}

export async function runCliLogin(
  args = [],
  {
    env = process.env,
    input = process.stdin,
    output = process.stderr,
    signal,
    fetchImpl = fetch,
    pollIntervalMs,
    storeOptions,
    accountsOptions,
  } = {},
) {
  const options = parseLoginArgs(args);
  if (options.offline) {
    return runOfflineLogin({
      acceptTerms: options.acceptTerms,
      accountId: options.accountId,
      remote: options.remote,
      env,
      input,
      output,
      signal,
      pollIntervalMs: pollIntervalMs ?? 250,
      storeOptions,
      accountsOptions,
    });
  }

  const explicitUrl = options.url || (env.GEMINI_GATEWAY_URL || "").trim();
  const origin = parseGatewayOrigin(
    explicitUrl ||
      (env.GATEWAY_PUBLIC_ORIGIN || "").trim() ||
      `http://127.0.0.1:${env.PORT || 18989}`,
  );

  // When no explicit live URL was requested, try acquiring the local StateStore lock FIRST.
  // If we get the lock, the gateway is definitely stopped — run offline directly and never risk
  // sending GATEWAY_ADMIN_PASSWORD to an unrelated service on the default loopback port.
  if (!explicitUrl) {
    try {
      return await runOfflineLogin({
        acceptTerms: options.acceptTerms,
        accountId: options.accountId,
        remote: options.remote,
        env,
        input,
        output,
        signal,
        pollIntervalMs: pollIntervalMs ?? 250,
        storeOptions,
        accountsOptions,
      });
    } catch (offlineErr) {
      if (offlineErr?.code !== "STATE_IN_USE" && offlineErr?.code !== "STATE_LOCKED") {
        throw offlineErr;
      }
      // StateStore is locked by a running gateway -> switch to live mode.
      try {
        return await runLiveLogin({
          origin,
          acceptTerms: options.acceptTerms,
          accountId: options.accountId,
          remote: options.remote,
          env,
          input,
          output,
          signal,
          fetchImpl,
          pollIntervalMs: pollIntervalMs ?? 1000,
        });
      } catch (liveErr) {
        if (liveErr?.isInitialProbeFailure) {
          output.write(
            `Gateway state is locked by a running server, but ${origin} was unreachable. Pass --url <origin> or check PORT / GATEWAY_PUBLIC_ORIGIN.\n`,
          );
          throw fault("GATEWAY_UNREACHABLE_WHILE_LOCKED", 503);
        }
        throw liveErr;
      }
    }
  }

  return runLiveLogin({
    origin,
    acceptTerms: options.acceptTerms,
    accountId: options.accountId,
    remote: options.remote,
    env,
    input,
    output,
    signal,
    fetchImpl,
    pollIntervalMs: pollIntervalMs ?? 1000,
  });
}
