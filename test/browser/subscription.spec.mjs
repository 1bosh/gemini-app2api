import { test, expect } from '@playwright/test';
import { fixture } from '../gateway-fixture.mjs';
import { varintField as v } from '../../native-wire/protobuf.mjs';
const snapshot = (tier = 2) => v(21, tier);
test.beforeEach(async ({ context }) => {
  // Isolate explicit subscription lookups from the separately tested usage scheduler.
  await context.addInitScript(() => localStorage.setItem('gemini_quota_auto', 'false'));
});

test('Memory is checked manually, off and unknown are distinct across accounts', async ({ page }) => {
  let calls = 0;
  const f = await fixture({ adminPassword: '', memoryFetch: async () => ++calls === 1 ? false : null });
  try {
    await page.goto(f.base + '/admin/#accounts');
    for (const [index, result] of [[0, 'false'], [1, 'Unknown']]) {
      await page.locator(`[data-account-card="acc-${index}"] [data-action="open-drawer"]`).click();
      const section = page.locator(`#account-drawer [data-memory="acc-${index}"]`);
      await page.locator('#account-drawer [data-privacy-details] summary').click();
      await expect(section.locator('[data-memory-status]')).toHaveText('Not checked');
      expect(calls).toBe(index);
      await section.locator('[data-action="check-memory"]').click();
      await expect(section.locator('time')).toBeVisible();
      await expect(section.locator('[data-memory-status]')).toHaveText(result);
      await expect(section.getByRole('status')).toContainText(index === 0 ? 'Test only' : 'did not report');
      await page.locator('#drawer-close').click();
    }
    expect(calls).toBe(2);
  } finally { await f.close(); }
});

test('Privacy comparison is manual; only History and Memory offer changes, with separate account warnings', async ({ page }) => {
  let history = false; const writes = [], reads = [];
  const f = await fixture({ adminPassword: '',
    historyFetch: async () => { reads.push(5); return history; },
    memoryFetch: async () => { reads.push(200); return true; },
    personalContextFetch: async () => { reads.push(77); return null; },
    geminiContextFetch: async () => { reads.push(78); return false; },
    historyUpdate: async (_, enabled) => { writes.push(enabled); history = enabled; },
  });
  try {
    await page.setViewportSize({width: 390, height: 844});
    await page.goto(f.base + '/admin/#accounts');
    await page.locator('[data-account-card="acc-0"] [data-action="open-drawer"]').click();
    const panel = page.locator('[data-account-privacy="acc-0"]');
    await expect(panel.locator('[data-action^="toggle-"]')).toHaveCount(0);
    expect(reads).toEqual([]);
    await expect(panel.locator('[data-action="check-privacy"]')).not.toBeVisible();
    await panel.locator('[data-privacy-details] summary').click();
    await panel.locator('[data-action="check-privacy"]').click();
    await expect(panel.locator('time')).toHaveCount(4);
    expect(reads.sort((a,b) => a-b)).toEqual([5, 77, 78, 200]);
    await expect(panel.locator('[data-action^="toggle-"]')).toHaveCount(2);
    await expect(panel.locator('[data-personal-context-status]')).toHaveText('Unknown');
    await expect(panel.locator('[data-gemini-context-status]')).toHaveText('false');
    await expect(panel.locator('[data-memory-status]')).toHaveText('true');
    await expect(panel.locator('[data-history-warning]')).toBeVisible();
    expect(await panel.evaluate(n => n.scrollWidth <= n.clientWidth + 1)).toBe(true);
    const toggle = panel.locator('[data-action="toggle-history"]');
    await toggle.click(); await expect(page.locator('#dialog-description')).toContainText('may be saved');
    await page.locator('#dialog-cancel').click(); expect(writes).toEqual([]);
    for (const result of ['On','Off']) {
      await toggle.click();
      if (result === 'Off') await expect(page.locator('#dialog-description')).toContainText('does not delete');
      await page.locator('#dialog-confirm').click();
      await expect(panel.locator('[data-history-status]')).toHaveText(result);
      await expect(panel.locator('[data-history-warning]')).toHaveCount(result === 'On' ? 0 : 1);
    }
    expect(writes).toEqual([true,false]);
    expect(reads.slice(4)).toEqual([5,5]);
  } finally { await f.close(); }
});

