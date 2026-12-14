# Pixel windows: designs, grid remap, glass, the building map

`savings-city-textures.user.js` (setting "Pixelramen", id `textures`). Only windows: walls, roofs and
everything else keep the app's look. Facade and roof materials are not built (the plan, if they come
back, is [`docs/textures.md`](../textures.md)).

## Designs

- `WINDOWS`: six designs drawn at load by `drawWindow`, a pixel per cm, so never stretched and never
  wider than `WINDOW_RATIO`. Two canvas atlases: colours (frame light grey, tinted per building from
  `FRAME_COLOURS`; sill stone) and masks (red frame and glazing bars, green glass, blue sill, black wall).
  The atlas is laid out in shelves (`ATLAS_W`), each tile in a cell twice its size filled with copies
  of itself, so mip levels up to half a tile don't bleed. `scTexRect` holds each tile's place.
- Built at once when the setting is on and the facade material exists (its window texture, a
  `DataTexture`, lends the `Texture` class: its parent). Nearest magnification (the pixels show),
  mipmaps and anisotropy (`ANISO` per level, capped by the GPU) further away. `flipY` is ignored for
  canvases: uv (0, 0) is the image's top-left, so v runs down the image. Lookups use `textureGrad`
  on the unwrapped coordinates, gradients capped at half a tile.
- Per building a hash picks the design (weights from low to tall as the top goes from `TALL[0]` to
  `TALL[1]`), the frame colour, how many sit in a bay (as many as fit a standard bay with `WIN_ROOM`,
  so all walls agree) and how close (`WIN_GROUP`). Scale is the app's people (`METRES` per world
  unit: eyes at 0.118 ≈ 1.65 m).

## Placing them: the grid remap

- Core `begin` slot, before the app's code: the app's grid (`vMapUv`, kept as `scUv0`) is remapped
  per axis (`scWinAxis`) and `#define vMapUv scWinUv` points everything after it at our glass: the
  app's lit windows, graphics' panes, relief, rooms, curtains.
- Each window's glass maps onto the app's pane (`WIN_CELL`, the app's 128 px cell, bundle `ym()`),
  the gaps onto the app's plain wall. The map is piecewise linear and continuous: a jump would pick
  a coarse mip and draw a line.
- A wall is a horizontal-facing face where the uv changes; the app merges a building's whole lot
  (entrance, slab, paving, rooftop boxes, trees) into the facade mesh at the window texture's plain
  spot (`PLAIN`, uv constant): those are not walls. The bay width is worked out per pixel from how
  the uv and the position change (`dFdx`/`dFdy`).
- Positions and normals at rest: `vScTexP`, `vScTexN` from `position` and `normal`, not
  `vFacadePos`: broken pieces are moved in the vertex shader but keep their cut-time attributes.
- Albedo slot (core `albedo`, order 10): on walls the colour is the app's (`diffuse * vColor.rgb`)
  where the masks are empty; frame and sill are the atlas colour (frame × tint); the glass is the
  app's colour untouched.

## Glazing bars

The bars lie inside the glass, where graphics paints rooms and mirror. A second part
(`textures-bars`, order 90, `out` slot) paints them again from `scMuntin`, lit as the frame is.

## The building map

- Merged city blocks and broken pieces know only their colour and position, so the script keeps a
  `DataTexture` over the city, `BMAP_RES` texels per world unit. Per texel: R, G = height of the
  highest facade top over it (16 bits, ÷ `BMAP_HEIGHT`), B = hash of the project id (0 = no
  building), A = the building's top. Outside the map: a hash of the vertex colour, height 0.
- A texel is a building's if its centre is inside a top; walls read it `BMAP_INSET` texels
  (`scTexMapStep`) into the building, so the texel is their own (closer, most wall pixels hit an
  empty texel).
- Made from the flat triangles of each project group's facade mesh (landmarks are project groups
  too), cached per mesh and matrix, read every `BMAP_EVERY` frames and remade when they differ:
  other scripts add and move buildings without the app's `buildingsVersion` changing.
- The app's data has buildings that overlap and share a wall plane; those walls z-fight with or
  without this script.

## Testing

`scTextures.state()` (`loaded` level, `atlas` size, `buildings`, `map` size, `failed`);
`scTextures.U.scTexOn.value = 0` shows the app's own look until the next frame.
