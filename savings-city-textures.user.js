// ==UserScript==
// @name         Savings City – windows
// @namespace    savings-city-tweaks
// @version      1.0
// @description  Pixel-art windows on the city's buildings (needs the core): one of six designs per building (sash, Georgian, casement, office, French doors, square), drawn at a pixel per centimetre with a frame colour per building, the glass staying the app's own. Setting "Pixelramen" (Uit / Laag / Hoog).
// @match        https://your-savings-city-host.example/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

/*
 * Windows without touching the app: GLSL goes into the app's facade shader through the core's
 * shader hook (core.onShader). The rules (placement, glass, bars, the building map) are in
 * docs/context/textures.md.
 *
 * - Windows: one of the WINDOWS designs per building, pixel art at real size drawn at load (a pixel
 *   per centimetre, so never stretched), with a frame colour and a number per bay. The app's grid is
 *   remapped before its own code runs so the glass lands on the app's pane: its lit windows and
 *   graphics' panes and rooms all follow. Walls keep the app's own colour; everything else the app
 *   merges into the facade mesh (entrance, door, slab, lot, roofs) is left as it is.
 * - Atlas: each design's colours and masks are laid out at load in a cell twice its size in two canvas
 *   atlases (its own repeats as padding, so mip levels up to half the tile don't bleed), which become
 *   textures whose class is borrowed from the facade's window texture. Up close the pixels show
 *   (nearest-pixel magnification); further away mipmaps with anisotropic filtering (Hoog: the GPU's
 *   maximum; Laag: less).
 * - The building map: a small texture over the city, one texel per BMAP_RES of a tile, holding each
 *   building's height and a hash, read just inside the wall (BMAP_INSET texels). Merged city
 *   blocks and broken pieces only know their colour and position; this is how they know their
 *   building. Its buildings are read every BMAP_EVERY frames; remade when they differ.
 */
