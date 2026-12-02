import { expect, test } from '@playwright/test';

test('old town: streets, lots and parks, and you can step up onto the sidewalk', async ({ page }) => {
  test.setTimeout(120_000); // software WebGL
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto('/?scenario=town-voronoi&paused=1&detail=medium');
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal, null, { timeout: 60_000 });
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();

  const roads = (await page.evaluate(() => window.mc!.snapshot().roads))!;
  expect(roads).toMatchObject({ parks: 3, squares: 1, sidewalk: 2 });
  expect(roads.lots).toBeGreaterThanOrEqual(90);
  expect(roads.lots).toBeLessThanOrEqual(110);
  expect(roads.zebras).toBeGreaterThan(20);
  expect((await page.evaluate(() => window.mc!.drawing())).drawCalls).toBeLessThan(60);
  await page.screenshot({ path: 'test-results/town-top.png' });

  // You start in a lane, facing the pavement: walk onto it.
  await page.evaluate(() => window.mc!.wait(0.5));
  const start = await page.evaluate(() => window.mc!.snapshot().player);
  expect(Math.abs(start.y)).toBeLessThan(0.05);
  await page.evaluate(() => {
    window.mc!.setInput({ forward: 1 });
    window.mc!.wait(1);
    window.mc!.setInput({ forward: 0 });
    window.mc!.wait(0.3);
  });
  const end = await page.evaluate(() => window.mc!.snapshot().player);
  expect(Math.hypot(end.x - start.x, end.z - start.z)).toBeGreaterThan(3);
  expect(end.y).toBeGreaterThan(0.09);
  expect(end.y).toBeLessThan(0.18);
  expect(end.grounded).toBe(true);

  // A look along the street at eye height, and one from low above.
  await page.evaluate(() => {
    const mc = window.mc!;
    mc.teleport(mc.snapshot().player.x, mc.snapshot().player.z, mc.snapshot().player.facing + 90);
    mc.view('fps');
    mc.wait(0.2);
  });
  await page.screenshot({ path: 'test-results/town-street.png' });
  await page.evaluate(() => {
    const mc = window.mc!;
    mc.view('top');
    mc.game.rig.distance = 90;
    mc.game.rig.pitch = (50 * Math.PI) / 180;
    mc.game.rig.placeTop();
    mc.render();
  });
  await page.screenshot({ path: 'test-results/town-near.png' });
  expect(errors).toEqual([]);
});
