import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_DIRECT_BRIDGE_PORT,
  DIRECT_BRIDGE_SERVICE_ID,
  ensureDirectBridgeConfig,
  probeDirectBridge,
  readDirectBridgeConfig,
  resolveDirectBridgeConfigPath,
} from '../extensions/mcp/direct-bridge-config.js';
import { createDirectOpenAiBridge } from '../extensions/mcp/direct-bridge.js';
import { createDirectBridgeSupervisor } from '../extensions/mcp/direct-bridge-supervisor.js';
import { runMcpCli } from '../extensions/mcp/cli.js';
import { createAntigravityRoutingManager } from '../extensions/mcp/antigravity-routing.js';
import {
  CONNECTION_MODE_DIRECT,
  createMcpFeatureSettingsStore,
} from '../extensions/mcp/settings.js';
import { createMcpToolHandlers } from '../extensions/mcp/tools.js';
import { renderAccountAppHtml } from '../extensions/mcp/account-app.js';
import { lengthDelimited as m, varintField as v } from '../native-wire/protobuf.mjs';

function makeTempDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function buildTextFrame(
  text,
  {
    mode = 3,
    thinking = 2,
    attribution = mode === 3
      ? 'Used 4 Neon High model'
      : mode === 8
        ? 'Used 4 Carbon High model'
        : mode === 1
          ? 'Used 4 Hydrogen High model'
          : null,
    conversationId = 'synthetic-conv-1',
  } = {},
) {
  return m(
    1003,
    m(
      1,
      Buffer.concat([
        m(1, m(2, m(1, Buffer.from(text)))),
        m(2, m(1, Buffer.from(conversationId))),
        v(9, 1),
        v(11, 0),
        ...(typeof attribution === 'string' ? [m(30, Buffer.from(attribution))] : []),
        v(31, 0),
        ...(mode !== null && mode !== undefined ? [v(41, mode)] : []),
        ...(thinking !== null && thinking !== undefined ? [v(42, thinking)] : []),
      ]),
    ),
  );
}

function buildContinuationFrame(conversationId = 'synthetic-conv-1', token = 'tok-1') {
  return m(
    1014,
    m(1, Buffer.concat([m(1, Buffer.from(conversationId)), m(2, Buffer.from(token))])),
  );
}

