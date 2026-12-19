/** Official Antigravity user-level Gateway routing manager (~/.gemini/config/config.json).
 * Manages ONLY the `gateway` and `models` keys using field-level atomic transactions,
 * ownership/drift tracking, stricter Antigravity URL validation (HTTPS or loopback HTTP),
 * and higher-precedence MDM (`admin_settings.json`) / env (`AGY_LLM_GATEWAY_*`) detection.
 *
 * Security invariants:
 * - Zero `child_process` usage.
 * - Never exposes or logs `gateway.apiKey` in status outputs or error messages.
 * - Preserves all unrelated keys in `~/.gemini/config/config.json` (`plugins`, `sidecars`, `userSettings`, etc.).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import net from 'node:net';
import { MODEL_SPECS, NATIVE_MODELS } from '../../src/openai-contract.mjs';
import { DEFAULT_MCP_HOME_DIRNAME } from './auth.js';
import {
  SAFE_GATEWAY_MODEL_RE,
  canonicalizeGatewayBaseUrl,
  normalizeGatewayApiKey,
} from './settings.js';

export const ANTIGRAVITY_ROUTING_STATE_FILENAME = 'antigravity-routing-state.json';
export const ANTIGRAVITY_MAX_CUSTOM_MODELS = 32;
const MAX_CONFIG_BYTES = 2 * 1024 * 1024;
const MAX_STATE_BYTES = MAX_CONFIG_BYTES + 128 * 1024;
const LOCK_TIMEOUT_MS = 3_000;
const LOCK_RETRY_MIN_MS = 5;
const LOCK_RETRY_MAX_MS = 35;
const LOCK_STALE_MS = 15_000;
const SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(4));

const AGY_ENV_KEYS = Object.freeze([
  'AGY_LLM_GATEWAY_URL',
  'AGY_LLM_GATEWAY_API_KEY',
  'AGY_LLM_GATEWAY_WIRE_PROTOCOL',
  'AGY_LLM_GATEWAY_MODELS',
  'AGY_LLM_GATEWAY_HEADERS',
  'AGY_LLM_GATEWAY_PROXY_URL',
  'AGY_LLM_GATEWAY_CA_CERT',
  'AGY_LLM_GATEWAY_CLIENT_CERT',
  'AGY_LLM_GATEWAY_CLIENT_KEY',
]);

const NATIVE_MODEL_PROFILES = Object.freeze({
  'gemini-neon': Object.freeze({
    displayName: 'Gemini 4 Neon (App2API)',
    description: 'Gemini App PRO mode via gemini-app2api Gateway',
    provider: 'google',
    maxTokens: MODEL_SPECS['gemini-neon']?.contextWindow || 256_000,
    maxOutputTokens: MODEL_SPECS['gemini-neon']?.maxTokens || 32_768,
    supportsThinking: true,
    thinkingBudget: 16_384,
    supportsImages: true,
    supportsPdf: true,
    supportsVideo: true,
  }),
  'gemini-carbon': Object.freeze({
    displayName: 'Gemini 4 Carbon (App2API)',
    description: 'Gemini App ULTRA mode via gemini-app2api Gateway',
    provider: 'google',
    maxTokens: MODEL_SPECS['gemini-carbon']?.contextWindow || 256_000,
    maxOutputTokens: MODEL_SPECS['gemini-carbon']?.maxTokens || 32_768,
    supportsThinking: true,
    thinkingBudget: 16_384,
    supportsImages: true,
    supportsPdf: true,
    supportsVideo: true,
  }),
  'gemini-helium': Object.freeze({
    displayName: 'Gemini Helium (App2API)',
    description: 'Gemini App FAST mode via gemini-app2api Gateway',
    provider: 'google',
    maxTokens: MODEL_SPECS['gemini-helium']?.contextWindow || 256_000,
    maxOutputTokens: MODEL_SPECS['gemini-helium']?.maxTokens || 32_768,
    supportsThinking: true,
    thinkingBudget: 8_192,
    supportsImages: true,
    supportsPdf: true,
    supportsVideo: true,
  }),
  'gemini-helium-low': Object.freeze({
    displayName: 'Gemini Helium Low (App2API)',
    description: 'Gemini App FAST mode (fixed low thinking, Free-tier safe)',
    provider: 'google',
    maxTokens: MODEL_SPECS['gemini-helium-low']?.contextWindow || 128_000,
    maxOutputTokens: MODEL_SPECS['gemini-helium-low']?.maxTokens || 16_384,
    supportsThinking: false,
    supportsImages: true,
    supportsPdf: true,
    supportsVideo: true,
  }),
  'gemini-flash-lite': Object.freeze({
    displayName: 'Gemini Flash-Lite (App2API)',
    description: 'Gemini App mode 6 lightweight temporary-chat route',
    provider: 'google',
    maxTokens: 128_000,
    maxOutputTokens: MODEL_SPECS['gemini-flash-lite']?.maxTokens || 8_192,
    supportsThinking: false,
    supportsImages: true,
    supportsPdf: true,
    supportsVideo: true,
  }),
});

function createRoutingError(message, code) {
  return Object.assign(new Error(message), { code });
}

function assertSerializedByteLimit(serialized, maxBytes, code, label) {
  if (typeof maxBytes === 'number' && maxBytes > 0) {
    const bytes = Buffer.byteLength(String(serialized ?? ''), 'utf8');
    if (bytes > maxBytes) {
      throw createRoutingError(
        `${label || 'Serialized payload'} exceeds maximum allowed size (${maxBytes} bytes).`,
        code,
      );
    }
  }
}

function sleepSync(ms) {
  Atomics.wait(SLEEP_BUFFER, 0, 0, Math.max(1, ms));
}

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

function sha256Hex(text) {
  return crypto.createHash('sha256').update(String(text || ''), 'utf8').digest('hex');
}

function fingerprintManagedFields(configObj) {
  const managed = {
    hasGateway: Object.prototype.hasOwnProperty.call(configObj, 'gateway'),
    gateway: Object.prototype.hasOwnProperty.call(configObj, 'gateway') ? configObj.gateway : undefined,
    hasModels: Object.prototype.hasOwnProperty.call(configObj, 'models'),
    models: Object.prototype.hasOwnProperty.call(configObj, 'models') ? configObj.models : undefined,
  };
  return sha256Hex(stableStringify(managed));
}

function isLoopbackHost(hostname) {
  const raw = String(hostname || '').trim().toLowerCase().replace(/^\[(.*)\]$/, '$1');
  if (!raw) return false;
  if (raw === 'localhost' || raw === '::1' || raw === '0:0:0:0:0:0:0:1') return true;
  if (net.isIP(raw) === 4) {
    return raw.startsWith('127.');
  }
  return false;
}

/** Strict Antigravity Gateway URL validation:
 * - HTTPS allowed for any valid host.
 * - Plain HTTP allowed ONLY for loopback (localhost, 127.0.0.0/8, ::1).
 * - Strips trailing /v1beta, /v1, /v1/models, /v1/chat/completions, /v1/responses suffixes (idempotent for saved base URLs).
 */
