import { expect, test, type Page } from '@playwright/test';
import type { WorldSnapshot } from '../../src/api/testApi';

/** Open a scenario paused and wait until window.mc is there; collects page errors. */
async function boot(page: Page, query = 'scenario=empty&paused=1&detail=low') {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto(`/?${query}`);
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 30_000 });
  const fatal = await page.evaluate(() => window.mcFatal);
  expect(fatal, 'game failed to start').toBeUndefined();
  return errors;
}

const snap = (page: Page) => page.evaluate(() => window.mc!.snapshot()) as Promise<WorldSnapshot>;

const TARGET_IDS = ['man-standing', 'man-walking', 'woman-standing', 'woman-walking', 'child-standing', 'child-walking'];

test('empty scenario: you and six test people, nothing moves on its own', async ({ page }) => {
  const errors = await boot(page);
  const before = await snap(page);
  expect(before.scenario).toBe('empty');
  expect(before.people.map((p) => p.id)).toEqual(TARGET_IDS);
  expect(before.people[0]).toMatchObject({ id: 'man-standing', x: 0, z: -6 });
  await page.evaluate(() => window.mc!.wait(3));
  const after = await snap(page);
  expect(after.time).toBeCloseTo(3, 1);
  expect(after.people).toEqual(before.people);
  expect(after.player.x).toBeCloseTo(before.player.x, 3);
  expect(after.player.z).toBeCloseTo(before.player.z, 3);
  expect(Math.abs(after.player.y)).toBeLessThan(0.05); // standing still doesn't sink into the ground
  expect(after.player.grounded).toBe(true);
  await page.screenshot({ path: 'test-results/empty-top.png' });
  expect(errors).toEqual([]);
});

test('walking: the player moves forward, bumps into the other person and never overlaps', async ({ page }) => {
  const errors = await boot(page);
  const path = await page.evaluate(() => {
    const mc = window.mc!;
    mc.setInput({ forward: 1 });
    return Array.from({ length: 30 }, () => {
      mc.wait(0.1);
      const s = mc.snapshot();
      return { t: s.time, x: s.player.x, z: s.player.z, other: s.people[0] };
    });
  });
  expect(path[4].z).toBeLessThan(-1.5); // ~4 m/s north
  // Walking freely it would be at z = -6 after 1.5 s; the other person (at z = -6) blocks it.
  expect(path[14].z).toBeGreaterThan(-5.6);
  // Capsules (radius 0.28) never overlap, even when it slides around them afterwards.
  const closest = Math.min(...path.map((p) => Math.hypot(p.x - p.other.x, p.z - p.other.z)));
  expect(closest).toBeGreaterThan(0.5);
  expect(errors).toEqual([]);
});

test('jumping: up about a metre, then back on the ground', async ({ page }) => {
  await boot(page);
  const ys = await page.evaluate(() => {
    const mc = window.mc!;
    mc.wait(0.2); // land from the spawn height first
    mc.setInput({ jump: true });
    mc.step(1);
    mc.setInput({ jump: false });
    return Array.from({ length: 20 }, () => {
      mc.wait(0.1);
      return mc.snapshot().player.y;
    });
  });
  expect(Math.max(...ys)).toBeGreaterThan(1);
  expect(Math.max(...ys)).toBeLessThan(1.5);
  expect(Math.abs(ys[ys.length - 1])).toBeLessThan(0.05);
});

test('first person view and orthographic top view render without errors', async ({ page }) => {
  const errors = await boot(page);
  await page.evaluate(() => window.mc!.view('fps'));
  let s = await snap(page);
  expect(s.camera.mode).toBe('fps');
  expect(s.camera.y).toBeGreaterThan(1.3); // eye height
  await page.screenshot({ path: 'test-results/empty-fps.png' });
  await page.evaluate(() => {
    window.mc!.view('top');
    window.mc!.projection('ortho');
  });
  s = await snap(page);
  expect(s.camera).toMatchObject({ mode: 'top', projection: 'ortho' });
  await page.screenshot({ path: 'test-results/empty-ortho.png' });
  expect(errors).toEqual([]);
});

test('first person: one click captures the mouse, even if it moves a bit; Esc releases it', async ({ page }) => {
  const errors = await boot(page);
  await page.evaluate(() => window.mc!.view('fps'));
  const locked = () => page.evaluate(() => document.pointerLockElement?.id ?? null);
  await page.mouse.move(640, 360);
  await page.mouse.down();
  await page.mouse.move(646, 365); // a hand that is not quite still
  await page.mouse.up();
  await expect.poll(locked).toBe('view');
  await page.mouse.click(640, 360); // clicking while captured keeps it, without errors
  await expect.poll(locked).toBe('view');
  await page.keyboard.press('Escape');
  await expect.poll(locked).toBe(null);
  expect(errors).toEqual([]);
});

test('first person: where the browser refuses capture, dragging still looks around', async ({ page }) => {
  const errors = await boot(page);
  await page.evaluate(() => {
    window.mc!.view('fps');
    document.querySelector<HTMLCanvasElement>('#view')!.requestPointerLock = () => Promise.reject(new Error('refused'));
  });
  const before = (await snap(page)).player.facing;
  await page.mouse.move(640, 360);
  await page.mouse.down();
  await page.mouse.move(740, 360, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(200); // the look is applied in the frame loop, which runs while paused too
  const after = (await snap(page)).player.facing;
  expect(Math.abs(after - before)).toBeGreaterThan(5);
  expect(errors).toEqual([]);
});

test('test targets: every kind standing and walking, found by id', async ({ page }) => {
  const errors = await boot(page);
  expect(await page.evaluate(() => window.mc!.targets())).toEqual(TARGET_IDS);
  const got = await page.evaluate((ids) => ids.map((id) => window.mc!.target(id)), TARGET_IDS);
  expect(got.map(({ kind, pose }) => `${kind}/${pose}`)).toEqual(['male/standing', 'male/walking', 'female/standing', 'female/walking', 'child/standing', 'child/walking']);
  const unknown = await page.evaluate(() => {
    try {
      window.mc!.target('nobody');
      return 'found';
    } catch {
      return 'threw';
    }
  });
  expect(unknown).toBe('threw');
  await page.evaluate(() => window.mc!.view('top'));
  await page.screenshot({ path: 'test-results/empty-targets.png' });
  expect(errors).toEqual([]);
});

test('slow motion: same simulated time, smaller steps', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    window.mc!.setTimeScale(0.25);
    window.mc!.wait(1);
  });
  const s = await snap(page);
  expect(s.time).toBeCloseTo(1, 2);
  expect(s.frame).toBe(240);
});

test('repeatable: same seed and same input give the same result', async ({ page }) => {
  const run = async () => {
    await boot(page, 'scenario=empty&paused=1&detail=low&seed=5');
    return page.evaluate(() => {
      window.mc!.setInput({ forward: 1, right: 0.5, run: true });
      window.mc!.wait(1.5);
      window.mc!.setInput({ forward: 0, right: 0, jump: true, facing: 90 });
      window.mc!.wait(1);
      return window.mc!.snapshot();
    });
  };
  const a = await run();
  const b = await run();
  expect(b.player).toEqual(a.player);
  expect(b.people).toEqual(a.people);
});