function rawHttpRequest({ port, method = 'GET', reqPath = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload =
      body === undefined
        ? null
        : typeof body === 'string'
          ? body
          : JSON.stringify(body);
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method,
        agent: false,
        headers: {
          Host: `127.0.0.1:${port}`,
          ...(payload !== null
            ? {
                'Content-Type': 'application/json',
                'Content-Length': String(Buffer.byteLength(payload)),
              }
            : {}),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {}
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      },
    );
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

function makeMockAuthManager({
  signedIn = true,
  tier = 'pro',
  subscriptionRpc = 'GetUserStatus',
  accountEmail = 'sentinel-user@example.invalid',
  accessToken = 'sentinel-access-token-001',
  accountEpoch = 1,
  onGetValidCredential = null,
} = {}) {
  const state = {
    signedIn,
    tier,
    subscriptionRpc,
    accountEmail,
    accessToken,
    accountEpoch,
  };
  const credentialCalls = [];
  return {
    state,
    credentialCalls,
    status() {
      return {
        signedIn: state.signedIn,
        subscriptionTier: state.tier,
        subscriptionRpc: state.subscriptionRpc,
        accountEmail: state.signedIn ? state.accountEmail : null,
      };
    },
    async getValidCredential(opts = {}) {
      credentialCalls.push({ forceRefresh: Boolean(opts?.forceRefresh), expectedAccountEpoch: opts?.expectedAccountEpoch });
      if (onGetValidCredential) {
        return await onGetValidCredential(opts, state);
      }
      if (!state.signedIn) {
        throw Object.assign(new Error('Sign in required'), { code: 'MCP_AUTH_REQUIRED', status: 401 });
      }
      return {
        access: opts?.forceRefresh ? `${state.accessToken}-refreshed` : state.accessToken,
        subscriptionTier: state.tier,
        subscriptionRpc: state.subscriptionRpc,
        accountEpoch: state.accountEpoch,
      };
    },
  };
}

function makeMockOpenTurn(handler) {
  const calls = [];
  const openTurn = (token, options) => {
    calls.push({ token, options });
    return handler(token, options, calls.length);
  };
  openTurn.calls = calls;
  return openTurn;
}

function successTurn({
  text = 'Hello from synthetic Gemini',
  mode = 3,
  thinking = 2,
  attribution,
  conversationId = 'synthetic-conv-1',
  includeContinuation = true,
  chunks = null,
} = {}) {
  return {
    events: {
      async *[Symbol.asyncIterator]() {
        if (Array.isArray(chunks) && chunks.length > 0) {
          for (const chunkText of chunks) {
            yield {
              type: 'frame',
              bytes: buildTextFrame(chunkText, { mode, thinking, attribution, conversationId }),
            };
          }
        } else {
          yield {
            type: 'frame',
            bytes: buildTextFrame(text, { mode, thinking, attribution, conversationId }),
          };
        }
        if (includeContinuation) {
          yield {
            type: 'frame',
            bytes: buildContinuationFrame(conversationId, 'tok-1'),
          };
        }
        yield { type: 'end', httpStatus: 200, grpcStatus: 0 };
      },
    },
    cancel() {},
  };
}

test('direct-bridge-config: atomic 0600 creation, port updates, symlink/corrupt guards, and strict probe', async (t) => {
  const tmpDir = makeTempDir(t, 'mcp-bridge-cfg-');
  const configPath = resolveDirectBridgeConfigPath({ env: { GEMINI_MCP_HOME: tmpDir } });
  assert.equal(configPath, path.join(tmpDir, 'direct-bridge.json'));

  const created = ensureDirectBridgeConfig(configPath);
  assert.equal(created.version, 1);
  assert.equal(created.port, DEFAULT_DIRECT_BRIDGE_PORT);
  assert.match(created.apiKey, /^gab_[0-9a-f]{48}$/);
  assert.match(created.bridgeId, /^[0-9a-f]{32}$/);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(configPath).mode & 0o777, 0o600);
  }

  // Subsequent calls preserve apiKey and bridgeId
  const second = ensureDirectBridgeConfig(configPath);
  assert.equal(second.apiKey, created.apiKey);
  assert.equal(second.bridgeId, created.bridgeId);
  assert.equal(second.port, DEFAULT_DIRECT_BRIDGE_PORT);

  // Explicit --port updates port atomically while preserving apiKey and bridgeId
  const updated = ensureDirectBridgeConfig(configPath, { port: 49777 });
  assert.equal(updated.port, 49777);
  assert.equal(updated.apiKey, created.apiKey);
  assert.equal(updated.bridgeId, created.bridgeId);
  const onDisk = readDirectBridgeConfig(configPath);
  assert.equal(onDisk.port, 49777);
  assert.equal(onDisk.apiKey, created.apiKey);
  assert.equal(onDisk.bridgeId, created.bridgeId);

  // Symlink fails closed with DIRECT_BRIDGE_CONFIG_UNSAFE
  const targetFile = path.join(tmpDir, 'target.json');
  fs.writeFileSync(targetFile, JSON.stringify(created), 'utf8');
  const symlinkPath = path.join(tmpDir, 'symlink-bridge.json');
  fs.symlinkSync(targetFile, symlinkPath);
  assert.throws(() => readDirectBridgeConfig(symlinkPath), { code: 'DIRECT_BRIDGE_CONFIG_UNSAFE' });
  assert.throws(() => ensureDirectBridgeConfig(symlinkPath), { code: 'DIRECT_BRIDGE_CONFIG_UNSAFE' });

  // Broken JSON fails closed with DIRECT_BRIDGE_CONFIG_CORRUPT
  const corruptPath = path.join(tmpDir, 'corrupt-bridge.json');
  fs.writeFileSync(corruptPath, '{broken json', 'utf8');
  assert.throws(() => readDirectBridgeConfig(corruptPath), { code: 'DIRECT_BRIDGE_CONFIG_CORRUPT' });
  assert.throws(() => ensureDirectBridgeConfig(corruptPath), { code: 'DIRECT_BRIDGE_CONFIG_CORRUPT' });

  // probeDirectBridge treats unrelated HTTP server returning 200 on /health as portConflict: true
  const foreignServer = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, service: 'unrelated-service', status: 'healthy' }));
  });
  await new Promise((resolve) => foreignServer.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => foreignServer.close(resolve)));
  const foreignPort = foreignServer.address().port;

  const probeForeign = await probeDirectBridge({
    port: foreignPort,
    apiKey: created.apiKey,
    bridgeId: created.bridgeId,
  });
  assert.equal(probeForeign.running, false);
  assert.equal(probeForeign.portConflict, true);
  assert.equal(JSON.stringify(probeForeign).includes(created.apiKey), false);

  // probeDirectBridge against a real bridge returns running: true without leaking apiKey
  const authManager = makeMockAuthManager({ tier: 'pro' });
  const bridge = createDirectOpenAiBridge({
    authManager,
    config: { ...created, port: 0 },
    openTurn: makeMockOpenTurn(() => successTurn()),
  });
  const startInfo = await bridge.start();
  t.after(() => bridge.stop());

  const probeLive = await probeDirectBridge({
    port: startInfo.port,
    apiKey: created.apiKey,
    bridgeId: created.bridgeId,
  });
  assert.equal(probeLive.running, true);
  assert.equal(probeLive.portConflict, false);
  assert.equal(probeLive.signedIn, true);
  assert.equal(probeLive.subscriptionTier, 'pro');
  assert.equal(JSON.stringify(probeLive).includes(created.apiKey), false);
});