export function validateAntigravityGatewayUrl(rawUrl) {
  const base = canonicalizeGatewayBaseUrl(rawUrl);
  let parsed;
  try {
    parsed = new URL(base);
  } catch {
    throw createRoutingError('Invalid Gateway URL for Antigravity.', 'INVALID_ANTIGRAVITY_GATEWAY_URL');
  }
  if (parsed.protocol === 'http:' && !isLoopbackHost(parsed.hostname)) {
    throw createRoutingError(
      'Antigravity rejects plain http:// Gateway URLs unless the host is loopback (localhost, 127.0.0.0/8, or ::1). Use https:// for remote or LAN gateways.',
      'ANTIGRAVITY_HTTPS_REQUIRED',
    );
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw createRoutingError('Gateway URL must use https:// or loopback http://.', 'INVALID_ANTIGRAVITY_GATEWAY_URL');
  }
  return base;
}

export function resolveAntigravityConfigPath({ configPath, env = process.env } = {}) {
  if (typeof configPath === 'string' && configPath.trim()) {
    return path.resolve(configPath.trim());
  }
  const geminiHome = typeof env?.GEMINI_HOME === 'string' && env.GEMINI_HOME.trim()
    ? path.resolve(env.GEMINI_HOME.trim())
    : path.join(os.homedir(), '.gemini');
  return path.join(geminiHome, 'config', 'config.json');
}

export function resolveAntigravityRoutingStatePath({ statePath, env = process.env } = {}) {
  if (typeof statePath === 'string' && statePath.trim()) {
    return path.resolve(statePath.trim());
  }
  const mcpHome = typeof env?.GEMINI_MCP_HOME === 'string' && env.GEMINI_MCP_HOME.trim()
    ? path.resolve(env.GEMINI_MCP_HOME.trim())
    : path.join(os.homedir(), DEFAULT_MCP_HOME_DIRNAME);
  return path.join(mcpHome, ANTIGRAVITY_ROUTING_STATE_FILENAME);
}

export function resolveAdminSettingsPath({ adminSettingsPath, platform = process.platform, env = process.env } = {}) {
  if (typeof adminSettingsPath === 'string' && adminSettingsPath.trim()) {
    return path.resolve(adminSettingsPath.trim());
  }
  if (platform === 'darwin') {
    return '/Library/Application Support/Antigravity/admin_settings.json';
  }
  if (platform === 'win32') {
    const programData = typeof env?.ProgramData === 'string' && env.ProgramData.trim()
      ? env.ProgramData.trim()
      : 'C:\\ProgramData';
    return path.join(programData, 'Antigravity', 'admin_settings.json');
  }
  return '/etc/antigravity/admin_settings.json';
}

export function detectHigherPrecedenceOverrides({ env = process.env, platform = process.platform, adminSettingsPath } = {}) {
  const envOverrides = [];
  for (const key of AGY_ENV_KEYS) {
    if (typeof env?.[key] === 'string' && env[key].trim()) {
      envOverrides.push(key);
    }
  }
  const adminPath = resolveAdminSettingsPath({ adminSettingsPath, platform, env });
  let adminOverride = null;
  let adminSettingsState = 'absent';
  try {
    const stat = fs.lstatSync(adminPath);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size > MAX_CONFIG_BYTES) {
      adminSettingsState = 'unreadable';
    } else {
      let parsed;
      try {
        parsed = JSON.parse(fs.readFileSync(adminPath, 'utf8'));
      } catch {
        adminSettingsState = 'unreadable';
      }
      if (adminSettingsState !== 'unreadable') {
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const hasGateway = Boolean(parsed.gateway && typeof parsed.gateway === 'object');
          const hasModels = Boolean(parsed.models && typeof parsed.models === 'object');
          if (hasGateway || hasModels) {
            adminSettingsState = 'detected';
            adminOverride = {
              active: true,
              path: adminPath,
              hasGateway,
              hasModels,
              gatewayEnabled: parsed.gateway?.enabled === true,
            };
          } else {
            adminSettingsState = 'absent';
          }
        } else {
          adminSettingsState = 'unreadable';
        }
      }
    }
  } catch (err) {
    if (err?.code === 'ENOENT') {
      adminSettingsState = 'absent';
    } else {
      adminSettingsState = 'unreadable';
    }
  }
  return {
    adminSettingsState,
    hasAdminSettings: adminSettingsState === 'detected',
    adminOverride,
    envVars: envOverrides,
    hasHigherPrecedenceOverride: Boolean(adminSettingsState === 'detected' || envOverrides.length > 0),
  };
}