(function () {
  'use strict';

  const ATLAS_W = 2048;            // width of the atlas made at load (tiles in shelves)
  const ANISO = [0, 2, 16];        // anisotropic filtering per level (Uit, Laag, Hoog; capped by the GPU)
  // metres per world unit, by the app's people: their eyes are 0.118 above the street (≈ 1.65 m),
  // a storey (0.22) is then ≈ 3.1 m. (The app's tiles are sized as ≈ 20 m of city, its buildings
  // and people at this scale.)
  const METRES = 14;
  // the app's facade layout (bundle: km(), bm): a bay ≈ BAY wide (wall length ÷ a whole number),
  // a storey STOREY high; faces without windows sit at the window texture's plain spot PLAIN
  const BAY = 0.5, STOREY = 0.22, PLAIN = [0.04, 0.96];
  // which buildings get which windows: a hash per building picks by weight, the weights going from
  // [low] to [tall] as the building's top goes from TALL[0] to TALL[1]
  const TALL = [0.7, 1.1];         // world units (≈ 10 … 15 m)
  // Window designs, pixel art drawn at load (drawWindow) at a pixel per cm, so never stretched: the
  // frame w × h cm (w ≤ WINDOW_RATIO × h), frame and glazing-bar thickness, cols vertical and rows
  // horizontal bars evenly over the glass, a transom bar at that share of the glass height (0: none),
  // a sill of that height (sticking out SILL_OUT on each side), the frame's foot that high above the
  // storey's floor. A hash per building picks one by weight [low, tall], a frame colour from
  // FRAME_COLOURS, and how many sit in a bay (up to what fits with WIN_ROOM) and how close together.
  const WINDOWS = {
    sash: { w: 120, h: 160, frame: 8, bar: 5, cols: 0, rows: 1, transom: 0, sill: 6, bottom: 90, weight: [2, 0.6] },
    georgian: { w: 100, h: 170, frame: 7, bar: 3, cols: 1, rows: 2, transom: 0, sill: 5, bottom: 85, weight: [1.5, 0.3] },
    casement: { w: 150, h: 140, frame: 8, bar: 6, cols: 1, rows: 0, transom: 0.72, sill: 6, bottom: 95, weight: [1.5, 0.8] },
    office: { w: 180, h: 130, frame: 5, bar: 5, cols: 1, rows: 0, transom: 0, sill: 0, bottom: 100, weight: [0.4, 2] },
    french: { w: 100, h: 230, frame: 8, bar: 6, cols: 1, rows: 0, transom: 0.8, sill: 4, bottom: 25, weight: [1, 0.4] },
    square: { w: 90, h: 90, frame: 7, bar: 4, cols: 1, rows: 1, transom: 0, sill: 5, bottom: 110, weight: [1, 0.6] },
  };
  const WINDOW_RATIO = 1.5;        // a window is never wider than 3 : 2
  const SILL_OUT = 4;              // cm the sill sticks out past the frame on each side
  const FRAME_COLOURS = ['#f4f2ec', '#e9dfc4', '#3b3e42', '#2e4a3b', '#5b3b29', '#1f2a44'];
  const WIN_ROOM = 1.6;            // a window takes this many times its width of a bay (count per bay)
  const WIN_GROUP = 0.55;          // windows in a bay: from this share of even spacing (grouped) to even
  // the app's window cell (bundle: ym()): frame start, glass start, glass end, frame end. Our glass
  // maps onto its glass, which the app's lit windows and graphics' panes and rooms work on.
  const WIN_CELL = { x: [0.31, 0.43, 0.625, 0.69], y: [0.15, 0.25, 0.805, 0.91] };
  // the building map
  const BMAP_RES = 8;              // texels per world unit (a roof's edge is matched to within a texel)
  const BMAP_MAX = 2048;           // texels per side at most
  const BMAP_HEIGHT = 10;          // world units that map to the top of a channel
  const BMAP_EVERY = 60;           // frames between checks whether the buildings changed (all of them: other scripts add and move buildings)
  const BMAP_INSET = 0.75;         // texels: a wall reads the map this far inside (a texel is its building's if its centre is)

  const whenCore = (fn) => (window.scCore ? fn(window.scCore) : (window.scCoreWaiting = window.scCoreWaiting || []).push(fn));

  // GLSL: pick one of the WINDOWS by weight (low … tall) with a random r in 0…1
  function pickWin() {
    const rows = Object.entries(WINDOWS), w = (d) => `mix( ${d.weight[0].toFixed(2)}, ${d.weight[1].toFixed(2)}, t )`;
    return `float scPickWin( float r, float t ) {
      float s = ${rows.map((r) => w(r[1])).join(' + ')};
      r *= s;
      ${rows.slice(0, -1).map((r, i) => `r -= ${w(r[1])}; if ( r < 0.0 ) return ${i}.0;`).join('\n      ')}
      return ${rows.length - 1}.0;
    }`;
  }
  const U = {
    scTexOn: { value: 0 }, scTexA: { value: null }, scTexB: { value: null }, scTexMap: { value: null },
    scTexRect: { value: Object.keys(WINDOWS).map(() => [0, 0, 1, 1]).flat() },   // per design: its middle in the atlas (u, v, width, height)
    scTexMapStep: { value: 0.1 },                                 // world units: BMAP_INSET texels
    scTexMapBox: { value: [0, 0, 1, 1] },                         // building map: x0, z0, 1 / width, 1 / depth (world units)
  };

  // ---- GLSL ----
  const VPARS = 'varying vec3 vScTexP, vScTexN;';
  // where the surface was when the mesh was made: broken pieces are moved in the vertex shader
  // after begin_vertex, but their position attribute stays where they were cut, so the texture
  // stays on the piece
  const VPROJECT = `
    vScTexP = ( modelMatrix * vec4( position, 1.0 ) ).xyz;
    vScTexN = mat3( modelMatrix ) * normal;`;
  const PARS = `
    uniform float scTexOn;
    uniform sampler2D scTexA, scTexB, scTexMap;
    uniform float scTexMapStep;
    uniform vec4 scTexMapBox, scTexRect[ ${Object.keys(WINDOWS).length} ];
    varying vec3 vScTexP, vScTexN;
    float scBh, scTall, scBayU, scWinD, scMuntin;
    bool scIn, scPlain;
    vec4 scB, scWinG;
    vec2 scUv0, scWinUv, scWinF, scWinSz;
    // a window axis: x in the app's grid → x in its window texture, piecewise linear and continuous
    // (no jumps: the app's mip level stays right). Per period P: k windows of width w, centres g
    // apart around c; each window's glass (shares f of its width) maps onto one cell's glass (A =
    // frame start, glass start, glass end, frame end), the gaps onto the cells' plain wall. lf: the
    // place in the nearest window (0 … 1 inside it).
    float scWinAxis( float x, float P, float k, float g, float w, float c, vec4 A, vec2 f, out float lf ) {
      float per = floor( x / P ); x -= per * P;
      float c0 = c - 0.5 * ( k - 1.0 ) * g;
      float i = k > 1.0 ? clamp( floor( ( x - c0 ) / g + 0.5 ), 0.0, k - 1.0 ) : 0.0;
      float ci = c0 + i * g, a = ci - 0.5 * w, b = ci + 0.5 * w, t;
      lf = ( x - a ) / w;
      if ( x < a ) {
        float pa = i > 0.0 ? ci - g + 0.5 * w : 0.0, ta = i > 0.0 ? i - 1.0 + A.w : 0.0;
        t = mix( ta, i + A.x, ( x - pa ) / max( a - pa, 1e-5 ) );
      } else if ( x > b ) {
        float nb = i < k - 1.0 ? ci + g - 0.5 * w : P, tb = i < k - 1.0 ? i + 1.0 + A.x : k;
        t = mix( i + A.w, tb, ( x - b ) / max( nb - b, 1e-5 ) );
      } else {
        float s = lf;
        t = i + ( s < f.x ? mix( A.x, A.y, s / f.x ) : s > f.y ? mix( A.z, A.w, ( s - f.y ) / ( 1.0 - f.y ) ) : mix( A.y, A.z, ( s - f.x ) / ( f.y - f.x ) ) );
      }
      return per * k + t;
    }
    ${pickWin()}
    // design m at tile coordinates t (1 = one tile, unwrapped: the gradients stay smooth over the
    // seams). The tile sits in the middle of a cell twice its size, filled with copies of itself, so
    // a pixel's footprint may grow to half a tile before it reaches another tile: gradients are
    // capped there (a tile is a few texels by then, close to its average colour).
    vec4 scTexGet( sampler2D s, float m, vec2 t, vec2 dx, vec2 dy ) {
      vec4 r = scTexRect[ int( m + 0.5 ) ];
      vec2 uv = r.xy + fract( t ) * r.zw;
      dx *= r.zw; dy *= r.zw;
      float g = max( length( dx ), length( dy ) ), k = min( 1.0, 0.5 * min( r.z, r.w ) / max( g, 1e-9 ) );
      return textureGrad( s, uv, dx * k, dy * k );
    }`;
  // first thing in main, before the app's code: which building (the building map), and the window
  // type's grid. vMapUv is redefined from here on, so the app's window texture, its lit windows and
  // graphics' panes and rooms all follow the new windows; scUv0 keeps the app's grid.
  const W_ROWS = Object.values(WINDOWS).map((d) => {
    const w = Math.min(d.w, Math.floor(d.h * WINDOW_RATIO));     // never wider than 3 : 2
    const over = d.sill ? SILL_OUT : 0, iw = w + 2 * over, ih = d.h + d.sill;
    // glass as shares of the image: x from the left, y from the bottom
    return Object.assign({}, d, { w, over, iw, ih, foot: d.bottom - d.sill,
      glass: [(over + d.frame) / iw, (over + w - d.frame) / iw, (d.sill + d.frame) / ih, (d.sill + d.h - d.frame) / ih] });
  });
  const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  const FRAME_LIN = FRAME_COLOURS.map((h) => [1, 3, 5].map((i) => lin(parseInt(h.slice(i, i + 2), 16))));
  const BEGIN = `
    scUv0 = vMapUv; scWinUv = vMapUv;
    scIn = false; scPlain = true; scB = vec4( 0.0 ); scBh = 0.0; scTall = 0.0; scBayU = ${BAY.toFixed(2)};
    scWinD = -1.0; scWinF = vec2( -1.0 ); scWinSz = vec2( 1.0 ); scWinG = vec4( 0.0 ); scMuntin = 0.0;
    if ( scTexOn > 0.0 ) {
      vec3 scN0 = normalize( vScTexN );
      // The app merges the whole lot (entrance, base slab, paving, rooftop boxes, trees) into the
      // facade mesh at the window texture's plain spot. Walls are where the window grid runs (uv
      // changes); everything else keeps the app's look.
      vec2 scUx = dFdx( scUv0 ), scUy = dFdy( scUv0 );
      scPlain = abs( scUv0.x - ${PLAIN[0]} ) + abs( scUv0.y - ${PLAIN[1]} ) < 1e-3 && max( length( scUx ), length( scUy ) ) < 1e-6;
      vec2 scQ = ( vScTexP.xz - scN0.xz * scTexMapStep - scTexMapBox.xy ) * scTexMapBox.zw;
      scB = all( greaterThanEqual( scQ, vec2( 0.0 ) ) ) && all( lessThan( scQ, vec2( 1.0 ) ) ) ? texture2D( scTexMap, scQ ) : vec4( 0.0 );
      scIn = scB.b > 0.0;
      scBh = scIn ? scB.b : fract( dot( floor( vColor.rgb * 255.0 + 0.5 ), vec3( 0.1313, 0.2917, 0.4171 ) ) );
      scTall = smoothstep( ${TALL[0].toFixed(2)}, ${TALL[1].toFixed(2)}, scB.a * ${BMAP_HEIGHT.toFixed(1)} );
      // a bay's width (world units) from how u and the position change over the pixel (both linear over a wall)
      vec3 scU = normalize( vec3( scN0.z, 0.0, -scN0.x ) + vec3( 1e-6, 0.0, 0.0 ) );
      float scDen = scUx.x * scUx.x + scUy.x * scUy.x;
      scBayU = scDen > 1e-12 ? abs( dot( dFdx( vScTexP ), scU ) * scUx.x + dot( dFdy( vScTexP ), scU ) * scUy.x ) / scDen : ${BAY.toFixed(2)};
      if ( abs( scN0.y ) < 0.5 && !scPlain ) {
        // the design: image size and foot (metres), glass as shares of the image (x0, x1, y0, y1 from the bottom)
        scWinD = scPickWin( fract( scBh * 5.93 ), scTall );
        int scW = int( scWinD + 0.5 );
        vec3 scWs = vec3( 1.0 ); scWinG = vec4( 0.0, 1.0, 0.0, 1.0 );
        ${W_ROWS.map((d, i) => `if ( scW == ${i} ) { scWs = vec3( ${(d.iw / 100).toFixed(3)}, ${(d.ih / 100).toFixed(3)}, ${(d.foot / 100).toFixed(3)} ); scWinG = vec4( ${d.glass.map((v) => v.toFixed(4)).join(', ')} ); }`).join('\n        ')}
        float scBayM = scBayU * ${METRES.toFixed(1)}, scStM = ${(STOREY * METRES).toFixed(3)};
        scWinSz = vec2( scWs.x / scBayM, scWs.y / scStM );                     // in bays and storeys
        // how many in a bay (as many as fit in a standard bay, so every wall gets the same) and how close
        float scKmax = max( 1.0, floor( ${(BAY * METRES).toFixed(2)} / ( scWs.x * ${WIN_ROOM.toFixed(2)} ) ) );
        float scK = 1.0 + min( floor( fract( scBh * 11.7 ) * scKmax ), scKmax - 1.0 );
        float scG = mix( ${WIN_GROUP.toFixed(2)}, 1.0, fract( scBh * 23.1 ) ) / scK;
        scG = clamp( scG, scWinSz.x * 1.2, ( 0.96 - scWinSz.x ) / max( scK - 1.0, 1.0 ) );
        float scFx, scFy;
        scWinUv = vec2( scWinAxis( scUv0.x, 1.0, scK, scG, scWinSz.x, 0.5, vec4( ${WIN_CELL.x.join(', ')} ), scWinG.xy, scFx ),
                        scWinAxis( scUv0.y, 1.0, 1.0, 0.0, scWinSz.y, ( scWs.z + 0.5 * scWs.y ) / scStM, vec4( ${WIN_CELL.y.join(', ')} ), scWinG.zw, scFy ) );
        scWinF = vec2( scFx, scFy );
      }
    }
    #define vMapUv scWinUv`;
  // after the app's colour (diffuseColor = window texture × vertex colour): on walls, the window at
  // its place in the grid: frame and sill in their colours, glass as the app made it, the wall as it
  // was. The derivatives are taken outside the branches.
  const ALBEDO = `
    if ( scTexOn > 0.0 ) {
      vec3 scN0 = normalize( vScTexN );
      vec2 scUx = dFdx( scUv0 ), scUy = dFdy( scUv0 );
      if ( abs( scN0.y ) < 0.5 && !scPlain ) {
        // the window: its image at the place in it (no stretching: one pixel per cm), masks in the
        // second atlas (red frame and bars, green glass, blue sill; wall where none)
        vec3 scWc = vec3( 1.0 );
        vec4 scWm = vec4( 0.0 );
        if ( scWinD >= 0.0 && all( greaterThanEqual( scWinF, vec2( 0.0 ) ) ) && all( lessThanEqual( scWinF, vec2( 1.0 ) ) ) ) {
          vec2 scWt = vec2( scWinF.x, 1.0 - min( scWinF.y, 0.9999 ) );
          vec2 scWdx = vec2( scUx.x / scWinSz.x, -scUx.y / scWinSz.y ), scWdy = vec2( scUy.x / scWinSz.x, -scUy.y / scWinSz.y );
          scWc = scTexGet( scTexA, scWinD, scWt, scWdx, scWdy ).rgb;
          scWm = scTexGet( scTexB, scWinD, scWt, scWdx, scWdy );
          // glazing bars: frame inside the glass (painted again after graphics' rooms and mirror)
          vec2 scGi = step( scWinG.xz, scWinF ) * step( scWinF, scWinG.yw );
          scMuntin = scWm.r * scGi.x * scGi.y;
        }
        float scWallness = clamp( 1.0 - scWm.r - scWm.g - scWm.b, 0.0, 1.0 );
        // wall (the app's colour), frame (its own colour per building), sill, and the app's glass
        vec3 scTint = vec3( 1.0 );
        int scFc = int( fract( scBh * 3.77 ) * ${FRAME_COLOURS.length}.0 );
        ${FRAME_LIN.map((c, i) => `if ( scFc == ${i} ) scTint = vec3( ${c.map((v) => v.toFixed(4)).join(', ')} );`).join('\n        ')}
        diffuseColor.rgb = diffuse * vColor.rgb * scWallness
                         + diffuse * scWc * ( scTint * scWm.r + scWm.b ) + diffuseColor.rgb * scWm.g;
      }
    }`;
  // after graphics' rooms and mirror on the glass: the glazing bars on top, lit as the frame is
  const BARS = `
    if ( scTexOn > 0.0 && scMuntin > 0.0 ) outgoingLight = mix( outgoingLight, reflectedLight.directDiffuse + reflectedLight.indirectDiffuse, scMuntin );`;
  // ---- the atlas ----
  let level = 0, loaded = 0, failed = null, Tex = null, atlasSize = null;
  // each design's tile and its place in the atlas: a cell twice its size, the tile in the middle and
  // half a copy of itself on every side; cells packed in shelves ATLAS_W wide
  function layout() {
    const tiles = W_ROWS.map((d) => ({ w: d.iw, h: d.ih, win: d }));
    let x = 0, y = 0, shelf = 0;
    for (const t of [...tiles].sort((a, b) => b.h - a.h)) {
      if (x + 2 * t.w > ATLAS_W) { x = 0; y += shelf; shelf = 0; }
      t.ax = x; t.ay = y; x += 2 * t.w; shelf = Math.max(shelf, 2 * t.h);
    }
    return { tiles, w: ATLAS_W, h: y + shelf };
  }
  // A window design, a pixel per cm: which = 0 the colours (frame light grey, tinted per building in
  // the shader; sill stone), 1 the masks (red frame and bars, green glass, blue sill, black wall)
  function drawWindow(d, which) {
    const cv = document.createElement('canvas'); cv.width = d.iw; cv.height = d.ih;
    const g = cv.getContext('2d');
    const box = (c, x, y, w, h) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
    const m = which === 1, w = d.w, x0 = d.over, f = d.frame;
    const gx0 = x0 + f, gx1 = x0 + w - f, gy0 = f, gy1 = d.h - f, gw = gx1 - gx0, gh = gy1 - gy0;
    box(m ? '#000' : '#7f8a90', 0, 0, d.iw, d.ih);
    if (d.sill) {                                                 // the sill: stone, lit on top
      box(m ? '#00f' : '#c4beb2', 0, d.h, d.iw, d.sill);
      if (!m) { box('#ddd8cc', 0, d.h, d.iw, 1); box('#9e998e', 0, d.h + d.sill - 1, d.iw, 1); }
    }
    box(m ? '#f00' : '#e4e4e4', x0, 0, w, d.h);                   // the frame, a light edge top left, a dark one bottom right
    if (!m) { box('#ffffff', x0, 0, w, 1); box('#ffffff', x0, 0, 1, d.h); box('#b4b4b4', x0, d.h - 1, w, 1); box('#b4b4b4', x0 + w - 1, 0, 1, d.h); }
    box(m ? '#0f0' : '#7f8a90', gx0, gy0, gw, gh);                // the glass
    if (!m) { box('#a8a8a8', gx0 - 1, gy0 - 1, gw + 2, 1); box('#a8a8a8', gx0 - 1, gy0 - 1, 1, gh + 2); }   // the frame's inner shadow
    const bar = (x, y, bw, bh) => { box(m ? '#f00' : '#dcdcdc', x, y, bw, bh); if (!m) box('#b0b0b0', x + (bw > bh ? 0 : bw - 1), y + (bw > bh ? bh - 1 : 0), bw > bh ? bw : 1, bw > bh ? 1 : bh); };
    for (let i = 1; i <= d.cols; i++) bar(Math.round(gx0 + gw * i / (d.cols + 1) - d.bar / 2), gy0, d.bar, gh);
    for (let i = 1; i <= d.rows; i++) bar(gx0, Math.round(gy0 + gh * i / (d.rows + 1) - d.bar / 2), gw, d.bar);
    if (d.transom) bar(gx0, Math.round(gy1 - gh * d.transom - d.bar / 2), gw, d.bar);
    if (!m) {                                                     // a little grain on frame and sill
      const im = g.getImageData(0, 0, d.iw, d.ih), p = im.data;
      for (let i = 0; i < p.length; i += 4) { const k = 0.95 + 0.1 * ((i * 7919) % 101) / 100; for (let c = 0; c < 3; c++) p[i + c] = Math.min(255, p[i + c] * k); }
      g.putImageData(im, 0, 0);
    }
    return cv;
  }
  function atlasCanvas(L, which) {
    const cv = document.createElement('canvas'); cv.width = L.w; cv.height = L.h;
    const g = cv.getContext('2d');
    g.imageSmoothingEnabled = false;
    for (const t of L.tiles) {
      const src = drawWindow(t.win, which);
      g.save(); g.beginPath(); g.rect(t.ax, t.ay, 2 * t.w, 2 * t.h); g.clip();
      for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) g.drawImage(src, t.ax + (i + 0.5) * t.w, t.ay + (j + 0.5) * t.h);
      g.restore();
    }
    return cv;
  }
  function load(core, want) {
    try {
      const facade = core.facadeMaterial && core.facadeMaterial(), map = facade && facade.map;
      if (!Tex && map) Tex = Object.getPrototypeOf(map.constructor.prototype).constructor;   // DataTexture → Texture
      if (!Tex) throw new Error('no texture class to borrow yet');
      if (!U.scTexA.value) {
        const L = layout();
        const make = (img, colour) => {
          const t = new Tex(img);
          t.flipY = false; t.generateMipmaps = true;
          t.minFilter = 1008; t.magFilter = 1003;                  // LinearMipmapLinear far, Nearest close: the pixels show
          t.colorSpace = colour ? map.colorSpace : '';
          t.needsUpdate = true;
          return t;
        };
        U.scTexA.value = make(atlasCanvas(L, 0), true); U.scTexB.value = make(atlasCanvas(L, 1), false);
        U.scTexRect.value = L.tiles.map((t) => [(t.ax + 0.5 * t.w) / L.w, (t.ay + 0.5 * t.h) / L.h, t.w / L.w, t.h / L.h]).flat();
        atlasSize = [L.w, L.h];
      }
      // per level only the filtering differs
      const max = core.renderer && core.renderer.capabilities ? core.renderer.capabilities.getMaxAnisotropy() : 1;
      for (const t of [U.scTexA.value, U.scTexB.value]) {
        const a = Math.max(1, Math.min(max, ANISO[want] || 1));
        if (t.anisotropy !== a) { t.anisotropy = a; t.needsUpdate = true; }
      }
      loaded = want; failed = null;
    } catch (e) {
      failed = String(e && e.message || e);
      console.warn('[windows] no windows:', failed);
    }
  }

  // ---- the building map: height and hash per building, over the city ----
  let bmapTex = null, bmapMs = 0, bmapSig = '', bmapCount = 0, bmapSize = [0, 0], bmapFrame = 0;
  const hashId = (id) => { let h = 2166136261; for (const c of String(id)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return ((h >>> 0) % 251) + 2; };
  // per building: the up-facing faces of its facade mesh (the tops of its masses), world space
  const topCache = new WeakMap();                                // mesh → { key, tops }
  function buildings(core) {
    const out = [], s = core.scene;
    s.traverse((o) => {
      if (!o.userData || o.userData.projectId === undefined || (o.parent && o.parent.userData && o.parent.userData.projectId !== undefined)) return;
      o.updateMatrixWorld(true);
      const tops = [];
      o.traverse((m) => {
        if (!m.isMesh || !m.geometry || !m.geometry.attributes.position) return;
        const ms = Array.isArray(m.material) ? m.material : [m.material];
        if (!ms.some((x) => core.isFacade(x))) return;
        const g = m.geometry, p = g.attributes.position, ix = g.index, e = m.matrixWorld.elements;
        // the same geometry at the same place: its tops from last time
        const key = `${g.uuid}|${p.version}|${e.map((x) => x.toFixed(4)).join(',')}`, hit = topCache.get(m);
        if (hit && hit.key === key) { for (const t of hit.tops) tops.push(t); return; }
        const mine = [];
        topCache.set(m, { key, tops: mine });
        const n = ix ? ix.count : p.count, v = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
        for (let t = 0; t + 2 < n; t += 3) {
          for (let k = 0; k < 3; k++) {
            const q = ix ? ix.getX(t + k) : t + k, x = p.getX(q), y = p.getY(q), z = p.getZ(q);
            v[k][0] = e[0] * x + e[4] * y + e[8] * z + e[12]; v[k][1] = e[1] * x + e[5] * y + e[9] * z + e[13]; v[k][2] = e[2] * x + e[6] * y + e[10] * z + e[14];
          }
          if (Math.abs(v[0][1] - v[1][1]) > 1e-4 || Math.abs(v[0][1] - v[2][1]) > 1e-4) continue;   // not a flat top
          mine.push({ y: v[0][1], x0: Math.min(v[0][0], v[1][0], v[2][0]), x1: Math.max(v[0][0], v[1][0], v[2][0]),
            z0: Math.min(v[0][2], v[1][2], v[2][2]), z1: Math.max(v[0][2], v[1][2], v[2][2]) });
        }
        for (const t of mine) tops.push(t);
      });
      if (tops.length) out.push({ id: o.userData.projectId, tops, top: Math.max(...tops.map((t) => t.y)) });
    });
    return out;
  }
  function buildMap(core) {
    const t0 = performance.now();
    const list = buildings(core);
    bmapMs = Math.round((performance.now() - t0) * 10) / 10;
    const sig = list.map((b) => `${b.id}:${b.tops.length},${b.tops.reduce((a, t) => a + t.x0 + t.x1 * 3 + t.z0 * 5 + t.z1 * 7 + t.y * 11, 0).toFixed(3)}`).join('|');
    if (sig === bmapSig) return;
    bmapSig = sig; bmapCount = list.length;
    const facade = core.facadeMaterial && core.facadeMaterial();
    const DT = facade && facade.map && facade.map.constructor;
    if (!DT || !list.length) return;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const b of list) for (const t of b.tops) { x0 = Math.min(x0, t.x0); z0 = Math.min(z0, t.z0); x1 = Math.max(x1, t.x1); z1 = Math.max(z1, t.z1); }
    x0 -= 1; z0 -= 1; x1 += 1; z1 += 1;
    const res = Math.min(BMAP_RES, BMAP_MAX / Math.max(x1 - x0, z1 - z0));
    const w = Math.max(1, Math.ceil((x1 - x0) * res)), h = Math.max(1, Math.ceil((z1 - z0) * res));
    // R, G: the face's top height (16 bits); B: the building's hash (0 = nothing); A: the building's top
    const data = new Uint8Array(w * h * 4), top16 = new Uint16Array(w * h);
    for (const b of list) {
      const hs = hashId(b.id), ha = Math.min(255, Math.round(b.top / BMAP_HEIGHT * 255));
      for (const t of b.tops) {
        const y16 = Math.min(65535, Math.round(t.y / BMAP_HEIGHT * 65535));
        // texels whose centre is inside the face; where faces overlap, the highest
        const i0 = Math.max(0, Math.ceil((t.x0 - x0) * res - 0.5)), i1 = Math.min(w - 1, Math.floor((t.x1 - x0) * res - 0.5));
        const j0 = Math.max(0, Math.ceil((t.z0 - z0) * res - 0.5)), j1 = Math.min(h - 1, Math.floor((t.z1 - z0) * res - 0.5));
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
          const k = j * w + i, o = k * 4;
          if (data[o + 2] && top16[k] >= y16) continue;
          top16[k] = y16; data[o] = y16 >> 8; data[o + 1] = y16 & 255; data[o + 2] = hs; data[o + 3] = ha;
        }
      }
    }
    const t = new DT(data, w, h);
    t.magFilter = t.minFilter = 1003;                              // Nearest
    t.generateMipmaps = false; t.flipY = false;
    t.needsUpdate = true;
    if (bmapTex) bmapTex.dispose();
    bmapTex = t; bmapSize = [w, h];
    U.scTexMap.value = t;
    U.scTexMapBox.value = [x0, z0, 1 / (w / res), 1 / (h / res)];
    U.scTexMapStep.value = BMAP_INSET / res;
  }

  whenCore((core) => {
    const S = core.settings;
    S.define({ id: 'textures', label: 'Pixelramen', options: ['Uit', 'Laag', 'Hoog'], value: 2,
      help: 'Per gebouw een soort ramen (schuifraam, Georgiaans, draairaam, kantoor, openslaande deuren, vierkant), pixel voor pixel getekend, een pixel per centimeter, met een kleur voor het kozijn. Het glas blijft dat van de app. Hoog: scherp tot in de verte (anisotroop filter). Laag: minder filter.' });
    core.onShader('facade', { id: 'textures', order: 10, need: ['facadeTexel'], uniforms: U,
      vpars: VPARS, vproject: VPROJECT, pars: PARS, begin: BEGIN, albedo: ALBEDO });
    core.onShader('facade', { id: 'textures-bars', order: 90, need: ['facadeTexel'], out: BARS });
    core.onFrame(() => {
      level = S.get('textures') || 0;
      if (level && level !== loaded && !failed && core.facadeMaterial && core.facadeMaterial()) load(core, level);   // its window texture lends the class
      U.scTexOn.value = level && loaded ? 1 : 0;
      // the building map: its buildings are read every BMAP_EVERY frames (a few ms), the map remade
      // only when they differ – the app's, landmarks', moved and broken ones alike
      if (level && core.scene && bmapFrame++ % BMAP_EVERY === 0) buildMap(core);
    });
    S.onChange && S.onChange('textures', () => { failed = null; });
    // for testing: scTextures.state(), scTextures.U (scTexOn.value = 0 shows the app's own look)
    window.scTextures = {
      U,
      state: () => ({ level, loaded, failed, atlas: atlasSize,
        buildings: bmapCount, map: bmapSize, mapMs: bmapMs, parts: core.shaderState ? core.shaderState().parts.facade : null }),
    };
  });
})();