test('direct-bridge HTTP security: Origin, Host, Bearer auth, /health privacy, and tier-filtered /v1/models', async (t) => {
  const authManager = makeMockAuthManager({
    signedIn: true,
    tier: 'pro',
    accountEmail: 'private-email@example.invalid',
    accessToken: 'secret-oauth-access-token',
  });
  const config = {
    version: 1,
    bridgeId: 'bridge-id-1234567890abcdef123456',
    port: 0,
    apiKey: 'gab_test_secret_api_key_0001',
  };
  const bridge = createDirectOpenAiBridge({
    authManager,
    config,
    version: '1.18.0',
    openTurn: makeMockOpenTurn(() => successTurn()),
  });
  const { port } = await bridge.start();
  t.after(() => bridge.stop());

  const authHeader = { Authorization: `Bearer ${config.apiKey}` };

  // 1. Rejects Origin header -> 403 ORIGIN_NOT_ALLOWED
  const originRes = await rawHttpRequest({
    port,
    reqPath: '/health',
    headers: { ...authHeader, Origin: 'http://localhost:3000' },
  });
  assert.equal(originRes.status, 403);
  assert.equal(originRes.json?.error?.code, 'ORIGIN_NOT_ALLOWED');

  // 2. Rejects mismatched Host header -> 403 INVALID_HOST
  const hostRes = await rawHttpRequest({
    port,
    reqPath: '/health',
    headers: { ...authHeader, Host: `evil.example:${port}` },
  });
  assert.equal(hostRes.status, 403);
  assert.equal(hostRes.json?.error?.code, 'INVALID_HOST');

  // 3. Rejects missing or wrong Authorization: Bearer ... -> 401 AUTHENTICATION_REQUIRED
  const noAuthRes = await rawHttpRequest({ port, reqPath: '/health' });
  assert.equal(noAuthRes.status, 401);
  assert.equal(noAuthRes.json?.error?.code, 'AUTHENTICATION_REQUIRED');

  const wrongAuthRes = await rawHttpRequest({
    port,
    reqPath: '/v1/models',
    headers: { Authorization: 'Bearer gab_wrong_key' },
  });
  assert.equal(wrongAuthRes.status, 401);
  assert.equal(wrongAuthRes.json?.error?.code, 'AUTHENTICATION_REQUIRED');

  // 4. GET /health returns expected sanitized fields without email, OAuth token, or apiKey
  const healthRes = await rawHttpRequest({ port, reqPath: '/health', headers: authHeader });
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.json.ok, true);
  assert.equal(healthRes.json.service, DIRECT_BRIDGE_SERVICE_ID);
  assert.equal(healthRes.json.bridgeId, config.bridgeId);
  assert.equal(healthRes.json.signedIn, true);
  assert.equal(healthRes.json.subscriptionTier, 'pro');
  assert.deepEqual(healthRes.json.routableModels, [
    'gemini-neon',
    'gemini-carbon',
    'gemini-helium',
    'gemini-auto',
  ]);
  assert.equal(healthRes.text.includes(config.apiKey), false);
  assert.equal(healthRes.text.includes('private-email@example.invalid'), false);
  assert.equal(healthRes.text.includes('secret-oauth-access-token'), false);

  // 5. GET /v1/models returns exact tier-filtered models for free, plus, pro
  authManager.state.tier = 'free';
  const freeModels = await rawHttpRequest({ port, reqPath: '/v1/models', headers: authHeader });
  assert.equal(freeModels.status, 200);
  assert.deepEqual(freeModels.json.data.map((m) => m.id), ['gemini-auto']);

  authManager.state.tier = 'plus';
  const plusModels = await rawHttpRequest({ port, reqPath: '/v1/models', headers: authHeader });
  assert.equal(plusModels.status, 200);
  assert.deepEqual(plusModels.json.data.map((m) => m.id), ['gemini-helium', 'gemini-auto']);

  authManager.state.tier = 'pro';
  const proModels = await rawHttpRequest({ port, reqPath: '/v1/models', headers: authHeader });
  assert.equal(proModels.status, 200);
  assert.deepEqual(proModels.json.data.map((m) => m.id), [
    'gemini-neon',
    'gemini-carbon',
    'gemini-helium',
    'gemini-auto',
  ]);
});