function assertNotSymlinkPath(filePath) {
  try {
    const st = fs.lstatSync(filePath);
    if (st.isSymbolicLink() || !st.isFile()) {
      throw createRoutingError(
        `Refusing to read or modify non-regular file or symlink at ${filePath}.`,
        'ANTIGRAVITY_CONFIG_UNSAFE_PATH',
      );
    }
    return st;
  } catch (err) {
    if (err?.code === 'ENOENT') return null;
    if (err?.code === 'ANTIGRAVITY_CONFIG_UNSAFE_PATH') throw err;
    throw err;
  }
}

function readJsonFileChecked(filePath, { maxBytes, corruptCode, tooLargeCode, allowMissing = true } = {}) {
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0);
  let fd;
  try {
    fd = fs.openSync(filePath, flags);
  } catch (err) {
    if (err?.code === 'ENOENT') {
      if (!allowMissing) {
        throw createRoutingError(`File not found: ${filePath}`, corruptCode || 'ANTIGRAVITY_CONFIG_MISSING');
      }
      return { exists: false, data: {}, fingerprint: null, size: 0, mtimeMs: 0 };
    }
    if (err?.code === 'ELOOP' || err?.code === 'EMLINK') {
      throw createRoutingError(
        `Refusing to read non-regular file or symlink at ${filePath}.`,
        'ANTIGRAVITY_CONFIG_UNSAFE_PATH',
      );
    }
    throw err;
  }

  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) {
      throw createRoutingError(
        `Refusing to read non-regular file or symlink at ${filePath}.`,
        'ANTIGRAVITY_CONFIG_UNSAFE_PATH',
      );
    }
    if (typeof maxBytes === 'number' && maxBytes > 0 && st.size > maxBytes) {
      throw createRoutingError(
        `Configuration file ${filePath} exceeds maximum allowed size (${maxBytes} bytes).`,
        tooLargeCode || 'ANTIGRAVITY_CONFIG_TOO_LARGE',
      );
    }

    const chunks = [];
    let totalBytes = 0;
    const chunkSize = 64 * 1024;
    while (true) {
      const buf = Buffer.alloc(chunkSize);
      const bytesRead = fs.readSync(fd, buf, 0, chunkSize, null);
      if (bytesRead === 0) break;
      totalBytes += bytesRead;
      if (typeof maxBytes === 'number' && maxBytes > 0 && totalBytes > maxBytes) {
        throw createRoutingError(
          `Configuration file ${filePath} exceeds maximum allowed size (${maxBytes} bytes).`,
          tooLargeCode || 'ANTIGRAVITY_CONFIG_TOO_LARGE',
        );
      }
      chunks.push(bytesRead === chunkSize ? buf : buf.subarray(0, bytesRead));
    }
    const raw = Buffer.concat(chunks, totalBytes).toString('utf8');

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw createRoutingError(
        `Configuration file ${filePath} contains invalid JSON; refusing to overwrite.`,
        corruptCode || 'ANTIGRAVITY_CONFIG_CORRUPT',
      );
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw createRoutingError(
        `Configuration file ${filePath} must be a JSON object; refusing to overwrite.`,
        corruptCode || 'ANTIGRAVITY_CONFIG_CORRUPT',
      );
    }
    return {
      exists: true,
      data: parsed,
      fingerprint: sha256Hex(raw),
      size: totalBytes,
      mtimeMs: st.mtimeMs,
    };
  } finally {
    try {
      fs.closeSync(fd);
    } catch {}
  }
}

function writeJsonAtomic(filePath, payload, { mode = 0o600, maxBytes, tooLargeCode, label } = {}) {
  const serialized = `${JSON.stringify(payload, null, 2)}\n`;
  if (typeof maxBytes === 'number' && maxBytes > 0) {
    assertSerializedByteLimit(serialized, maxBytes, tooLargeCode || 'ANTIGRAVITY_CONFIG_TOO_LARGE', label);
  }
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const dirStat = fs.lstatSync(dir);
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    throw createRoutingError(`Refusing to write inside symlink or non-directory ${dir}.`, 'ANTIGRAVITY_CONFIG_UNSAFE_PATH');
  }
  assertNotSymlinkPath(filePath);
  const tmpPath = path.join(dir, `.${path.basename(filePath)}.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`);
  const openFlags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW || 0);
  let fd;
  try {
    fd = fs.openSync(tmpPath, openFlags, mode);
    try {
      try { fs.fchmodSync(fd, mode); } catch {}
      fs.writeFileSync(fd, serialized, 'utf8');
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try { fs.rmSync(tmpPath, { force: true }); } catch {}
    throw err;
  }
  return serialized;
}

