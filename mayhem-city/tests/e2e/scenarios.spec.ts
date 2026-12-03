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
  expect(ids).toEqual(['empty', 'shooting-range', 'wounds', 'man-styles', 'woman-styles', 'neutral-styles', 'boy-styles', 'girl-styles', 'child-styles', 'hair-and-hats', 'town-voronoi', 'crowd-300', 'crowd-600', 'crowd-4000']);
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

for (const [id, total] of [['crowd-300', 300], ['crowd-600', 600], ['crowd-4000', 4008]] as const) {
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
    expect(drawing.full + drawing.simple + drawing.hidden).toBe(total);
    expect(drawing.drawCalls).toBeLessThan(120);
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
  expect(near.drawing.simple).toBe(0);
  expect(far.drawing.full).toBe(0);
  expect(near.drawing.full).toBeGreaterThan(250);
  expect(far.drawing.simple).toBe(near.drawing.full);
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

test('out of view: not drawn, but just as much there', async ({ page }) => {
  const errors = await boot(page, 'scenario=crowd-300&paused=1&detail=low');
  const look = (z: number) =>
    page.evaluate((to) => {
      const mc = window.mc!;
      mc.game.rig.lookAt(0, to);
      mc.render();
      return { drawing: mc.drawing(), people: mc.snapshot().people, joints: mc.joints('man-1') };
    }, z);
  await page.evaluate(() => window.mc!.wait(0.4));
  const at = await look(-17);
  const away = await look(150); // the crowd is far behind the camera
  expect(at.drawing.hidden).toBeLessThan(50);
  expect(away.drawing).toMatchObject({ full: 0, simple: 0, hidden: 300 });
  expect(away.drawing.triangles).toBeLessThan(at.drawing.triangles / 2);
  // Nothing about the people themselves depends on the camera: place, pose and collision.
  expect(away.people).toEqual(at.people);
  expect(away.joints).toEqual(at.joints);
  const hit = await page.evaluate(() => window.mc!.snapshot().physics.colliders);
  expect(hit).toBeGreaterThan(300);
  // An event can pose and move someone nobody sees; they are drawn there once looked at.
  const moved = await page.evaluate(() => {
    const mc = window.mc!;
    const people = mc.game.people;
    const person = people.byId('man-1');
    const hip = people.posed(person).getObjectByName('hipL')!.rotation.x;
    person.mesh.position.set(0, 0, 148);
    people.batches.redraw(person);
    mc.game.rig.lookAt(0, 150);
    mc.render();
    return { hip, drawing: mc.drawing() };
  });
  expect(moved.hip).toBeCloseTo(away.joints.hipL, 2);
  expect(moved.drawing.full + moved.drawing.simple).toBe(1);
  expect(errors).toEqual([]);
});

// The graphics card swings the arms and legs of distant people; compare with doing it here.
test('distant walk: the swing on the graphics card matches the same swing computed here', async ({ page }) => {
  const errors = await boot(page, 'scenario=man-styles&paused=1&detail=medium&lod=0');
  const result = await page.evaluate(() => {
    const mc = window.mc!;
    const game = mc.game;
    game.rig.distance = 6;
    game.rig.lookAt(1.6, -6);
    const gl = game.renderer.gl;
    const grab = () => {
      gl.render(game.world.scene, game.rig.camera);
      const c = gl.getContext();
      const px = new Uint8Array(c.drawingBufferWidth * c.drawingBufferHeight * 4);
      c.readPixels(0, 0, c.drawingBufferWidth, c.drawingBufferHeight, c.RGBA, c.UNSIGNED_BYTE, px);
      return px;
    };
    const differing = (a: Uint8Array, b: Uint8Array) => {
      let n = 0;
      for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 30) n++;
      return n;
    };
    mc.render();
    const before = grab();
    mc.wait(0.3);
    const onCard = grab();
    // Now do the swing here instead: turn every box and switch the card's swing off.
    const far = game.people.batches.group.children.find((m) => m.name === 'far') as import('three').InstancedMesh;
    const pivot = far.geometry.getAttribute('aSwingPivot') as import('three').InstancedBufferAttribute;
    const axis = far.geometry.getAttribute('aSwingAxis') as import('three').InstancedBufferAttribute;
    const m = far.matrix.clone();
    const turn = far.matrix.clone();
    const t = far.matrix.clone();
    const k = far.position.clone();
    for (let i = 0; i < far.count; i++) {
      const w = pivot.getW(i);
      if (w === 0) continue;
      const angle = w * Math.sin(game.people.stride + axis.getZ(i));
      far.getMatrixAt(i, m);
      turn.makeRotationAxis(k.set(axis.getX(i), 0, axis.getY(i)), angle);
      turn.premultiply(t.makeTranslation(pivot.getX(i), pivot.getY(i), pivot.getZ(i)));
      turn.multiply(t.makeTranslation(-pivot.getX(i), -pivot.getY(i), -pivot.getZ(i)));
      far.setMatrixAt(i, turn.multiply(m));
      pivot.setW(i, 0);
    }
    far.instanceMatrix.clearUpdateRanges();
    far.instanceMatrix.needsUpdate = true;
    pivot.clearUpdateRanges();
    pivot.needsUpdate = true;
    const here = grab();
    return { swung: differing(before, onCard), mismatch: differing(onCard, here) };
  });
  expect(result.swung).toBeGreaterThan(200); // the walk is visible, shadows included
  expect(result.mismatch).toBeLessThan(result.swung * 0.05);
  expect(errors).toEqual([]);
});

test('zoomed far out: people beyond the usual far plane are still drawn, from the first frame', async ({ page }) => {
  const errors = await boot(page, 'scenario=crowd-600&paused=1&detail=medium');
  const drawing = await page.evaluate(() => {
    const mc = window.mc!;
    // The crowd lies 150 m beyond what you look at: further than the far plane of the frame before.
    mc.game.rig.distance = 450;
    mc.game.rig.lookAt(0, 130);
    mc.render();
    return mc.drawing();
  });
  expect(drawing).toMatchObject({ full: 0, simple: 600, hidden: 0 });
  expect(errors).toEqual([]);
});