test('direct-bridge OpenAI endpoints: /v1/chat/completions, SSE stream, auth retry, /v1/responses, and ContinuationCache Turn 2', async (t) => {
  const authManager = makeMockAuthManager({ signedIn: true, tier: 'pro' });
  let turnBehavior = null;
  const openTurn = makeMockOpenTurn((_token, options, callIndex) => {
    if (turnBehavior) return turnBehavior(options, callIndex);
    return successTurn({
      text: `Reply #${callIndex}`,
      mode: options.modeCategory ?? 6,
      thinking: options.thinkingLevel ?? 1,
      attribution: options.modeCategory === 3 ? 'Used 4 Neon High model' : null,
      conversationId: 'conv-multi-1',
    });
  });

  const config = {
    version: 1,
    bridgeId: 'bridge-turns-0123456789abcdef',
    port: 0,
    apiKey: 'gab_test_turns_key_0001',
  };
  const bridge = createDirectOpenAiBridge({
    authManager,
    config,
    allowRemoteImages: false,
    openTurn,
  });
  const { port } = await bridge.start();
  t.after(() => bridge.stop());

  const authHeader = { Authorization: `Bearer ${config.apiKey}` };

  // 1. Legacy alias normalization (gemini-flash-lite -> gemini-auto)
  const aliasRes = await rawHttpRequest({
    port,
    method: 'POST',
    reqPath: '/v1/chat/completions',
    headers: authHeader,
    body: {
      model: 'gemini-flash-lite',
      messages: [{ role: 'user', content: 'Say hi' }],
    },
  });
  assert.equal(aliasRes.status, 200);
  assert.equal(aliasRes.json.model, 'gemini-auto');
  assert.equal(aliasRes.json.choices[0].message.content, 'Reply #1');
  assert.equal(openTurn.calls.at(-1).options.smartModelSelection, true);
  assert.equal(openTurn.calls.at(-1).options.modeCategory, null);

  // 2. Rejects remote https:// image URLs with 403 REMOTE_IMAGES_DISABLED
  const remoteImgRes = await rawHttpRequest({
    port,
    method: 'POST',
    reqPath: '/v1/chat/completions',
    headers: authHeader,
    body: {
      model: 'gemini-neon',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Describe this' },
            { type: 'image_url', image_url: { url: 'https://example.com/image.png' } },
          ],
        },
      ],
    },
  });
  assert.equal(remoteImgRes.status, 403);
  assert.equal(remoteImgRes.json?.error?.code, 'REMOTE_IMAGES_DISABLED');

  // 3. Rejects native_youtube with 403 NATIVE_YOUTUBE_DISABLED
  const ytRes = await rawHttpRequest({
    port,
    method: 'POST',
    reqPath: '/v1/chat/completions',
    headers: authHeader,
    body: {
      model: 'gemini-neon',
      native_youtube: true,
      messages: [{ role: 'user', content: 'Summarize https://youtube.com/watch?v=dQw4w9WgXcQ' }],
    },
  });
  assert.equal(ytRes.status, 403);
  assert.equal(ytRes.json?.error?.code, 'NATIVE_YOUTUBE_DISABLED');

  // 4. Returns 401 MCP_AUTH_REQUIRED when not signed in
  authManager.state.signedIn = false;
  const unauthTurnRes = await rawHttpRequest({
    port,
    method: 'POST',
    reqPath: '/v1/chat/completions',
    headers: authHeader,
    body: {
      model: 'gemini-neon',
      messages: [{ role: 'user', content: 'Hello?' }],
    },
  });
  assert.equal(unauthTurnRes.status, 401);
  assert.equal(unauthTurnRes.json?.error?.code, 'MCP_AUTH_REQUIRED');
  authManager.state.signedIn = true;

  // 5. Real stream: true SSE chunks ending with [DONE]
  turnBehavior = () =>
    successTurn({
      chunks: ['Hello ', 'Hello world!'],
      mode: 3,
      thinking: 2,
      attribution: 'Used 4 Neon High model',
    });
  const sseRes = await rawHttpRequest({
    port,
    method: 'POST',
    reqPath: '/v1/chat/completions',
    headers: authHeader,
    body: {
      model: 'gemini-neon',
      stream: true,
      messages: [{ role: 'user', content: 'Stream something' }],
    },
  });
  assert.equal(sseRes.status, 200);
  assert.match(sseRes.headers['content-type'] || '', /text\/event-stream/i);
  const sseDataLines = sseRes.text
    .split('\n')
    .filter((line) => line.startsWith('data: '))
    .map((line) => line.slice('data: '.length));
  assert.equal(sseDataLines.at(-1), '[DONE]');
  const sseChunks = sseDataLines.slice(0, -1).map((raw) => JSON.parse(raw));
  const combinedText = sseChunks.map((c) => c.choices?.[0]?.delta?.content || '').join('');
  assert.equal(combinedText, 'Hello world!');

  // 6. Retries once with forceRefresh: true when first attempt rejects with OAuth auth error before output commits
  const callsBeforeRetry = authManager.credentialCalls.length;
  let attempt = 0;
  turnBehavior = () => {
    attempt++;
    if (attempt === 1) {
      return {
        events: {
          async *[Symbol.asyncIterator]() {
            throw Object.assign(new Error('Permission or auth rejected'), {
              code: 'NATIVE_PERMISSION_OR_AUTH',
              status: 403,
            });
          },
        },
        cancel() {},
      };
    }
    return successTurn({ text: 'Recovered after token refresh', mode: 3, thinking: 2 });
  };
  const retryRes = await rawHttpRequest({
    port,
    method: 'POST',
    reqPath: '/v1/chat/completions',
    headers: authHeader,
    body: {
      model: 'gemini-neon',
      messages: [{ role: 'user', content: 'Retry auth' }],
    },
  });
  assert.equal(retryRes.status, 200);
  assert.equal(retryRes.json.choices[0].message.content, 'Recovered after token refresh');
  const newCredCalls = authManager.credentialCalls.slice(callsBeforeRetry);
  assert.deepEqual(newCredCalls.map((c) => c.forceRefresh), [false, true]);
  assert.equal(openTurn.calls.at(-1).token, 'sentinel-access-token-001-refreshed');

  // 7. POST /v1/responses returns valid OpenAI Responses payload
  turnBehavior = () => successTurn({ text: 'Responses API reply', mode: 3, thinking: 2 });
  const responsesRes = await rawHttpRequest({
    port,
    method: 'POST',
    reqPath: '/v1/responses',
    headers: authHeader,
    body: {
      model: 'gemini-neon',
      input: 'Ping responses endpoint',
    },
  });
  assert.equal(responsesRes.status, 200);
  assert.equal(responsesRes.json.object, 'response');
  assert.equal(responsesRes.json.status, 'completed');
  assert.equal(responsesRes.json.model, 'gemini-neon');
  const msgItem = responsesRes.json.output.find((item) => item.type === 'message');
  assert.equal(msgItem.content[0].text, 'Responses API reply');

  // 8. Multi-turn POST /v1/chat/completions hits ContinuationCache on Turn 2
  const callsBeforeMulti = openTurn.calls.length;
  turnBehavior = (_options, callIndex) =>
    successTurn({
      text: callIndex === callsBeforeMulti + 1 ? 'First turn answer' : 'Second turn answer',
      mode: 3,
      thinking: 2,
      attribution: 'Used 4 Neon High model',
      conversationId: 'conv-cache-1',
      includeContinuation: true,
    });

  const turn1Res = await rawHttpRequest({
    port,
    method: 'POST',
    reqPath: '/v1/chat/completions',
    headers: authHeader,
    body: {
      model: 'gemini-neon',
      messages: [{ role: 'user', content: 'Remember the code word: MANGO' }],
    },
  });
  assert.equal(turn1Res.status, 200);
  assert.equal(turn1Res.json.choices[0].message.content, 'First turn answer');
  assert.equal(openTurn.calls[callsBeforeMulti].options.continuation, undefined);

  const turn2Res = await rawHttpRequest({
    port,
    method: 'POST',
    reqPath: '/v1/chat/completions',
    headers: authHeader,
    body: {
      model: 'gemini-neon',
      messages: [
        { role: 'user', content: 'Remember the code word: MANGO' },
        { role: 'assistant', content: 'First turn answer' },
        { role: 'user', content: 'What was the code word?' },
      ],
    },
  });
  assert.equal(turn2Res.status, 200);
  assert.equal(turn2Res.json.choices[0].message.content, 'Second turn answer');
  const turn2Options = openTurn.calls[callsBeforeMulti + 1].options;
  assert.equal(Buffer.isBuffer(turn2Options.continuation), true, 'Turn 2 must send continuation cursor buffer');
  assert.match(turn2Options.messages[0].content, /What was the code word\?/);
  assert.equal(turn2Options.messages[0].content.includes('MANGO'), false, 'Turn 2 delta must omit already-cached prefix');
});

