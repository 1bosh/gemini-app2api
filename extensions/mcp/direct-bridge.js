import http from 'node:http';
import crypto from 'node:crypto';
import {
  CANONICAL_BUILT,
  CANONICAL_IMAGE_COUNT,
  CANONICAL_PROMPT_CHARS,
  FREE_TIER_MODELS,
  MODEL_SPECS,
  NATIVE_MODELS,
  freeTierEffectiveModel,
  ignoresThinkingInput,
  normalizeChatRequest,
  normalizeResponsesRequest,
} from '../../src/openai-contract.mjs';
import { RESPONSE_TOOL_IDENTITIES } from '../../src/responses-tool-namespaces.mjs';
import { NativeDirectProvider } from '../../src/native-provider.mjs';
import { openDirectTurn as defaultOpenDirectTurn } from '../../src/gateway/native-transport.mjs';
import { runNativeToolTurn } from '../../src/gateway/native-search-diagnostic.mjs';
import { createImageBlobCache } from '../../src/gateway/image-upload.mjs';
import { deleteNativeConversation as defaultDeleteNativeConversation } from '../../src/gateway/native-conversation-cleanup.mjs';
import { createConversationAutoCleanup } from '../../src/gateway/conversation-auto-cleanup.mjs';
import { ContinuationCache } from '../../src/gateway/continuation-cache.mjs';
import {
  GATEWAY_PRE_OUTPUT_CONTINUATION_FALLBACK_CODES,
  createContinuationTurn,
  parseOptOutBooleanEnv,
} from '../../src/gateway/continuation-turn.mjs';
import { createResponseDelivery } from '../../src/gateway/response-delivery.mjs';
import { isModelExcludedForTier } from '../../src/gateway/subscription.mjs';
import { fault } from '../../src/gateway/oauth-client-defaults.mjs';
import { DIRECT_BRIDGE_SERVICE_ID } from './direct-bridge-config.js';

const KNOWN_TIERS = new Set(['plus', 'pro', 'ultra', 'ultra_neon']);
const AUTH_RETRY_CODES = new Set([
  'NATIVE_PERMISSION_OR_AUTH',
  'NATIVE_AUTH_REJECTED',
  'NATIVE_PERMISSION_REJECTED',
]);
const AUTH_STATUS_401_CODES = new Set([
  'AUTHENTICATION_REQUIRED',
  'MCP_AUTH_REQUIRED',
  'OAUTH_LOGGED_OUT',
  'ACCOUNT_LOGIN_REQUIRED',
  'OAUTH_REFRESH_FAILED',
  'OAUTH_ACCOUNT_CHANGED',
]);

export function resolveDirectBridgeModels(subscriptionTier) {
  if (subscriptionTier === 'free') return [...FREE_TIER_MODELS];
  if (KNOWN_TIERS.has(subscriptionTier)) {
    return NATIVE_MODELS.filter((m) => !isModelExcludedForTier(m, subscriptionTier));
  }
  return ['gemini-neon', 'gemini-helium', 'gemini-auto'];
}

function hasDuplicateHostHeader(rawHeaders) {
  if (!Array.isArray(rawHeaders)) return false;
  let count = 0;
  for (let i = 0; i < rawHeaders.length; i += 2) {
    if (typeof rawHeaders[i] === 'string' && rawHeaders[i].toLowerCase() === 'host') {
      if (++count > 1) return true;
    }
  }
  return false;
}

function isAllowedHost(req, port) {
  if (hasDuplicateHostHeader(req.rawHeaders)) return false;
  const raw = typeof req.headers.host === 'string' ? req.headers.host.trim().toLowerCase() : '';
  return raw === `127.0.0.1:${port}` || raw === `localhost:${port}` || raw === `[::1]:${port}`;
}

function hasValidBearerAuth(req, expectedApiKey) {
  const raw = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
  const match = /^Bearer\s+(\S+)$/i.exec(raw.trim());
  if (!match || !expectedApiKey) return false;
  const provided = Buffer.from(match[1], 'utf8');
  const expected = Buffer.from(expectedApiKey, 'utf8');
  return provided.length === expected.length && crypto.timingSafeEqual(provided, expected);
}

