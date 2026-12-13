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
    width: 40px;
    height: 40px;
    object-fit: contain;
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
  const AVATAR_DATA_URI = 'data:image/png;base64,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';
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
