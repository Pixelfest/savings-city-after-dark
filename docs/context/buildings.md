# Solid buildings: chunks, craters, collapse, the gravity well

## Solid buildings (savings-city-buildings: rocket launcher, monster, nuke)

`window.scBuildings`: `list()` (standing buildings `{ id, grp, mesh, boxes, x0, x1, z0, z1, top, cx, cz }`),
`at(p, slack)`, `near(x, z, r)`, `alive(bd)`, `isSolid(id)`, `isDown(id)`, `state(id)` (hits, chunks,
standing), `prepare(bd)` (cut in the background), `crater(bd, p, n, r)`, `hit(bd, p, n, opts)` (a
crater that counts; down after 7), `collapse(bd, { at, out })` (from an impact) or
`collapse(bd, { at, push, force, spread })` (pushed over), `blastWave(cx, cz, front, fn)`, `claim(id)`;
low level: `geometry` (`readMasses`, `boxPoly`, `shatter`, `pieceTriangles`, `newell`, `bounds`),
`chunkSet(pieces, material, opts)`, `launch(set, chunk, v, delay, spin)`. Chunk meshes carry
`userData.scSolid` (the nuke skips them in its own sweep).
Buildings 1.1: chunk size per building = max(0.2, ∛(7.7 × volume / 800)) – `shatter` makes about
7.7 × volume / size³ pieces (it cuts until every side is short), so ~800 at most. Cutting ran in
8 ms slices (since 1.4: a worker, see below); `hit` / `crater` / `collapse` that arrive before it's done are queued (`st.pending`,
run when the cut is back). `collapse` marks the building down at once and tells residents to avoid the rubble.

Buildings 1.3: `expect(p)` (the rocket launcher, when it fires): the building is cut and the
still chunks within 2.2 crater radii of the aim point are cut again at 0.1 (÷ ∛detail factor)
– each chunk keeps its convex shape (`poly`), box and tint for that. The fine pieces go into an
extra chunk set (`st.sets`; everything loops over all sets), the coarse chunk is collapsed and
marked `gone` in the same frame. Until 1.4 cutting and refining were generators in `st.queue`, run in 8 ms
slices, and hits waited until the queue was empty. A crater with few pieces left around the impact moves
its centre inwards (rockets at the same spot dig deeper).