function sendJson(res, status, payload) {
  if (res.headersSent || res.destroyed || res.writableEnded) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function sendOpenAiError(res, status, code, message, type, param = null) {
  sendJson(res, status, { error: { message, type, param, code } });
}

function toOpenAiError(err) {
  const code = typeof err?.code === 'string' && /^[A-Z0-9_]{1,80}$/.test(err.code) ? err.code : 'INTERNAL_ERROR';
  const status = AUTH_STATUS_401_CODES.has(code)
    ? 401
    : Number.isInteger(err?.status) && err.status >= 400 && err.status <= 599
      ? err.status
      : 502;
  const type =
    status === 401
      ? 'authentication_error'
      : status === 403
        ? 'permission_error'
        : status === 429
          ? 'rate_limit_error'
          : status < 500
            ? 'invalid_request_error'
            : 'server_error';
  const param = typeof err?.param === 'string' ? err.param : null;
  const message =
    typeof err?.publicMessage === 'string' && err.publicMessage
      ? err.publicMessage
      : status < 500 && typeof err?.message === 'string' && err.message
        ? err.message
        : code;
  return { status, body: { error: { message, type, param, code } } };
}

async function readJsonBody(req, maxBodyBytes) {
  const contentLength = Number(req.headers['content-length']);
  if (Number.isFinite(contentLength) && contentLength > maxBodyBytes) {
    req.resume();
    throw Object.assign(new Error('Request body exceeds maximum size'), { code: 'PAYLOAD_TOO_LARGE', status: 413 });
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBodyBytes) {
      req.resume();
      throw Object.assign(new Error('Request body exceeds maximum size'), { code: 'PAYLOAD_TOO_LARGE', status: 413 });
    }
    chunks.push(chunk);
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw Object.assign(new Error('Invalid JSON request body'), { code: 'INVALID_JSON', status: 400 });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw Object.assign(new Error('Request body must be a JSON object'), { code: 'INVALID_JSON', status: 400 });
  }
  return parsed;
}

