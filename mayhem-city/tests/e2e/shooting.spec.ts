import { expect, test, type Page } from '@playwright/test';
import type { WorldSnapshot } from '../../src/api/testApi';

async function boot(page: Page, query = 'scenario=shooting-range&paused=1&detail=low') {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto(`/?${query}`);
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 30_000 });
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
  await page.evaluate(() => window.mc!.wait(0.3));
  return errors;
}

const pistol = async (page: Page) => (await page.evaluate(() => window.mc!.snapshot() as WorldSnapshot)).pistol;

test('a bullet leaves the muzzle and hits what the crosshair is on', async ({ page }) => {
  const errors = await boot(page);
  await page.screenshot({ path: 'test-results/shooting-ready.png' });
  // Aim at each target's head, from the eyes: they drop where they stand.
  for (const id of ['target-5', 'target-10', 'target-20', 'target-40']) {
    await page.evaluate((id) => {
      const mc = window.mc!;
      const t = mc.target(id);
      const eye = mc.snapshot().camera;
      const facing = (Math.atan2(t.x - eye.x, -(t.z - eye.z)) * 180) / Math.PI;
      const pitch = (Math.atan2(t.height * 0.91 - eye.y, Math.hypot(t.x - eye.x, t.z - eye.z)) * 180) / Math.PI;
      mc.aim(facing, pitch);
      mc.fire();
      mc.step(1);
    }, id);
    const fired = await pistol(page);
    expect(fired.bullets).toHaveLength(1);
    expect(fired.bullets[0].z).toBeGreaterThan(-0.9); // still at the muzzle
    if (id === 'target-5') await page.screenshot({ path: 'test-results/shooting-fired.png' });
    await page.evaluate(() => window.mc!.wait(0.6));
    const after = await pistol(page);
    expect(after.bullets).toHaveLength(0);
    expect(after.hits.at(-1)!.target).toBe(id);
  }
  // Down at the ground: the hit is where the crosshair points.
  const eyeY = await page.evaluate(() => window.mc!.snapshot().camera.y);
  await page.evaluate(() => {
    window.mc!.aim(0, -20);
    window.mc!.fire();
    window.mc!.wait(0.4);
  });
  const ground = (await pistol(page)).hits.at(-1)!;
  expect(ground.target).toBe('ground');
  expect(ground.x).toBeCloseTo(0, 1);
  expect(ground.z).toBeCloseTo(-eyeY / Math.tan((20 * Math.PI) / 180), 1);
  expect(errors).toEqual([]);
});

test('15 shots empty the magazine and reload it; reload on request', async ({ page }) => {
  const errors = await boot(page);
  await page.evaluate(() => {
    window.mc!.aim(30, 5);
    for (let i = 0; i < 15; i++) {
      window.mc!.fire();
      window.mc!.wait(0.2);
    }
  });
  expect(await pistol(page)).toMatchObject({ rounds: 0, reloading: true, shots: 15 });
  await page.evaluate(() => window.mc!.wait(0.2));
  await page.screenshot({ path: 'test-results/shooting-reload.png' });
  await page.evaluate(() => {
    window.mc!.fire(); // lost: the gun is being reloaded
    window.mc!.wait(2);
  });
  expect(await pistol(page)).toMatchObject({ rounds: 15, reloading: false, shots: 15 });
  await page.evaluate(() => {
    window.mc!.fire();
    window.mc!.wait(0.3);
    window.mc!.reload();
    window.mc!.step(1);
  });
  expect(await pistol(page)).toMatchObject({ rounds: 14, reloading: true });
  expect(errors).toEqual([]);
});

test('mouse: the capturing click does not shoot; then left fires and right reloads', async ({ page }) => {
  const errors = await boot(page, 'scenario=shooting-range&detail=low');
  const locked = () => page.evaluate(() => document.pointerLockElement?.id ?? null);
  await page.mouse.click(640, 360);
  await expect.poll(locked).toBe('view');
  await page.waitForTimeout(300);
  expect((await pistol(page)).shots).toBe(0);
  await page.mouse.click(640, 360);
  await expect.poll(async () => (await pistol(page)).shots).toBe(1);
  await page.mouse.click(640, 360, { button: 'right' });
  await expect.poll(async () => (await pistol(page)).reloading).toBe(true);
  expect(errors).toEqual([]);
});

test('mouse capture refused: a click shoots, a drag only looks around', async ({ page }) => {
  const errors = await boot(page, 'scenario=shooting-range&detail=low');
  await page.evaluate(() => {
    document.querySelector<HTMLCanvasElement>('#view')!.requestPointerLock = () => Promise.reject(new Error('refused'));
  });
  await page.mouse.move(640, 360);
  await page.mouse.down();
  await page.mouse.move(760, 360, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  expect((await pistol(page)).shots).toBe(0);
  await page.mouse.click(760, 360);
  await expect.poll(async () => (await pistol(page)).shots).toBe(1);
  expect(errors).toEqual([]);
});
