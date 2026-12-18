// Bounded, read-only account RPCs. No generation, preference updates or retries.
import http2 from 'node:http2';
import { lengthDelimited as message, parse } from '../../native-wire/protobuf.mjs';
import { GrpcMessageReader, frameGrpcMessage, buildRequestMetadata, NATIVE_VERSION } from '../../native-wire/robin-current.mjs';
import { buildSubscriptionRequest } from './subscription.mjs';
import { connectHttp2, resolveOutboundUserAgent } from './outbound-proxy.mjs';
export const SUBSCRIPTION_ORIGIN = 'https://robinfrontend-pa.googleapis.com';
export const SUBSCRIPTION_RPC = '/assistant.mobile.robin.RobinService/GetUserStatus';
const failure = (code, status = 502) => Object.assign(new Error(code), { code, status });
export function fetchGoogleSubscription(accessToken, options) {
  return readAccountRpc(accessToken, SUBSCRIPTION_RPC, buildSubscriptionRequest(), options);
}

// ReadUserPreferences: request field 1 = FieldMask, field 2 = metadata.
// Neither the endpoint nor the mask is caller-controlled. Never return raw preferences.
export async function fetchGoogleMemory(accessToken, options) {
  const request = Buffer.concat([
    message(1, message(1, Buffer.from('enable_memory'))),
    message(2, buildRequestMetadata({ clientType: 21, clientVersion: NATIVE_VERSION, uiSource: 1, languageCode: 'en', interfaceLanguageCode: 'en' })),
  ]);
  const { payload } = await readAccountRpc(accessToken, '/assistant.mobile.robin.RobinService/ReadUserPreferences', request, options);
  try {
    const preferences = parse(payload).filter(f => f.number === 1);
    if (!preferences.length) return null;
    if (preferences.length !== 1 || preferences[0].wire !== 2) throw Error();
    const memory = parse(preferences[0].payload).filter(f => f.number === 200);
    if (!memory.length) return null; // Absence is not evidence of an explicit opt-out.
    const [flag] = memory;
    if (memory.length !== 1 || flag.wire !== 0 || flag.payload.length !== 1 || flag.payload[0] > 1) throw Error();
    return flag.payload[0] === 1;
  } catch { throw failure('INVALID_MEMORY_PREFERENCE'); }
}

async function readAccountRpc(accessToken, rpc, payload, { signal, timeoutMs = 10000, connect = connectHttp2 } = {}) {
  if (typeof accessToken !== 'string' || !accessToken || accessToken.length > 65536 || /\s/.test(accessToken)) throw failure('SUBSCRIPTION_CREDENTIAL_REQUIRED', 401);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 15000) throw failure('INVALID_SUBSCRIPTION_TIMEOUT', 400);
  if (signal?.aborted) throw failure('SUBSCRIPTION_CANCELLED', 499);
  return new Promise((resolve, reject) => {
    let client, request, timer, settled = false, httpStatus = null, grpcStatus = null, received = 0;
    const messages = [], reader = new GrpcMessageReader({ maxBytes: 512 * 1024 });
    const finish = (error, result) => {
      if (settled) return;
      settled = true; clearTimeout(timer); signal?.removeEventListener('abort', abort);
      try { request?.close(error ? http2.constants.NGHTTP2_CANCEL : http2.constants.NGHTTP2_NO_ERROR); } catch {}
      const session = client;
      if (session) {
        const destroySession = () => { try { session.destroy(); } catch {} };
        try { session.socket?.unref?.(); } catch {}
        const cleanup = setTimeout(destroySession, 250); cleanup.unref();
        session.once?.('close', () => clearTimeout(cleanup));
        try { if (typeof session.close === 'function') session.close(); else { clearTimeout(cleanup); destroySession(); } }
        catch { clearTimeout(cleanup); destroySession(); }
      }
      if (error) reject(error); else resolve(result);
    };
    const abort = () => finish(failure('SUBSCRIPTION_CANCELLED', 499));
    const reset = () => {
      if (Number.isInteger(request?.rstCode) && request.rstCode > 0) { finish(failure('SUBSCRIPTION_STREAM_RESET')); return true; }
      return false;
    };
    const status = headers => {
      if (headers[':status'] !== undefined) {
        httpStatus = Number(headers[':status']);
        if (httpStatus === 429) return finish(failure('SUBSCRIPTION_RATE_LIMITED', 429));
        if ([401, 403].includes(httpStatus)) return finish(failure('SUBSCRIPTION_AUTH_REJECTED', httpStatus));
        if (httpStatus !== 200) return finish(failure('SUBSCRIPTION_HTTP_REJECTED'));
      }
      if (headers['grpc-status'] !== undefined) {
        const raw = String(headers['grpc-status']);
        if (!/^\d{1,2}$/.test(raw) || Number(raw) > 16) return finish(failure('SUBSCRIPTION_INVALID_STATUS'));
        grpcStatus = Number(raw);
        if (grpcStatus === 8) return finish(failure('SUBSCRIPTION_RATE_LIMITED', 429));
        if ([7, 16].includes(grpcStatus)) return finish(failure('SUBSCRIPTION_AUTH_REJECTED', 403));
        if (grpcStatus !== 0) return finish(failure(grpcStatus === 9 ? 'SUBSCRIPTION_PRECONDITION_REQUIRED' : 'SUBSCRIPTION_UPSTREAM_REJECTED'));
      }
    };
    signal?.addEventListener('abort', abort, { once: true });
    timer = setTimeout(() => finish(failure('SUBSCRIPTION_TIMEOUT', 504)), timeoutMs);
    try {
      client = connect(SUBSCRIPTION_ORIGIN); client.on('error', () => finish(failure('SUBSCRIPTION_CONNECTION_FAILED')));
      request = client.request({ ':method': 'POST', ':path': rpc, authorization: 'Bearer ' + accessToken,
        'content-type': 'application/grpc', te: 'trailers', 'grpc-timeout': timeoutMs + 'm', 'user-agent': resolveOutboundUserAgent() });
      request.on('response', status); request.on('trailers', status);
      request.on('data', chunk => {
        if (settled) return;
        received += chunk.length;
        if (received > 1024 * 1024) return finish(failure('SUBSCRIPTION_RESPONSE_TOO_LARGE'));
        try { messages.push(...reader.push(chunk)); if (messages.length > 1) finish(failure('SUBSCRIPTION_INVALID_RESPONSE')); }
        catch { finish(failure('SUBSCRIPTION_INVALID_RESPONSE')); }
      });
      request.on('error', () => { if (!settled && !reset()) finish(failure('SUBSCRIPTION_STREAM_FAILED')); });
      request.on('close', () => { if (!settled && !reset()) finish(failure('SUBSCRIPTION_STREAM_CLOSED_EARLY')); });
      request.on('end', () => {
        if (settled || reset()) return;
        try {
          reader.finish();
          if (httpStatus !== 200 || grpcStatus !== 0 || messages.length !== 1) return finish(failure('SUBSCRIPTION_INCOMPLETE_RESPONSE'));
          finish(null, { payload: messages[0], observedAt: new Date().toISOString(), httpStatus, grpcStatus });
        } catch { finish(failure('SUBSCRIPTION_INVALID_RESPONSE')); }
      });
      request.end(frameGrpcMessage(payload));
    } catch { finish(failure('SUBSCRIPTION_CONNECTION_FAILED')); }
  });
}