export function createDirectOpenAiBridge({
  authManager,
  config,
  env = process.env,
  version,
  maxConcurrent = 4,
  requestTimeoutMs = 180_000,
  maxBodyBytes = 32 * 1024 * 1024,
  allowRemoteImages = false,
  openTurn = defaultOpenDirectTurn,
  uploadImages,
  deleteConversation,
} = {}) {
  let actualPort = null;
  let closing = false;
  let activeTurns = 0;
  let lastAccountEpoch = null;

  const inflightControllers = new Set();
  const inFlightTasks = new Set();
  const activeTurnConvIds = new Set();
  const imageBlobCache = createImageBlobCache();

  const autoDeleteConversations = parseOptOutBooleanEnv(env?.GEMINI_AUTO_DELETE_CONVERSATIONS);
  const effectiveDeleteConversation =
    deleteConversation ??
    (openTurn === defaultOpenDirectTurn ? defaultDeleteNativeConversation : async () => ({ ok: true }));

  const getAutoCleanupAccessToken = async (accountId) => {
    try {
      const match = /^epoch:(\d+)$/.exec(String(accountId || ''));
      const expectedAccountEpoch = match ? Number(match[1]) : undefined;
      const c = await authManager.getValidCredential(
        expectedAccountEpoch !== undefined ? { expectedAccountEpoch } : {},
      );
      return typeof c?.access === 'string' && c.access ? c.access : null;
    } catch {
      return null;
    }
  };

  let continuationCache;
  const conversationAutoCleanup = createConversationAutoCleanup({
    enabled: autoDeleteConversations,
    deleteConversation: effectiveDeleteConversation,
    isActiveConvId: (accId, convId) =>
      continuationCache.hasActiveConversation(accId, convId) || activeTurnConvIds.has(`${accId}:${convId}`),
  });
  continuationCache = new ContinuationCache({
    idleTtlMs: 60 * 60 * 1000,
    maxAgeMs: 3 * 60 * 60 * 1000,
    onRetire: ({ accountId, conversationId }) => {
      if (accountId && conversationId) conversationAutoCleanup.enqueue(accountId, conversationId);
    },
  });

  const accountIdForCred = (cred) =>
    Number.isSafeInteger(cred?.accountEpoch) ? `epoch:${cred.accountEpoch}` : 'default';

  const triggerAutoCleanupSweep = () => {
    if (!autoDeleteConversations || closing) return;
    try {
      void conversationAutoCleanup.triggerSweep({ getAccessToken: getAutoCleanupAccessToken }).catch(() => {});
    } catch {}
  };

  async function handleTurn(req, res, route) {
    if (activeTurns >= maxConcurrent) {
      return sendOpenAiError(res, 429, 'GATEWAY_BUSY', 'Bridge is busy; too many concurrent turns', 'rate_limit_error');
    }
    activeTurns++;
    let resolveInFlight;
    const inFlightPromise = new Promise((r) => { resolveInFlight = r; });
    inFlightTasks.add(inFlightPromise);

    const controller = new AbortController();
    inflightControllers.add(controller);
    const timeoutTimer = setTimeout(() => controller.abort(fault('NATIVE_TURN_TIMEOUT', 504)), requestTimeoutMs + 1000);
    timeoutTimer.unref?.();

    const disconnect = () => {
      if (!res.writableEnded) controller.abort(fault('REQUEST_CANCELLED', 499));
    };
    req.once('aborted', disconnect);
    res.once('close', disconnect);
    if (req.aborted || res.destroyed) disconnect();

    let delivery = null;
    let continuationTurn = null;
    const observedTurnConversations = [];

    try {
      const body = await readJsonBody(req, maxBodyBytes);
      const canonical =
        route === 'responses'
          ? normalizeResponsesRequest(body, { includePrompts: false }).body
          : normalizeChatRequest(body);

      if (
        !allowRemoteImages &&
        canonical.messages.some(
          (msg) =>
            Array.isArray(msg.content) &&
            msg.content.some((part) => part.type === 'image_url' && /^https?:/i.test(part.image_url?.url ?? '')),
        )
      ) {
        throw Object.assign(new Error('Remote image URLs are disabled on local bridge'), {
          code: 'REMOTE_IMAGES_DISABLED',
          status: 403,
        });
      }
      if (canonical.native_youtube) {
        throw Object.assign(new Error('Native YouTube is disabled on local bridge'), {
          code: 'NATIVE_YOUTUBE_DISABLED',
          status: 403,
        });
      }

      let cred = await authManager.getValidCredential({ signal: controller.signal });
      if (Number.isSafeInteger(cred.accountEpoch)) {
        if (lastAccountEpoch !== null && lastAccountEpoch !== cred.accountEpoch) {
          continuationCache.evictByAccount(`epoch:${lastAccountEpoch}`);
        }
        lastAccountEpoch = cred.accountEpoch;
      }

      const confirmedTier = cred.subscriptionRpc === 'GetUserStatus' ? cred.subscriptionTier : 'unknown';
      const effectiveModel =
        !canonical.native_search && !canonical.native_youtube && confirmedTier === 'free'
          ? freeTierEffectiveModel(canonical.model)
          : canonical.model;
      if (effectiveModel !== canonical.model) canonical.model = effectiveModel;
      if (ignoresThinkingInput(canonical.model, { nativeTool: Boolean(canonical.native_search || canonical.native_youtube) })) {
        canonical.thinking_level = null;
        delete canonical.reasoning_effort;
        if (canonical.reasoning) {
          const { effort: _e, ...restR } = canonical.reasoning;
          if (Object.keys(restR).length) canonical.reasoning = restR;
          else delete canonical.reasoning;
        }
      }

      const accountId = accountIdForCred(cred);
      const outputStreaming = body.stream === true;
      const partition =
        (typeof req.headers['x-session-id'] === 'string' && req.headers['x-session-id']) ||
        (typeof canonical.prompt_cache_key === 'string' && canonical.prompt_cache_key) ||
        '';

      delivery = createResponseDelivery(res, {
        route,
        stream: outputStreaming,
        model: canonical.model,
        thinkingLevel: canonical.thinking_level,
        reasoningEffort: canonical.reasoning_effort ?? canonical.reasoning?.effort,
        ignoredTokenParameters: ['max_tokens', 'max_completion_tokens'].filter((k) => canonical[k] !== undefined),
        includeUsage: body.stream_options?.include_usage === true,
        parallelToolCalls: canonical.parallel_tool_calls ?? true,
        responseToolIdentities: canonical[RESPONSE_TOOL_IDENTITIES],
        promptChars: canonical[CANONICAL_PROMPT_CHARS] ?? 0,
        imageCount: canonical[CANONICAL_IMAGE_COUNT] ?? 0,
        deferEmptyStart: !canonical.native_search && !canonical.native_youtube,
        signal: controller.signal,
        writeTimeoutMs: Math.min(requestTimeoutMs, 30_000),
        keepaliveHeadersDelayMs: route === 'chat' ? 45_000 : 0,
      });

      continuationTurn = createContinuationTurn({
        cache: continuationCache,
        enabled: true,
        canonical,
        owner: config.bridgeId || 'direct-bridge',
        partition,
        availableAccountIds: new Set([accountId]),
        signal: controller.signal,
        fallbackCodes: GATEWAY_PRE_OUTPUT_CONTINUATION_FALLBACK_CODES,
        delivery: {
          isReplayBlocked: (err) => delivery.attemptDisposition(err).replayBlocked,
          discard: () => delivery.discard(),
          setCachedPromptChars: (chars) => delivery.setCachedPromptChars(chars),
        },
      });

      const runAttemptWithAccess = async (accessToken) => {
        const provider = new NativeDirectProvider(
          { getValidAccessToken: async () => accessToken },
          {
            openTurn,
            ...(uploadImages ? { uploadImages } : {}),
            ...(deleteConversation ? { deleteConversation } : {}),
            nativeToolRunner: runNativeToolTurn,
            blobCache: imageBlobCache,
            timeoutMs: requestTimeoutMs,
          },
        );
        return await continuationTurn.runAttempt({
          accountId,
          dispatch: async (wireOptions) => {
            const expectedConvId = wireOptions.continuation?.expectedConvId;
            const inFlightConvKey = expectedConvId ? `${accountId}:${expectedConvId}` : null;
            if (inFlightConvKey) activeTurnConvIds.add(inFlightConvKey);
            try {
              const turnResult = await provider.runTurn(accountId, canonical, (ev) => delivery.accept(ev), {
                timeoutMs: requestTimeoutMs,
                preNormalized: true,
                incrementalOutput: true,
                deferToolCalls: true,
                outputMode: outputStreaming ? 'stream' : 'buffered',
                getOutputCommitState: delivery.outputCommitState,
                signal: controller.signal,
                ...(wireOptions.wireMessages ? { wireMessages: wireOptions.wireMessages } : {}),
                ...(wireOptions.continuation ? { continuation: wireOptions.continuation } : {}),
                captureContinuation: wireOptions.captureContinuation,
              });
              if (turnResult?.conversationId) {
                observedTurnConversations.push({ accountId, conversationId: turnResult.conversationId });
              }
              return turnResult;
            } catch (turnErr) {
              if (turnErr?.conversationId) {
                observedTurnConversations.push({ accountId, conversationId: turnErr.conversationId });
              }
              throw turnErr;
            } finally {
              if (inFlightConvKey) activeTurnConvIds.delete(inFlightConvKey);
            }
          },
        });
      };

      let result;
      try {
        result = await runAttemptWithAccess(cred.access);
      } catch (err) {
        const committed = delivery.attemptDisposition(err).replayBlocked;
        if (!committed && AUTH_RETRY_CODES.has(err?.code) && !controller.signal.aborted) {
          delivery.discard();
          cred = await authManager.getValidCredential({
            forceRefresh: true,
            signal: controller.signal,
            ...(cred.accountEpoch !== undefined ? { expectedAccountEpoch: cred.accountEpoch } : {}),
          });
          result = await runAttemptWithAccess(cred.access);
        } else {
          throw err;
        }
      }

      if (controller.signal.aborted) throw fault('REQUEST_CANCELLED', 499);
      await delivery.complete(result);
      continuationTurn.commit(result, { incomplete: false });
    } catch (err) {
      if (delivery) {
        try {
          if (await delivery.interrupt(err)) return;
        } catch (interruptErr) {
          err = interruptErr;
        }
      }
      const mapped = toOpenAiError(err);
      sendJson(res, mapped.status, mapped.body);
    } finally {
      activeTurns--;
      continuationTurn?.dispose();
      for (const item of observedTurnConversations) {
        if (
          item.accountId &&
          item.conversationId &&
          !continuationCache.hasActiveConversation(item.accountId, item.conversationId) &&
          !activeTurnConvIds.has(`${item.accountId}:${item.conversationId}`)
        ) {
          conversationAutoCleanup.enqueue(item.accountId, item.conversationId);
        }
      }
      triggerAutoCleanupSweep();
      clearTimeout(timeoutTimer);
      req.off('aborted', disconnect);
      res.off('close', disconnect);
      delivery?.close();
      inflightControllers.delete(controller);
      inFlightTasks.delete(inFlightPromise);
      resolveInFlight();
    }
  }

  const server = http.createServer((req, res) => {
    if (Object.hasOwn(req.headers, 'origin')) {
      return sendOpenAiError(
        res,
        403,
        'ORIGIN_NOT_ALLOWED',
        'Browser origins are not allowed on local bridge',
        'permission_error',
      );
    }
    const expectedPort = actualPort ?? config.port;
    if (!isAllowedHost(req, expectedPort)) {
      return sendOpenAiError(res, 403, 'INVALID_HOST', 'Invalid Host header', 'permission_error');
    }
    if (!hasValidBearerAuth(req, config.apiKey)) {
      return sendOpenAiError(res, 401, 'AUTHENTICATION_REQUIRED', 'Authentication required', 'authentication_error');
    }

    let pathname = '/';
    try {
      pathname = new URL(req.url || '/', `http://127.0.0.1:${expectedPort}`).pathname;
    } catch {
      return sendOpenAiError(res, 400, 'INVALID_REQUEST', 'Invalid request URL', 'invalid_request_error');
    }

    if (pathname === '/health' && req.method === 'GET') {
      const st = authManager.status();
      const confirmedTier = st.subscriptionRpc === 'GetUserStatus' ? st.subscriptionTier || 'unknown' : 'unknown';
      const routableModels = resolveDirectBridgeModels(confirmedTier);
      return sendJson(res, 200, {
        ok: true,
        service: DIRECT_BRIDGE_SERVICE_ID,
        version: version || null,
        bridgeId: config.bridgeId,
        signedIn: Boolean(st.signedIn),
        subscriptionTier: confirmedTier,
        routableModels,
      });
    }

    if (pathname === '/v1/models' && req.method === 'GET') {
      const st = authManager.status();
      const confirmedTier = st.subscriptionRpc === 'GetUserStatus' ? st.subscriptionTier || 'unknown' : 'unknown';
      const routableModels = resolveDirectBridgeModels(confirmedTier);
      return sendJson(res, 200, {
        object: 'list',
        data: routableModels.map((id) => ({
          id,
          object: 'model',
          created: 0,
          owned_by: 'gemini-app2api',
          ...(MODEL_SPECS[id]?.advertiseContextWindow ? { context_window: MODEL_SPECS[id].contextWindow } : {}),
        })),
      });
    }

    if (pathname === '/v1/chat/completions' && req.method === 'POST') {
      void handleTurn(req, res, 'chat');
      return;
    }

    if (pathname === '/v1/responses' && req.method === 'POST') {
      void handleTurn(req, res, 'responses');
      return;
    }

    return sendOpenAiError(res, 404, 'NOT_FOUND', 'Not found', 'invalid_request_error');
  });

  function getInfo() {
    const port = actualPort ?? config.port;
    return {
      running: Boolean(server.listening && !closing && actualPort !== null),
      url: `http://127.0.0.1:${port}`,
      port,
      bridgeId: config.bridgeId,
    };
  }

  async function start() {
    if (server.listening && actualPort !== null) return getInfo();
    closing = false;
    await new Promise((resolve, reject) => {
      const onError = (err) => {
        server.off('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.off('error', onError);
        const addr = server.address();
        actualPort = typeof addr === 'object' && addr ? addr.port : config.port;
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen({ host: '127.0.0.1', port: config.port });
    });
    return {
      url: `http://127.0.0.1:${actualPort}`,
      port: actualPort,
      bridgeId: config.bridgeId,
    };
  }

  async function stop() {
    closing = true;
    for (const c of inflightControllers) c.abort(fault('SERVER_SHUTDOWN', 503));
    if (server.listening) {
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          server.closeAllConnections?.();
          resolve();
        }, 1500);
        timer.unref?.();
        server.closeIdleConnections?.();
        server.close(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    actualPort = null;
    await Promise.allSettled([...inFlightTasks]);
    continuationCache.clear();
    await conversationAutoCleanup.flush({
      getAccessToken: getAutoCleanupAccessToken,
      timeoutMs: 1500,
    }).catch(() => {});
  }

  return { start, stop, getInfo };
}