test('CLI proxy, proxy status, and antigravity-routing enable --direct', async (t) => {
  const tmpDir = makeTempDir(t, 'mcp-bridge-cli-');
  const bridgeConfigPath = path.join(tmpDir, 'direct-bridge.json');
  const agyConfigPath = path.join(tmpDir, 'agy-config.json');
  const agyStatePath = path.join(tmpDir, 'agy-state.json');
  const adminSettingsPath = path.join(tmpDir, 'no-admin.json');
  fs.writeFileSync(agyConfigPath, JSON.stringify({ plugins: { enabled: ['agy-gemini-app'] } }, null, 2), 'utf8');

  const routingMgr = createAntigravityRoutingManager({
    configPath: agyConfigPath,
    statePath: agyStatePath,
    adminSettingsPath,
    env: {},
  });

  const runCli = async (argv, extraOpts = {}) => {
    let out = '';
    let err = '';
    const code = await runMcpCli(argv, {
      env: {},
      stdout: { write: (s) => { out += s; } },
      stderr: { write: (s) => { err += s; } },
      directBridgeConfigPath: bridgeConfigPath,
      antigravityRoutingManager: routingMgr,
      ...extraOpts,
    });
    return { code, out, err };
  };

  // 1. proxy status -> exit 1 when not configured
  const unconfiguredStatus = await runCli(['proxy', 'status']);
  assert.equal(unconfiguredStatus.code, 1);
  assert.deepEqual(JSON.parse(unconfiguredStatus.out), {
    running: false,
    configured: false,
    port: DEFAULT_DIRECT_BRIDGE_PORT,
  });

  // 2. antigravity-routing enable --direct fails closed (exit 1) when bridge not running
  const enableWhenStopped = await runCli(['antigravity-routing', 'enable', '--direct']);
  assert.equal(enableWhenStopped.code, 1);
  assert.match(enableWhenStopped.err, /not running/i);

  // 3. proxy --port 0 is rejected by CLI port validation (1024..65535), while proxy with ephemeral port 0 bridge wrapper starts & aborts cleanly with exit 0
  const invalidZeroPort = await runCli(['proxy', '--port', '0']);
  assert.equal(invalidZeroPort.code, 2);

  const authManager = makeMockAuthManager({ signedIn: true, tier: 'pro' });
  const ac = new AbortController();
  let cliOut = '';
  let cliErr = '';
  let resolvedPort = null;
  let markListening;
  const listeningReady = new Promise((r) => { markListening = r; });

  const proxyRunPromise = runMcpCli(['proxy', '--port', '49788'], {
    env: {},
    signal: ac.signal,
    directBridgeConfigPath: bridgeConfigPath,
    authManager,
    stdout: {
      write: (s) => {
        cliOut += s;
        const mListening = /listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(cliOut);
        if (mListening) {
          resolvedPort = Number(mListening[1]);
          markListening();
        }
      },
    },
    stderr: { write: (s) => { cliErr += s; } },
    createBridge: (opts) =>
      createDirectOpenAiBridge({
        ...opts,
        config: { ...opts.config, port: 0 },
        openTurn: makeMockOpenTurn(() => successTurn()),
      }),
  });

  await listeningReady;
  assert.ok(Number.isInteger(resolvedPort) && resolvedPort > 0);
  assert.equal(cliErr, '');

  // Verify --port 49788 was persisted to bridgeConfigPath and point a probe helper at resolvedPort
  const savedBridgeCfg = readDirectBridgeConfig(bridgeConfigPath);
  assert.equal(savedBridgeCfg.port, 49788);

  const probeOnActualPort = (cfg) =>
    probeDirectBridge({ ...cfg, port: resolvedPort });

  // 4. proxy status -> exit 0 with sanitized JSON (zero apiKey/bridgeId) when running
  const runningStatus = await runCli(['proxy', 'status'], { probeBridge: probeOnActualPort });
  assert.equal(runningStatus.code, 0);
  const parsedStatus = JSON.parse(runningStatus.out);
  assert.equal(parsedStatus.running, true);
  assert.equal(parsedStatus.configured, true);
  assert.equal(parsedStatus.signedIn, true);
  assert.deepEqual(parsedStatus.routableModels, [
    'gemini-neon',
    'gemini-carbon',
    'gemini-helium',
    'gemini-auto',
  ]);
  assert.equal(runningStatus.out.includes(savedBridgeCfg.apiKey), false);
  assert.equal(runningStatus.out.includes(savedBridgeCfg.bridgeId), false);

  // 5. antigravity-routing enable --direct succeeds (exit 0) and writes config.json
  const enabledRes = await runCli(['antigravity-routing', 'enable', '--direct'], {
    probeBridge: probeOnActualPort,
  });
  assert.equal(enabledRes.code, 0);
  assert.match(enabledRes.out, /Local Direct Bridge/);

  const writtenAgyCfg = JSON.parse(fs.readFileSync(agyConfigPath, 'utf8'));
  assert.equal(writtenAgyCfg.gateway.enabled, true);
  assert.equal(writtenAgyCfg.gateway.url, `http://127.0.0.1:${resolvedPort}`);
  assert.equal(writtenAgyCfg.gateway.apiKey, savedBridgeCfg.apiKey);
  assert.equal(writtenAgyCfg.gateway.wireProtocol, 'openai');
  assert.deepEqual(
    writtenAgyCfg.models.list.map((entry) => entry.modelId),
    ['gemini-neon', 'gemini-carbon', 'gemini-helium', 'gemini-auto'],
  );

  // Abort signal stops proxy cleanly with exit 0
  ac.abort();
  const proxyExit = await proxyRunPromise;
  assert.equal(proxyExit, 0);

  // After abort, bridge is no longer reachable and `proxy status` returns exit 1 (configured: true, running: false)
  const probeAfterStop = await probeDirectBridge({
    port: resolvedPort,
    apiKey: savedBridgeCfg.apiKey,
    bridgeId: savedBridgeCfg.bridgeId,
  });
  assert.equal(probeAfterStop.running, false);

  const stoppedStatus = await runCli(['proxy', 'status'], { probeBridge: probeOnActualPort });
  assert.equal(stoppedStatus.code, 1);
  const stoppedJson = JSON.parse(stoppedStatus.out);
  assert.equal(stoppedJson.running, false);
  assert.equal(stoppedJson.configured, true);
  assert.equal(stoppedStatus.out.includes(savedBridgeCfg.apiKey), false);
  assert.equal(stoppedStatus.out.includes(savedBridgeCfg.bridgeId), false);
});

