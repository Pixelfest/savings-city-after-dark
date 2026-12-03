import { expect, test, type Page } from '@playwright/test';
import type { WorldSnapshot } from '../../src/api/testApi';
import type { Side, Zone } from '../../src/people/damage';

async function boot(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto('/?scenario=wounds&paused=1&detail=medium');
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 30_000 });
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
  await page.evaluate(() => window.mc!.wait(0.3));
  return errors;
}

const shoot = (page: Page, id: string, zone: Zone, side: Side = 'L', then = 0.2) =>
  page.evaluate(
    ([id, zone, side, then]) => {
      window.mc!.shoot(id as string, zone as Zone, side as Side);
      window.mc!.wait(then as number);
    },
    [id, zone, side, then] as const,
  );

const person = (page: Page, id: string) => page.evaluate((id) => window.mc!.target(id), id);
const wait = (page: Page, seconds: number) => page.evaluate((s) => window.mc!.wait(s), seconds);
const snap = async (page: Page) => page.evaluate(() => window.mc!.snapshot() as WorldSnapshot);

/** How high the top of someone's head is. */
const headHeight = (page: Page, id: string) =>
  page.evaluate((id) => {
    const game = window.mc!.game;
    const model = game.people.posed(game.people.byId(id));
    const head = model.getObjectByName('head')!;
    return head.matrixWorld.elements[13];
  }, id);

test('head kills; two in the body kill; the dead lie still', async ({ page }) => {
  const errors = await boot(page);
  await shoot(page, 'man', 'head');
  expect(await person(page, 'man')).toMatchObject({ condition: 'dead' });

  await shoot(page, 'woman', 'torso', 'L', 0.1);
  expect(await person(page, 'woman')).toMatchObject({ condition: 'panic', torsoHits: 1, action: 'flinch' });
  await wait(page, 2.8);
  const running = await person(page, 'woman');
  expect(running.action).toBe('flee');
  expect(Math.hypot(running.x + 3, running.z + 7)).toBeGreaterThan(4);
  expect(running.z).toBeLessThan(-9); // away from you
  await shoot(page, 'woman', 'torso', 'L', 1.5);
  expect(await person(page, 'woman')).toMatchObject({ condition: 'dead', action: 'dead' });

  const dead = [await person(page, 'man'), await person(page, 'woman')];
  await wait(page, 3);
  expect([await person(page, 'man'), await person(page, 'woman')]).toEqual(dead);
  expect(await headHeight(page, 'man')).toBeLessThan(0.5);
  expect((await snap(page)).gore.splats).toBeGreaterThan(5);
  expect((await snap(page)).gore.pools).toBe(2);
  await page.screenshot({ path: 'test-results/wounds-dead.png' });
  expect(errors).toEqual([]);
});

test('a hand blows off and they run; a leg part blows off and they crawl; two parts kill', async ({ page }) => {
  const errors = await boot(page);
  await shoot(page, 'neutral', 'hand', 'L', 0.1);
  expect(await person(page, 'neutral')).toMatchObject({ condition: 'panic', lost: [{ zone: 'hand', side: 'L' }] });
  expect((await snap(page)).gore.pieces).toBe(1);
  await wait(page, 1.5);
  const fled = await person(page, 'neutral');
  expect(fled.action).toBe('flee');
  expect(Math.hypot(fled.x + 1.5, fled.z + 7)).toBeGreaterThan(3);

  // The classic model, which has no knees or ankles, follows the same rules.
  await shoot(page, 'classic', 'foot', 'R', 1.5);
  expect(await person(page, 'classic')).toMatchObject({ condition: 'crawl', action: 'crawl' });
  expect(await headHeight(page, 'classic')).toBeLessThan(0.8);
  const down = await person(page, 'classic');
  await wait(page, 4);
  const later = await person(page, 'classic');
  const crawled = Math.hypot(later.x - down.x, later.z - down.z);
  expect(crawled).toBeGreaterThan(0.8);
  expect(crawled).toBeLessThan(3);

  await shoot(page, 'man-2', 'shin', 'L', 1.5);
  await page.screenshot({ path: 'test-results/wounds-hurt.png' });
  await shoot(page, 'man-2', 'upperArm', 'R', 1.5);
  expect(await person(page, 'man-2')).toMatchObject({ condition: 'dead', action: 'dead' });
  expect((await person(page, 'man-2')).lost).toHaveLength(2);

  await shoot(page, 'woman-2', 'thigh', 'L', 0.35);
  await page.screenshot({ path: 'test-results/wounds-fall.png' });
  expect(await person(page, 'woman-2')).toMatchObject({ condition: 'crawl', action: 'fall' });
  expect(errors).toEqual([]);
});

test('a child is never wounded: the bullet passes, and they run', async ({ page }) => {
  const errors = await boot(page);
  await shoot(page, 'child', 'torso', 'L', 2.5);
  const child = await person(page, 'child');
  expect(child).toMatchObject({ condition: 'fine', action: 'flee', torsoHits: 0, lost: [] });
  expect((await snap(page)).pistol.hits.map((h) => h.target)).not.toContain('child');
  expect((await snap(page)).gore).toMatchObject({ drops: 0, pieces: 0, splats: 0 });
  expect(Math.hypot(child.x - 4.5, child.z + 7)).toBeGreaterThan(5);
  expect(child.z).toBeLessThan(-9);
  expect(errors).toEqual([]);
});

test('in a crowd: people shot in the leg end up on the ground, not above or under it', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?scenario=crowd-300&paused=1&detail=low');
  await page.waitForFunction(() => window.mc?.ready, null, { timeout: 30_000 });
  const states = await page.evaluate(() => {
    const mc = window.mc!;
    mc.view('fps');
    mc.wait(0.3);
    const front = mc.targets().filter((id) => !/^(boy|girl|child)/.test(id)).slice(0, 8);
    for (const id of front) {
      mc.shoot(id, 'thigh', 'L');
      mc.wait(0.4);
    }
    mc.wait(3);
    return mc.snapshot().people.filter((p) => p.condition !== 'fine').map((p) => ({ condition: p.condition, y: p.y }));
  });
  expect(states.length).toBeGreaterThan(4);
  for (const s of states) expect(Math.abs(s.y)).toBeLessThan(0.05);
  expect(errors).toEqual([]);
});