function withFileLock(lockPath, fn, { timeoutMs = LOCK_TIMEOUT_MS } = {}) {
  const dir = path.dirname(lockPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const deadline = Date.now() + Math.max(1, timeoutMs);
  const lockToken = crypto.randomBytes(12).toString('hex');
  let acquired = false;
  const openFlags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW || 0);

  while (!acquired) {
    try {
      const fd = fs.openSync(lockPath, openFlags, 0o600);
      try {
        fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, at: Date.now(), token: lockToken }), 'utf8');
      } finally {
        fs.closeSync(fd);
      }
      acquired = true;
      break;
    } catch (err) {
      if (err?.code !== 'EEXIST') {
        throw err;
      }
      try {
        const st = fs.lstatSync(lockPath);
        if (st.isSymbolicLink() || !st.isFile()) {
          throw createRoutingError(
            `Lock path ${lockPath} is a symlink or non-regular file.`,
            'ANTIGRAVITY_LOCK_UNSAFE',
          );
        }
        if (Date.now() - st.mtimeMs > LOCK_STALE_MS) {
          try {
            fs.rmSync(lockPath, { force: true });
          } catch {}
        }
      } catch (stErr) {
        if (stErr?.code === 'ANTIGRAVITY_LOCK_UNSAFE') {
          throw stErr;
        }
      }
      if (Date.now() >= deadline) {
        throw createRoutingError('Timed out acquiring Antigravity routing config lock.', 'ANTIGRAVITY_LOCK_TIMEOUT');
      }
      sleepSync(LOCK_RETRY_MIN_MS + Math.floor(Math.random() * (LOCK_RETRY_MAX_MS - LOCK_RETRY_MIN_MS + 1)));
    }
  }

  try {
    return fn();
  } finally {
    if (acquired) {
      try {
        const readFlags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0);
        const fd = fs.openSync(lockPath, readFlags);
        let parsed = null;
        try {
          const content = fs.readFileSync(fd, 'utf8');
          parsed = JSON.parse(content);
        } finally {
          fs.closeSync(fd);
        }
        if (parsed?.token === lockToken) {
          fs.rmSync(lockPath, { force: true });
        }
      } catch {}
    }
  }
}

function inferThirdPartyProvider(modelId) {
  const lower = String(modelId || '').toLowerCase();
  if (lower.startsWith('google/') || lower.startsWith('gemini')) return 'google';
  if (lower.startsWith('anthropic/') || lower.startsWith('claude')) return 'anthropic';
  if (lower.startsWith('openai/') || lower.startsWith('gpt') || /^o[134](?:$|[-._])/.test(lower)) return 'openai';
  return null;
}

function buildModelEntry(modelId) {
  const native = NATIVE_MODEL_PROFILES[modelId];
  if (native) {
    return {
      modelId,
      ...native,
    };
  }
  const provider = inferThirdPartyProvider(modelId);
  return {
    modelId,
    displayName: modelId,
    ...(provider ? { provider } : {}),
    maxTokens: 128_000,
    maxOutputTokens: 16_384,
    supportsThinking: false,
  };
}

/** Build Antigravity `models` config block from live Gateway eligibility (`routableModels`)
 * or `/v1/models` fallback (`discoveredModels`).
 *
 * Important verified behavior (Phase 1 spike):
 * - When both `gemini-helium` and `gemini-helium-low` are advertised together, Antigravity's
 *   model resolver groups/resolves `gemini-helium` to `gemini-helium-low`. Therefore when
 *   `gemini-helium` is eligible (paid pool), omit `gemini-helium-low` from Antigravity's
 *   `models.list`; keep `gemini-helium-low` when `gemini-helium` is NOT eligible (Free-only pool).
 */
export function buildAntigravityModelsConfig({
  routableModels = null,
  discoveredModels = [],
  preferredDefaultModel = null,
} = {}) {
  const usingRoutableProjection = Array.isArray(routableModels);
  const rawSource = usingRoutableProjection ? routableModels : discoveredModels;
  if (usingRoutableProjection && rawSource.length === 0) {
    throw createRoutingError(
      'The Gateway reports zero routable accounts/models right now. Sign in and verify at least one ready account on the Gateway before enabling Antigravity routing.',
      'NO_ROUTABLE_GATEWAY_MODELS',
    );
  }
  const seen = new Set();
  let candidateIds = [];
  for (const item of Array.isArray(rawSource) ? rawSource : []) {
    const id = typeof item === 'string' ? item.trim() : '';
    // `gemini-auto` is a standalone-extension-only alias and is not accepted on Gateway /v1/chat/completions.
    if (!id || id === 'gemini-auto' || !SAFE_GATEWAY_MODEL_RE.test(id) || seen.has(id)) continue;
    seen.add(id);
    candidateIds.push(id);
  }
  if (!candidateIds.length) {
    throw createRoutingError(
      'No compatible models were discovered from the Gateway. Test the Gateway connection first.',
      'NO_ROUTABLE_GATEWAY_MODELS',
    );
  }

  // Avoid Antigravity effort-suffix grouping downgrading `gemini-helium` to `gemini-helium-low`.
  if (candidateIds.includes('gemini-helium') && candidateIds.includes('gemini-helium-low')) {
    candidateIds = candidateIds.filter((id) => id !== 'gemini-helium-low');
  }

  // Keep well-ordered native models first, then any additional gateway models, capped at 32.
  const ordered = [
    ...NATIVE_MODELS.filter((id) => candidateIds.includes(id)),
    ...candidateIds.filter((id) => !NATIVE_MODELS.includes(id)),
  ].slice(0, ANTIGRAVITY_MAX_CUSTOM_MODELS);

  const list = ordered.map((id) => buildModelEntry(id));
  const idSet = new Set(ordered);
  const pickFirst = (prefs) => prefs.find((id) => id && idSet.has(id)) || ordered[0];

  const defaultModelId = pickFirst([
    typeof preferredDefaultModel === 'string' && preferredDefaultModel !== 'auto' ? preferredDefaultModel.trim() : null,
    'gemini-neon',
    'gemini-helium',
    'gemini-carbon',
    'gemini-helium-low',
    ordered[0],
  ]);

  const tiers = {
    pro: [pickFirst(['gemini-neon', 'gemini-carbon', 'gemini-helium', 'gemini-helium-low', defaultModelId])],
    flash: [pickFirst(['gemini-helium', 'gemini-helium-low', 'gemini-flash-lite', defaultModelId])],
    flashLite: [pickFirst(['gemini-flash-lite', 'gemini-helium-low', 'gemini-helium', defaultModelId])],
  };

  return {
    defaultModelId,
    tiers,
    list,
  };
}