test('MCP App tool handlers (tools-antigravity.js) and UI HTML (account-app.js) in Direct Mode', async (t) => {
  const tmpDir = makeTempDir(t, 'mcp-bridge-ui-');
  const bridgeConfigPath = path.join(tmpDir, 'direct-bridge.json');
  const agyConfigPath = path.join(tmpDir, 'config.json');
  const agyStatePath = path.join(tmpDir, 'routing-state.json');
  const adminSettingsPath = path.join(tmpDir, 'no-admin.json');
  const initialAgyConfig = { plugins: { enabled: ['agy-gemini-app'] }, userSettings: { theme: 'dark' } };
  fs.writeFileSync(agyConfigPath, JSON.stringify(initialAgyConfig, null, 2), 'utf8');

  const settingsStore = createMcpFeatureSettingsStore({
    settingsPath: path.join(tmpDir, 'settings.json'),
    profile: 'antigravity',
  });
  settingsStore.setConnectionMode(CONNECTION_MODE_DIRECT);

  const routingMgr = createAntigravityRoutingManager({
    configPath: agyConfigPath,
    statePath: agyStatePath,
    adminSettingsPath,
    env: {},
  });

  const authManager = makeMockAuthManager({ signedIn: true, tier: 'pro' });
  const cfg = ensureDirectBridgeConfig(bridgeConfigPath);

  const handlers = createMcpToolHandlers({
    authManager,
    featureSettings: settingsStore,
    antigravityRoutingManager: routingMgr,
    directBridgeConfigPath: bridgeConfigPath,
    env: {},
  });
  t.after(() => handlers.dispose());

  const appCtx = { clientSupportsMcpApps: true };

  // 1. Bridge stopped -> enable_antigravity_routing fails closed with DIRECT_BRIDGE_NOT_RUNNING
  const stoppedEnable = await handlers.callTool(
    'gemini_account_ui_action',
    { action: 'enable_antigravity_routing', confirmed: true },
    appCtx,
  );
  assert.equal(stoppedEnable.isError, true);
  assert.match(stoppedEnable.content[0].text, /DIRECT_BRIDGE_NOT_RUNNING/);

  // 2. Start real Direct Bridge on ephemeral port 0 and update direct-bridge.json port
  const bridge = createDirectOpenAiBridge({
    authManager,
    config: { ...cfg, port: 0 },
    openTurn: makeMockOpenTurn(() => successTurn()),
  });
  const startInfo = await bridge.start();
  t.after(() => bridge.stop());
  ensureDirectBridgeConfig(bridgeConfigPath, { port: startInfo.port });

  // 3. refresh_antigravity_routing returns directBridge.running === true, canEnable === true, zero apiKey/bridgeId
  const refreshed = await handlers.callTool(
    'gemini_account_ui_action',
    { action: 'refresh_antigravity_routing' },
    appCtx,
  );
  assert.equal(refreshed.isError, undefined);
  const agy = refreshed.structuredContent.antigravityRouting;
  assert.equal(agy.directBridge.running, true);
  assert.equal(agy.canEnable, true);
  assert.equal(JSON.stringify(refreshed).includes(cfg.apiKey), false);
  assert.equal(JSON.stringify(refreshed).includes(cfg.bridgeId), false);

  // 4. enable_antigravity_routing with confirmed: true writes config.json pointing at local Direct Bridge
  const enabled = await handlers.callTool(
    'gemini_account_ui_action',
    { action: 'enable_antigravity_routing', confirmed: true },
    appCtx,
  );
  assert.equal(enabled.isError, undefined);
  assert.equal(enabled.structuredContent.antigravityRouting.enabled, true);
  assert.equal(enabled.structuredContent.antigravityRouting.directBridgeTargetActive, true);
  assert.equal(JSON.stringify(enabled).includes(cfg.apiKey), false);
  assert.equal(JSON.stringify(enabled).includes(cfg.bridgeId), false);

  const writtenCfg = JSON.parse(fs.readFileSync(agyConfigPath, 'utf8'));
  assert.equal(writtenCfg.gateway.enabled, true);
  assert.equal(writtenCfg.gateway.url, `http://127.0.0.1:${startInfo.port}`);
  assert.equal(writtenCfg.gateway.apiKey, cfg.apiKey);
  assert.equal(writtenCfg.gateway.wireProtocol, 'openai');

  // 5. disable_antigravity_routing restores config.json cleanly
  const disabled = await handlers.callTool(
    'gemini_account_ui_action',
    { action: 'disable_antigravity_routing', force: false },
    appCtx,
  );
  assert.equal(disabled.isError, undefined);
  assert.equal(disabled.structuredContent.antigravityRouting.enabled, false);
  assert.deepEqual(JSON.parse(fs.readFileSync(agyConfigPath, 'utf8')), initialAgyConfig);

  // 6. Rendered HTML includes Direct Bridge controls & zero child_process
  const html = renderAccountAppHtml();
  assert.equal(html.includes('agy-bridge-copy-btn'), true);
  assert.equal(html.includes('agy-bridge-check-btn'), true);
  assert.equal(html.includes('npx -y mcp-gemini-app proxy'), true);
  assert.equal(html.includes('child_process'), false);
});

async function allocateEphemeralPort() {
  const srv = http.createServer();
  await new Promise((resolve, reject) => {
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', resolve);
  });
  const { port } = srv.address();
  await new Promise((resolve) => srv.close(resolve));
  return port;
}

