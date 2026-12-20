import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DEFAULT_MCP_HOME_DIRNAME } from './auth.js';

export const DEFAULT_DIRECT_BRIDGE_PORT = 49690;
export const DIRECT_BRIDGE_SERVICE_ID = 'mcp-gemini-app-direct-bridge';
export const DIRECT_BRIDGE_FILENAME = 'direct-bridge.json';

function codedError(code, message) {
  return Object.assign(new Error(message), { code });
}

function isValidPort(port) {
  return Number.isSafeInteger(port) && port >= 1024 && port <= 65535;
}

export function resolveDirectBridgeConfigPath({ env = process.env, homeDir = os.homedir() } = {}) {
  const homeOverride = typeof env?.GEMINI_MCP_HOME === 'string' ? env.GEMINI_MCP_HOME.trim() : '';
  const mcpHome = homeOverride
    ? path.resolve(homeOverride)
    : path.join(homeDir || os.homedir(), DEFAULT_MCP_HOME_DIRNAME);
  return path.join(mcpHome, DIRECT_BRIDGE_FILENAME);
}

export function readDirectBridgeConfig(configPath) {
  let stat;
  try {
    stat = fs.lstatSync(configPath);
  } catch (err) {
    if (err?.code === 'ENOENT') return null;
    throw err;
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw codedError('DIRECT_BRIDGE_CONFIG_UNSAFE', `Refusing unsafe direct bridge config path: ${configPath}`);
  }
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch {
    throw codedError('DIRECT_BRIDGE_CONFIG_CORRUPT', `Corrupt direct bridge config JSON: ${configPath}`);
  }
  if (
    !raw ||
    typeof raw !== 'object' ||
    Array.isArray(raw) ||
    raw.version !== 1 ||
    typeof raw.bridgeId !== 'string' ||
    !raw.bridgeId.trim() ||
    typeof raw.apiKey !== 'string' ||
    !raw.apiKey.trim() ||
    !isValidPort(raw.port)
  ) {
    throw codedError('DIRECT_BRIDGE_CONFIG_CORRUPT', `Invalid direct bridge config schema: ${configPath}`);
  }
  return { ...raw, autoStartInMcp: raw.autoStartInMcp === true };
}

function writeDirectBridgeConfigAtomic(configPath, data) {
  const dir = path.dirname(configPath);
  const dirStat = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (dirStat?.isSymbolicLink()) {
    throw codedError('DIRECT_BRIDGE_CONFIG_UNSAFE', `Refusing symlinked direct bridge directory: ${dir}`);
  }
  if (!dirStat) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  try {
    fs.chmodSync(dir, 0o700);
  } catch {}
  const tmpPath = `${configPath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2) + '\n', {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'wx',
    });
    try {
      fs.chmodSync(tmpPath, 0o600);
    } catch {}
    fs.renameSync(tmpPath, configPath);
  } catch (err) {
    try {
      fs.unlinkSync(tmpPath);
    } catch {}
    throw err;
  }
}

export function ensureDirectBridgeConfig(configPath, { port, autoStartInMcp } = {}) {
  const validPort = isValidPort(port) ? port : null;
  const existing = readDirectBridgeConfig(configPath);
  if (existing) {
    const nextPort = validPort !== null ? validPort : existing.port;
    const nextAutoStart = typeof autoStartInMcp === 'boolean' ? autoStartInMcp : existing.autoStartInMcp;
    if (nextPort !== existing.port || nextAutoStart !== existing.autoStartInMcp) {
      const updated = {
        ...existing,
        port: nextPort,
        autoStartInMcp: nextAutoStart,
        updatedAt: new Date().toISOString(),
      };
      writeDirectBridgeConfigAtomic(configPath, updated);
      return updated;
    }
    return existing;
  }
  const nowIso = new Date().toISOString();
  const created = {
    version: 1,
    bridgeId: crypto.randomBytes(16).toString('hex'),
    port: validPort ?? DEFAULT_DIRECT_BRIDGE_PORT,
    apiKey: 'gab_' + crypto.randomBytes(24).toString('hex'),
    autoStartInMcp: autoStartInMcp === true,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  writeDirectBridgeConfigAtomic(configPath, created);
  return created;
}

export function setDirectBridgeAutoStart(configPath, enabled) {
  const existing = readDirectBridgeConfig(configPath);
  if (!existing) return null;
  const nextEnabled = Boolean(enabled);
  if (existing.autoStartInMcp === nextEnabled) return existing;
  const updated = {
    ...existing,
    autoStartInMcp: nextEnabled,
    updatedAt: new Date().toISOString(),
  };
  writeDirectBridgeConfigAtomic(configPath, updated);
  return updated;
}

export function probeDirectBridge({ port, apiKey, bridgeId, timeoutMs = 1500, signal } = {}) {
  const url = `http://127.0.0.1:${port}`;
  return new Promise((resolve) => {
    let settled = false;
    let timer = null;
    let req = null;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve(result);
    };

    const failUnreachable = (reason) => {
      try { req?.destroy(); } catch {}
      finish({ running: false, portConflict: false, url, port, reason: reason || 'UNREACHABLE' });
    };

    const onAbort = () => failUnreachable('ABORT_ERR');

    if (signal?.aborted) {
      finish({ running: false, portConflict: false, url, port, reason: 'ABORT_ERR' });
      return;
    }

    if (!Number.isSafeInteger(port) || port < 1 || port > 65535 || typeof apiKey !== 'string' || !apiKey) {
      finish({ running: false, portConflict: false, url, port, reason: 'INVALID_CONFIG' });
      return;
    }

    signal?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => failUnreachable('ETIMEDOUT'), timeoutMs);
    timer.unref?.();

    req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: '/health',
        method: 'GET',
        agent: false,
        headers: {
          Host: `127.0.0.1:${port}`,
          Authorization: `Bearer ${apiKey}`,
        },
      },
      (res) => {
        const chunks = [];
        let totalBytes = 0;
        res.on('data', (chunk) => {
          totalBytes += chunk.length;
          if (totalBytes <= 64 * 1024) chunks.push(chunk);
        });
        res.on('end', () => {
          if (res.statusCode !== 200 || totalBytes > 64 * 1024) {
            finish({ running: false, portConflict: true, url, port, reason: 'PORT_OCCUPIED_BY_OTHER_SERVICE' });
            return;
          }
          let body;
          try {
            body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          } catch {
            finish({ running: false, portConflict: true, url, port, reason: 'PORT_OCCUPIED_BY_OTHER_SERVICE' });
            return;
          }
          if (
            !body ||
            typeof body !== 'object' ||
            body.ok !== true ||
            body.service !== DIRECT_BRIDGE_SERVICE_ID ||
            body.bridgeId !== bridgeId
          ) {
            finish({ running: false, portConflict: true, url, port, reason: 'PORT_OCCUPIED_BY_OTHER_SERVICE' });
            return;
          }
          finish({
            running: true,
            portConflict: false,
            url,
            port,
            signedIn: Boolean(body.signedIn),
            subscriptionTier: body.subscriptionTier || 'unknown',
            routableModels: Array.isArray(body.routableModels) ? body.routableModels : [],
            version: body.version || null,
          });
        });
        res.on('error', (err) => failUnreachable(err?.code));
      },
    );

    req.on('error', (err) => failUnreachable(err?.code));
    req.end();
  });
}
