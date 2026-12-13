export const ACCOUNT_APP_URI = 'ui://gemini-app/account.html';
export const ACCOUNT_APP_MIME_TYPE = 'text/html;profile=mcp-app';

export const ACCOUNT_APP_RESOURCE = Object.freeze({
  uri: ACCOUNT_APP_URI,
  name: 'Gemini App Account & Quota',
  description: 'Interactive OAuth sign-in, subscription tier, and live quota panel for mcp-gemini-app.',
  mimeType: ACCOUNT_APP_MIME_TYPE,
  _meta: {
    ui: {
      prefersBorder: false,
    },
  },
});

const ACCOUNT_APP_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Gemini App</title>
<style>
  :root {
    --bg: var(--color-background-primary, #ffffff);
    --bg-card: var(--color-background-secondary, #f6f7f9);
    --bg-subtle: var(--color-background-tertiary, #eef0f4);
    --fg: var(--color-text-primary, #17191c);
    --fg-muted: var(--color-text-secondary, #5a6270);
    --fg-faint: var(--color-text-tertiary, #7a8394);
    --border: var(--color-border-primary, #dfe3ea);
    --border-subtle: var(--color-border-secondary, #eceff4);
    --accent: var(--color-ring-primary, #2563eb);
    --ok-bg: var(--color-background-success, #e8f7ee);
    --ok-fg: var(--color-text-success, #157347);
    --warn-bg: var(--color-background-warning, #fef3c7);
    --warn-fg: var(--color-text-warning, #92400e);
    --err-bg: var(--color-background-danger, #fee2e2);
    --err-fg: var(--color-text-danger, #b91c1c);
    --info-bg: var(--color-background-info, #e0edff);
    --info-fg: var(--color-text-info, #1d4ed8);
    --font: var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
    --radius: 12px;
  }
  @media (prefers-color-scheme: dark) {
    :root:not([data-theme="light"]) {
      --bg: var(--color-background-primary, #14161a);
      --bg-card: var(--color-background-secondary, #1c1f26);
      --bg-subtle: var(--color-background-tertiary, #252932);
      --fg: var(--color-text-primary, #f1f3f7);
      --fg-muted: var(--color-text-secondary, #9aa3b2);
      --fg-faint: var(--color-text-tertiary, #737c8c);
      --border: var(--color-border-primary, #2e3440);
      --border-subtle: var(--color-border-secondary, #242933);
      --accent: var(--color-ring-primary, #60a5fa);
      --ok-bg: var(--color-background-success, rgba(22, 163, 74, 0.18));
      --ok-fg: var(--color-text-success, #4ade80);
      --warn-bg: var(--color-background-warning, rgba(217, 119, 6, 0.2));
      --warn-fg: var(--color-text-warning, #fbbf24);
      --err-bg: var(--color-background-danger, rgba(220, 38, 38, 0.2));
      --err-fg: var(--color-text-danger, #f87171);
      --info-bg: var(--color-background-info, rgba(59, 130, 246, 0.2));
      --info-fg: var(--color-text-info, #93c5fd);
    }
  }
  :root[data-theme="dark"] {
    --bg: var(--color-background-primary, #14161a);
    --bg-card: var(--color-background-secondary, #1c1f26);
    --bg-subtle: var(--color-background-tertiary, #252932);
    --fg: var(--color-text-primary, #f1f3f7);
    --fg-muted: var(--color-text-secondary, #9aa3b2);
    --fg-faint: var(--color-text-tertiary, #737c8c);
    --border: var(--color-border-primary, #2e3440);
    --border-subtle: var(--color-border-secondary, #242933);
    --accent: var(--color-ring-primary, #60a5fa);
    --ok-bg: var(--color-background-success, rgba(22, 163, 74, 0.18));
    --ok-fg: var(--color-text-success, #4ade80);
    --warn-bg: var(--color-background-warning, rgba(217, 119, 6, 0.2));
    --warn-fg: var(--color-text-warning, #fbbf24);
    --err-bg: var(--color-background-danger, rgba(220, 38, 38, 0.2));
    --err-fg: var(--color-text-danger, #f87171);
    --info-bg: var(--color-background-info, rgba(59, 130, 246, 0.2));
    --info-fg: var(--color-text-info, #93c5fd);
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: var(--bg);
    color: var(--fg);
    font-family: var(--font);
    font-size: 13px;
    line-height: 1.45;
    -webkit-font-smoothing: antialiased;
  }
  .wrap {
    padding: 14px;
    max-width: 560px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .logo {
    width: 36px;
    height: 36px;
    border-radius: 10px;
    object-fit: cover;
    border: 1px solid var(--border);
    flex-shrink: 0;
  }
  .title { font-weight: 650; font-size: 14px; letter-spacing: -0.01em; }
  .subtitle { font-size: 11.5px; color: var(--fg-muted); }
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 9px;
    border-radius: 999px;
    font-size: 11.5px;
    font-weight: 600;
    white-space: nowrap;
  }
  .pill.ok { background: var(--ok-bg); color: var(--ok-fg); }
  .pill.warn { background: var(--warn-bg); color: var(--warn-fg); }
  .pill.info { background: var(--info-bg); color: var(--info-fg); }
  .pill.muted { background: var(--bg-subtle); color: var(--fg-muted); }
  .dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
  .card {
    background: var(--bg-card);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 13px 14px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .section-title {
    font-size: 11.5px;
    font-weight: 650;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--fg-muted);
  }
  .banner {
    padding: 9px 11px;
    border-radius: 8px;
    font-size: 12px;
    line-height: 1.4;
    word-break: break-word;
  }
  .banner.err { background: var(--err-bg); color: var(--err-fg); }
  .banner.info { background: var(--info-bg); color: var(--info-fg); }
  .banner.ok { background: var(--ok-bg); color: var(--ok-fg); }
  .btn-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  button {
    appearance: none;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--fg);
    border-radius: 8px;
    padding: 7px 12px;
    font: inherit;
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    transition: opacity 0.12s ease, border-color 0.12s ease;
  }
  button:hover:not(:disabled) { border-color: var(--accent); }
  button:disabled { opacity: 0.55; cursor: not-allowed; }
  button.primary { background: var(--accent); border-color: var(--accent); color: #ffffff; }
  button.primary:hover:not(:disabled) { opacity: 0.92; }
  button.danger { color: var(--err-fg); border-color: transparent; background: var(--err-bg); }
  button.sm { padding: 4px 9px; font-size: 11.5px; }
  .check-row {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    font-size: 12px;
    color: var(--fg-muted);
    cursor: pointer;
  }
  .check-row input { margin-top: 2px; }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; }
  .chip {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    padding: 3px 8px;
    border-radius: 6px;
    background: var(--bg-subtle);
    border: 1px solid var(--border-subtle);
    color: var(--fg);
  }
  .quota-list { display: flex; flex-direction: column; gap: 9px; }
  .quota-row { display: flex; flex-direction: column; gap: 4px; }
  .quota-meta {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
    font-size: 12px;
  }
  .quota-label { font-weight: 600; }
  .quota-val { color: var(--fg-muted); font-variant-numeric: tabular-nums; font-size: 11.5px; }
  .bar-track { height: 7px; border-radius: 999px; background: var(--bg-subtle); overflow: hidden; }
  .bar-fill { height: 100%; border-radius: 999px; background: var(--ok-fg); transition: width 0.25s ease; }
  .bar-fill.warn { background: var(--warn-fg); }
  .bar-fill.err { background: var(--err-fg); }
  details { border-top: 1px solid var(--border-subtle); padding-top: 8px; }
  summary { font-size: 12px; color: var(--fg-muted); cursor: pointer; user-select: none; }
  .input-row { display: flex; gap: 6px; margin-top: 8px; }
  input[type="text"] {
    flex: 1;
    min-width: 0;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--fg);
    border-radius: 8px;
    padding: 6px 9px;
    font: inherit;
    font-size: 12px;
  }
  input[type="text"]:focus { outline: 2px solid var(--accent); outline-offset: -1px; }
  .foot { font-size: 11px; color: var(--fg-faint); line-height: 1.45; }
  .spinner {
    width: 13px;
    height: 13px;
    border: 2px solid var(--border);
    border-top-color: var(--accent);
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
    flex-shrink: 0;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
</style>
</head>
<body>
<div id="root" class="wrap"></div>
<script>
(() => {
  const PROTOCOL_VERSION = '2026-01-26';
  const AVATAR_DATA_URI = 'data:image/jpeg;base64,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';
  const RPC_TIMEOUT_MS = 15000;
  const POLL_DELAY_MS = 1500;
  const root = document.getElementById('root');

  const idPrefix = (() => {
    try {
      const buf = new Uint32Array(2);
      crypto.getRandomValues(buf);
      return buf[0].toString(36) + buf[1].toString(36) + '-';
    } catch {
      return Math.random().toString(36).slice(2, 10) + '-';
    }
  })();

  let nextId = 1;
  let snapshotSeq = 0;
  const pendingRpc = new Map();
  let trustedHostOrigin = null;
  let initialized = false;
  let disposed = false;
  let receivedInitialResult = false;
  let bootstrapTimer = null;
  let pollTimer = null;
  let pollInFlight = false;
  let resizeObserver = null;
  let activePendingFlowDomId = null;

  let state = {
    loading: true,
    busy: false,
    signedIn: false,
    readOnlyExternal: false,
    accountEpoch: 0,
    subscriptionTier: 'unknown',
    tierLabel: 'Unknown',
    tierConfirmed: false,
    eligibleModels: [],
    quotaRows: [],
    quotaError: null,
    pendingLogin: null,
    acceptTerms: false,
    switchPromptOpen: false,
    callbackInput: '',
    confirmLogout: false,
    banner: null,
  };

  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'class') node.className = v;
        else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
        else if (k in node && k !== 'list' && k !== 'type') node[k] = v;
        else node.setAttribute(k, v === true ? '' : String(v));
      }
    }
    for (const child of children) {
      if (child === undefined || child === null || child === false) continue;
      node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    }
    return node;
  }

  function isTrustedGoogleAuthUrl(raw) {
    if (typeof raw !== 'string' || !raw || raw.length > 4096) return false;
    try {
      const u = new URL(raw);
      return u.protocol === 'https:' && u.hostname === 'accounts.google.com' && u.pathname.startsWith('/o/oauth2/');
    } catch {
      return false;
    }
  }

  function applyHostContext(ctx) {
    if (!ctx || typeof ctx !== 'object') return;
    if (ctx.theme === 'dark' || ctx.theme === 'light') {
      document.documentElement.setAttribute('data-theme', ctx.theme);
    }
    const vars = ctx.styles && ctx.styles.variables;
    if (vars && typeof vars === 'object') {
      for (const [key, value] of Object.entries(vars)) {
        if (typeof key === 'string' && key.startsWith('--') && typeof value === 'string') {
          document.documentElement.style.setProperty(key, value);
        }
      }
    }
  }

  function postRpc(payload) {
    if (disposed) return;
    window.parent.postMessage(payload, trustedHostOrigin || '*');
  }

  function sendRequest(method, params, timeoutMs = RPC_TIMEOUT_MS) {
    if (disposed) return Promise.reject(new Error('View disposed'));
    const id = idPrefix + String(nextId++);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!pendingRpc.has(id)) return;
        pendingRpc.delete(id);
        reject(new Error('Host request timed out'));
      }, timeoutMs);
      pendingRpc.set(id, {
        resolve: (val) => { clearTimeout(timer); resolve(val); },
        reject: (err) => { clearTimeout(timer); reject(err); },
      });
      postRpc({ jsonrpc: '2.0', id, method, params: params || {} });
    });
  }

  function sendNotification(method, params) {
    postRpc({ jsonrpc: '2.0', method, params: params || {} });
  }

  function reportSize() {
    if (!initialized || disposed) return;
    const rect = document.documentElement.getBoundingClientRect();
    const height = Math.ceil(Math.max(document.body.scrollHeight, rect.height));
    const width = Math.ceil(rect.width);
    if (height > 0) {
      sendNotification('ui/notifications/size-changed', { width, height });
    }
  }

  function clearPolling() {
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  }

  function scheduleNextPoll() {
    clearPolling();
    if (disposed) return;
    const isPending = Boolean(state.pendingLogin && (state.pendingLogin.state === 'pending' || state.pendingLogin.state === 'finalizing'));
    if (!isPending) return;
    pollTimer = setTimeout(async () => {
      pollTimer = null;
      if (disposed || pollInFlight || state.busy) {
        scheduleNextPoll();
        return;
      }
      pollInFlight = true;
      try {
        await callTool('gemini_account_ui_action', { action: 'poll' }, { silent: true });
      } catch {
        // Retry on next cycle while still pending.
      } finally {
        pollInFlight = false;
        scheduleNextPoll();
      }
    }, POLL_DELAY_MS);
  }

  function teardown() {
    if (disposed) return;
    disposed = true;
    clearPolling();
    if (bootstrapTimer) {
      clearTimeout(bootstrapTimer);
      bootstrapTimer = null;
    }
    if (resizeObserver) {
      try { resizeObserver.disconnect(); } catch {}
      resizeObserver = null;
    }
    for (const waiter of pendingRpc.values()) {
      try { waiter.reject(new Error('View closed')); } catch {}
    }
    pendingRpc.clear();
  }

  function applyStructured(data, seq) {
    if (disposed || !data || typeof data !== 'object') return;
    if (seq !== undefined && seq < snapshotSeq) return;
    if (seq !== undefined) snapshotSeq = seq;

    const prevFlowId = state.pendingLogin && state.pendingLogin.flowId;
    const prevFlowState = state.pendingLogin && state.pendingLogin.state;
    const prevEpoch = state.accountEpoch;
    const wasPending = prevFlowState === 'pending' || prevFlowState === 'finalizing';
    const wasSignedIn = state.signedIn;

    state.loading = false;
    if (typeof data.signedIn === 'boolean') state.signedIn = data.signedIn;
    if (typeof data.readOnlyExternal === 'boolean') state.readOnlyExternal = data.readOnlyExternal;
    if (typeof data.accountEpoch === 'number') state.accountEpoch = data.accountEpoch;
    if (typeof data.subscriptionTier === 'string') state.subscriptionTier = data.subscriptionTier;
    if (typeof data.tierLabel === 'string') state.tierLabel = data.tierLabel;
    if (typeof data.tierConfirmed === 'boolean') state.tierConfirmed = data.tierConfirmed;
    if (Array.isArray(data.eligibleModels)) state.eligibleModels = data.eligibleModels;
    if (Array.isArray(data.quotaRows)) state.quotaRows = data.quotaRows;
    if ('quotaError' in data) state.quotaError = data.quotaError || null;
    if ('pendingLogin' in data) state.pendingLogin = data.pendingLogin || null;

    const nextFlowId = state.pendingLogin && state.pendingLogin.flowId;
    const nextPending = Boolean(state.pendingLogin && (state.pendingLogin.state === 'pending' || state.pendingLogin.state === 'finalizing'));

    if (!nextPending || nextFlowId !== prevFlowId) {
      state.callbackInput = '';
      state.acceptTerms = false;
      state.switchPromptOpen = false;
    }
    if (!state.signedIn) {
      state.confirmLogout = false;
      state.switchPromptOpen = false;
    }

    if (data.errorMessage) {
      state.banner = { kind: 'err', text: String(data.errorMessage) };
    } else if (data.notice) {
      state.banner = { kind: data.noticeKind || 'info', text: String(data.notice) };
    } else if (wasPending && !nextPending && state.signedIn) {
      state.banner = { kind: 'ok', text: 'Signed in to Google Gemini.' };
    }

    const samePendingFlow =
      nextPending &&
      activePendingFlowDomId !== null &&
      activePendingFlowDomId === nextFlowId &&
      prevFlowState === (state.pendingLogin && state.pendingLogin.state);

    if (!samePendingFlow) {
      render();
    } else {
      updateBannerOnly();
    }

    scheduleNextPoll();

    const accountChanged = state.signedIn && (!wasSignedIn || state.accountEpoch !== prevEpoch);
    if (wasPending && accountChanged && !state.quotaRows.length) {
      callTool('gemini_account_ui_action', { action: 'refresh_quota' }, { silent: true }).catch(() => {});
    }
  }

  async function callTool(name, args, { silent = false } = {}) {
    const reqSeq = ++snapshotSeq;
    if (!silent) {
      state.busy = true;
      state.banner = null;
      render();
    }
    try {
      const res = await sendRequest('tools/call', { name, arguments: args || {} });
      if (disposed) return res;
      if (res && res.structuredContent) {
        applyStructured(res.structuredContent, reqSeq);
      } else if (res && res.isError) {
        state.loading = false;
        const text = (res.content && res.content[0] && res.content[0].text) || 'Operation failed';
        state.banner = { kind: 'err', text };
        render();
      } else if (state.loading) {
        state.loading = false;
        render();
      }
      return res;
    } catch (err) {
      if (!disposed) {
        state.loading = false;
        if (!silent) {
          state.banner = { kind: 'err', text: (err && err.message) || 'Request failed' };
          render();
        } else if (state.loading) {
          render();
        }
      }
      throw err;
    } finally {
      if (!silent && !disposed) {
        state.busy = false;
        render();
      }
    }
  }

  async function openExternalUrl(url) {
    if (!isTrustedGoogleAuthUrl(url)) {
      state.banner = { kind: 'err', text: 'Refused to open an untrusted sign-in URL.' };
      render();
      return;
    }
    try {
      const res = await sendRequest('ui/open-link', { url });
      if (res && res.isError) {
        state.banner = { kind: 'info', text: 'Browser did not auto-open. Click "Copy Link" below and open it in your browser.' };
        render();
      }
    } catch {
      state.banner = { kind: 'info', text: 'Browser did not auto-open. Click "Copy Link" below and open it in your browser.' };
      render();
    }
  }

  async function onSignIn() {
    const acceptTerms = state.acceptTerms === true;
    // Reset per-attempt consent immediately so Switch Account never carries consent across accounts.
    state.acceptTerms = false;
    state.switchPromptOpen = false;
    const res = await callTool('gemini_account_ui_action', { action: 'login', accept_terms: acceptTerms });
    const authUrl = res && res.structuredContent && res.structuredContent.pendingLogin && res.structuredContent.pendingLogin.authorizationUrl;
    if (authUrl) {
      await openExternalUrl(authUrl);
    }
  }

  async function onSubmitCallback() {
    const val = (state.callbackInput || '').trim();
    if (!val || state.busy) return;
    const flowId = state.pendingLogin && state.pendingLogin.flowId;
    const res = await callTool('gemini_account_ui_action', {
      action: 'complete_callback',
      ...(flowId ? { flow_id: flowId } : {}),
      callback_url: val,
    });
    if (res && res.structuredContent && res.structuredContent.signedIn) {
      state.callbackInput = '';
      render();
    }
  }

  async function onCancelLogin() {
    const flowId = state.pendingLogin && state.pendingLogin.flowId;
    state.acceptTerms = false;
    state.callbackInput = '';
    await callTool('gemini_account_ui_action', { action: 'cancel_login', ...(flowId ? { flow_id: flowId } : {}) });
  }

  async function onLogout() {
    if (!state.confirmLogout) {
      state.confirmLogout = true;
      render();
      return;
    }
    state.confirmLogout = false;
    await callTool('gemini_account_ui_action', { action: 'logout' });
  }

  function renderQuotaRow(row) {
    const hasPct = typeof row.remainingPercent === 'number' && Number.isFinite(row.remainingPercent);
    const pct = hasPct ? Math.max(0, Math.min(100, Math.round(row.remainingPercent))) : null;
    const fillClass = pct === null ? '' : pct <= 15 ? 'err' : pct <= 35 ? 'warn' : '';
    const rightParts = [];
    if (pct !== null) rightParts.push(pct + '% left');
    else if (row.valueText) rightParts.push(String(row.valueText));
    if (row.resetText) rightParts.push('resets ' + String(row.resetText));
    let track = null;
    if (pct !== null) {
      const fill = el('div', { class: 'bar-fill ' + fillClass });
      fill.style.width = pct + '%';
      track = el('div', { class: 'bar-track' }, fill);
    }
    return el('div', { class: 'quota-row' },
      el('div', { class: 'quota-meta' },
        el('span', { class: 'quota-label' }, String(row.label || 'Usage window')),
        el('span', { class: 'quota-val' }, rightParts.join(' · ') || 'Available'),
      ),
      track,
    );
  }

  function updateBannerOnly() {
    const existing = root.querySelector('[data-role="banner"]');
    if (state.banner) {
      const node = el('div', { class: 'banner ' + state.banner.kind, 'data-role': 'banner' }, state.banner.text);
      if (existing) existing.replaceWith(node);
      else if (root.children.length > 1) root.insertBefore(node, root.children[1]);
      else root.appendChild(node);
    } else if (existing) {
      existing.remove();
    }
    reportSize();
  }

  function render() {
    root.textContent = '';
    const isPending = Boolean(state.pendingLogin && (state.pendingLogin.state === 'pending' || state.pendingLogin.state === 'finalizing'));
    activePendingFlowDomId = isPending ? (state.pendingLogin.flowId || null) : null;

    const pillClass = isPending ? 'info' : state.signedIn ? 'ok' : 'muted';
    const pillText = isPending
      ? (state.pendingLogin.state === 'finalizing' ? 'Finishing sign-in…' : 'Signing in…')
      : state.signedIn
        ? (state.tierLabel && state.tierLabel !== 'Unknown' ? state.tierLabel : 'Signed in')
        : 'Not signed in';

    root.appendChild(
      el('div', { class: 'header' },
        el('div', { class: 'brand' },
          el('img', { class: 'logo', src: AVATAR_DATA_URI, alt: 'Gemini App' }),
          el('div', null,
            el('div', { class: 'title' }, 'Gemini App'),
            el('div', { class: 'subtitle' }, 'OAuth HTTP/2 · Separate Gemini App quota'),
          ),
        ),
        el('span', { class: 'pill ' + pillClass }, el('span', { class: 'dot' }), pillText),
      ),
    );

    if (state.banner) {
      root.appendChild(el('div', { class: 'banner ' + state.banner.kind, 'data-role': 'banner' }, state.banner.text));
    }

    if (state.loading) {
      root.appendChild(
        el('div', { class: 'card' },
          el('div', { class: 'btn-row' }, el('span', { class: 'spinner' }), el('span', null, 'Checking Gemini App account status…')),
        ),
      );
      reportSize();
      return;
    }

    if (isPending) {
      const rawUrl = state.pendingLogin.authorizationUrl || '';
      const safeAuthUrl = isTrustedGoogleAuthUrl(rawUrl) ? rawUrl : '';
      const isFinalizing = state.pendingLogin.state === 'finalizing';
      const copyBtn = el('button', {
        type: 'button',
        disabled: !safeAuthUrl || isFinalizing,
        onclick: async () => {
          try {
            await navigator.clipboard.writeText(safeAuthUrl);
            state.banner = { kind: 'ok', text: 'Sign-in URL copied to clipboard.' };
            updateBannerOnly();
          } catch {
            state.banner = { kind: 'info', text: safeAuthUrl };
            updateBannerOnly();
          }
        },
      }, 'Copy Link');

      const callbackInput = el('input', {
        type: 'text',
        placeholder: 'http://localhost:.../callback?state=...&code=...',
        value: state.callbackInput,
        oninput: (e) => { state.callbackInput = e.target.value; },
        onkeydown: (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            onSubmitCallback();
          }
        },
      });

      root.appendChild(
        el('div', { class: 'card' },
          el('div', { class: 'btn-row' },
            el('span', { class: 'spinner' }),
            el('strong', null, isFinalizing ? 'Exchanging scoped Gemini token…' : 'Waiting for Google sign-in in your browser…'),
          ),
          el('div', { class: 'subtitle' }, isFinalizing
            ? 'Almost done. Verifying subscription tier and saving local credentials.'
            : 'Finish signing in on Google. This panel updates automatically once the localhost callback completes.'),
          el('div', { class: 'btn-row' },
            el('button', { type: 'button', class: 'primary', disabled: state.busy || !safeAuthUrl || isFinalizing, onclick: () => openExternalUrl(safeAuthUrl) }, 'Open Google Sign-In'),
            copyBtn,
            el('button', { type: 'button', disabled: state.busy, onclick: onCancelLogin }, 'Cancel'),
          ),
          !isFinalizing
            ? el('details', null,
                el('summary', null, 'Headless / SSH? Paste localhost redirect URL'),
                el('div', { class: 'input-row' },
                  callbackInput,
                  el('button', { type: 'button', class: 'primary sm', disabled: state.busy, onclick: onSubmitCallback }, 'Submit'),
                ),
              )
            : null,
        ),
      );
    } else if (!state.signedIn) {
      root.appendChild(
        el('div', { class: 'card' },
          el('div', null, 'Sign in with your Google account to use Gemini 4 Neon, Carbon, Hydrogen, and Google Search from Antigravity using your Gemini App subscription quota.'),
          el('label', { class: 'check-row' },
            el('input', {
              type: 'checkbox',
              checked: state.acceptTerms,
              onchange: (e) => { state.acceptTerms = Boolean(e.target.checked); },
            }),
            el('span', null, 'Also submit Gemini main-service terms acceptance for this sign-in (only needed if Google prompts for ToS consent).'),
          ),
          el('div', { class: 'btn-row' },
            el('button', { type: 'button', class: 'primary', disabled: state.busy, onclick: onSignIn }, state.busy ? 'Starting…' : 'Sign in with Google'),
          ),
        ),
      );
    } else {
      const modelsSection = state.eligibleModels.length
        ? el('div', { class: 'chips' }, ...state.eligibleModels.map((m) => el('span', { class: 'chip' }, String(m))))
        : el('div', { class: 'subtitle' }, 'Subscription tier not yet confirmed. Click Refresh to detect eligible models.');

      const quotaContent = state.quotaRows.length
        ? el('div', { class: 'quota-list' }, ...state.quotaRows.map(renderQuotaRow))
        : el('div', { class: 'subtitle' }, state.quotaError || 'Click Refresh to fetch live Google Gemini rolling usage windows.');

      root.appendChild(
        el('div', { class: 'card' },
          el('div', { class: 'section-head' },
            el('span', { class: 'section-title' }, 'Subscription & Eligible Models'),
            el('span', { class: 'subtitle' }, state.tierConfirmed ? state.tierLabel : 'Unconfirmed'),
          ),
          modelsSection,
        ),
      );

      root.appendChild(
        el('div', { class: 'card' },
          el('div', { class: 'section-head' },
            el('span', { class: 'section-title' }, 'Live Quota'),
            el('button', {
              type: 'button',
              class: 'sm',
              disabled: state.busy,
              onclick: () => callTool('gemini_account_ui_action', { action: 'refresh_quota' }),
            }, state.busy ? 'Refreshing…' : 'Refresh'),
          ),
          quotaContent,
        ),
      );

      if (state.readOnlyExternal) {
        root.appendChild(
          el('div', { class: 'banner info' }, 'Using a read-only external auth file (GEMINI_MCP_AUTH_PATH). Sign-in and sign-out are managed externally.'),
        );
      } else {
        if (state.switchPromptOpen) {
          root.appendChild(
            el('div', { class: 'card' },
              el('div', { class: 'section-title' }, 'Switch Google Account'),
              el('label', { class: 'check-row' },
                el('input', {
                  type: 'checkbox',
                  checked: state.acceptTerms,
                  onchange: (e) => { state.acceptTerms = Boolean(e.target.checked); },
                }),
                el('span', null, 'Also submit Gemini main-service terms acceptance for the new account (explicit opt-in).'),
              ),
              el('div', { class: 'btn-row' },
                el('button', { type: 'button', class: 'primary sm', disabled: state.busy, onclick: onSignIn }, 'Continue to Google Sign-In'),
                el('button', { type: 'button', class: 'sm', onclick: () => { state.switchPromptOpen = false; state.acceptTerms = false; render(); } }, 'Cancel'),
              ),
            ),
          );
        }
        root.appendChild(
          el('div', { class: 'btn-row' },
            !state.switchPromptOpen
              ? el('button', {
                  type: 'button',
                  disabled: state.busy,
                  onclick: () => {
                    state.acceptTerms = false;
                    state.confirmLogout = false;
                    state.switchPromptOpen = true;
                    render();
                  },
                }, 'Switch Account')
              : null,
            el('button', { type: 'button', class: 'danger', disabled: state.busy, onclick: onLogout }, state.confirmLogout ? 'Confirm Sign Out' : 'Sign Out'),
            state.confirmLogout
              ? el('button', { type: 'button', class: 'sm', onclick: () => { state.confirmLogout = false; render(); } }, 'Keep Signed In')
              : null,
          ),
        );
      }
    }

    root.appendChild(
      el('div', { class: 'foot' }, 'Official Google OAuth + native HTTP/2. Zero browser cookies or Keychain scraping. Unofficial interoperability tool.'),
    );
    reportSize();
  }

  // Register host message listener BEFORE sending ui/initialize so no notification is missed.
  window.addEventListener('message', (event) => {
    if (disposed) return;
    if (event.source !== window.parent) return;
    if (trustedHostOrigin && event.origin && event.origin !== trustedHostOrigin) return;
    const msg = event.data;
    if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') return;
    if (!trustedHostOrigin && event.origin && event.origin !== 'null') {
      trustedHostOrigin = event.origin;
    }

    if (Object.prototype.hasOwnProperty.call(msg, 'id') && !msg.method) {
      const waiter = pendingRpc.get(msg.id);
      if (!waiter) return;
      pendingRpc.delete(msg.id);
      if (msg.error) waiter.reject(new Error((msg.error && msg.error.message) || 'Host RPC error'));
      else waiter.resolve(msg.result);
      return;
    }
    if (msg.method === 'ping' && Object.prototype.hasOwnProperty.call(msg, 'id')) {
      postRpc({ jsonrpc: '2.0', id: msg.id, result: {} });
      return;
    }
    if (msg.method === 'ui/resource-teardown' && Object.prototype.hasOwnProperty.call(msg, 'id')) {
      postRpc({ jsonrpc: '2.0', id: msg.id, result: {} });
      teardown();
      return;
    }
    if (msg.method === 'ui/notifications/host-context-changed') {
      applyHostContext(msg.params);
      return;
    }
    if (msg.method === 'ui/notifications/tool-input') {
      state.loading = true;
      render();
      return;
    }
    if (msg.method === 'ui/notifications/tool-result') {
      receivedInitialResult = true;
      const params = msg.params;
      if (params && params.structuredContent && typeof params.structuredContent === 'object') {
        applyStructured(params.structuredContent, ++snapshotSeq);
      } else if (params && params.isError) {
        state.loading = false;
        const text = (params.content && params.content[0] && params.content[0].text) || 'Operation failed';
        state.banner = { kind: 'err', text };
        render();
      } else {
        state.loading = false;
        render();
      }
      return;
    }
    if (msg.method === 'ui/notifications/tool-cancelled') {
      state.loading = false;
      state.busy = false;
      state.banner = { kind: 'info', text: 'Operation was cancelled.' };
      render();
    }
  });

  window.addEventListener('pagehide', teardown);

  if (typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(() => reportSize());
    resizeObserver.observe(document.documentElement);
  }

  render();

  sendRequest('ui/initialize', {
    appInfo: { name: 'gemini-app-account', version: '1.0.0' },
    appCapabilities: {},
    protocolVersion: PROTOCOL_VERSION,
  })
    .then((res) => {
      if (disposed) return;
      initialized = true;
      if (res && res.hostContext) applyHostContext(res.hostContext);
      sendNotification('ui/notifications/initialized', {});
      reportSize();
      bootstrapTimer = setTimeout(() => {
        bootstrapTimer = null;
        if (!disposed && !receivedInitialResult) {
          callTool('gemini_account', { action: 'status', refresh_quota: true }, { silent: true }).catch((err) => {
            if (disposed) return;
            state.loading = false;
            state.banner = { kind: 'err', text: (err && err.message) || 'Could not load account status.' };
            render();
          });
        }
      }, 150);
    })
    .catch((err) => {
      if (disposed) return;
      state.loading = false;
      state.banner = { kind: 'err', text: 'Failed to connect to host: ' + ((err && err.message) || 'unknown error') };
      render();
    });
})();
</script>
</body>
</html>
`;

export function renderAccountAppHtml() {
  return ACCOUNT_APP_HTML;
}
