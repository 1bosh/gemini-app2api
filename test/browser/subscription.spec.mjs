import { test, expect } from '@playwright/test';
import { fixture } from '../gateway-fixture.mjs';
import { varintField as v } from '../../native-wire/protobuf.mjs';
const snapshot = (tier = 2) => v(21, tier);
test.beforeEach(async ({ context }) => {
  // Isolate explicit subscription lookups from the separately tested usage scheduler.
  await context.addInitScript(() => localStorage.setItem('gemini_quota_auto', 'false'));
});

for (const lang of ['en', 'zh-HK', 'zh-CN']) test('History is confirmed and verified; experimental flags are not exposed: ' + lang, async ({ page }) => {
  let history = false, reads = 0;
  const writes = [];
  const f = await fixture({ adminPassword: '', historyFetch: async () => { reads++; return history; },
    historyUpdate: async (_, enabled) => { writes.push(enabled); if (writes.length < 3) history = enabled; } });
  try {
    await page.addInitScript(value => localStorage.setItem('gemini_lang', value), lang);
    await page.setViewportSize({width:390,height:844});
    await page.goto(f.base + '/admin/#accounts');
    await page.locator('[data-account-card="acc-0"] [data-action="open-drawer"]').click();
    const panel = page.locator('#account-drawer [data-history="acc-0"]');
    const toggle = panel.locator('[data-action="toggle-history"]');
    await expect(toggle).toHaveCount(0);
    await expect(page.locator('[data-action="toggle-memory"], [data-action="check-privacy"]')).toHaveCount(0);
    expect(reads).toBe(0);
    await panel.locator('[data-action="check-history"]').click();
    await toggle.click(); await page.locator('#dialog-cancel').click(); expect(writes).toEqual([]);
    for(const enabled of [true,false,true]) {
      await toggle.click();
      if (lang === 'en') await expect(page.locator('#dialog-description')).toContainText(enabled ? 'may be saved' : 'does not delete');
      await page.locator('#dialog-confirm').click();
      await expect(page.locator('#action-dialog')).not.toBeVisible();
      if (lang === 'en') await expect(panel.locator('[data-history-status]')).toHaveText(writes.length === 3 ? 'Unknown' : enabled ? 'On' : 'Off');
    }
    await expect(toggle).toHaveCount(0);
    expect(writes).toEqual([true,false,true]); expect(reads).toBe(4);
    expect(await panel.evaluate(n => n.scrollWidth <= n.clientWidth + 1)).toBe(true);
  } finally { await f.close(); }
});

test('Accounts checks status automatically; bulk History changes require explicit per-list confirmation', async ({ page }) => {
  const writes = [], reads = [], plans = [];
  const values = new Map([['acc-0', true], ['acc-1', true], ['acc-2', false], ['acc-3', null]]);
  let inFlight = 0, peak = 0;
  const f = await fixture({ adminPassword: '', accountCount: 6,
    routingAccountIds: ['acc-0','acc-1','acc-2','acc-3','acc-4'],
    subscriptionFetch: async id => { plans.push(id); return { payload: snapshot() }; },
    historyFetch: async id => {
      inFlight++; peak = Math.max(inFlight, peak); reads.push(id);
      await new Promise(resolve => setTimeout(resolve, 15)); inFlight--; return values.get(id);
    },
    historyUpdate: async (id, enabled) => {
      writes.push([id, enabled]);
      if (id === 'acc-1') throw Error('synthetic');
      values.set(id, enabled);
    },
  });
  f.app.accounts.getValidAccessToken = async id => id;
  f.store.data.accounts[4].enabled = false;
  try {
    await page.goto(f.base + '/admin/#accounts');
    await expect(page.locator('#auto-refresh')).not.toBeChecked();
    expect(reads).toEqual([]);
    await page.locator('#auto-refresh').check();
    const button = page.locator('#disable-all-history');
    await expect(button).toBeEnabled();
    await expect(button).toContainText('(2)');
    expect(reads.slice().sort()).toEqual([...values.keys()]);
    expect(plans.slice().sort()).toEqual([...values.keys()]);
    expect(peak).toBeLessThanOrEqual(2);
    await expect(page.locator('[data-status-strip="acc-0"]')).toContainText('Google AI Pro');
    await expect(page.locator('[data-status-strip="acc-2"]')).toContainText('History: Off');
    expect(writes).toEqual([]);
    await page.locator('#account-search').fill('Fixture 0');
    await button.click();
    await expect(page.locator('.history-targets li')).toHaveCount(2);
    await expect(page.locator('.history-targets')).toContainText('acc-1');
    await page.locator('#dialog-cancel').click();
    expect(writes).toEqual([]);
    await button.click(); await page.locator('#dialog-confirm').click();
    await expect(page.locator('#action-dialog')).not.toBeVisible();
    await expect(page.locator('#history-progress')).toContainText('Confirmed off: 1/2');
    await expect(page.locator('#history-progress')).toContainText('Not verified: 1');
    await expect(page.locator('[data-status-strip="acc-0"]')).toContainText('History: Off');
    await page.locator('#account-search').fill('');
    await expect(page.locator('[data-status-strip="acc-1"]')).toContainText('Not verified');
    expect(writes.sort()).toEqual([['acc-0',false],['acc-1',false]]);
    expect(f.seen).toHaveLength(0);
  } finally { await f.close(); }
});

