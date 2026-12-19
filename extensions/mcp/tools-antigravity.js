import {
  CONNECTION_MODE_GATEWAY,
  DEFAULT_WORKER_MODEL_AUTO,
} from './settings.js';
import {
  validateAntigravityGatewayUrl as defaultValidateAntigravityGatewayUrl,
} from './antigravity-routing.js';

export function createAntigravityUiActions({
  routingManager,
  settingsStore,
  serverInstanceId,
  gatewayConfigFingerprint,
  resolveRequestRoute,
  probeActiveGateway,
  assertRouteUnchanged,
  buildAccountStructuredState,
  formatFriendlyMcpError,
  loginCommand = 'npx mcp-gemini-app login',
  validateAntigravityGatewayUrl = defaultValidateAntigravityGatewayUrl,
}) {
  function antigravityRoutingSnapshot(settingsState = settingsStore.readState()) {
    const status = routingManager.getStatus();
    const profileName = settingsState?.profile || settingsStore.profile || 'default';
    const supported = Boolean(profileName === 'antigravity' || status.ownershipState !== 'unmanaged');
    if (!supported) {
      return { supported: false };
    }
    const gatewayFingerprint = gatewayConfigFingerprint(settingsState?.gateway) || null;
    let urlEligible = false;
    let urlErrorCode = null;
    let urlErrorMessage = null;
    if (settingsState?.gateway?.url) {
      try {
        validateAntigravityGatewayUrl(settingsState.gateway.url);
        urlEligible = true;
      } catch (err) {
        urlEligible = false;
        urlErrorCode = err?.code || 'INVALID_GATEWAY_URL';
        urlErrorMessage = err?.message || 'Gateway URL is not eligible for Antigravity routing.';
      }
    }
    const hasGatewayApiKey = Boolean(settingsState?.gateway?.apiKey);
    const gatewayModeActive = Boolean(!settingsState?.corrupt && settingsState?.connectionMode === CONNECTION_MODE_GATEWAY);
    const canEnable = Boolean(
      gatewayModeActive &&
      settingsState?.gateway?.url &&
      urlEligible &&
      hasGatewayApiKey &&
      !status.configCorrupt &&
      !status.unmanagedConflict &&
      !status.externallyModified &&
      !status.ownershipCorrupt &&
      !status.ownershipMismatch,
    );
    return {
      supported: true,
      ...status,
      gatewayFingerprint,
      canEnable,
      urlEligible,
      urlErrorCode,
      urlErrorMessage,
      hasGatewayApiKey,
      gatewayModeActive,
    };
  }

  function handleRefreshAntigravityRouting(args = {}, { signal } = {}) {
    const structuredContent = buildAccountStructuredState({ includeLoginUrl: true });
    const agy = antigravityRoutingSnapshot();
    structuredContent.antigravityRouting = agy;
    return {
      content: [
        {
          type: 'text',
          text: agy.enabled
            ? `Antigravity Gateway routing is configured (${agy.configuredUrl || 'unknown URL'}).`
            : 'Antigravity Gateway routing is disabled.',
        },
      ],
      structuredContent,
    };
  }

  async function handleEnableAntigravityRouting(args = {}, { signal } = {}) {
    if (args?.confirmed !== true) {
      throw Object.assign(
        new Error('Explicit user confirmation (`confirmed: true`) is required before writing ~/.gemini/config/config.json.'),
        { code: 'ANTIGRAVITY_CONFIRMATION_REQUIRED' },
      );
    }
    if (
      args?.expected_server_instance_id !== undefined &&
      args.expected_server_instance_id !== serverInstanceId
    ) {
      const msg = '[ANTIGRAVITY_STATE_CHANGED] MCP server reconnected since this panel loaded. Review Antigravity routing and try again.';
      const structuredContent = buildAccountStructuredState({
        errorMessage: msg,
        includeLoginUrl: true,
      });
      structuredContent.antigravityRouting = antigravityRoutingSnapshot();
      return {
        isError: true,
        content: [{ type: 'text', text: msg }],
        structuredContent,
      };
    }
    const settingsState = settingsStore.readState();
    if (settingsState.corrupt) {
      const code = settingsState.corruptKind === 'unsupported_version' ? 'SETTINGS_UNSUPPORTED_VERSION' : 'SETTINGS_CORRUPT';
      throw Object.assign(
        new Error(settingsState.errorMessage || 'Settings file is unreadable or corrupt; reset settings first.'),
        { code },
      );
    }
    if (settingsState.connectionMode !== CONNECTION_MODE_GATEWAY) {
      throw Object.assign(
        new Error('Switch to Gateway Mode and configure your Gateway URL + API key before enabling Antigravity model routing.'),
        { code: 'GATEWAY_MODE_REQUIRED' },
      );
    }
    if (!settingsState.gateway?.url) {
      throw Object.assign(
        new Error('Configure and save your Gateway URL before enabling Antigravity model routing.'),
        { code: 'GATEWAY_NOT_CONFIGURED' },
      );
    }
    if (!settingsState.gateway?.apiKey) {
      throw Object.assign(
        new Error('Save a Gateway API key (a dedicated revocable key is recommended) before enabling Antigravity model routing.'),
        { code: 'ANTIGRAVITY_API_KEY_REQUIRED' },
      );
    }
    // Validate Antigravity's stricter URL policy (HTTPS or loopback HTTP) before probing.
    validateAntigravityGatewayUrl(settingsState.gateway.url);
    const route = resolveRequestRoute(settingsState);
    if (
      args?.expected_gateway_fingerprint !== undefined &&
      args.expected_gateway_fingerprint !== route.gateway.fingerprint
    ) {
      const msg = '[ANTIGRAVITY_STATE_CHANGED] Gateway configuration changed since confirmation. Review Antigravity routing and try again.';
      const structuredContent = buildAccountStructuredState({
        errorMessage: msg,
        includeLoginUrl: true,
      });
      structuredContent.antigravityRouting = antigravityRoutingSnapshot();
      return {
        isError: true,
        content: [{ type: 'text', text: msg }],
        structuredContent,
      };
    }
    let probe;
    try {
      probe = await probeActiveGateway({ gw: route.gateway, signal, timeoutMs: 10_000 });
    } catch (err) {
      if (signal?.aborted) throw err;
      const friendly = formatFriendlyMcpError(err, loginCommand);
      const structuredContent = buildAccountStructuredState({
        gatewayError: friendly,
        errorMessage: `Cannot enable Antigravity routing because the Gateway check failed: ${friendly}`,
        includeLoginUrl: true,
      });
      structuredContent.antigravityRouting = antigravityRoutingSnapshot();
      return {
        isError: true,
        content: [{ type: 'text', text: structuredContent.errorMessage }],
        structuredContent,
      };
    }
    assertRouteUnchanged(route);
    if (probe.mcpQuotaStatus === 'unavailable') {
      const text = '[GATEWAY_ELIGIBILITY_UNAVAILABLE] Cannot verify live Gateway model eligibility because /mcp returned an error or timed out. Retry after the Gateway is healthy.';
      const structuredContent = buildAccountStructuredState({
        gatewayProbe: probe,
        errorMessage: text,
        includeLoginUrl: true,
      });
      structuredContent.antigravityRouting = antigravityRoutingSnapshot();
      return {
        isError: true,
        content: [{ type: 'text', text }],
        structuredContent,
      };
    }
    if (probe.mcpQuotaStatus === 'legacy_ok' && (probe.quotaParsed?.ready === false || probe.quotaParsed?.eligibleAccounts === 0)) {
      const text = '[NO_ROUTABLE_GATEWAY_MODELS] The Gateway reports zero ready accounts right now. Sign in and verify at least one account on the Gateway before enabling Antigravity routing.';
      const structuredContent = buildAccountStructuredState({
        gatewayProbe: probe,
        errorMessage: text,
        includeLoginUrl: true,
      });
      structuredContent.antigravityRouting = antigravityRoutingSnapshot();
      return {
        isError: true,
        content: [{ type: 'text', text }],
        structuredContent,
      };
    }
    let enabledRes;
    try {
      enabledRes = routingManager.enable({
        url: route.gateway.url,
        apiKey: route.gateway.apiKey,
        routableModels: Array.isArray(probe.routableModels) ? probe.routableModels : null,
        discoveredModels: Array.isArray(probe.models) ? probe.models : [],
        preferredDefaultModel:
          route.gateway.defaultModel && route.gateway.defaultModel !== DEFAULT_WORKER_MODEL_AUTO
            ? route.gateway.defaultModel
            : null,
        expectedManagedFingerprint: typeof args?.expected_managed_fingerprint === 'string' ? args.expected_managed_fingerprint : undefined,
        expectedOwnershipState: typeof args?.expected_ownership_state === 'string' ? args.expected_ownership_state : undefined,
      });
    } catch (err) {
      const msg = err?.code ? `[${err.code}] ${err.message}` : (err?.message || 'Failed to update Antigravity config.json.');
      const structuredContent = buildAccountStructuredState({
        gatewayProbe: probe,
        errorMessage: msg,
        includeLoginUrl: true,
      });
      structuredContent.antigravityRouting = antigravityRoutingSnapshot();
      return {
        isError: true,
        content: [{ type: 'text', text: msg }],
        structuredContent,
      };
    }
    const modelCount = enabledRes.status.modelIds.length;
    const defaultId = enabledRes.status.defaultModelId || 'auto';
    const notice = `Antigravity model routing configured (${modelCount} model(s), default: ${defaultId}). Restart Antigravity to apply.`;
    const structuredContent = buildAccountStructuredState({
      gatewayProbe: probe,
      notice,
      noticeKind: 'ok',
      includeLoginUrl: true,
    });
    structuredContent.antigravityRouting = antigravityRoutingSnapshot();
    return {
      content: [{ type: 'text', text: notice }],
      structuredContent,
    };
  }

  function handleDisableAntigravityRouting(args = {}, { signal } = {}) {
    const force = args?.force === true;
    if (force && args?.confirmed !== true) {
      throw Object.assign(
        new Error('Explicit user confirmation (`confirmed: true`) is required for Force Restore.'),
        { code: 'ANTIGRAVITY_CONFIRMATION_REQUIRED' },
      );
    }
    if (
      args?.expected_server_instance_id !== undefined &&
      args.expected_server_instance_id !== serverInstanceId
    ) {
      const msg = '[ANTIGRAVITY_STATE_CHANGED] MCP server reconnected since this panel loaded. Review Antigravity routing and try again.';
      const structuredContent = buildAccountStructuredState({
        errorMessage: msg,
        includeLoginUrl: true,
      });
      structuredContent.antigravityRouting = antigravityRoutingSnapshot();
      return {
        isError: true,
        content: [{ type: 'text', text: msg }],
        structuredContent,
      };
    }
    let disabledRes;
    try {
      disabledRes = routingManager.disable({
        force,
        expectedManagedFingerprint: typeof args?.expected_managed_fingerprint === 'string' ? args.expected_managed_fingerprint : undefined,
        expectedOwnershipState: typeof args?.expected_ownership_state === 'string' ? args.expected_ownership_state : undefined,
      });
    } catch (err) {
      const msg = err?.code ? `[${err.code}] ${err.message}` : (err?.message || 'Failed to restore Antigravity config.json.');
      const structuredContent = buildAccountStructuredState({
        errorMessage: msg,
        includeLoginUrl: true,
      });
      structuredContent.antigravityRouting = antigravityRoutingSnapshot();
      return {
        isError: true,
        content: [{ type: 'text', text: msg }],
        structuredContent,
      };
    }
    const notice = disabledRes.alreadyDisabled
      ? 'Antigravity Gateway routing is already disabled.'
      : 'Antigravity Gateway routing disabled and previous config restored. Restart Antigravity to apply.';
    const structuredContent = buildAccountStructuredState({
      notice,
      noticeKind: disabledRes.alreadyDisabled ? 'info' : 'ok',
      includeLoginUrl: true,
    });
    structuredContent.antigravityRouting = antigravityRoutingSnapshot();
    return {
      content: [{ type: 'text', text: notice }],
      structuredContent,
    };
  }

  return {
    antigravityRoutingSnapshot,
    handleRefreshAntigravityRouting,
    handleEnableAntigravityRouting,
    handleDisableAntigravityRouting,
  };
}