async function waitForCondition(fn, { timeoutMs = 1500, intervalMs = 25 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return Boolean(await fn());
}

test('createDirectBridgeSupervisor: leader -> follower -> seamless takeover and port conflict fail-closed', async (t) => {
  const tmpDir = makeTempDir(t, 'mcp-bridge-sup-');
  const configPath = path.join(tmpDir, 'direct-bridge.json');
  const agyConfigPath = path.join(tmpDir, 'config.json');
  const agyStatePath = path.join(tmpDir, 'routing-state.json');
  const adminSettingsPath = path.join(tmpDir, 'no-admin.json');
  fs.writeFileSync(agyConfigPath, JSON.stringify({ plugins: { enabled: ['agy-gemini-app'] } }, null, 2), 'utf8');

  const routingManager = createAntigravityRoutingManager({
    configPath: agyConfigPath,
    statePath: agyStatePath,
    adminSettingsPath,
    env: {},
  });
  const authManager = makeMockAuthManager({ signedIn: true, tier: 'pro' });
  const offlineCreateBridge = (opts) =>
    createDirectOpenAiBridge({
      ...opts,
      openTurn: makeMockOpenTurn(() => successTurn()),
    });

  // 1. Leader -> Follower -> Seamless Takeover
  const freePort = await allocateEphemeralPort();
  const preCfg = ensureDirectBridgeConfig(configPath, { port: freePort });

  const sup1 = createDirectBridgeSupervisor({
    authManager,
    routingManager,
    configPath,
    followerPollMs: 60,
    createBridge: offlineCreateBridge,
  });
  t.after(() => sup1.dispose());

  const start1 = await sup1.ensureStarted({ persistAutoStart: true });
  assert.equal(start1.mode, 'leader');
  const state1 = sup1.getState();
  assert.equal(state1.mode, 'leader');
  assert.equal(state1.running, true);
  assert.equal(state1.port, freePort);
  assert.equal(readDirectBridgeConfig(configPath).autoStartInMcp, true);
  const state1Json = JSON.stringify(state1);
  assert.equal(state1Json.includes(preCfg.apiKey), false);
  assert.equal(state1Json.includes(preCfg.bridgeId), false);

  // Enable Antigravity routing so follower watcher stays active while monitoring leader
  routingManager.enable({
    url: `http://127.0.0.1:${freePort}`,
    apiKey: preCfg.apiKey,
    routableModels: ['gemini-auto'],
  });

  const sup2 = createDirectBridgeSupervisor({
    authManager,
    routingManager,
    configPath,
    followerPollMs: 60,
    createBridge: offlineCreateBridge,
  });
  t.after(() => sup2.dispose());

  const start2 = await sup2.ensureStarted({ persistAutoStart: false });
  assert.equal(start2.mode, 'follower');
  assert.equal(sup2.getState().mode, 'follower');
  assert.equal(sup2.getState().running, true);

  // Simulate Window 1 closing while keeping autoStartInMcp: true
  await sup1.dispose();
  assert.equal(sup1.getState().mode, 'stopped');
  assert.equal(readDirectBridgeConfig(configPath).autoStartInMcp, true);

  const promoted = await waitForCondition(() => sup2.getState().mode === 'leader', {
    timeoutMs: 1500,
    intervalMs: 25,
  });
  assert.equal(promoted, true, 'follower supervisor should take over as leader after previous leader disposes');
  assert.equal(sup2.getState().mode, 'leader');
  assert.equal(sup2.getState().running, true);

  const probeAfterTakeover = await probeDirectBridge(readDirectBridgeConfig(configPath));
  assert.equal(probeAfterTakeover.running, true);
  await sup2.dispose();

  // 2. Port Conflict Fail-Closed
  const dummyServer = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, service: 'unrelated-process' }));
  });
  await new Promise((resolve) => dummyServer.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => dummyServer.close(resolve)));
  const dummyPort = dummyServer.address().port;

  const conflictConfigPath = path.join(tmpDir, 'conflict-bridge.json');
  ensureDirectBridgeConfig(conflictConfigPath, { port: dummyPort });

  const supConflict = createDirectBridgeSupervisor({
    authManager,
    routingManager,
    configPath: conflictConfigPath,
    followerPollMs: 60,
    createBridge: offlineCreateBridge,
  });
  t.after(() => supConflict.dispose());

  await assert.rejects(() => supConflict.ensureStarted(), { code: 'DIRECT_BRIDGE_PORT_CONFLICT' });
  assert.equal(supConflict.getState().mode, 'conflict');
  assert.equal(supConflict.getState().running, false);
});