test('Version checks are opt-in, manual checks show a trusted release link, and no installation runs', async ({ page }) => {
  const calls = [];
  const f = await fixture({adminPassword:'', checkUpdates:async ({manual})=>{
    calls.push(manual);return { current:'1.0.0', latest:'1.1.0',available:true,checkedAt:Date.now() };
  }});
  try {
    await page.goto(f.base+'/admin/#settings');
    await expect(page.locator('#auto-version-check')).not.toBeChecked();
    expect(calls).toEqual([]);
    await page.locator('#check-version').click();
    await expect(page.locator('#update-status')).toContainText('New version: v1.1.0');
    await expect(page.locator('#software-update a')).toHaveAttribute('href','https://github.com/ShawTim/gemini-app2api/releases/latest');
    await page.locator('#auto-version-check').check();
    await page.goto(f.base+'/admin/#accounts'); await page.reload();
    await expect(page.locator('#update-notice')).toContainText('v1.1.0');
    expect(calls).toEqual([true,false]); expect(f.seen).toHaveLength(0);
  } finally { await f.close(); }
});

test('subscription lookup is explicit, account scoped, bilingual and clear about failed cached data', async ({ page }) => {
  let calls = 0, release;
  const gate = new Promise(resolve => { release = resolve; });
  const f = await fixture({ adminPassword: '', subscriptionFetch: async () => {
    calls++; await gate;
    if (calls > 1) throw Object.assign(Error('Synthetic'), { code: 'SUBSCRIPTION_TIMEOUT', status: 504 });
    return { payload: snapshot(), observedAt: new Date().toISOString() };
  } });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  try {
    await page.setViewportSize({ width: 1440, height: 950 });
    await page.goto(f.base + '/admin/#accounts');
    await page.locator('[data-account-card="acc-0"] [data-action="open-drawer"]').click();
    const row = page.locator('#account-drawer [data-subscription="acc-0"]');
    await expect(row).toBeVisible(); await expect(row.locator('[data-subscription-tier]')).toHaveText('Unknown');
    expect(calls).toBe(0);
    const button = row.locator('[data-action="refresh-subscription"]');
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(button).toBeDisabled();
    await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe('account-drawer');
    release();
    await expect(row.locator('[data-subscription-tier]')).toHaveText('Google AI Pro');
    await expect(button).toBeFocused();
    await expect(row.locator('[data-subscription-feedback]')).toContainText('Google GetUserStatus');
    await expect(row.locator('[data-subscription-observed]')).toBeVisible();
    // Repeating within the 30s local throttle preserves the confirmed tier badge and shows friendly copy.
    await button.click();
    await expect(row.locator('[data-subscription-tier]')).toHaveText('Google AI Pro');
    await expect(row.locator('[data-subscription-feedback]')).toContainText('SUBSCRIPTION_REFRESH_THROTTLED');
    await expect(row.locator('[data-subscription-feedback]')).not.toContainText('Current tier unknown');
    expect(calls).toBe(1);
    await page.keyboard.press('Escape');
    await page.locator('[data-account-card="acc-1"] [data-action="open-drawer"]').click();
    await expect(page.locator('#account-drawer [data-subscription="acc-1"] [data-subscription-tier]')).toHaveText('Unknown');
    await page.keyboard.press('Escape');
    await page.locator('[data-account-card="acc-0"] [data-action="open-drawer"]').click();
    expect(calls).toBe(1); expect(f.seen).toHaveLength(0);
    f.app.accounts.subscriptionAttempts.clear();
    await button.click();
    await expect(row.locator('[data-subscription-tier]')).toHaveText('Unknown');
    await expect(row.locator('[data-subscription-feedback]')).toContainText('SUBSCRIPTION_TIMEOUT');
    await expect(row.locator('[data-subscription-feedback]')).toContainText('Last confirmed: Google AI Pro');
    expect(calls).toBe(2);
    await page.keyboard.press('Escape');
    await page.locator('#lang-zh-HK').click();
    await page.locator('[data-account-card="acc-0"] [data-action="open-drawer"]').click();
    await expect(row.locator('[data-subscription-tier]')).toHaveText('未知');
    await expect(button).toHaveText('查詢訂閱');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(row).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  } finally { await f.close(); }
});