test('Memory toggles require confirmation and verified read-back independently of History', async ({ page }) => {
  let enabled = true, reads = 0, historyReads = 0;
  const writes = [];
  const f = await fixture({ adminPassword: '', memoryFetch: async () => { reads++; return enabled; },
    memoryUpdate: async (_, target) => { writes.push(target); if (writes.length < 3) enabled = target; },
    historyFetch: async () => { historyReads++; return false; } });
  try {
    await page.goto(f.base + '/admin/#accounts');
    await page.locator('[data-account-card="acc-0"] [data-action="open-drawer"]').click();
    const panel = page.locator('#account-drawer');
    const toggle = panel.locator('[data-action="toggle-memory"]');
    await expect(toggle).toHaveCount(0);
    expect(historyReads).toBe(0); expect(reads).toBe(0);
    await panel.locator('[data-action="check-history"]').click();
    await expect(panel.locator('[data-history-status]')).toHaveText('Off');
    expect(historyReads).toBe(1); expect(reads).toBe(0);
    await panel.locator('[data-privacy-details] summary').click();
    await panel.locator('[data-action="check-memory"]').click();
    await expect(toggle).toHaveText('Set to false');
    await toggle.click();
    await expect(page.locator('#dialog-description')).toContainText('entire Google account');
    await page.locator('#dialog-cancel').click(); expect(writes).toEqual([]);
    for (const result of ['false', 'true', 'Unknown']) {
      await toggle.click(); await page.locator('#dialog-confirm').click();
      await expect(page.locator('#action-dialog')).not.toBeVisible();
      await expect(panel.locator('[data-memory-status]')).toHaveText(result);
      await expect(panel.locator('[data-history-status]')).toHaveText('Off');
    }
    await expect(panel.locator('[data-memory]')).toContainText('Change not verified');
    await expect(toggle).toHaveCount(0);
    expect(writes).toEqual([false, true, false]); expect(reads).toBe(4); expect(historyReads).toBe(1);
  } finally { await f.close(); }
});

for (const [lang, history, advanced, memory, warning] of [
  ['zh-HK', 'Gemini 對話記錄', '進階：比對 Google 設定', 'Gemini App 的記憶功能', '不一定會改變 Gemini App'],
  ['zh-CN', 'Gemini 对话历史记录', '高级：对比 Google 设置', 'Gemini 应用的记忆功能', '不一定会改变 Gemini 应用'],
]) test(`Privacy settings distinguish app controls from diagnostic values in ${lang}`, async ({ page }) => {
  const f = await fixture({ adminPassword: '', historyFetch: async () => false, memoryFetch: async () => true });
  try {
    await page.addInitScript(value => localStorage.setItem('gemini_lang', value), lang);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(f.base + '/admin/#accounts');
    await page.locator('[data-account-card="acc-0"] [data-action="open-drawer"]').click();
    const panel = page.locator('[data-account-privacy="acc-0"]');
    await expect(panel.getByText(history, { exact: true })).toBeVisible();
    await expect(panel.getByText(memory, { exact: true })).toBeVisible();
    await expect(panel.locator('[data-memory]')).not.toBeVisible();
    await panel.getByText(advanced, { exact: true }).click();
    await panel.locator('[data-action="check-privacy"]').click();
    await expect(panel.locator('time')).toHaveCount(4);
    await expect(panel.locator('[data-memory-status]')).toHaveText('true');
    await expect(panel.locator('[data-history-warning]')).toBeVisible();
    expect(await panel.evaluate(n => n.scrollWidth <= n.clientWidth + 1)).toBe(true);
    await panel.locator('[data-action="toggle-memory"]').click();
    await expect(page.locator('#dialog-description')).toContainText(warning);
    await page.locator('#dialog-cancel').click();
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

test('confirmed Free subscription clears stale pre-Free Neon access badge on card and drawer while keeping Hydrogen', async ({ page }) => {
  const preFreeAt = Date.parse('2026-10-25T12:00:00.000Z');
  const f = await fixture({ adminPassword: '', subscriptionFetch: async () => ({ payload: snapshot(1), observedAt: '2026-10-28T12:00:00.000Z' }) });
  f.store.data.accounts[0].providerStates = {
    'gemini-neon': { state: 'verified', checkedAt: preFreeAt, mode: 3, attributionVerified: true },
    'gemini-hydrogen': { state: 'verified', checkedAt: preFreeAt, mode: 1, attributionVerified: true },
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
    await expect(page.locator('#account-drawer [data-provider-model="gemini-hydrogen"]')).toHaveAttribute('data-provider-state', 'verified');
    await page.keyboard.press('Escape');
    await expect(card.locator('[data-model-chip="gemini-neon"]')).toHaveClass(/unavailable/);
    await expect(card.locator('[data-model-chip="gemini-neon"]')).not.toHaveClass(/\bok\b/);
    await expect(card.locator('[data-model-chip="gemini-carbon"]')).toHaveClass(/unavailable/);
    await expect(card.locator('[data-model-chip="gemini-carbon"]')).toHaveText('carbon');
    await expect(card.locator('[data-model-chip="gemini-hydrogen"]')).toHaveClass(/ok/);
  } finally { await f.close(); }
});
