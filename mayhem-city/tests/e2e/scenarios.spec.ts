import { expect, test, type Page } from '@playwright/test';

async function boot(page: Page, query: string) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto(`/?${query}`);
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 60_000 });
  expect(await page.evaluate(() => window.mcFatal), 'game failed to start').toBeUndefined();
  return errors;
}

test('scenario picker: lists the scenarios and opens one; the game links back', async ({ page }) => {
  await page.goto('/scenarios.html');
  const ids = await page.locator('#scenarios li').evaluateAll((items) => items.map((i) => (i as HTMLElement).dataset.scenario));
  expect(ids).toEqual(['empty', 'shooting-range', 'man-styles', 'woman-styles', 'neutral-styles', 'boy-styles', 'girl-styles', 'child-styles', 'hair-and-hats', 'crowd-300', 'crowd-600']);
  await page.locator('li[data-scenario="woman-styles"] a', { hasText: 'Open' }).click();
  await page.waitForFunction(() => window.mc?.ready, null, { timeout: 30_000 });
  expect(await page.evaluate(() => window.mc!.scenario)).toBe('woman-styles');
  await page.getByRole('link', { name: 'Scenarios' }).click();
  await expect(page).toHaveURL(/scenarios\.html$/);
});

test('woman options: each stands and walks on the spot, next to man A', async ({ page }) => {
  const errors = await boot(page, 'scenario=woman-styles&paused=1&detail=low');
  const prefixes = ['man', 'woman-casual', 'woman-dress', 'woman-sporty'];
  expect(await page.evaluate(() => window.mc!.targets())).toEqual(prefixes.flatMap((p) => [`${p}-standing`, `${p}-walking`]));
  expect(await page.evaluate(() => window.mc!.target('man-standing').style)).toBe('jointed');
  for (const prefix of prefixes) {
    const read = () => page.evaluate((p) => ({ walk: window.mc!.joints(`${p}-walking`), at: window.mc!.target(`${p}-walking`) }), prefix);
    const before = await read();
    await page.evaluate(() => window.mc!.wait(0.25));
    const after = await read();
    expect(after.walk.hipL, prefix).not.toBeCloseTo(before.walk.hipL, 2);
    expect(after.at).toEqual(before.at);
  }
  expect(errors).toEqual([]);
});

const FAMILIES = [
  ['neutral-styles', 'neutral', ['neutral-hoodie', 'neutral-tunic', 'neutral-jacket']],
  ['boy-styles', 'boy', ['boy-shorts', 'boy-cap', 'boy-sport']],
  ['girl-styles', 'girl', ['girl-dress', 'girl-ponytail', 'girl-dungarees']],
  ['child-styles', 'child', ['kid-bowl', 'kid-hoodie', 'kid-beanie']],
] as const;

for (const [scenario, kind, options] of FAMILIES) {
  test(`${scenario}: three ${kind} options, standing and walking`, async ({ page }) => {
    const errors = await boot(page, `scenario=${scenario}&paused=1&detail=low`);
    const ids = options.flatMap((o) => [`${o}-standing`, `${o}-walking`]);
    expect(await page.evaluate(() => window.mc!.targets())).toEqual(['man-standing', 'woman-standing', ...ids]);
    const got = await page.evaluate((list) => list.map((id) => window.mc!.target(id)), ids);
    expect(got.every((p) => p.kind === kind)).toBe(true);
    for (const o of options) {
      const knee = () => page.evaluate((id) => window.mc!.joints(id).hipL, `${o}-walking`);
      const before = await knee();
      await page.evaluate(() => window.mc!.wait(0.25));
      expect(await knee(), o).not.toBeCloseTo(before, 2);
    }
    expect(errors).toEqual([]);
  });
}

for (const [id, total] of [['crowd-300', 300], ['crowd-600', 600]] as const) {
  test(`${id}: three quarters adults, genders equal, all in the chosen styles`, async ({ page }) => {
    test.setTimeout(120_000); // software WebGL is slow with this many people
    const errors = await boot(page, `scenario=${id}&paused=1&detail=low`);
    const counts = await page.evaluate(() => {
      const out: Record<string, number> = {};
      for (const p of window.mc!.snapshot().people) out[`${p.kind} ${p.style}`] = (out[`${p.kind} ${p.style}`] ?? 0) + 1;
      return out;
    });
    const adult = total / 4;
    const child = total / 12;
    expect(counts).toEqual({
      'male jointed': adult,
      'female casual': adult,
      'neutral tunic': adult,
      'boy boy-shorts': child,
      'girl girl-dress': child,
      'child kid-bowl': child,
    });
    // Batched: the draw calls do not grow with the number of people.
    const drawing = await page.evaluate(() => window.mc!.drawing());
    expect(drawing.full + drawing.simple).toBe(total);
    expect(drawing.drawCalls).toBeLessThan(100);
    expect(errors).toEqual([]);
  });
}

test('distance models: far people are drawn simple, and nothing in the simulation changes', async ({ page }) => {
  const errors = await boot(page, 'scenario=crowd-300&paused=1&detail=low');
  const run = (lod: number) =>
    page.evaluate((d) => {
      const mc = window.mc!;
      mc.game['peopleDetailDistance'] = d;
      mc.render();
      return { drawing: mc.drawing(), people: mc.snapshot().people, joints: mc.joints('man-1') };
    }, lod);
  const near = await run(1000);
  const far = await run(0);
  expect(near.drawing).toMatchObject({ full: 300, simple: 0 });
  expect(far.drawing).toMatchObject({ full: 0, simple: 300 });
  expect(far.drawing.triangles).toBeLessThan(near.drawing.triangles / 2);
  expect(far.people).toEqual(near.people);
  expect(far.joints).toEqual(near.joints);
  expect(errors).toEqual([]);
});

test('hair-and-hats: every chosen model in every hair and hat, the body unchanged', async ({ page }) => {
  const errors = await boot(page, 'scenario=hair-and-hats&paused=1&detail=low&lod=1000');
  const people = await page.evaluate(() => window.mc!.snapshot().people);
  expect(people).toHaveLength(32);
  for (const p of people) expect(p.id).toBe(`${p.kind}-${p.hair}`);
  // One seed per row of a kind: the same height whatever is on the head.
  for (const kind of new Set(people.map((p) => p.kind))) {
    const row = people.filter((p) => p.kind === kind);
    expect(new Set(row.map((p) => p.height)).size, kind).toBe(1);
    expect(new Set(row.map((p) => p.style)).size, kind).toBe(1);
  }
  expect(errors).toEqual([]);
});