test('A confirmed Jio promotion is shown alongside Pro and explains the Carbon exclusion', async ({ page }) => {
  const f = await fixture({ adminPassword: '', subscriptionFetch: async () => ({ payload: Buffer.concat([snapshot(2), v(33, 2)]) }) });
  try {
    await page.goto(f.base + '/admin/#accounts');
    const card = page.locator('[data-account-card="acc-0"]');
    await card.locator('[data-action="open-drawer"]').click();
    const drawer = page.locator('#account-drawer');
    await drawer.locator('[data-action="refresh-subscription"]').click();
    await expect(drawer.locator('[data-subscription-tier]')).toHaveText('Google AI Pro · Jio');
    await expect(drawer.locator('[data-subscription-feedback]')).toContainText('high-resolution images');
    await expect(drawer.locator('[data-provider-model="gemini-carbon"]')).toContainText('Jio · not routed');
    await expect(card.locator('[data-model-chip="gemini-carbon"]')).toHaveClass(/unavailable/);
    await expect(card.locator('[data-model-chip="gemini-neon"]')).not.toHaveClass(/unavailable/);
  } finally { await f.close(); }
});

test('unrecognized Google subscription enum remains unknown rather than guessed from access', async ({ page }) => {
  const f = await fixture({ adminPassword: '', subscriptionFetch: async () => ({ payload: snapshot(99) }) });
  try {
    await page.goto(f.base + '/admin/#accounts');
    await page.locator('[data-account-card="acc-0"] [data-action="open-drawer"]').click();
    const row = page.locator('#account-drawer [data-subscription="acc-0"]');
    await row.locator('[data-action="refresh-subscription"]').click();
    await expect(row.locator('[data-subscription-tier]')).toHaveText('Unknown');
    await expect(row).toContainText('Not checked or no recognized tier returned.');
    expect(f.seen).toHaveLength(0);
  } finally { await f.close(); }
});

test('confirmed Free subscription clears stale pre-Free Neon access badge on card and drawer and excludes published Helium while keeping Helium Low', async ({ page }) => {
  const preFreeAt = Date.parse('2026-10-25T12:00:00.000Z');
  const f = await fixture({ adminPassword: '', subscriptionFetch: async () => ({ payload: snapshot(1), observedAt: '2026-10-28T12:00:00.000Z' }) });
  f.store.data.accounts[0].providerStates = {
    'gemini-neon': { state: 'verified', checkedAt: preFreeAt, mode: 3, attributionVerified: true },
    'gemini-helium': { state: 'verified', checkedAt: preFreeAt, mode: 1, attributionVerified: true },
  };
  f.store.save();
  try {
    await page.goto(f.base + '/admin/#accounts');
    const card = page.locator('[data-account-card="acc-0"]');
    await expect(card.locator('[data-model-chip="gemini-neon"]')).toHaveClass(/ok/);
    await card.locator('[data-action="open-drawer"]').click();
    const subRow = page.locator('#account-drawer [data-subscription="acc-0"]');
    await subRow.locator('[data-action="refresh-subscription"]').click();
    await expect(subRow.locator('[data-subscription-tier]')).toHaveText('Free');
    const neonRow = page.locator('#account-drawer [data-provider-model="gemini-neon"]');
    await expect(neonRow).toHaveAttribute('data-provider-state', 'unverified');
    await expect(neonRow).toHaveAttribute('data-plan-excluded', 'true');
    await expect(neonRow).toContainText('Requires Pro / Ultra · not routed');
    const carbonRow = page.locator('#account-drawer [data-provider-model="gemini-carbon"]');
    await expect(carbonRow).toHaveAttribute('data-plan-excluded', 'true');
    await expect(carbonRow).toContainText('Requires Pro / Ultra · not routed');
    await expect(carbonRow).not.toContainText('Free plan');
    const heliumRow = page.locator('#account-drawer [data-provider-model="gemini-helium"]');
    await expect(heliumRow).toHaveAttribute('data-provider-state', 'verified');
    await expect(heliumRow).toHaveAttribute('data-plan-excluded', 'true');
    await expect(heliumRow).toContainText('Free plan · not routed (use auto / helium-low)');
    const lowRow = page.locator('#account-drawer [data-provider-model="gemini-helium-low"]');
    await expect(lowRow).not.toHaveAttribute('data-plan-excluded', 'true');
    await page.keyboard.press('Escape');
    await expect(card.locator('[data-model-chip="gemini-neon"]')).toHaveClass(/unavailable/);
    await expect(card.locator('[data-model-chip="gemini-neon"]')).not.toHaveClass(/\bok\b/);
    await expect(card.locator('[data-model-chip="gemini-carbon"]')).toHaveClass(/unavailable/);
    await expect(card.locator('[data-model-chip="gemini-carbon"]')).toHaveText('carbon');
    await expect(card.locator('[data-model-chip="gemini-helium"]')).toHaveClass(/unavailable/);
    await expect(card.locator('[data-model-chip="gemini-helium"]')).toHaveAttribute('data-plan-excluded', 'true');
    await expect(card.locator('[data-model-chip="gemini-helium-low"]')).not.toHaveClass(/unavailable/);
  } finally { await f.close(); }
});