export function canonicalizePathForCompare(filePath) {
  if (typeof filePath !== 'string' || !filePath.trim()) return '';
  const resolved = path.resolve(filePath.trim());
  try {
    return fs.realpathSync(resolved);
  } catch (err) {
    if (err?.code === 'ENOENT') {
      try {
        return path.join(fs.realpathSync(path.dirname(resolved)), path.basename(resolved));
      } catch {}
    }
    return resolved;
  }
}

function readOwnershipState(statePath) {
  try {
    const res = readJsonFileChecked(statePath, {
      maxBytes: MAX_STATE_BYTES,
      corruptCode: 'ANTIGRAVITY_STATE_CORRUPT',
      tooLargeCode: 'ANTIGRAVITY_STATE_TOO_LARGE',
      allowMissing: true,
    });
    if (!res.exists) return { exists: false, corrupt: false, data: null };
    if (
      res.data?.version !== 1 ||
      typeof res.data?.appliedFingerprint !== 'string' ||
      (res.data?.configPath !== undefined && typeof res.data.configPath !== 'string')
    ) {
      return { exists: true, corrupt: true, data: null };
    }
    const txState = res.data?.txState === 'pending' ? 'pending' : 'committed';
    return {
      exists: true,
      corrupt: false,
      data: {
        ...res.data,
        txState,
      },
    };
  } catch {
    return { exists: true, corrupt: true, data: null };
  }
}

