# Textures for the city – implementation plan

The plan for realistic textures on everything in the city: what it takes, how it fits in the way
the app draws, and in which steps to build it. Phase 0 (the core's shader hook) is in the
scripts; of phase 1 only the window designs exist (`savings-city-textures.user.js`, how they work is
in [`context/textures.md`](context/textures.md)): facade and roof materials were tried and dropped. The example textures and preview renders are in
[`docs/textures/`](textures/).

## Short answers

- **Can it be done?** Yes, without touching the app: the same way the graphics script already puts
  reflections, relief and rooms into the facade shader (`docs/context/time-and-light.md`), code
  goes into the app's materials before they compile. The previews below use that shader code.
- **Can Claude write all the shaders?** Yes: projection without UVs, normal mapping without tangents,
  roughness and specular on top of the app's Lambert lighting, metallic paint with clear coat,
  reflective glass, triplanar foliage with a rounded crown normal and parallax occlusion are all in
  [`source/preview.html`](textures/source/preview.html) and render as shown. What Claude cannot do is
  judge speed on your GPU: the test browser here is a software renderer (about a frame a second).
  The look gets tuned on screenshots; whether it runs smoothly is for you to say.
- **Tessellation?** Not as a GPU stage: WebGL2 (three.js' `WebGLRenderer`, what the app uses) has no
  tessellation or geometry shaders, and WebGPU has none either. What gives the same depth:
  **parallax occlusion mapping** (bricks, joints, paving and roof tiles get real-looking depth from a
  height map, per pixel – see the parallax preview), plus a few cheap geometry changes where the
  silhouette matters (rounded car body edges, rounder tree crowns). Real subdivision with
  displacement would multiply the triangles of the merged city blocks and is not worth it.
- **How much work?** About 10–13 working sessions, in 8 releases (see "Phases"), each one
  something you can try. Most of the risk is in tuning the look with you and in the speed of the
  top view of a full city, not in the shaders themselves.

## What it looks like

Rendered with three.js r186 (the app's version) in the test browser, AgX tone mapping as in the app.
Left: flat colours as the app draws them now; right: textured. Same shapes as the app (box
buildings, box cars, polyhedron crowns), in the app's proportions.

| | |
|---|---|
| Street at eye height (walk mode) | ![street](textures/previews/street.jpg) |
| Top view (the app's camera) | ![top view](textures/previews/top.jpg) |
| Car: metallic paint, clear coat, reflective glass, rounded edges | ![car](textures/previews/car.jpg) |
| Tree: leaves with their own normals and gloss, rounded crown light, bark | ![tree](textures/previews/tree.jpg) |
| Brick: normal map only (left) and with parallax occlusion (right) | ![parallax](textures/previews/parallax.jpg) |

The maps, per material albedo · normal · roughness · height:

![maps](textures/previews/maps-sheet.jpg)

## The example textures

All tileable, 512², procedural ([`source/generate-textures.py`](textures/source/generate-textures.py)),
so they can be changed and regenerated. Normal maps are OpenGL style (green up). In
[`textures/maps/`](textures/maps/).

| Material | Tile (m) | For |
|---|---|---|
| `brick` | 0.88 × 0.5 (4 × 8 Dutch bricks, running bond) | facades of homes, low buildings, kerbs of squares |
| `concrete` | 2.4 × 2.4 (formwork panels, tie holes, rain streaks) | office facades, base slabs, kerbs, flat-roof edges |
| `asphalt` | 1.2 × 1.2 (aggregate in bitumen) | roads, highways; at 3 m and lighter: bitumen/gravel flat roofs |
| `paving` | 1.2 × 1.2 (30 × 30 cm tiles) | sidewalks, squares, lots |
| `rooftiles` | 2.4 × 2.8 (red pantiles, lichen) | gable roofs |
| `bark` | 0.7 × 0.7 | tree trunks |
| `foliage` | 2.2 × 2.2 (leaves, each with its own tilt) | tree crowns, bushes (triplanar) |
| `grass` | 2 × 2 | the ground |
| `carpaint-flakes-normal` | 256², repeated ~12× per car | metallic flakes under the clear coat |

The script scales by the app's people (1 world unit ≈ 14 m), so a brick tile is about 0.06 × 0.03
units: from the top view it is far below a pixel. That is why every material has two scales (see
"Distance").

## How it fits in the app

What the app gives to work with (`docs/context/app.md`, "How the city is built"):

- Almost everything is **merged, vertex-coloured `MeshLambertMaterial` geometry without useful
  UVs**: city blocks (chunks), lots, squares, roads; trees on open land and car batches are
  `InstancedMesh`es. Only facade walls have UVs (bay × storey, the window texture).
- Lambert has **no specular**. Shine (paint, glass, wet leaves) has to be added: a GGX highlight for
  the sun plus the reflection probe that the window reflections already draw.
- The graphics script already wraps both shader families: the facade program (`'facade'`) and "the
  rest of the world" (the app's `onBeforeCompile` on the Lambert prototype, chunks `W_LIGHT`, `W_OUT`,
  `W_SWAY`). Textures go into the same places.

### Where the code goes

Textures are a feature of their own (`savings-city-textures.user.js`), but they inject into the
same two shader families as the graphics script, in the same chunks, and set the same `normal` as
its facade relief. Two scripts each wrapping the same `onBeforeCompile` would fight over order. So:

1. Move the wrapping of the facade and world shaders from the graphics script into the **core** as
   a shared hook (AGENTS.md: shared needs go into the core): `core.onShader('facade' | 'world',
   { pars, map, normal, rough, light, out })`, each script adding code to named slots, run in a fixed
   order. Graphics then registers its reflections, relief, rooms, water and wet streets there.
2. The textures script registers albedo, normal and roughness in those slots; graphics' relief,
   reflections and glints read the textured `normal` and a roughness it shares (`scRough`).

### Loading the textures

- **From the repository**, like the scripts themselves: two atlases fetched from the same raw GitHub
  address as the loader's `@require`s (with `?v=`), decoded with `createImageBitmap`, put in a
  texture whose class is borrowed from the facade's window texture (the core's borrowing rules).
  First check, in the real app, that its Content-Security-Policy allows images/fetch from there.
- **Fallback, if it does not:** bake the same textures on the GPU at load (one render pass per map,
  the noise of `generate-textures.py` ported to GLSL). Less work to ship, more work to make look
  the same.
- **Packing:** sheet A = albedo (RGB), sheet B = normal XY + roughness (height comes as its own
  file with parallax, phase 7), laid out at load into two atlases. Two samplers for everything
  (WebGL2 gives 16 per shader, the app and graphics already use several). Pixel art at 1 px per
  cm, each tile padded with copies of itself, wrapping in the shader (`fract`) and sampled with
  `textureGrad` on the unwrapped coordinates, so mipmaps don't break at the seams. 15 materials →
  two 2048 × 1240 atlases ≈ 27 MB on the GPU with mipmaps. The rules:
  [`docs/context/textures.md`](context/textures.md).

### Which surface gets which material

Only per-material uniforms and vertex colours tell surfaces apart. Every lookup below is one
uniform per material (like graphics' `scSway`) and a small table of the app's colours in the shader.

| Surface | Recognised by | Material | Projection |
|---|---|---|---|
| facade walls | facade program, wall (not the top uv spot) | brick, concrete or plaster per building (hash of `vColor`, like rooms' home/office) tinted by the building's colour | wall coordinates (u along the wall, v up) |
| window glass, frames, sills | the window texture's boxes (graphics' pane mask) | glass (existing reflections + rooms), frame/sill: painted wood or aluminium | as now |
| flat roofs | facade top (uv spot `0.04, 0.96`) | bitumen/gravel (asphalt, lighter, larger) | world xz |
| gable roofs | merged roof mesh, roof colour | roof tiles | slope: along the ridge × up the slope |
| base slabs, kerbs | colour `#9a9894`, side faces of sidewalk boxes | concrete | world planar by normal |
| roads, highways, junctions | asphalt boxes (height 0.04, widths 0.32 / 0.48) | asphalt (+ existing wet streets, puddles) | world xz |
| sidewalks, squares, lots | sidewalk blocks, paving colours | paving | world xz |
| ground | the ground plane (`waterMask` material) | grass (under the app's snow) | world xz |
| trunks | `#8a5a3b`, trunk instances | bark | object/world planar |
| crowns, bushes | crown instances, lot greens | foliage | triplanar in object space, normal from the crown's centre |
| cars | car batches (`userData.cars`) | paint (metallic, clear coat, flakes), glass `#5fe0d8`, tyres `#2a2a2e` rubber, lights `#fff6c2` | object space of the instance (cars move and roll) |
| lamps, benches, fountains, billboard, landmarks | their vertex colours | painted metal, wood, stone; fountain water as graphics' water | world planar |
| broken pieces (buildings script) | `facade+scPieces` | as their building | object space: world-space textures would slide over flying pieces |

### Shading

- **Projection without UVs:** the axes come from the surface normal (u = horizontal along the
  surface, v = up the surface; flat surfaces use world x/z), coordinates in metres ÷ tile size. Box
  worlds are almost all axis-aligned, so this is one texture lookup per map, not three.
- **Normal mapping without tangents:** the same axes are the tangent frame, so the normal map
  needs no tangent attribute. Crowns use a triplanar blend of the leaf normals around the crown's
  centre, which also hides the polyhedron's facets in the light.
- **Specular:** a GGX sun highlight (sun direction and colour from the scene's directional light)
  plus the reflection probe, weighted by Fresnel and the roughness map. The probe has no blurred
  levels: rough surfaces get the sky gradient instead, glossy ones (paint, glass, wet leaves,
  puddles) the probe. Car paint = metallic base × probe + clear coat on top; the flake normal only
  disturbs the base, so the clear coat stays a clean mirror.
- **Parallax occlusion** (walk and drive mode, within ~30 m): 8–32 steps through the height map
  along the view ray, then one interpolation step. Only brick, paving, roof tiles and kerbs. The
  silhouette stays flat, which at these distances is not visible.

### Distance (the top view)

The preview's top view shows the problem: repeated fine detail turns into moiré.

- Mipmaps plus anisotropic filtering (the renderer's maximum).
- On Laag each material fades its fine detail by how many texels land on a pixel (towards the
  tile's average colour, normal flat); on Hoog mipmaps alone carry it.
- A large-scale variation on top (value noise in world space, metres to tens of metres) and per
  building (hash), so the top view gets stains, weathering and different bricks instead of tiling.
- Result: from the top the city keeps its clean toy look with subtle material colour; the detail
  shows when you walk or drive.

### Living with the other effects

- **Snow:** the app's snow patch colours upward faces; texture first, snow over it.
- **Wet streets and puddles** (graphics): wet = darker albedo and lower roughness from the same
  roughness map; puddles stay mirrors.
- **Night:** the app's night light is added to `directDiffuse`, so textures under lamp pools are
  lit; lit windows and rooms keep working (they sit in the glass box, which textures leave alone).
- **Facade relief:** the wall's normal map and the window relief are combined (relief on frames and
  sills, texture on the wall).
- **Dark facades, rubble, craters, frozen, burnt:** they share the facade program or have their own
  materials; dark/burnt multiply the textured albedo, cryo's ice stays on top.

## Phases

Each phase is one release (script versions, loader, `npm run check`), tested in the test city and
then by you in your own browser.

| # | Phase | What you get | Sessions |
|---|---|---|---|
| 0 | Shader hook in the core, graphics moved onto it | done | 2 |
| 1 | Facades: brick / concrete / plaster per building, flat roofs (frames and sills keep the app's look) | only the pixel-art window designs are in; the materials were dropped | 2 |
| 2 | Gable roofs, base slabs, kerbs | roof tiles, concrete | 1 |
| 3 | Streets and ground: asphalt, paving, grass, working with wet streets, snow, night | textured streets | 1–2 |
| 4 | Cars: paint with flakes and clear coat, glass, rubber, lights; rounded body edges | shiny cars | 1–2 |
| 5 | Trees and bushes: bark, foliage with gloss, rounded crowns | detailed trees | 1–2 |
| 6 | Small things: lamps, benches, fountains, billboard, landmarks, helicopter | | 1 |
| 7 | Parallax occlusion in walk and drive mode; tuning the top view; cost per quality level | depth up close | 1 |

Docs: a `docs/context/textures.md` with the rules (projection, material ids, slots), this plan
deleted when it is done.

## Decided

- **Windows:** six pixel-art designs at real size (a pixel per cm, never wider than 3 : 2), a hash
  per building with weights by height, plus frame colour and windows per bay; the glass stays the
  app's. Setting "Pixelramen" (Uit / Laag / Hoog).
- **Facade and roof materials:** tried (pixel-art tiles from two sheets, tinted by the app's colour)
  and dropped by the user; the text above is the plan if they come back.

Still open: **target hardware** – if the city has to run smoothly on a laptop's integrated GPU, Laag
becomes the default and parallax stays in Ultra.

## Regenerating the examples

```
cd docs/textures/source
python3 generate-textures.py ../maps            # numpy + Pillow; or name some: brick asphalt
node render-previews.js /tmp/shots             # Playwright; THREE_DIR=<three@0.186.1> works offline
python3 compose-previews.py /tmp/shots          # → ../previews/*.jpg
```
