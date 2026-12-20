import { createDirectOpenAiBridge } from './direct-bridge.js';
import {
  resolveDirectBridgeConfigPath,
  readDirectBridgeConfig,
  ensureDirectBridgeConfig,
  setDirectBridgeAutoStart,
  probeDirectBridge,
} from './direct-bridge-config.js';

function codedError(code, message) {
  return Object.assign(new Error(message), { code });
}

/**
 * In-process lifecycle supervisor for the MCP Direct OpenAI Bridge.
 * Manages single-flight startup, leader/follower coordination across MCP instances,
 * seamless follower takeover on leader exit, and clean shutdown without child processes.
 */
export function createDirectBridgeSupervisor({
  authManager,
  routingManager,
  configPath,
  env = process.env,
  version,
  followerPollMs = 3000,
  createBridge = createDirectOpenAiBridge,
  probeBridge = probeDirectBridge,
  ensureConfig = ensureDirectBridgeConfig,
  readConfig = readDirectBridgeConfig,
  setAutoStart = setDirectBridgeAutoStart,
} = {}) {
  const resolvedConfigPath = configPath ?? resolveDirectBridgeConfigPath({ env });

  let mode = 'stopped';
  let bridge = null;
  let activeConfig = null;
  let followerTimer = null;
  let inFlightStart = null;
  let disposed = false;
  let epoch = 0;

  function clearFollowerTimer() {
    if (followerTimer !== null) {
      clearInterval(followerTimer);
      followerTimer = null;
    }
  }

  function startFollowerWatcher() {
    clearFollowerTimer();
    if (disposed || mode !== 'follower') return;
    followerTimer = setInterval(async () => {
      if (disposed || mode !== 'follower' || inFlightStart) return;
      try {
        let cfg = null;
        try {
          cfg = readConfig(resolvedConfigPath);
        } catch {
          cfg = null;
        }
        if (!cfg || cfg.autoStartInMcp !== true) {
          clearFollowerTimer();
          mode = 'stopped';
          activeConfig = null;
          return;
        }
        if (routingManager && !routingManager.getStatus().enabled) {
          clearFollowerTimer();
          mode = 'stopped';
          activeConfig = null;
          return;
        }
        const probe = await probeBridge({
          port: cfg.port,
          apiKey: cfg.apiKey,
          bridgeId: cfg.bridgeId,
          timeoutMs: 800,
        });
        if (disposed || mode !== 'follower' || inFlightStart) return;
        if (!probe.running && !probe.portConflict) {
          ensureStarted({ persistAutoStart: false }).catch(() => {});
        }
      } catch {
        // Ignore transient follower watcher errors.
      }
    }, followerPollMs);
    followerTimer.unref?.();
  }

  async function stopActiveBridge() {
    if (!bridge) return;
    const oldBridge = bridge;
    bridge = null;
    await oldBridge.stop().catch(() => {});
  }

  async function ensureStarted({ persistAutoStart = false } = {}) {
    if (disposed) {
      throw codedError('DIRECT_BRIDGE_DISPOSED', 'Direct Bridge supervisor has been disposed.');
    }
    if (inFlightStart) return inFlightStart;

    const startEpoch = epoch;
    const run = (async () => {
      const cfg = ensureConfig(resolvedConfigPath, persistAutoStart ? { autoStartInMcp: true } : {});
      if (disposed) {
        throw codedError('DIRECT_BRIDGE_DISPOSED', 'Direct Bridge supervisor has been disposed.');
      }

      if (
        mode === 'leader' &&
        bridge &&
        activeConfig?.port === cfg.port &&
        activeConfig?.bridgeId === cfg.bridgeId
      ) {
        const probe = await probeBridge({
          port: cfg.port,
          apiKey: cfg.apiKey,
          bridgeId: cfg.bridgeId,
          timeoutMs: 1200,
        });
        return {
          mode: 'leader',
          running: true,
          port: cfg.port,
          url: probe.url,
          signedIn: probe.signedIn,
          routableModels: probe.routableModels,
          portConflict: false,
        };
      }

      if (bridge) {
        await stopActiveBridge();
      }

      const candidate = createBridge({ authManager, config: cfg, env, version });
      try {
        const info = await candidate.start();
        if (disposed || epoch !== startEpoch) {
          await candidate.stop().catch(() => {});
          if (disposed) {
            throw codedError('DIRECT_BRIDGE_DISPOSED', 'Direct Bridge supervisor has been disposed.');
          }
          return {
            mode: 'stopped',
            running: false,
            port: null,
            url: null,
            portConflict: false,
          };
        }

        clearFollowerTimer();
        bridge = candidate;
        mode = 'leader';
        activeConfig = {
          port: info.port,
          url: info.url,
          bridgeId: cfg.bridgeId,
        };

        const probe = await probeBridge({
          port: info.port,
          apiKey: cfg.apiKey,
          bridgeId: cfg.bridgeId,
          timeoutMs: 1200,
        });
        return {
          mode: 'leader',
          running: true,
          port: info.port,
          url: info.url,
          signedIn: probe.signedIn,
          routableModels: probe.routableModels,
          portConflict: false,
        };
      } catch (err) {
        if (err?.code === 'EADDRINUSE') {
          const probe = await probeBridge({
            port: cfg.port,
            apiKey: cfg.apiKey,
            bridgeId: cfg.bridgeId,
            timeoutMs: 1200,
          });
          if (disposed) {
            throw codedError('DIRECT_BRIDGE_DISPOSED', 'Direct Bridge supervisor has been disposed.');
          }
          if (epoch !== startEpoch) {
            return {
              mode: 'stopped',
              running: false,
              port: null,
              url: null,
              portConflict: false,
            };
          }
          if (probe.running) {
            mode = 'follower';
            activeConfig = {
              port: cfg.port,
              url: probe.url,
              bridgeId: cfg.bridgeId,
            };
            startFollowerWatcher();
            return {
              mode: 'follower',
              running: true,
              port: cfg.port,
              url: probe.url,
              signedIn: probe.signedIn,
              routableModels: probe.routableModels,
              portConflict: false,
            };
          }
          clearFollowerTimer();
          activeConfig = null;
          mode = 'conflict';
          throw codedError(
            'DIRECT_BRIDGE_PORT_CONFLICT',
            `Direct Bridge port ${cfg.port} is occupied by another process.`,
          );
        }
        throw err;
      }
    })();

    inFlightStart = run;
    try {
      return await run;
    } finally {
      if (inFlightStart === run) inFlightStart = null;
    }
  }

  async function autoStartIfEnabled() {
    let cfg;
    try {
      cfg = readConfig(resolvedConfigPath);
    } catch {
      return { started: false, reason: 'config_error' };
    }
    if (!cfg || cfg.autoStartInMcp !== true) {
      return { started: false, reason: 'disabled' };
    }
    if (routingManager) {
      const st = routingManager.getStatus();
      if (!st.enabled || !st.managedByPlugin) {
        return { started: false, reason: 'routing_disabled' };
      }
    }
    const res = await ensureStarted({ persistAutoStart: false });
    return { started: true, ...res };
  }

  async function disableAndStop() {
    epoch += 1;
    clearFollowerTimer();
    try {
      setAutoStart(resolvedConfigPath, false);
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err;
    }
    if (inFlightStart) {
      await inFlightStart.catch(() => {});
    }
    await stopActiveBridge();
    mode = 'stopped';
    activeConfig = null;
  }

  async function dispose() {
    disposed = true;
    epoch += 1;
    clearFollowerTimer();
    if (inFlightStart) {
      await inFlightStart.catch(() => {});
    }
    await stopActiveBridge();
    mode = 'stopped';
    activeConfig = null;
  }

  function getState() {
    return {
      mode,
      running: mode === 'leader' || mode === 'follower',
      port: activeConfig?.port ?? null,
      url: activeConfig?.url ?? null,
      inProcessSupported: true,
    };
  }

  return {
    ensureStarted,
    autoStartIfEnabled,
    disableAndStop,
    dispose,
    getState,
  };
}
