// Bounded account RPCs. No generation or retries. Only the verified Memory setter writes.
import { robinUnary as accountRpc, ROBIN_ORIGIN } from './native-unary.mjs';
import { lengthDelimited as message, varintField, parse } from '../../native-wire/protobuf.mjs';
import { buildRequestMetadata, NATIVE_VERSION } from '../../native-wire/robin-current.mjs';
import { buildSubscriptionRequest } from './subscription.mjs';
export const SUBSCRIPTION_ORIGIN = ROBIN_ORIGIN;
export const SUBSCRIPTION_RPC = '/assistant.mobile.robin.RobinService/GetUserStatus';
const failure = (code, status = 502) => Object.assign(new Error(code), { code, status });
export function fetchGoogleSubscription(accessToken, options) {
  return accountRpc(accessToken, SUBSCRIPTION_RPC, buildSubscriptionRequest(), options);
}

// Robin UserPreferences:
// - field 5 (bard_activity_enabled): Gemini Apps Activity / History (read-only).
// - field 78 (enable_personal_context_gemini): Gemini App Settings -> Personal Intelligence -> Memory (read + explicit write).
const HISTORY = { field: 5, path: 'bard_activity_enabled', code: 'HISTORY' };
const MEMORY = { field: 78, path: 'enable_personal_context_gemini', code: 'MEMORY' };
const preferenceMask = (pref) => message(1, Buffer.from(pref.path));
const preferenceMetadata = () => buildRequestMetadata({ clientType: 21, clientVersion: NATIVE_VERSION, uiSource: 1, languageCode: 'en', interfaceLanguageCode: 'en' });

async function readPreference(accessToken, pref, options) {
  const request = Buffer.concat([message(1, preferenceMask(pref)), message(2, preferenceMetadata())]);
  const { payload } = await accountRpc(accessToken, '/assistant.mobile.robin.RobinService/ReadUserPreferences', request, options);
  try {
    const preferences = parse(payload).filter(f => f.number === 1);
    if (!preferences.length) return null;
    if (preferences.length !== 1 || preferences[0].wire !== 2) throw Error();
    const flags = parse(preferences[0].payload).filter(f => f.number === pref.field);
    if (!flags.length) return null; // Absence is not evidence of an explicit opt-out.
    const [flag] = flags;
    if (flags.length !== 1 || flag.wire !== 0 || flag.payload.length !== 1 || flag.payload[0] > 1) throw Error();
    return flag.payload[0] === 1;
  } catch { throw failure(`INVALID_${pref.code}_PREFERENCE`); }
}

export const fetchGoogleHistory = (accessToken, options) => readPreference(accessToken, HISTORY, options);
export const fetchGoogleMemory = (accessToken, options) => readPreference(accessToken, MEMORY, options);

export async function updateGoogleMemory(accessToken, enabled, options) {
  if (typeof enabled !== 'boolean') throw failure('INVALID_MEMORY_SETTING', 400);
  // Single-field write only (field 78 = enable_personal_context_gemini). Never send back a fetched preferences object.
  const request = Buffer.concat([
    message(1, varintField(MEMORY.field, Number(enabled))),
    message(2, preferenceMask(MEMORY)),
    message(3, preferenceMetadata()),
  ]);
  const { payload } = await accountRpc(accessToken, '/assistant.mobile.robin.RobinService/UpdateUserPreferences', request, options);
  // updateResult: UNKNOWN=0, SUCCESS=1, FAILURE=2. Never expose displayMessage.
  const results = parse(payload).filter(f => f.number === 1);
  if (results.length !== 1 || results[0].wire !== 0 || !results[0].payload.equals(Buffer.from([1]))) {
    throw failure('MEMORY_UPDATE_UNCONFIRMED');
  }
}