test('One-click Direct Mode enable, auto-start on next boot, disable & stop, and offline CLI disable', async (t) => {
  const tmpDir = makeTempDir(t, 'mcp-bridge-oneclick-');
  const bridgeConfigPath = path.join(tmpDir, 'direct-bridge.json');
  const agyConfigPath = path.join(tmpDir, 'config.json');
  const agyStatePath = path.join(tmpDir, 'routing-state.json');
  const adminSettingsPath = path.join(tmpDir, 'no-admin.json');
  const initialAgyConfig = { plugins: { enabled: ['agy-gemini-app'] }, userSettings: { theme: 'dark' } };
  fs.writeFileSync(agyConfigPath, JSON.stringify(initialAgyConfig, null, 2), 'utf8');

  const settingsStore = createMcpFeatureSettingsStore({
    settingsPath: path.join(tmpDir, 'settings.json'),
    profile: 'antigravity',
  });
  settingsStore.setConnectionMode(CONNECTION_MODE_DIRECT);

  const routingManager = createAntigravityRoutingManager({
    configPath: agyConfigPath,
    statePath: agyStatePath,
    adminSettingsPath,
    env: {},
  });
  const authManager = makeMockAuthManager({ signedIn: true, tier: 'pro' });
  const freePort = await allocateEphemeralPort();
  const preCfg = ensureDirectBridgeConfig(bridgeConfigPath, { port: freePort });

  const offlineCreateBridge = (opts) =>
    createDirectOpenAiBridge({
      ...opts,
      openTurn: makeMockOpenTurn(() => successTurn()),
    });

  const supA = createDirectBridgeSupervisor({
    authManager,
    routingManager,
    configPath: bridgeConfigPath,
    createBridge: offlineCreateBridge,
  });

  const handlers = createMcpToolHandlers({
    authManager,
    featureSettings: settingsStore,
    antigravityRoutingManager: routingManager,
    directBridgeConfigPath: bridgeConfigPath,
    directBridgeSupervisor: supA,
    env: {},
  });
  t.after(() => handlers.dispose());

  const appCtx = { clientSupportsMcpApps: true };

  // 1. poll before bridge is running -> canEnable === true and inProcessSupported === true
  const pollRes = await handlers.callTool('gemini_account_ui_action', { action: 'poll' }, appCtx);
  assert.equal(pollRes.isError, undefined);
  assert.equal(pollRes.structuredContent.antigravityRouting.canEnable, true);
  assert.equal(pollRes.structuredContent.antigravityRouting.directBridge.inProcessSupported, true);
  assert.equal(pollRes.structuredContent.antigravityRouting.directBridge.running, false);

  // 2. enable_antigravity_routing starts bridge automatically, persists autoStartInMcp, writes config.json, leaks zero secrets
  const enableRes = await handlers.callTool(
    'gemini_account_ui_action',
    { action: 'enable_antigravity_routing', confirmed: true },
    appCtx,
  );
  assert.equal(enableRes.isError, undefined);
  assert.equal(enableRes.structuredContent.antigravityRouting.enabled, true);
  assert.equal(enableRes.structuredContent.antigravityRouting.directBridgeTargetActive, true);
  assert.equal(supA.getState().mode, 'leader');
  assert.equal(readDirectBridgeConfig(bridgeConfigPath).autoStartInMcp, true);

  const writtenAgyCfg = JSON.parse(fs.readFileSync(agyConfigPath, 'utf8'));
  assert.equal(writtenAgyCfg.gateway.enabled, true);
  assert.equal(writtenAgyCfg.gateway.url, `http://127.0.0.1:${freePort}`);
  assert.equal(writtenAgyCfg.gateway.apiKey, preCfg.apiKey);

  const enableJson = JSON.stringify(enableRes);
  assert.equal(enableJson.includes(preCfg.apiKey), false);
  assert.equal(enableJson.includes(preCfg.bridgeId), false);

  // 3. Dispose supA (Antigravity closing) and create fresh supBoot -> autoStartIfEnabled starts leader
  await supA.dispose();
  assert.equal(supA.getState().mode, 'stopped');

  const supBoot = createDirectBridgeSupervisor({
    authManager,
    routingManager,
    configPath: bridgeConfigPath,
    createBridge: offlineCreateBridge,
  });
  const handlersBoot = createMcpToolHandlers({
    authManager,
    featureSettings: settingsStore,
    antigravityRoutingManager: routingManager,
    directBridgeConfigPath: bridgeConfigPath,
    directBridgeSupervisor: supBoot,
    env: {},
  });
  t.after(() => handlersBoot.dispose());

  const bootRes = await supBoot.autoStartIfEnabled();
  assert.equal(bootRes.started, true);
  assert.equal(bootRes.mode, 'leader');
  assert.equal(supBoot.getState().mode, 'leader');
  assert.equal(supBoot.getState().running, true);

  // 4. disable_antigravity_routing via handlers restores config.json, sets autoStartInMcp: false, stops bridge
  const disableRes = await handlersBoot.callTool(
    'gemini_account_ui_action',
    { action: 'disable_antigravity_routing', force: false },
    appCtx,
  );
  assert.equal(disableRes.isError, undefined);
  assert.equal(disableRes.structuredContent.antigravityRouting.enabled, false);
  assert.deepEqual(JSON.parse(fs.readFileSync(agyConfigPath, 'utf8')), initialAgyConfig);
  assert.equal(readDirectBridgeConfig(bridgeConfigPath).autoStartInMcp, false);
  assert.equal(supBoot.getState().mode, 'stopped');
  assert.equal(supBoot.getState().running, false);

  const afterDisableBoot = await supBoot.autoStartIfEnabled();
  assert.equal(afterDisableBoot.started, false);

  // 5. Re-enable via handlers, then run offline CLI `antigravity-routing disable`
  const reEnableRes = await handlersBoot.callTool(
    'gemini_account_ui_action',
    { action: 'enable_antigravity_routing', confirmed: true },
    appCtx,
  );
  assert.equal(reEnableRes.isError, undefined);
  assert.equal(readDirectBridgeConfig(bridgeConfigPath).autoStartInMcp, true);
  assert.equal(supBoot.getState().mode, 'leader');

  let cliOut = '';
  let cliErr = '';
  const cliExit = await runMcpCli(['antigravity-routing', 'disable'], {
    env: {},
    stdout: { write: (s) => { cliOut += s; } },
    stderr: { write: (s) => { cliErr += s; } },
    directBridgeConfigPath: bridgeConfigPath,
    antigravityRoutingManager: routingManager,
  });
  assert.equal(cliExit, 0);
  assert.equal(cliErr, '');
  assert.match(cliOut, /disabled and config restored/i);
  assert.deepEqual(JSON.parse(fs.readFileSync(agyConfigPath, 'utf8')), initialAgyConfig);
  assert.equal(readDirectBridgeConfig(bridgeConfigPath).autoStartInMcp, false);

  await supBoot.dispose();
});