Buildings 1.4: the cutting (`shatter`/`split`/`pieceTriangles` and packing the chunk arrays) runs
in a **Web Worker** made from a Blob of the script's own `cutterCore` function source (so that
function must stay self-contained); the page only receives transferred typed arrays (`pack()`:
pos, nor, n0, col, uv, orig = positions relative to the pivot, meta = 14 floats per piece) and makes
the mesh (`packedSet`, no per-vertex JS). The worker keeps each building's coarse pieces (polys) for
refining later. If no worker can be made (CSP, error, no answer in 4 s) the same `cutterCore` runs on
the page in 8 ms slices. Jobs have a priority (`aim` < `fire`; a waiting hit/collapse moves its
building's cut up) and a building's cut always runs before its refinements. A hit waits only for
the coarse cut, never for a refinement: a refinement that comes back later drops the pieces of
coarse chunks that already flew. Refining: within 1.4 crater radii, only chunks whose part nearest
the shooter is ≤ 0.9 radii deep along the shot, nearest first, at most 200 × detail factor pieces;
a spot (within 0.6 radii of an earlier one) is refined once. Hidden chunk sets are drawn with draw
range 0 (not `visible = false`), so their buffers are uploaded before the first hit. Walls carry
their texture mapping as numbers (`ua, sa, du, va, ya, dv`; `u()`/`v()` still exist on the page).
Measured in the local runner (3 rockets): fine pieces on the medium building 4652 → ~600, on the
tallest tower 7700–13000 → ~1600–2500; a rocket fired the instant it's aimed made its crater 19
(medium) / 27 (tower) frames after impact before, 1 frame after.

Nuke 3.3: outward blast about twice as hard (`BLAST_SPEED` 22, speed cap 60), scatter ±15° (was
±35°), the force falls off with distance as `(1 − d/edge)^0.4` (was ^0.6) and goes mostly sideways;
its chunks are launched with `launch(…, slide = true)` (buildings 1.4): they keep 70 % of their
speed on landing and slide with less friction, so buildings end up blown away from ground zero.

Nuke 4.0 – more than one bomb. Everything one bomb works out and moves is made by
`makeBlast(target, tons)` (its own `nuke`, `jobs`, `prepared`, `solid`, rubble, cloud, frame loop and
rescan); it returns `{ prepareInBackground, ready, detonate, cancel, sets, summary }`. One countdown
at a time (`pending`); when it ends the bomb goes off and joins `blasts`, and the next one can be
fired straight away. Stopping a countdown calls `cancel()` (the preparation stops, its hidden pieces
are dropped: nothing was changed yet), so the popup always lets you pick a new yield and target.
A later bomb's shockwave also breaks the meshes again (squashed further, scorched darker) and, at the
flash, gathers the earlier bombs' chunks (`still` ruins and `rest` rubble, at `pivot + off`) within
its reach, nearest first; as its front passes, whatever is above `keepHeight(d)` is launched again
(`advanceOld`; a lying piece keeps its `off`/`R`, as in the buildings' `drop`). Buildings the rockets
or the monster broke are still thrown only once (`blastWave` skips pieces with `waved`). Shared:
the light boost (`setLightBoost`: the bombs' boosts add up on the lights' brightness from when the
first one started; let go when all are back to 1) and the shake (`setShake`: the strongest wins).
A car wrecked once is marked `car.scNuked`: no second `sc:car-exploded` / `sc:kill`. The B-2's
frame loop belongs to its own flight (a new countdown may start while the last plane flies on).
`window.scNuke` = `{ blasts() (each bomb's cx, cz, edge, …), counting, picking, fire(x, z, tons) }`
(`fire`, nuke 4.2: for tests – a bomb that goes off as soon as it's worked out, no popup or countdown).

Nuke 4.2 – no floating roof rims. The app's roof details (rims, spires: a separate non-facade mesh
per building, also in the merged city blocks) are broken by `advance()` like everything else, at
`keepHeight(d)` – which far out (up to ~4 tiles at the edge) is higher than the ruin `columnKeep`
leaves of the walls. So a building near the edge lost its walls and kept its rim, floating at roof
height. Now every planned box has `ruinAt(x, z)` (its ruin column's height there; in the shell model
its jagged line) and `ruinUnder(x, z)` caps the keep height of anything over a box (footprint +
0.1 for rims that stick out): the highest tier at that spot decides; a tier left whole caps nothing.

Buildings 1.7 – the shell model (setting `buildingModel`, "Gebouwen bij vernielen": 0 *Massief*,
1 *Vloeren en muren*; read in `prepare`, so a building keeps the model it was cut with, and `state()`
says `model`). The cut message carries `model: { kind: 'shell', storey, wall, slab, core, coreSize }`
and `shell()` in `cutterCore` builds every box as `round(height / 0.22)` storeys (the app's floor
height `Jp` = 0.22, tiers start at 0.03 + floor × 0.22): four outer walls `SHELL_WALL` thick (the ±z
ones over the whole width, the ±x ones between them) from the storey's floor up to a slab
`SHELL_SLAB` thick that spans the whole footprint (its edge is part of the facade; the top storey's
slab is the roof), plus a square concrete core in footprints ≥ `SHELL_CORE` both ways. Every plate
is shattered on its own (plates: `shatter` always cuts the longest side, never the thickness).
Face tags: outside faces `{ side, ext }` as before (facade texture, roof colour); inside faces
`{ inner: 'floor' | 'ceil' | 'wall' }` take `box.inner[…]` in `pieceTriangles` (colours made from
the wall colour in `shell()`), fractures stay concrete. `pack` adds `kind` (Uint8Array: 0 solid,
1 wall, 2 slab, 3 core) → `fr.kind`; refined pieces keep their coarse piece's kind.
Piece count: about 2.2–3 × plate area ÷ size² (measured in Node, `SHELL_PIECES_PER_AREA` 2.8), so
`chunkSizeFor(bd, shell)` = max(`SHELL_CHUNK` ÷ √factor, √(2.8 × area ÷ (800 × factor))) – the same
budget as the solid model; shell pieces are 6-faced (36 vertices). Craters: a hollow building has few
pieces near the impact, so the "dig deeper" step only moves inwards through an empty hole (< 1
standing piece, solid: < 6). A collapse leaves wall and core pieces standing up to a jagged height
(`stumpOf`: sines along x and z, up to `SHELL_STUMP`, the same for pieces above each other); slabs fall.
Rubble piles (only sets with `piles`, i.e. shell buildings): a global grid of `PILE_CELL` cells.
A landed piece that's flat (tilt < 0.35) and slow (< 0.25 tiles/s), or at rest, is stamped: its
thinnest side × `PILE_BULK` (1.2) is added to the cells under the middle 60 % of its footprint
(`fr.bb`, written by `writeChunk`). Landing height = `GROUND` + halfway between the average and
the highest cell under the piece, without its own share. `launch` (and a well's pull) unstamps a piece; pieces stamped in those
cells whose bottom is now above the heap drop (launched with no speed, from where they lie).
A first version stamped each piece's top and landed pieces on the highest top: the heap grew
taller than the building (pieces land on the highest point) – adding thickness keeps it to the
amount of material. Measured in the local runner (a 1.2 × 1.2 × 1.57 tower, 740 pieces, collapse
from an impact): highest piece 1.7 (tops) → 0.95 (thickness × 1.6, highest cell) → 0.67 (× 1.2,
halfway average/highest). The heap is steep-sided: pieces don't slide off it.

Buildings 1.8 / nuke 3.6 – the nuke follows the setting. `shellPlates(b, m, r, ya, yb, k, out, whole)`
moved into the shared geometry (`scBuildings.geometry.shellPlates`; `scBuildings.shellModel()` → the
measures or null): plates of box `b` inside rectangle `r` between heights `ya`–`yb`, `k` storeys to a
plate (fewer, bigger plates), `whole` = walls and core as one plate over `ya`–`yb` with the slabs
between them (for parts that never move). The cutter's `shell()` calls it storey by storey (same
pieces as 1.7). Nuke `planShell`: per box one break height (`shellKeep`: the solid columns' formula
without the randomness, −∞ within the total radius) with a smooth jagged line (`RUIN_JAGGED`): the
storeys below it are the ruin (`whole`, uncut, still: a separate chunk set, so the moving set's
uploads stay small; the ruins don't count against the budget), the storeys the line runs through are
cut and chunks below the line stay, everything above flies. A hollow building can't have fewer pieces
than plates: when the plates are more than `SHELL_PLATE_SHARE` (0.6) of the budget
(`MAX_CHUNK_VERTICES` ÷ 36), `k` goes up to `SHELL_MAX_GROUP` (8); the chunk size is then found by
bisection (pieces ≈ max(1, 2.8 × plate area ÷ size²) per plate). The moving set has `piles`.
First try (ruin columns of 0.3 cut per storey, like the solid ruins): 4850 flying plates even at
k = 8 and 225k ruin triangles for 15 kt over the local city – far over budget. Measured now in the
local runner, detail 1: 1 kt (96 boxes) k = 8, chunk size 1.24, ~1850 pieces / 17k triangles flying,
ruins ~4.6k triangles (solid: size 0.81, 1662 pieces / 21k triangles); 15 kt over the whole city
(180 boxes) k = 8 and the plates uncut (~2700 pieces / 20k triangles: at about 9 pieces a building
the budget can't cut them). Lone facade panels can stay standing on the ruin's walls (a coarse
chunk of the break storeys whose middle is under the line).

Buildings 1.9 / walk mode 1.39 / nuke 3.7 – lower heaps, inside colours, local collapse, shots into holes.
- Heaps: the pile grid still adds thickness × `PILE_BULK`, but the landing height is
  `GROUND + heap(x)` with `heap(h) = PILE_MAX × (1 − e^(−h / PILE_MAX))`, `PILE_MAX` 0.25 (5 m): it
  rises with the amount of rubble and never above 0.25. "Coming up from below": pieces of lower
  storeys fell later than the ones above, so the heap was already there and each frame lifted them
  to its surface. Now (1) a piece whose bottom was already more than 0.02 under the surface on the
  previous step stays where it is (it's in the heap), and (2) shell collapses give way from the top:
  a storey `dy` below the impact starts at 0.12 + √(dy ÷ 3) s, when the rubble from above reaches it.
  Measured (the 1.2 × 1.2 × 1.57 tower, 704 pieces): highest piece top 0.27, 10th 0.22, median 0.10
  (before: 0.67 highest), and no piece rose more than 0.06 in 0.1 s while not thrown up.
- Inside colours: `insides(b)` in the cutter (per building, from a hash of its first box): plaster
  0.78–0.9 (slightly warm), ceiling `[0.88, 0.83, 0.91]` – pink on purpose, because the app's
  HemisphereLight lights faces that point down with its ground colour `#c9d6c0` (grey-green, ×1.7)
  – and a floor of wood (two browns), concrete or tiles. Broken concrete (both models, and the nuke
  through `geometry.concreteOf`) is `wall × 0.1 + [0.5, 0.49, 0.47]`, no longer the facade's colour.
- Local collapse (`settle(st, p)` after every crater, both models): `graphOf(st)` makes a graph
  of all pieces (AABBs that touch within 0.012, through a spatial hash of cell = chunk size; made
  again after a refine), `holdCosts` runs Dijkstra from the pieces on the ground over the still
  ones. A step costs its horizontal distance between the pieces' middles (on top: minus
  `SUPPORT_SLACK` 0.06 – storeys are cut one by one, so stacked pieces don't line up and the noise
  added up; hanging under a piece: dh + 2 × drop). Each piece's cost in the intact building is
  its baseline `c0` (computed when the cut is ready; finer pieces inherit their coarse chunk's +
  half its width). A still piece whose cost is more than `c0 + SUPPORT_SPAN` (0.2 = 4 m) falls.
  The first version let "resting on top" cost nothing whenever the middle was higher than half
  the offset: load walked down a staircase of wall → slab edge → wall at no cost, and a facade
  above a 0.9-wide hole two storeys high stayed up. Measured now (mid-size towers, shell): two
  craters side by side → 0–10 extra pieces fall; the front wall of storeys 1–2 removed over 0.9 of
  1.2 → 17–23 fall (the facade above in a V); solid: 0–3. A falling piece lands on the highest
  still piece under its middle (`landOn`: `fr.floorY`, `fr.holder`; the holder's `carried` list
  drops it again when the holder goes – launched, or swapped out for finer pieces by a refinement,
  `applyRefine`; a falling piece whose holder is no longer still looks for a new one) and isn't stamped into the ground heap.
- `scBuildings.ray(o, d, maxT)` → `{ t, n, id }`: Möller–Trumbore against the still chunks of
  buildings shown as chunks (AABB first). Walk mode's `rayBuildings` skips the groups of buildings
  `scBuildings.covers(id)` and asks `ray` instead, so bullets and rockets (they use
  `rayBuildings`) go through holes; a blast at that point makes the crater inside.

Buildings 1.10 – settled rubble is left alone. Before, `stepSets` looped over every piece of an
active set and uploaded one range from the lowest to the highest moving piece: nearly the whole
buffer every frame as long as one piece moved. Now `launch` puts a piece on `set.awake` (flag
`fr.awake`); `stepSets` only steps that list, drops pieces that came to rest, were swallowed or are
gone (after their last upload), and `upload()` sends only the moved pieces' vertices: sorted by
`start`, runs less than `UPLOAD_GAP` (256) vertices apart merged, the gap doubled until there are
at most `MAX_UPLOAD_RUNS` (48) runs (three.js makes one `bufferSubData` per range and only merges
ranges that touch). Pieces launched during the step (drops) are appended to `set.awake` and kept.
Measured in the local runner (SwiftShader: a frame advances 0.05 s, so the tail has few frames;
in a real browser at 60 fps the tail, pieces sliding and tipping, is most of the frames), upload of
the chunk meshes per frame (counted with a patched `addUpdateRange`), old → new:
shell collapse of the 1.2 × 1.2 × 1.57 tower: 10–50 % of pieces moving 613 → 392 KB, under 10 %
580 → 61 KB, 12.3 → 8.7 MB in all; 1 kt nuke (1470 pieces): all moving 1212 → 1212 KB (nothing to
save), 10–50 % 1160 → 682 KB, under 10 % 351 → 151 KB, 76.6 → 70.5 MB. Uploads per frame: about 2 →
up to 48 calls per set.

Buildings 1.11 – the GPU moves the pieces (`gpuPieces`, `GPU_PIECES`). Positions and normals of a
set never change after it's made (still pieces and `ray()` keep using them). Per piece a 3×4
transform `[L | t]` in a float texture (3 RGBA32F texels, `PIECE_ROW` 256 pieces a row; a vertex
p goes to L·p + t with t = pivot + off − L·pivot, so the identity is "where it was cut"); every
vertex has `aPiece`. L = stretch · R · scale (the black hole's spaghetti: st4·I + (st3 − st4)·d·dᵀ),
normals are L·n (normalised by three). The core lends no DataTexture: it's the facade map's
`Texture` class with `isDataTexture`, `image: {data, width, height}`, RGBA (1023), Float (1015),
Nearest (1003), no mipmaps, no flipY. `pieceMat(m, set)` clones the material, runs its
`onBeforeCompile` (the app's facade and night code read `transformed` / `objectNormal` after
`begin_vertex` / `beginnormal_vertex`, so they follow) and then inserts the transform; cache key
`facade+scPieces`. Lights out: `set.base` → `darkFacade(set.base)` → `pieceMat` again (the clone
isn't `isFacade`). Shadows: the shadow pass would draw the pieces where they were cut, so the
mesh's `onBeforeShadow` takes three's own `MeshDepthMaterial` the first time (the core can't lend
the class), clones it with the same transform (`D` key) and sets `customDepthMaterial` (checked:
the shadow of a collapsed building goes with it). `writePiece` replaces `writeChunk` for such sets:
12 numbers and the bounds from the piece's distinct corners (`fr.hull`, ~8 points, made once)
instead of 36+ vertices; `upload` sets `tex.needsUpdate` (the whole texture: 48 bytes a piece).
Measured (same runs as 1.10): vertex uploads of moving pieces 8.9 MB → 0 for the collapse, 67.7 →
0 for 1 kt; the texture adds 1.1 and 6.6 MB. Page script time in SwiftShader didn't change
measurably (0.5 → 0.5 s, 2.9 → 3.2 s: most of it is elsewhere there).

Nuke 3.8 – mushroom cloud twice as big: `CLOUD_PER_KT` 25 → 50 (1 km for 1 kt), minimum 1.2 → 2.4,
`CLOUD_MAX` 150 → 170. The app's camera is orthographic about 150 units from its target with near 1:
the cloud's top (≈ 1.2 × H, ×√3 nearer along the view) is cut off from about H 210, sooner when
ground zero lies towards the camera. After `CLOUD_LINGER` (20 s) the cloud lifts off out of the
view on purpose (its shadow stays a while).

Buildings 1.12 – progressive collapse (both models). `settle()` (after a crater) starts waves
(`stepCollapses`, every `WAVE_DT` 0.2 s, at most `WAVE_MAX` 60; stops after three quiet waves with
nothing falling; `poke()` starts it again when rubble lands on the building). A wave (`wave()`):
`holdCosts` (as 1.9, now also the order pieces were reached) and `loadsOf`: every still piece's
load = own weight (`weightOf`: its box volume) + pieces resting on it (`carried`) + landing impact
(`fr.impact`, `IMPACT` 1.5 × weight × fall speed ÷ 2, used once); pieces are handled top down (by
height, then furthest from support first) and pass their load to the touching pieces under them
(weight 1 ÷ (1 + 8·dh)) and a little (0.25) sideways to neighbours nearer support; pieces on the
ground pass it on to the ground. Baseline in `graphOf` while the building is undamaged (`st.damaged`
is set by the first `settle`): `c0` and `L0` from the intact building, recomputed after a refine;
after damage refined pieces inherit (L0 × footprint share × 1.5). Fails: `cost > c0 + SUPPORT_SPAN`
(nothing holds it) or the overload ratio load ÷ max(L0, 3 × weight), averaged over the piece and
its still neighbours, above `STRENGTH[setting]` × `capF` (1 ± `STRENGTH_SPREAD` 0.2, per piece).
First tries: routing load by `holdCosts`' order (a DAG) gave ratios of 5× after one crater (a hole
reshuffles the order, whole loads take other routes) – geometry order fixed that (1.75×); judging
each piece alone let one hot piece start a runaway cascade every time – the neighbourhood average
fixed that; reserve 1.3–2.0 with ± 30 % and impact 2.5 still brought down 7 of 8 buildings.
Measured (mid-size towers, shell, Normaal): one crater 0–3 extra pieces; three in a row 91 (7
waves); a corner (both walls) 351, half the building, 18 waves; 3rd floor 6. Zwak (1.8): one crater
0, three in a row 352, a corner the whole building. Sterk (2.8): 0–20. Solid (Normaal): 0–13, wide
building with 5 craters 271. A wave takes 1.4–7 ms for 744 pieces.
`fallBlocks`: the pieces that fail in a wave, in connected groups; groups under 3 drop as before,
bigger ones are a block (`fr.block`: c0, P, R, v, axis, w): if part of it touches still pieces and
its middle is off that contact (> max(0.05, ¼ of its size)), it turns around a horizontal axis
through the contact (`HINGE_ACC` 2.5 rad/s², free after `HINGE_RELEASE` 0.45 rad, then falling and
turning on); otherwise it falls straight with a slow turn. `stepSets` places a block's pieces from
the block (`stepBlock` once per frame, `frameNo`); when one touches its floor the block breaks
(`breakBlock`): every piece goes on alone with its point's speed. `state()` has `collapsing`.

Buildings 1.13 – the support graph runs in the cutter (worker). Measured on the page at detail 5
(~13,000 pieces a building): building the graph took 13–100 ms and the intact baseline 30–90 ms
per building, and every wave 30–60 ms – a stutter five times a second while a building gave way.
Now the cutter keeps `bld.all`: every piece it cut, by gid (the cut's pieces 0…P−1, then each
refinement's, `gid0` in the refine reply; the page's `indexGids` sets `fr.gid` and `st.byGid`).
Messages: `baseline` { b, still, slack, spread } – posted by the first `crater` before anything
flies (`st.damaged`), the intact building; `wave` { b, still: Uint8Array[gid], extra:
Float32Array[gid] (rubble lying on a piece + landing impact, taken from the page and reset),
reserve, span, slack, spread } → { blocks: [{ gids, hinge }] } – computed between cutting slices
(`graphOf` made again when the cutter has new pieces). The page's constants travel with the
messages (cutterCore is rebuilt from its own text and can't see them). `requestWave` waits for the
answer (one at a time per building; `settle` during a pending one makes the next go at once),
`applyWave` maps gids back and `fallGroup` drops or blocks them (hinge from the cutter). Without a
worker the same code answers on the page. Page script time while corner damage spread through a
building at detail 5 (Zwak, 17,300 pieces): 11.7 s → 2.0 s; at detail 1 no measurable change (0.6
→ 0.9 s, collapses of different sizes).

Residents 1.19 – on fire: `ignite(i, fromX, fromZ)` sets `p.burn = { phase: 'run' | 'writhe' |
'up', t, run, from }`. Run (1–5 s, panicking away from `from`, screaming often, never into a
building), writhe (state stays `walk`, `p.lie` 0…1 tips the figure like a fall, shaking; `step()`
returns early so they don't move), up (lie back to 0, run on), the fire goes out 10 s later
(`burnSafe`: 6 s before they can catch fire again). A dead body burns 8 s. Touching someone on fire
(0.035 tiles, via the crowd cells) sets you alight. Flames: one InstancedMesh of unlit blocks (3
per person, along the body when lying), plus the core's grey smoke. `blast(…, fireFrom)`: an
explosion passes the radius where it blows people apart; from there to 0.25 tiles (≈ 5 m) further,
half the people catch fire instead of being knocked down (walk mode's car explosions and
`blastResidents`, the cops' car explosions; not the monster's or nuke's knock-downs). Walk mode
1.30: plugin weapons with `auto: true` fire every `interval` while the button is held.

Residents 2.1 / cops 1.15 – burning is fatal: no `up` phase any more (and no `burnSafe`). After
`BURN_WRITHE` (5 s, the shaking and screaming fade out) the person dies where they lie: state
`down`, `fall` 1, `sc:kill` with cause `fire`. The body burns on for `BURN_CORPSE` (8 s), the
flames shrinking over the last 4 s, and blackens meanwhile: residents lerp the slot's instance
colours (all four parts) to `CHAR_COLOR` (`char()`); a burnt-out body gets `p.charred` (can't catch
fire again), and a charred slot gets fresh colours when `newOwnAt` reuses it (`dress()`; `adopt`
copies the app's colours anyway). Officers get their own clone of the shared vertex-colour
material whose `color` goes from white to `CHAR_COLOR`. Residents' figure material also sets `SNOW_COVER` `-0.50` (no
winter snow on our figures: a body lying on its back looked snowed over, a charred one grey).

Walk mode 1.31: `scWalk.igniteCar(car)` (the car stops, its driver comes out via residents'
`addRunner` and is set alight, flames and black smoke for 4–7 s, then the normal `explode()` and
burning wreck; the car counts as abandoned, so no occupant deaths) and `carBurning(car)`. The
flamethrower heats every car (traffic + parked) in its cone and ignites it after 0.5 s of flame.

Core 1.4: setting `blood` (1…5) → `scCore.blood()` = 1, 2, 4, 8, 16. Residents 1.20 multiply their
drops by it (knock-down, gib, neck squirt) and keep up to 4× as many drops/stains (ring buffer of
`MAX_BLOOD_DROPS × min(4, blood)`, mesh capacity 4×); a stain's matrix is written once when it
lands (the loop used to rewrite every drop every frame). `scResidents.spatter(x, y, z, dx, dz, n,
speed, up)` (n × blood) and `screamAt(x, z, voice, short)` are for the cops: their blood goes into
the residents' instanced drops (walk mode's cube particles only as a fallback).
Cops 1.6: officers burn like residents (`ignite`, `scCops.ignite(i, fx, fz)`, `officers()[i].burning`;
flames are walk mode's fire cubes – at most 4 officers), from the flamethrower, the explosion fire
band (`sc:blast` gib … gib + 0.25) and touching burning residents (checked 5×/s) or officers; a
burning officer sets residents alight (`igniteAround`). Aim: `ACCURACY` 0.32 (was 0.45), min 0.07,
× a per-officer `steady` (0.6–1.15), × 0.6…1 over the first 3 shots; misses 0.05–0.3 tiles wide.

Walk mode 1.32: the scan of trees, lamps, benches and fountains skipped indexed meshes, so the
highways' tall lamps never broke when shot. Indexed meshes that hold a prop colour are now flattened once.

Walk mode 1.33: a sky dome while walking (`SKY_DOME`): one mesh of vertex colours (rings plus
~420 star quads, radius 300, drawn first, centred on the camera every frame) recoloured 20× a
second from the sun's altitude – the app's `DirectionalLight` (position − target). Day: blue to
pale at the horizon; dusk/dawn (sun around −3°): an orange glow at the horizon under violet-blue;
night: near black with twinkling stars. Scene background and the walk fog follow the horizon
colour. Palette hex values are converted to linear (the renderer converts back). Note: the core's
borrowed `Attr` class copies the array you give it – write into `attr.array`. Test hook:
`scWalk.skyAltitude(deg)` forces the sun's altitude (null: the real sun again).

Walk mode 1.34: the app's light doesn't say how low the sun is – `fv()` builds `sunDirection`
from `max(0, altitude)`, so it sits at the horizon all night – and walk mode used to move the light
to a fixed spot above you anyway. Now the sky takes the altitude from the app's clock
(`view.clock()`, the same low-precision solar formula as the app's `L_`, at a generic place in the
middle of the Netherlands), and the light is placed along `view.sunDirection` around you, so
shadows follow the time of day. Road lamps (`view.lampPosts`, instanced pole + head, instance i =
`view.lamps[i]`) are props now too (`prop.inst`, like the instanced trees); before only the
merged lamps (squares, highways) could be shot down. A lamp that lands calls `scCore.lampsOut` for
itself (glow, light pool and lit head go out).

Walk mode 1.40: **the sun disc** (`SUN_DISC`, `SUN_SIZE` 0.53°, `SUN_GLOW`): two meshes next to
the sky dome (`sc-walk-sun`, transparent, `toneMapped: false`, no fog): a disc and an additive glow
(vertex colours fading out), at 0.97 × `SKY_RADIUS` from the camera, facing it, placed every frame
in `followView` (not with the throttled sky, it would lag while flying). `sunDir(forLight)` is the
one direction for both disc and light: the app's azimuth (`view.sunDirection`), its elevation while
the sun is up, the real altitude (`sunAltitude()`) below the horizon (the light stays at ≥ 0°).
Colour = the app's light colour scaled to max 1 (so it reddens with the light), fading out within
the sun's radius of the horizon. **Unlit material fallback:** the core's `classes().Basic` is only
found when the scene already has a `MeshBasicMaterial` (winter / night); on a summer day it hasn't,
and the sky dome silently didn't build. Since core 1.10 `classes().Basic` is never missing: without a
`MeshBasicMaterial` in the scene it is `UnlitMaterial`, a Lambert subclass with the same shader
patch (the black hole and the skinner need `Basic` and did nothing on a summer day). `flatMat(K, params)` falls back to a Lambert material whose
fragment shader sets `outgoingLight = diffuseColor.rgb`. **Height:** R/F up to `MAX_EYE` 25 tiles
(≈ 500 m) at `(0.4 + CLIMB_RATE × eye)` tiles/s; above the tallest box top (`maxTop`) or in top-down
mode there's no collision and speed × eye. `fitDepth()` scales the camera's near plane
(`eye × 0.02`, 0.01…0.5) – with near 0.01 the depth buffer couldn't separate asphalt from the
ground from ~100 m up (roads flickered away) – plus `far`, the walk fog and the shadow area
(`SHADOW_RANGE × max(1, eye/4)`, shadow camera `far` widened, restored on leave). **Top-down (V):**
`pitch` = −90° (so aiming and plugins see it), the mouse only turns yaw, height ≥ `TOP_DOWN_HEIGHT`;
`scWalk.topDown` (get/set) and `scWalk.height` (tiles) for tests.

Residents 1.21: nobody walks on highways (their asphalt covers where the sidewalk line is), on a road
that touches a highway junction, or through a door onto either. `buildNetwork()` builds the walking
network from the roads that are not highway or next to one; the asphalt cells still include highways.
`highwayKeys()` reads the drawn road boxes (0.48 wide = highway); `frame` rebuilds the network when that set changes (checked once a second).

Car tyres 1.5: route 2 (repairing car models built without the fix, a walk through the scene)
stops for good once route 1 has fixed a tyre, and otherwise runs every 10 s instead of 2 s.

Nuke 3.4: the cloud's 'top' puffs (the middle of the cap) used to depend only on the cloud's growth,
so they froze once it stopped growing (~10 s); now each drifts from the centre out to the ring and
starts again, swirls, bobs and swells on its own beat.
