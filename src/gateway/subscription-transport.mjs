// Bounded account RPCs. No generation or retries. Only the explicit History setter writes.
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

// Only bard_activity_enabled is queried or changed. No caller-controlled mask.
const historyMask = () => message(1, Buffer.from('bard_activity_enabled'));
const preferenceMetadata = () => buildRequestMetadata({ clientType: 21, clientVersion: NATIVE_VERSION, uiSource: 1, languageCode: 'en', interfaceLanguageCode: 'en' });

export async function fetchGoogleHistory(accessToken, options) {
  const request = Buffer.concat([message(1, historyMask()), message(2, preferenceMetadata())]);
  const { payload } = await accountRpc(accessToken, '/assistant.mobile.robin.RobinService/ReadUserPreferences', request, options);
  try {
    const preferences = parse(payload).filter(f => f.number === 1);
    if (!preferences.length) return null;
    if (preferences.length !== 1 || preferences[0].wire !== 2) throw Error();
    const flags = parse(preferences[0].payload).filter(f => f.number === 5);
    if (!flags.length) return null; // Absence is not evidence of an explicit opt-out.
    const [flag] = flags;
    if (flags.length !== 1 || flag.wire !== 0 || flag.payload.length !== 1 || flag.payload[0] > 1) throw Error();
    return flag.payload[0] === 1;
  } catch { throw failure('INVALID_HISTORY_PREFERENCE'); }
}

export async function updateGoogleHistory(accessToken, enabled, options) {
  if (typeof enabled !== 'boolean') throw failure('INVALID_HISTORY_SETTING', 400);
  // Never send back a fetched preferences object. Explicitly encode false as 0.
  const request = Buffer.concat([
    message(1, varintField(5, Number(enabled))),
    message(2, historyMask()),
    message(3, preferenceMetadata()),
  ]);
  const { payload } = await accountRpc(accessToken, '/assistant.mobile.robin.RobinService/UpdateUserPreferences', request, options);
  // updateResult: UNKNOWN=0, SUCCESS=1, FAILURE=2. Never expose displayMessage.
  const results = parse(payload).filter(f => f.number === 1);
  if (results.length !== 1 || results[0].wire !== 0 || !results[0].payload.equals(Buffer.from([1]))) {
    throw failure('HISTORY_UPDATE_UNCONFIRMED');
  }
}
