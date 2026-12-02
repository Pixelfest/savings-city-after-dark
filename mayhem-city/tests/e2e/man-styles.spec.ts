import { expect, test, type Page } from '@playwright/test';

const STYLES = ['classic', 'jointed', 'soft', 'cartoon'];

async function boot(page: Page, query: string) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto(`/?${query}`);
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 30_000 });
  expect(await page.evaluate(() => window.mcFatal), 'game failed to start').toBeUndefined();
  return errors;
}

test('man models: each style stands and walks on the spot, on the simulation clock', async ({ page }) => {
  const errors = await boot(page, 'scenario=man-styles&paused=1&detail=medium');
  expect(await page.evaluate(() => window.mc!.targets())).toEqual(STYLES.flatMap((s) => [`man-${s}-standing`, `man-${s}-walking`]));
  await page.screenshot({ path: 'test-results/man-styles.png' });
  for (const style of STYLES) {
    const read = () =>
      page.evaluate((s) => ({
        walk: window.mc!.joints(`man-${s}-walking`),
        stand: window.mc!.joints(`man-${s}-standing`),
        at: window.mc!.target(`man-${s}-walking`),
      }), style);
    const before = await read();
    await page.waitForTimeout(300); // frames keep being drawn while paused
    const paused = await read();
    expect(paused.walk).toEqual(before.walk);
    await page.evaluate(() => window.mc!.wait(0.25));
    const after = await read();
    expect(after.walk.hipL, style).not.toBeCloseTo(before.walk.hipL, 2);
    expect(after.stand).toEqual(before.stand);
    expect(after.at).toEqual(before.at); // walks on the spot
  }
  expect(errors).toEqual([]);
});

test('personStyle: your own legs move while you walk and stop when you stop', async ({ page }) => {
  const errors = await boot(page, 'scenario=empty&paused=1&detail=low&personStyle=jointed');
  const r = await page.evaluate(() => {
    const mc = window.mc!;
    const knee = () => mc.game.player.mesh.getObjectByName('kneeL')!.rotation.x;
    mc.setInput({ forward: 1, facing: 270 });
    const knees = Array.from({ length: 20 }, () => {
      mc.wait(0.05);
      return knee();
    });
    mc.setInput({ forward: 0 });
    mc.wait(1);
    return { walking: Math.min(...knees), stopped: knee(), style: mc.target('man-standing').style, woman: mc.target('woman-standing').style };
  });
  expect(r.walking).toBeLessThan(-0.5);
  expect(Math.abs(r.stopped)).toBe(0);
  expect(r.style).toBe('jointed');
  expect(r.woman).toBe('casual');
  expect(errors).toEqual([]);
});