function sanitizeGatewayUrlDisplay(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  try {
    const u = new URL(rawUrl.trim());
    u.username = '';
    u.password = '';
    u.search = '';
    u.hash = '';
    return u.href.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function createAntigravityRoutingManager({
  configPath,
  statePath,
  adminSettingsPath,
  env = process.env,
  platform = process.platform,
  lockTimeoutMs = LOCK_TIMEOUT_MS,
} = {}) {
  const resolvedConfigPath = resolveAntigravityConfigPath({ configPath, env });
  const resolvedStatePath = resolveAntigravityRoutingStatePath({ statePath, env });
  const lockPath = `${resolvedStatePath}.lock`;

  function inspectRoutingState() {
    const ownership = readOwnershipState(resolvedStatePath);
    let configSnapshot = null;
    let configError = null;
    try {
      configSnapshot = readJsonFileChecked(resolvedConfigPath, {
        maxBytes: MAX_CONFIG_BYTES,
        corruptCode: 'ANTIGRAVITY_CONFIG_CORRUPT',
        allowMissing: true,
      });
    } catch (err) {
      configError = err;
    }

    const resolvedConfigCanonical = canonicalizePathForCompare(resolvedConfigPath);
    const targetOwnerPath = ownership.data?.configCanonicalPath
      || (ownership.data?.configPath ? canonicalizePathForCompare(ownership.data.configPath) : null);
    const ownershipPathMatches = (!ownership.exists || ownership.corrupt)
      ? false
      : Boolean(targetOwnerPath && resolvedConfigCanonical === targetOwnerPath);

    let ownershipState;
    let currentManagedFp = null;

    if (!ownership.exists) {
      ownershipState = 'unmanaged';
    } else if (ownership.corrupt) {
      ownershipState = 'ownership_corrupt';
    } else if (!ownershipPathMatches) {
      ownershipState = 'ownership_mismatch';
    } else if (configError) {
      ownershipState = 'managed_drifted';
    } else {
      currentManagedFp = fingerprintManagedFields(configSnapshot.data);
      const txState = ownership.data?.txState === 'pending' ? 'pending' : 'committed';
      const isClean = currentManagedFp === ownership.data.appliedFingerprint || (
        txState === 'pending' &&
        typeof ownership.data.previousManagedFingerprint === 'string' &&
        currentManagedFp === ownership.data.previousManagedFingerprint
      );
      ownershipState = isClean ? 'managed_clean' : 'managed_drifted';
    }

    if (!configError && configSnapshot?.data && currentManagedFp === null) {
      currentManagedFp = fingerprintManagedFields(configSnapshot.data);
    }

    const pendingTransaction = Boolean(
      ownership.exists &&
      !ownership.corrupt &&
      ownershipPathMatches &&
      ownership.data?.txState === 'pending'
    );

    return {
      configSnapshot,
      configError,
      ownership,
      ownershipState,
      currentManagedFp,
      resolvedConfigCanonical,
      pendingTransaction,
    };
  }

  function getStatus() {
    const overrides = detectHigherPrecedenceOverrides({ env, platform, adminSettingsPath });
    const {
      configSnapshot,
      configError,
      ownership,
      ownershipState,
      currentManagedFp,
      pendingTransaction,
    } = inspectRoutingState();

    if (configError) {
      return {
        configPath: resolvedConfigPath,
        configExists: true,
        configCorrupt: true,
        configError: configError.message,
        enabled: false,
        managedByPlugin: ownershipState === 'managed_clean' || ownershipState === 'managed_drifted',
        externallyModified: ownershipState === 'managed_drifted',
        unmanagedConflict: false,
        ownershipState,
        managedFingerprint: null,
        ownershipCorrupt: ownershipState === 'ownership_corrupt',
        ownershipMismatch: ownershipState === 'ownership_mismatch',
        pendingTransaction,
        configuredUrl: null,
        wireProtocol: null,
        defaultModelId: null,
        modelIds: [],
        appliedAt: ownership.data?.appliedAt || null,
        overrides,
      };
    }

    const cfg = configSnapshot.data;
    const gw = cfg.gateway && typeof cfg.gateway === 'object' && !Array.isArray(cfg.gateway) ? cfg.gateway : null;
    const models = cfg.models && typeof cfg.models === 'object' && !Array.isArray(cfg.models) ? cfg.models : null;
    const enabled = gw?.enabled === true;
    const modelIds = Array.isArray(models?.list)
      ? models.list
          .map((item) => (typeof item === 'string' ? item : typeof item?.modelId === 'string' ? item.modelId : ''))
          .filter(Boolean)
      : [];

    return {
      configPath: resolvedConfigPath,
      configExists: configSnapshot.exists,
      configCorrupt: false,
      configError: null,
      enabled,
      managedByPlugin: ownershipState === 'managed_clean' || ownershipState === 'managed_drifted',
      externallyModified: ownershipState === 'managed_drifted',
      unmanagedConflict: Boolean(enabled && ownershipState === 'unmanaged'),
      ownershipState,
      managedFingerprint: currentManagedFp,
      ownershipCorrupt: ownershipState === 'ownership_corrupt',
      ownershipMismatch: ownershipState === 'ownership_mismatch',
      pendingTransaction,
      configuredUrl: sanitizeGatewayUrlDisplay(gw?.url),
      wireProtocol: typeof gw?.wireProtocol === 'string' ? gw.wireProtocol : null,
      defaultModelId: typeof models?.defaultModelId === 'string' ? models.defaultModelId : null,
      modelIds,
      appliedAt: ownership.data?.appliedAt || null,
      overrides,
    };
  }

  function enable({
    url,
    apiKey,
    routableModels = null,
    discoveredModels = [],
    preferredDefaultModel = null,
    force = false,
    expectedManagedFingerprint,
    expectedOwnershipState,
  } = {}) {
    const validatedUrl = validateAntigravityGatewayUrl(url);
    const normalizedKey = normalizeGatewayApiKey(apiKey);
    if (!normalizedKey) {
      throw createRoutingError(
        'A Gateway API key is required before enabling Antigravity routing.',
        'ANTIGRAVITY_API_KEY_REQUIRED',
      );
    }
    const modelsBlock = buildAntigravityModelsConfig({
      routableModels,
      discoveredModels,
      preferredDefaultModel,
    });

    return withFileLock(lockPath, () => {
      const {
        configSnapshot,
        configError,
        ownership,
        ownershipState,
        currentManagedFp,
        resolvedConfigCanonical,
      } = inspectRoutingState();
      if (configError) throw configError;

      if (
        (expectedOwnershipState !== undefined && expectedOwnershipState !== ownershipState) ||
        (expectedManagedFingerprint !== undefined && expectedManagedFingerprint !== currentManagedFp)
      ) {
        throw createRoutingError(
          'Antigravity routing state changed since confirmation. Review current state and confirm again.',
          'ANTIGRAVITY_STATE_CHANGED',
        );
      }

      if (ownershipState === 'ownership_corrupt') {
        throw createRoutingError(
          'Antigravity routing state file is corrupt. Manual intervention required.',
          'ANTIGRAVITY_STATE_CORRUPT',
        );
      }
      if (ownershipState === 'ownership_mismatch') {
        throw createRoutingError(
          'Antigravity routing state file references a different config path.',
          'ANTIGRAVITY_OWNERSHIP_PATH_MISMATCH',
        );
      }
      if (ownershipState === 'managed_drifted' && !force) {
        throw createRoutingError(
          'Antigravity gateway/models settings in ~/.gemini/config/config.json were modified externally. Automatic update paused to avoid overwriting your edits; use force to overwrite.',
          'ANTIGRAVITY_CONFIG_DRIFT',
        );
      }

      const before = configSnapshot;
      const currentGw = before.data.gateway;
      if (ownershipState === 'unmanaged' && currentGw && typeof currentGw === 'object' && currentGw.enabled === true && !force) {
        throw createRoutingError(
          '~/.gemini/config/config.json already has an unmanaged gateway enabled. Refusing to overwrite it automatically.',
          'ANTIGRAVITY_GATEWAY_CONFLICT',
        );
      }

      const preserveExisting = ownershipState === 'managed_clean' || ownershipState === 'managed_drifted';
      const preservedOriginals = preserveExisting
        ? {
            hasOriginalGateway: Boolean(ownership.data.hasOriginalGateway),
            originalGateway: ownership.data.originalGateway ?? null,
            hasOriginalModels: Boolean(ownership.data.hasOriginalModels),
            originalModels: ownership.data.originalModels ?? null,
          }
        : {
            hasOriginalGateway: Object.prototype.hasOwnProperty.call(before.data, 'gateway'),
            originalGateway: Object.prototype.hasOwnProperty.call(before.data, 'gateway') ? before.data.gateway : null,
            hasOriginalModels: Object.prototype.hasOwnProperty.call(before.data, 'models'),
            originalModels: Object.prototype.hasOwnProperty.call(before.data, 'models') ? before.data.models : null,
          };

      const nextConfig = {
        ...before.data,
        gateway: {
          enabled: true,
          url: validatedUrl,
          apiKey: normalizedKey,
          wireProtocol: 'openai',
        },
        models: modelsBlock,
      };
      const appliedFingerprint = fingerprintManagedFields(nextConfig);

      const nextState = {
        version: 1,
        configPath: resolvedConfigPath,
        configCanonicalPath: resolvedConfigCanonical,
        txState: 'pending',
        previousManagedFingerprint: currentManagedFp,
        appliedAt: new Date().toISOString(),
        appliedUrl: validatedUrl,
        appliedDefaultModelId: modelsBlock.defaultModelId,
        appliedModelIds: modelsBlock.list.map((m) => m.modelId),
        appliedFingerprint,
        ...preservedOriginals,
      };

      const serializedNextConfig = `${JSON.stringify(nextConfig, null, 2)}\n`;
      assertSerializedByteLimit(serializedNextConfig, MAX_CONFIG_BYTES, 'ANTIGRAVITY_CONFIG_TOO_LARGE', 'Antigravity config payload');

      const serializedNextState = `${JSON.stringify(nextState, null, 2)}\n`;
      assertSerializedByteLimit(serializedNextState, MAX_STATE_BYTES, 'ANTIGRAVITY_STATE_TOO_LARGE', 'Antigravity routing state payload');

      // Re-verify config file fingerprint right before writing to guard against concurrent Desktop writes.
      const recheck1 = readJsonFileChecked(resolvedConfigPath, {
        maxBytes: MAX_CONFIG_BYTES,
        corruptCode: 'ANTIGRAVITY_CONFIG_CORRUPT',
        allowMissing: true,
      });
      if (recheck1.exists !== before.exists || recheck1.fingerprint !== before.fingerprint) {
        throw createRoutingError(
          'Antigravity config.json changed while preparing update. Please retry.',
          'ANTIGRAVITY_CONFIG_CONFLICT',
        );
      }

      // Persist ownership snapshot BEFORE replacing config.json so crash recovery can still restore originals.
      writeJsonAtomic(resolvedStatePath, nextState, {
        mode: 0o600,
        maxBytes: MAX_STATE_BYTES,
        tooLargeCode: 'ANTIGRAVITY_STATE_TOO_LARGE',
        label: 'Antigravity routing state payload',
      });

      const recheck2 = readJsonFileChecked(resolvedConfigPath, {
        maxBytes: MAX_CONFIG_BYTES,
        corruptCode: 'ANTIGRAVITY_CONFIG_CORRUPT',
        allowMissing: true,
      });
      if (recheck2.exists !== before.exists || recheck2.fingerprint !== before.fingerprint) {
        throw createRoutingError(
          'Antigravity config.json changed right before write. Please retry.',
          'ANTIGRAVITY_CONFIG_CONFLICT',
        );
      }

      writeJsonAtomic(resolvedConfigPath, nextConfig, {
        mode: 0o600,
        maxBytes: MAX_CONFIG_BYTES,
        tooLargeCode: 'ANTIGRAVITY_CONFIG_TOO_LARGE',
        label: 'Antigravity config payload',
      });

      // Read-back verification
      const verified = readJsonFileChecked(resolvedConfigPath, {
        maxBytes: MAX_CONFIG_BYTES,
        corruptCode: 'ANTIGRAVITY_CONFIG_CORRUPT',
        allowMissing: false,
      });
      if (fingerprintManagedFields(verified.data) !== appliedFingerprint) {
        throw createRoutingError(
          'Read-back verification of Antigravity config.json failed after write.',
          'ANTIGRAVITY_CONFIG_VERIFY_FAILED',
        );
      }

      try {
        const committedState = {
          ...nextState,
          txState: 'committed',
        };
        writeJsonAtomic(resolvedStatePath, committedState, {
          mode: 0o600,
          maxBytes: MAX_STATE_BYTES,
          tooLargeCode: 'ANTIGRAVITY_STATE_TOO_LARGE',
          label: 'Antigravity routing state payload',
        });
      } catch {}

      return {
        status: getStatus(),
        restartRequired: true,
      };
    }, { timeoutMs: lockTimeoutMs });
  }

  function disable({ force = false, expectedManagedFingerprint, expectedOwnershipState } = {}) {
    return withFileLock(lockPath, () => {
      const {
        configSnapshot,
        configError,
        ownership,
        ownershipState,
        currentManagedFp,
      } = inspectRoutingState();
      if (configError) throw configError;

      const before = configSnapshot;

      if (
        (expectedOwnershipState !== undefined && expectedOwnershipState !== ownershipState) ||
        (expectedManagedFingerprint !== undefined && expectedManagedFingerprint !== currentManagedFp)
      ) {
        throw createRoutingError(
          'Antigravity routing state changed since confirmation. Review current state and confirm again.',
          'ANTIGRAVITY_STATE_CHANGED',
        );
      }

      if (ownershipState === 'ownership_corrupt') {
        throw createRoutingError(
          'Antigravity routing state file is corrupt. Manual intervention required.',
          'ANTIGRAVITY_STATE_CORRUPT',
        );
      }
      if (ownershipState === 'ownership_mismatch') {
        throw createRoutingError(
          'Antigravity routing state file references a different config path.',
          'ANTIGRAVITY_OWNERSHIP_PATH_MISMATCH',
        );
      }

      if (ownershipState === 'unmanaged') {
        if (!force) {
          if (before.data.gateway?.enabled === true) {
            throw createRoutingError(
              'Gateway routing in ~/.gemini/config/config.json is not managed by Gemini App Bridge. Use force restore only if you want to remove gateway/models manually.',
              'ANTIGRAVITY_GATEWAY_UNMANAGED',
            );
          }
          return {
            restored: false,
            alreadyDisabled: true,
            status: getStatus(),
            restartRequired: false,
          };
        }

        const nextConfig = { ...before.data };
        delete nextConfig.gateway;
        delete nextConfig.models;
        const expectedRestoredFp = fingerprintManagedFields(nextConfig);

        const recheck = readJsonFileChecked(resolvedConfigPath, {
          maxBytes: MAX_CONFIG_BYTES,
          corruptCode: 'ANTIGRAVITY_CONFIG_CORRUPT',
          allowMissing: true,
        });
        if (recheck.exists !== before.exists || recheck.fingerprint !== before.fingerprint) {
          throw createRoutingError(
            'Antigravity config.json changed during restore. Please retry.',
            'ANTIGRAVITY_CONFIG_CONFLICT',
          );
        }

        if (before.exists) {
          const serialized = `${JSON.stringify(nextConfig, null, 2)}\n`;
          assertSerializedByteLimit(serialized, MAX_CONFIG_BYTES, 'ANTIGRAVITY_CONFIG_TOO_LARGE', 'Antigravity config payload');
          writeJsonAtomic(resolvedConfigPath, nextConfig, {
            mode: 0o600,
            maxBytes: MAX_CONFIG_BYTES,
            tooLargeCode: 'ANTIGRAVITY_CONFIG_TOO_LARGE',
            label: 'Antigravity config payload',
          });
          const verified = readJsonFileChecked(resolvedConfigPath, {
            maxBytes: MAX_CONFIG_BYTES,
            corruptCode: 'ANTIGRAVITY_CONFIG_CORRUPT',
            allowMissing: false,
          });
          if (fingerprintManagedFields(verified.data) !== expectedRestoredFp) {
            throw createRoutingError(
              'Read-back verification of Antigravity config.json failed after restore.',
              'ANTIGRAVITY_CONFIG_VERIFY_FAILED',
            );
          }
        }

        return {
          restored: true,
          forced: true,
          status: getStatus(),
          restartRequired: true,
        };
      }

      if (ownershipState === 'managed_drifted' && !force) {
        throw createRoutingError(
          'Antigravity gateway/models settings in ~/.gemini/config/config.json were modified externally. Automatic restore paused to avoid overwriting your edits; use Force Restore if you want to reset them.',
          'ANTIGRAVITY_CONFIG_DRIFT',
        );
      }

      const nextConfig = { ...before.data };
      if (ownership.data.hasOriginalGateway) {
        nextConfig.gateway = ownership.data.originalGateway;
      } else {
        delete nextConfig.gateway;
      }
      if (ownership.data.hasOriginalModels) {
        nextConfig.models = ownership.data.originalModels;
      } else {
        delete nextConfig.models;
      }
      const expectedRestoredFp = fingerprintManagedFields(nextConfig);

      const shouldWriteConfig = before.exists || Boolean(ownership.data.hasOriginalGateway || ownership.data.hasOriginalModels);
      if (shouldWriteConfig) {
        const serialized = `${JSON.stringify(nextConfig, null, 2)}\n`;
        assertSerializedByteLimit(serialized, MAX_CONFIG_BYTES, 'ANTIGRAVITY_CONFIG_TOO_LARGE', 'Antigravity config payload');

        const recheck = readJsonFileChecked(resolvedConfigPath, {
          maxBytes: MAX_CONFIG_BYTES,
          corruptCode: 'ANTIGRAVITY_CONFIG_CORRUPT',
          allowMissing: true,
        });
        if (recheck.exists !== before.exists || recheck.fingerprint !== before.fingerprint) {
          throw createRoutingError(
            'Antigravity config.json changed during restore. Please retry.',
            'ANTIGRAVITY_CONFIG_CONFLICT',
          );
        }

        writeJsonAtomic(resolvedConfigPath, nextConfig, {
          mode: 0o600,
          maxBytes: MAX_CONFIG_BYTES,
          tooLargeCode: 'ANTIGRAVITY_CONFIG_TOO_LARGE',
          label: 'Antigravity config payload',
        });

        const verified = readJsonFileChecked(resolvedConfigPath, {
          maxBytes: MAX_CONFIG_BYTES,
          corruptCode: 'ANTIGRAVITY_CONFIG_CORRUPT',
          allowMissing: false,
        });
        if (fingerprintManagedFields(verified.data) !== expectedRestoredFp) {
          throw createRoutingError(
            'Read-back verification of Antigravity config.json failed after restore.',
            'ANTIGRAVITY_CONFIG_VERIFY_FAILED',
          );
        }
      }

      try {
        fs.rmSync(resolvedStatePath, { force: true });
      } catch {
        throw createRoutingError(
          'Config restored, but failed to clean up Antigravity routing state file.',
          'ANTIGRAVITY_STATE_CLEANUP_FAILED',
        );
      }

      return {
        restored: true,
        forced: Boolean(ownershipState === 'managed_drifted' && force),
        status: getStatus(),
        restartRequired: true,
      };
    }, { timeoutMs: lockTimeoutMs });
  }

  return {
    configPath: resolvedConfigPath,
    statePath: resolvedStatePath,
    getStatus,
    enable,
    disable,
    inspectRoutingState,
  };
}
