// ==UserScript==
// @name         Savings City – graphics
// @namespace    savings-city-tweaks
// @version      1.19
// @description  Graphics settings in the settings popup (needs the core): winter on/off, day and night or always day/night, shadows, explosions that light up the city and cast shadows, ambient occlusion, outlines, light shafts and their haze, lens effects, window reflections, window relief, rooms behind the windows and bigger pixels.
// @match        https://your-savings-city-host.example/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

/*
 * Settings (in the core's settings popup):
 *
 * - Winter (by date / on / off) and Day & night (real time / always day / always night).
 *   Since the 26 Nov 2026 build the app decides everything from one clock:
 *     clock = V_()  – Date.now, or with ?date=YYYY-MM-DD / ?time=HH:MM / ?timelapse=N a clock that
 *                     starts at that moment (Europe/Amsterdam) and runs N× as fast;
 *     season = { snow: month 11–2, christmas: Nov – 6 Jan } of that clock's date;
 *     daylight = the real sun position at the app's location for that clock (night = sun below the horizon).
 *   (?winter= is gone, which broke the old season toggle.) Snow patches three.js' shaders when the
 *   city is built, so both only apply after a reload: at document-start this script puts ?date=,
 *   ?time= and ?timelapse= in the URL before the app reads it:
 *     winter off in Nov–Feb → the nearest date outside it (31 Oct or 1 Mar; the sun is about the same),
 *     winter on outside it  → 15 Dec (snow and Christmas);
 *     always day   → the clock stands still at the current time if that's between 10:00 and 15:00,
 *                    otherwise at 12:00 (timelapse 1e-6 ≈ stopped);
 *     always night → stands still at 23:00.
 *   Parameters someone put in the URL themselves (different from what this script last wrote) win.
 * - Shadows: the sun's castShadow and renderer.shadowMap.enabled (three.js recompiles the shaders
 *   by itself when the number of shadow-casting lights changes). Applies right away.
 * - Ambient occlusion: the app has none, this adds screen-space AO (SSAO). The frame is drawn into a
 *   render target with a depth texture (classes borrowed from the sun's shadow map), an AO pass reads
 *   the depth (16 samples in a hemisphere around the normal, radius AO_RADIUS world units, works with
 *   the app's orthographic camera and walk mode's perspective one), a last pass draws the frame ×
 *   the blurred AO to the screen with the app's tone mapping. Only for the normal daylight render:
 *   at night the app draws through its bloom composer and the frame is left alone. Costs about one
 *   extra frame's worth of GPU time, so it's off by default.
 *   Since 1.5 the AO is one step of a post-processing chain (see "post-processing" below): the
 *   scene is drawn once, and AO, outlines, light shafts and the lens share that one frame.
 * - Outlines (Omlijning): dark lines on creases and silhouettes, from the depth buffer alone (its
 *   Laplacian: zero on flat surfaces). Day and night, about one extra full-screen pass.
 * - Light shafts (Lichtstralen: off / explosions only / sun and explosions):
 *     sun: a layer of haze, ray-marched through the sun's shadow map, so the shadows of buildings
 *          become shafts in the haze (needs shadows, daytime; the heaviest effect, at half size);
 *          the settings' section "Nevel (zonnestralen)" sets its height, thickness, darkness in shadow, glow, colour
 *          and wind (drifting patches – shafts show best with movement), live, kept in localStorage;
 *     explosions: any script can add a light source to window.scLightBursts (the nuke does): rays
 *          fan out from it (radial blur), day and night. Costs nothing when nothing explodes.
 * - Light from explosions (Licht van explosies: off / light / light and shadow): every light burst
 *   (rockets, aliens, petrol pumps, the nuke) and every blast without one (meteors, cars) is a real
 *   point light; with shadow, the strongest one casts shadows. See "explosions light up the city".
 * - Lens (Lenseffect: off / at explosions / always): chromatic aberration and a slight barrel
 *   distortion; every sc:blast and every light burst kicks it up for a moment.
 * - Reflections in windows (Reflecties in ramen: off / low / high): a reflection probe – the scene
 *   drawn in six directions around the camera into a small 3×2 atlas, one face per frame – mirrored
 *   on the glass panes by Fresnel; where the probe sees nothing, a sky gradient. Near windows read it
 *   box-projected in walk mode (the walls around you measured with walk mode's building ray), far ones
 *   only its slowly settling average colour per face (no detail, no flicker). Costs one extra
 *   (small, culled) scene render per frame (Laag: every other frame). Needs the borrowed render
 *   target class (shadows on at load). See "window reflections" below.
 * - Relief on facades (Reliëf in gevels): per-pixel normals on walls (frames, sills, glass set back,
 *   panes slightly tilted), computed in the shader – no texture; fades out where windows are small.
 * - Rooms behind the windows (Kamers achter ramen: off / rooms / rooms and furniture): interior
 *   mapping in the facade shader – the view ray through a pane goes into an imaginary room (one bay
 *   wide, one storey high) and finds its walls, floor, ceiling lamp and a few furniture boxes; homes
 *   or offices per building, the rest per room from a hash. No geometry, no CPU; a few dozen
 *   instructions per glass pixel. See "rooms behind the windows" below.
 * - Windows (Ramen: symmetric / as the app): the app's window texture has a grey strip down the
 *   left and a frame thick on the left and top, thin on the right; "Symmetrisch" redraws its pixels
 *   with an even 4 px frame around the same glass (the app's lit windows need the glass there).
 * - Pixel size (1×–4×): renderer.setPixelRatio is wrapped: with N× one rendered pixel covers N×N
 *   screen pixels (CSS pixels), the canvas is scaled up with image-rendering: pixelated (blocky,
 *   old-school look, and much lighter for the GPU).
 */
(function () {
  'use strict';

  const AO_RADIUS = 1.5;          // world units (1 tile ≈ 20 m) – how far corners darken (0.45 before 1.67; 6 gave dark bands under buildings)
  const AO_RADIUS_WALK = 0.12;     // in walk mode (≈ 2.5 m): corners where walls meet the street, not whole blocks
  const AO_SCREEN_MAX = 0.12;      // the largest radius on screen (fraction of the view): steady when turning
  const AO_INTENSITY = 2.0;        // how dark a corner gets (was 1.4)
  const AO_STRENGTH = 0.8;        // 0…1, how much of it is applied
  const EDGE_STRENGTH = 0.55;      // 0…1, how dark the outlines are
  const SHAFT_STEPS = 24;          // samples per pixel through the sun's shadow map (at half size)
  // the haze for sun shafts – defaults of the settings in the section "Nevel (zonnestralen)"
  // (HAZE_KEY: where graphics 1.5 kept them, read once)
  const HAZE_DEFAULTS = {
    top: 10,                       // world units: the haze layer goes from the ground up to here
    thick: 0.07,                   // per world unit: how thick the haze is
    dim: 0.6,                      // how much darker the picture gets behind haze in a building's shadow
    glow: 0.07,                    // how bright sunlit haze is (× the sun's colour and intensity)
    color: '#ffd9a8',              // the haze's own colour…
    tint: 0,                       // …and how much of it (0 = the sun's colour, 1 = only this colour)
    wind: 0,                       // 0…1: patchy haze drifting with the wind (shafts show best with movement)
  };
  const HAZE_KEY = 'sc-graphics:haze';
  const WIND_SPEED = 1.2;          // world units per second at wind 1
  const WIND_SCALE = 0.35;         // size of the haze patches: noise frequency per world unit
  const BURST_SAMPLES = 48;        // radial blur samples for a burst (the nuke)
  const BURST_DECAY = 0.985;       // per sample: rays fade out further from the source
  const BURST_STRENGTH = 2.2;      // brightness of burst rays at strength 1
  const BURST_KICK = 0.8;          // lens kick from a burst at strength 1
  const BLAST_KICK = 0.35;         // lens kick from every sc:blast (rockets, cars, meteors)
  const KICK_DECAY = 0.35;         // seconds
  const LENS_CA = 0.003;           // chromatic aberration ("Altijd"): colours shifted by this share of the distance to the centre
  const LENS_DISTORT = 0.03;       // barrel distortion ("Altijd"; small: clicks still land on what you see)
  const KICK_CA = 0.035, KICK_DISTORT = 0.25;   // added at a full kick (an explosion)
  const DAY_FROM = 10, DAY_TO = 15; // "always day": keep the current time if it's in this window (hours)
  const DAY_DEFAULT = '12:00', NIGHT_TIME = '23:00';
  const STOPPED = '0.000001';      // timelapse for a clock that stands still
  // window reflections (a reflection probe) and window relief
  const REFL_SIZES = [0, 96, 192, 320];   // pixels per probe face for Uit / Laag / Hoog / Ultra
  const REFL_FACES = [0, 0.5, 1, 2];      // probe faces drawn per frame (Laag: one every other frame)
  const REFL_F0 = 0.22;            // how much glass mirrors looking straight at it (coated glass; real clear glass ≈ 0.04)
  const REFL_F0_ROOMS = 0.09;      // the same with rooms behind the windows (you look in, not at a mirror)
  const REFL_MAX = 0.65;           // at most this much mirror (grazing angles)
  const REFL_OPEN = 4;             // world units: no wall within this along an axis = open
  const REFL_GROUND = 0.038;       // the street's height (the mirrored ray going down lands there)
  const REFL_DETAIL = [0.015, 0.04]; // uv per pixel: the probe's detail fades into its average colours (a window 67 → 25 pixels wide)
  const REFL_SETTLE = 0.12;        // share of a new probe average taken per update (far windows change slowly)
  const REFL_FAR = 60;             // world units the probe sees
  const REFL_HEIGHT = 0.6;         // world units: the probe's height seen from above (≈ 12 m, between the facades)
  const RELIEF_FADE = [0.012, 0.04]; // relief fades out between these uv per pixel (a window 80 → 25 pixels wide)
  const PANE_TILT = 0.035;         // radians: how far a pane may lean (reflections break up per window)
  // rooms behind the windows (interior mapping): a room one bay wide, one storey high, this deep
  const ROOM_BAY = 0.5, ROOM_STOREY = 0.22, ROOM_DEPTH = 0.35;   // world units (the app's bay and floor height)
  const ROOM_FADE = [0.03, 0.08];  // uv per pixel: rooms fade to their average colour (a window 33 → 12 pixels wide)
  const ROOM_DAY = 0.45;           // daylight inside against outside (rooms look darker than the street)
  const ROOM_BACK = 0.4;           // how much light is left at the back of the room
  const ROOM_LAMP = 1.8;           // a lit room at night: × the window's glow
  const OFFICE_SHARE = 0.35;       // share of the buildings with offices (the rest: homes)
  // sun glints (the sun mirrored in glass, water and wet streets)
  const GLINT_POWER = 900;         // how small the glint is (a power of the mirror direction · sun)
  const GLINT_STRENGTH = 5;        // how bright (× the sun's colour and intensity)
  // night windows: lights going on and off over the evening, colours, curtains, TVs
  const NIGHT_CYCLE = 45;          // seconds: how often each window may change
  const NIGHT_CHANGE = 0.1;        // share of the windows that is switched (on ↔ off) at any time
  // cloud shadows (Uit / Licht / Bewolkt)
  const CLOUD_DARK = [0, 0.3, 0.5];        // how much sunlight a cloud takes away
  const CLOUD_COVER = [1, 0.5, 0.4];       // noise threshold: lower = more of the sky is cloud
  const CLOUD_SCALE = 0.07;        // noise frequency per world unit (clouds ≈ 8–15 tiles ≈ 150–300 m)
  const CLOUD_SPEED = 0.4;         // world units per second
  // light bounced from the ground onto walls and the undersides of things
  const BOUNCE = 0.5;              // strength
  const BOUNCE_GROUND = '#9dbb7a'; // the average ground colour (grass, paving)
  // miniature look from above (Uit / Licht / Sterk): blur towards the top and bottom of the screen
  const TILT_BLUR = [0, 3, 7];     // CSS pixels of blur at the screen's edge
  const TILT_BAND = 0.16;          // half the height of the sharp band in the middle (share of the screen)
  const TILT_SATURATE = 0.12;      // a little more colour
  // trees on open land swaying in the wind
  const SWAY_AMP = 0.006;          // world units (≈ 12 cm)
  // wet streets (Uit / Nat / Plassen) and water
  const WET = [0, 0.5, 1];
  const PUDDLE_SCALE = 1.6;        // puddle noise frequency per world unit
  const DAMP_SCALE = 0.9;          // noise frequency of wetter and drier stretches of road
  const GRAIN = [70, 210];         // asphalt grain, two sizes (noise frequency per world unit ≈ 30 cm and 10 cm)
  const BLOOM = [1, 0.5, 0.25, 0]; // the app's night glow, × per setting (Normaal, Minder, Weinig, Uit)
  const WET_NIGHT = 1.0;            // how strongly the night lights gleam on wet streets
  const GRAIN_TILT = 0.35;         // how far the grain turns the reflection (wet asphalt); puddles are smooth
  const WATER_RIPPLE = 5;          // ripple noise frequency per world unit
  // wet blood (any material with the define SC_BLOOD: the residents' pools, drops and stains)
  const BLOOD_MIRROR = [0.03, 0.18];// how much it mirrors looking straight down … at a grazing angle (Fresnel; blood is so dark that more turns it grey)
  const BLOOD_DARKEN = 0.8;        // its own colour × this (a wet film looks deeper)
  const BLOOD_SHEEN = [180, 0.6];  // a broad sun highlight: power, strength (the sharp glint comes on top)
  const BLOOD_RIPPLE = 260;        // noise frequency per world unit of the slight unevenness (≈ 8 cm)
  const BLOOD_NIGHT = 0.8;         // how strongly lamps and windows gleam in it at night
  // explosions as light sources (Licht van explosies): point lights at the light bursts
  const LIGHT_POOL = 3;            // lights for the strongest bursts at once (the first one casts shadows)
  const LIGHT_REACH = 10;          // × the burst's radius: how far the light reaches…
  const LIGHT_REACH_MIN = 2.5;     // …at least (world units, ≈ 50 m)
  const LIGHT_STRENGTH = 4;        // illuminance at a quarter of the reach at strength 1 (the sun is 2.5)
  const LIGHT_LIFT = 0.6;          // × radius: the light sits this far above the burst's centre
  const LIGHT_NEAR = 0.05;         // shadow camera near plane (world units)
  const LIGHT_SHADOW_MAP = 512;    // pixels per cube face
  // sharper shadows: a bigger shadow map, and in walk mode one fitted around you
  const SHARP_MAP = 4096, SHARP_RADIUS = 9;   // pixels; world units around the walker
  // The scene has no sky (the canvas is transparent): what the probe doesn't hit gets a gradient.
  const SKY_ZENITH = '#7fb2e0', SKY_NIGHT_HORIZON = '#1c2540', SKY_NIGHT_ZENITH = '#060912';   // the horizon by day is the fog colour

  const whenCore = (fn) => (window.scCore ? fn(window.scCore) : (window.scCoreWaiting = window.scCoreWaiting || []).push(fn));
  // eye level (walk mode) – not the camera script's perspective overview
  const eyeLevel = (c) => !!(c && c.isPerspectiveCamera) && !(window.scCore && window.scCore.view && window.scCore.view() && window.scCore.view().camera === c);

  // ---------- winter and day/night: URL parameters the app's clock reads ----------
  function applyClock(S) {
    const KEY = 'sc-graphics:url';
    const PARAMS = ['date', 'time', 'timelapse'];
    const url = new URL(location.href);
    const q = url.searchParams;
    let last = {};
    try { last = JSON.parse(localStorage.getItem(KEY)) || {}; } catch {}
    // someone put their own date/time in the URL: leave it alone
    if (PARAMS.some((k) => q.has(k) && q.get(k) !== last[k])) return;

    const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Amsterdam', hourCycle: 'h23',
      year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
    const now = {};
    for (const p of fmt.formatToParts(new Date())) if (p.type !== 'literal') now[p.type] = Number(p.value);
    const pad = (n) => String(n).padStart(2, '0');
    const winterByDate = now.month >= 11 || now.month <= 2;

    const want = {};
    const winter = S.get('winter'), dn = S.get('daynight');
    if (winter === 2 && winterByDate) want.date = now.month >= 11 ? `${now.year}-10-31` : `${now.year}-03-01`;
    if (winter === 1 && !winterByDate) want.date = `${now.year}-12-15`;
    if (dn === 1) {
      want.time = now.hour >= DAY_FROM && now.hour < DAY_TO ? `${pad(now.hour)}:${pad(now.minute)}` : DAY_DEFAULT;
      want.timelapse = STOPPED;
    } else if (dn === 2) {
      want.time = NIGHT_TIME;
      want.timelapse = STOPPED;
    }
    if (want.time && !want.date) want.date = `${now.year}-${pad(now.month)}-${pad(now.day)}`;   // time alone would work too; keeps it explicit

    let changed = false;
    for (const k of PARAMS) {
      const v = want[k] ?? null;
      if (q.get(k) === v) continue;
      if (v === null) q.delete(k); else q.set(k, v);
      changed = true;
    }
    try { localStorage.setItem(KEY, JSON.stringify(want)); } catch {}
    if (changed) history.replaceState(history.state, '', url);
  }

  // ---------- shadows and pixel size ----------
  function setupRenderer(core, r, S) {
    // pixel size: the app asks min(devicePixelRatio, 2); with N× we draw 1/N pixel per CSS pixel
    const origPR = r.setPixelRatio.bind(r);
    let asked = r.getPixelRatio();
    const effective = () => { const n = S.get('pixel') + 1; return n > 1 ? 1 / n : asked; };
    r.setPixelRatio = (v) => { asked = v; origPR(effective()); };
    const style = () => {
      const pix = S.get('pixel') > 0;
      r.domElement.style.imageRendering = pix ? 'pixelated' : '';
    };
    S.onChange('pixel', () => { origPR(effective()); style(); });
    style();

    // shadows: the sun is the directional light that casts them
    let sun = null;
    const shadows = () => {
      const on = S.get('shadows');
      if (!sun && core.scene) core.scene.traverse((o) => { if (!sun && o.isDirectionalLight) sun = o; });
      if (sun) sun.castShadow = on;
      r.shadowMap.enabled = on;
      return !!sun;
    };
    S.onChange('shadows', shadows);
    // after the first frame with shadows (ambient occlusion borrows the shadow map's classes)
    core.onRender(() => {
      if (shadows.done || !core.scene) return false;
      let s = null;
      core.scene.traverse((o) => { if (!s && o.isDirectionalLight) s = o; });
      if (!s) return false;
      if (s.shadow && s.shadow.map) post.borrow(s.shadow.map);
      else if (r.shadowMap.enabled) return false;              // wait one frame for the map
      shadows.done = shadows();
      return false;
    });
  }

  // ---------- haze for the sun shafts: settings in the core's popup ----------
  // Section "Nevel (zonnestralen)", shown while Lichtstralen is "Zon en explosies". Up to graphics
  // 1.5 these were in a floating panel of their own; its values (localStorage HAZE_KEY) are taken
  // over once.
  const HAZE_SETTINGS = [
    { id: 'hazeTop', k: 'top', label: 'Hoogte van de nevel', min: 2, max: 30, step: 0.5, format: (v) => `${v} (≈ ${Math.round(v * 20)} m)`,
      help: 'Zonnestralen zie je overdag, met schaduwen aan. Een lage zon (ochtend, eind van de middag) geeft lange stralen; wind laat ze bewegen.' },
    { id: 'hazeThick', k: 'thick', label: 'Dikte', min: 0, max: 0.3, step: 0.005, format: (v) => v.toFixed(3) },
    { id: 'hazeDim', k: 'dim', label: 'Schaduw in de nevel', min: 0, max: 1, step: 0.05, format: (v) => `${Math.round(v * 100)}%` },
    { id: 'hazeGlow', k: 'glow', label: 'Gloed in de zon', min: 0, max: 0.4, step: 0.01, format: (v) => v.toFixed(2) },
    { id: 'hazeColor', k: 'color', label: 'Kleur van de nevel', type: 'color', help: 'Telt mee naarmate "Eigen kleur" hoger staat.' },
    { id: 'hazeTint', k: 'tint', label: 'Eigen kleur', min: 0, max: 1, step: 0.05, format: (v) => (v ? `${Math.round(v * 100)}%` : 'kleur van de zon') },
    { id: 'hazeWind', k: 'wind', label: 'Wind (nevel in vlagen)', min: 0, max: 1, step: 0.05, format: (v) => (v ? `${Math.round(v * 100)}%` : 'stil') },
  ];
  const haze = {
    get() {
      const H = { ...HAZE_DEFAULTS }, S = window.scCore && window.scCore.settings;
      if (S) for (const d of HAZE_SETTINGS) { const v = S.get(d.id); if (v !== undefined) H[d.k] = v; }
      return H;
    },
    define(S) {
      for (const { k, ...d } of HAZE_SETTINGS) S.define({ ...d, value: HAZE_DEFAULTS[k], when: () => S.get('shafts') === 2 });
      try {                                                        // the old panel's values, once
        const old = JSON.parse(localStorage.getItem(HAZE_KEY));
        if (old && typeof old === 'object') for (const d of HAZE_SETTINGS) if (old[d.k] !== undefined) S.set(d.id, old[d.k]);
        localStorage.removeItem(HAZE_KEY);
      } catch {}
    },
  };

  // ---------- post-processing: ambient occlusion, outlines, light shafts, lens ----------
  // One chain for every effect: the scene is drawn once into a target with a depth texture, then
  //   AO pass      (daylight only)                       → aoRT
  //   shafts pass  (half size: sun haze + burst rays)    → shaftRT
  //   composite    (lens + AO + outlines + haze/rays, tone mapping) → wherever the app was drawing.
  // Effects that are off cost nothing; with everything off (and no burst/kick) the app draws as usual.
  const post = (() => {
    let RT = null, Depth = null;                  // WebGLRenderTarget, DepthTexture
    let frames = 0;
    let sceneRT = null, aoRT = null, shaftRT = null, quad = null, quadScene = null, aoMat = null, shaftMat = null, burstMat = null, outMat = null, failed = false;
    let sun = null, kick = 0, lastT = 0, windT = 0;
    const v3 = (x = 0, y = 0, z = 0) => ({ x, y, z, isVector3: true });
    const U = {
      tDepth: { value: null }, tColor: { value: null }, tAO: { value: null }, tShaft: { value: null }, tShadow: { value: null },
      proj: { value: null }, projInv: { value: null }, viewInv: { value: null }, shadowMat: { value: null }, size: { value: null },
      radius: { value: AO_RADIUS }, intensity: { value: AO_INTENSITY }, strength: { value: AO_STRENGTH }, show: { value: 0 },
      aoOn: { value: 0 }, edgeOn: { value: 0 }, edgeStep: { value: 1 }, edgeStrength: { value: EDGE_STRENGTH },
      shaftOn: { value: 0 }, sunOn: { value: 0 }, sunDir: { value: v3() }, sunCol: { value: v3() },
      shaftTop: { value: 0 }, shaftExt: { value: 0 }, shaftDim: { value: 0 }, shaftScatter: { value: 0 }, shadowBias: { value: 0 },
      hazeCol: { value: v3() }, tint: { value: 0 }, wind: { value: 0 }, windOff: { value: v3() },
      burstOn: { value: 0 }, burstUv: { value: v3() }, burstCol: { value: v3() },
      ca: { value: 0 }, distort: { value: 0 }, tilt: { value: 0 },
    };

    function borrow(map) {
      if (RT) return;
      RT = map.constructor;
      Depth = map.depthTexture && map.depthTexture.constructor;
    }

    const VERT = `
      varying vec2 vUv;
      void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4( position.xy, 0.0, 1.0 ); }`;

    // Screen-space AO in the style of scalable AO (McGuire et al. 2012): 16 samples on a spiral
    // within the projected radius; each neighbour above the surface's tangent plane darkens it
    // (by the cosine of its angle above the plane, less with distance; unitless, so any radius works). Works for the orthographic camera and walk mode's perspective one alike.
    const AO_FRAG = `
      uniform sampler2D tDepth;
      uniform mat4 proj, projInv;
      uniform vec2 size;
      uniform float radius, intensity, show;
      varying vec2 vUv;
      vec3 viewPos( vec2 uv ) {
        float d = texture2D( tDepth, uv ).x;
        vec4 p = projInv * vec4( uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0 );
        return p.xyz / p.w;
      }
      void main() {
        float d = texture2D( tDepth, vUv ).x;
        if ( d >= 1.0 ) { gl_FragColor = vec4( 1.0 ); return; }
        vec3 p = viewPos( vUv );
        vec2 px = 1.0 / size;
        // normal from the neighbour on the flatter side (no seams on edges)
        vec3 l = viewPos( vUv - vec2( px.x, 0.0 ) ), r = viewPos( vUv + vec2( px.x, 0.0 ) );
        vec3 b = viewPos( vUv - vec2( 0.0, px.y ) ), t = viewPos( vUv + vec2( 0.0, px.y ) );
        vec3 dx = abs( r.z - p.z ) < abs( p.z - l.z ) ? r - p : p - l;
        vec3 dy = abs( t.z - p.z ) < abs( p.z - b.z ) ? t - p : p - b;
        vec3 n = normalize( cross( dx, dy ) );
        if ( show > 1.5 ) { gl_FragColor = vec4( n * 0.5 + 0.5, 1.0 ); return; }
        // the radius on screen (in uv), measured by projecting it
        vec4 c0 = proj * vec4( p, 1.0 ), c1 = proj * vec4( p + vec3( radius, 0.0, 0.0 ), 1.0 );
        float ruv0 = length( c1.xy / c1.w - c0.xy / c0.w ) * 0.5, ruv = min( ruv0, ${AO_SCREEN_MAX.toFixed(3)} );
        // the radius the samples really cover: with the screen cap, neighbours further away than the
        // disc reaches must not count, or a tall wall far behind darkens the ground under it on screen
        // (dark bands hanging straight down from buildings)
        float rEff = radius * min( 1.0, ruv / max( ruv0, 1e-6 ) );
        // a random turn per pixel, 4×4 pattern (the last pass blurs it away)
        vec2 cell = mod( floor( gl_FragCoord.xy ), 4.0 );
        float turn = ( cell.x * 4.0 + cell.y ) * 0.3926991 + 0.2;
        float r2 = rEff * rEff, sum = 0.0, used = 0.0;
        float aspect = size.x / size.y;
        for ( int i = 0; i < 16; i++ ) {
          float f = ( float( i ) + 0.5 ) / 16.0;
          float ang = f * 43.98230 + turn;                         // 7 turns
          vec2 uv = vUv + vec2( cos( ang ), sin( ang ) * aspect ) * ruv * f;
          if ( uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0 ) continue;
          used += 1.0;
          vec3 v = viewPos( uv ) - p;
          float vv = dot( v, v );
          // how far above the tangent plane the neighbour is (cosine), less with distance
          sum += max( dot( v, n ) * inversesqrt( vv + 1e-10 ) - 0.3, 0.0 ) * max( 1.0 - vv / r2, 0.0 );   // 0.3: flat ground seen at a grazing angle doesn't shade itself
        }
        float ao = clamp( 1.0 - intensity * 5.0 * sum / max( used, 4.0 ), 0.0, 1.0 );   // by the samples on screen: no change at the edges when turning
        gl_FragColor = vec4( vec3( ao ), 1.0 );
      }`;

    // Light shafts, at half size. Two kinds, added together:
    // - Sun: a layer of haze from the ground up to shaftTop. Each pixel's view ray is cut to that
    //   layer and marched in SHAFT_STEPS steps through the sun's shadow map (hardware compare, the
    //   same depth texture three.js shades with): lit haze scatters sunlight, haze in a building's
    //   shadow doesn't, so the shadows of tall buildings become dark shafts in a sunny haze. Works for
    //   the top-down orthographic camera (where the sun is never on screen) and walk mode alike.
    //   rgb = scattered light (sunlit haze), a = haze in shadow. Not physical on purpose: shadowed haze
    //   darkens and sunlit haze only adds a glow, so the shafts show without fogging the city over.
    // - Burst (the nuke): classic radial blur (GPU Gems 3, ch. 13) towards the fireball's point on
    //   screen, of what's bright near the fireball: rays fan out from it, cut off by what's in front.
    const SHAFT_FRAG = `
      uniform sampler2D tDepth, tColor;
      #ifdef SUN
      uniform sampler2DShadow tShadow;
      #endif
      uniform mat4 projInv, viewInv, shadowMat;
      uniform vec3 sunCol, burstUv, burstCol, hazeCol, windOff;
      uniform vec2 size;
      uniform float sunOn, shaftTop, shaftExt, shaftScatter, shadowBias, burstOn, tint, wind;
      varying vec2 vUv;
      float hash( vec2 p ) { return fract( sin( dot( p, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ); }
      float hash3( vec3 p ) { p = fract( p * 0.3183099 + 0.1 ); p *= 17.0; return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) ); }
      float noise( vec3 x ) {                                        // value noise, 0…1
        vec3 i = floor( x ), f = fract( x );
        f = f * f * ( 3.0 - 2.0 * f );
        return mix( mix( mix( hash3( i ), hash3( i + vec3( 1, 0, 0 ) ), f.x ), mix( hash3( i + vec3( 0, 1, 0 ) ), hash3( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
                    mix( mix( hash3( i + vec3( 0, 0, 1 ) ), hash3( i + vec3( 1, 0, 1 ) ), f.x ), mix( hash3( i + vec3( 0, 1, 1 ) ), hash3( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z );
      }
      vec3 worldAt( vec2 uv, float d ) {
        vec4 p = projInv * vec4( uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0 );
        return ( viewInv * vec4( p.xyz / p.w, 1.0 ) ).xyz;
      }
      void main() {
        float jit = hash( gl_FragCoord.xy );
        vec3 light = vec3( 0.0 );
        float fog = 0.0;
        #ifdef SUN
        if ( sunOn > 0.5 ) {
          float d = min( texture2D( tDepth, vUv ).x, 0.99999 );
          vec3 O = worldAt( vUv, 0.0 ), D = worldAt( vUv, d ) - O;
          float t0 = 0.0, t1 = 1.0;
          if ( abs( D.y ) > 1e-5 ) {
            float a = ( shaftTop - O.y ) / D.y, b = -O.y / D.y;
            t0 = max( t0, min( a, b ) ); t1 = min( t1, max( a, b ) );
          } else if ( O.y > shaftTop || O.y < 0.0 ) t1 = -1.0;
          if ( t1 > t0 ) {
            // with wind the haze is patchy (density 0…2 from drifting noise), else even
            float lit = 0.0, dens = 0.0;
            for ( int i = 0; i < ${SHAFT_STEPS}; i++ ) {
              vec3 w = O + D * ( t0 + ( t1 - t0 ) * ( float( i ) + jit ) / ${SHAFT_STEPS}.0 );
              float k = 1.0;
              if ( wind > 0.0 ) {
                vec3 q = ( w + windOff ) * ${WIND_SCALE};
                k = mix( 1.0, 2.0 * smoothstep( 0.25, 0.75, 0.65 * noise( q ) + 0.35 * noise( q * 2.3 + 7.0 ) ), wind );
              }
              vec4 sc = shadowMat * vec4( w, 1.0 );
              sc.xyz /= sc.w;
              bool inside = sc.x > 0.0 && sc.x < 1.0 && sc.y > 0.0 && sc.y < 1.0 && sc.z < 1.0;
              lit += k * ( inside ? texture( tShadow, vec3( sc.xy, sc.z + shadowBias ) ) : 1.0 );
              dens += k;
            }
            dens /= ${SHAFT_STEPS}.0;
            lit /= ${SHAFT_STEPS}.0;                                     // sunlit density, 0…dens
            float len = length( D ) * ( t1 - t0 );
            float haze = 1.0 - exp( -shaftExt * len * dens );
            float litShare = dens > 0.0 ? lit / dens : 1.0;
            light = mix( sunCol, hazeCol * length( sunCol ) * 0.577, tint ) * shaftScatter * haze * litShare;
            fog = haze * ( 1.0 - litShare );
          }
        }
        #endif
        if ( burstOn > 0.0 ) {
          vec2 asp = vec2( size.x / size.y, 1.0 );
          vec2 delta = burstUv.xy - vUv;
          vec3 b = vec3( 0.0 );
          float w = 1.0;
          for ( int i = 0; i < ${BURST_SAMPLES}; i++ ) {
            vec2 uv = vUv + delta * ( float( i ) + jit ) / ${BURST_SAMPLES}.0;
            vec3 s = texture2D( tColor, uv ).rgb;
            float near = 1.0 - smoothstep( burstUv.z, burstUv.z * 3.0, length( ( uv - burstUv.xy ) * asp ) );
            b += max( s - 0.6, 0.0 ) * near * w;
            w *= ${BURST_DECAY};
          }
          light += b * burstCol * burstOn / ${BURST_SAMPLES}.0;
        }
        gl_FragColor = vec4( light, fog );
      }`;

    // Last pass: lens (barrel distortion + chromatic aberration, both from the centre outward),
    // AO, outlines, haze and rays, then the app's tone mapping.
    // Outlines: the Laplacian of the depth along x and y. A plane has a depth that's linear on screen
    // (view z for the orthographic camera, 1/z for a perspective one), so it's zero on flat surfaces
    // and large on creases (a wall meeting the ground or a roof) and silhouettes; divided by the size
    // of a pixel in world units it's a slope change, the same for any zoom.
    const OUT_FRAG = `
      uniform sampler2D tColor, tAO, tDepth, tShaft;
      uniform mat4 proj, projInv;
      uniform vec2 size;
      uniform float strength, show, aoOn, edgeOn, edgeStep, edgeStrength, shaftOn, shaftDim, ca, distort, tilt;
      varying vec2 vUv;
      float zAt( vec2 uv ) {
        float d = texture2D( tDepth, uv ).x;
        vec4 p = projInv * vec4( uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0 );
        return -p.z / p.w;
      }
      void main() {
        vec2 uv = vUv;
        if ( distort != 0.0 ) {
          vec2 c = uv - 0.5;
          uv = 0.5 + c * ( 1.0 + distort * dot( c, c ) ) / ( 1.0 + distort * 0.5 );   // corners stay corners
        }
        vec4 col = texture2D( tColor, uv );
        if ( ca > 0.0 ) {
          vec2 c = uv - 0.5;
          col.r = texture2D( tColor, 0.5 + c * ( 1.0 - ca ) ).r;
          col.b = texture2D( tColor, 0.5 + c * ( 1.0 + ca ) ).b;
        }
        vec2 px = 1.0 / size;
        // miniature look: blur growing towards the top and bottom (a sharp band in the middle), a little more colour
        if ( tilt > 0.0 ) {
          float d = max( abs( uv.y - 0.5 ) - ${TILT_BAND.toFixed(3)}, 0.0 ) / ${(0.5 - TILT_BAND).toFixed(3)};
          float rad = tilt * d * d;
          if ( rad > 0.3 ) {
            vec3 acc = col.rgb;
            for ( int i = 0; i < 16; i++ ) {
              float a = float( i ) * 2.39996, rr = rad * sqrt( ( float( i ) + 0.5 ) / 16.0 );
              acc += texture2D( tColor, uv + vec2( cos( a ), sin( a ) ) * rr * px ).rgb;
            }
            col.rgb = acc / 17.0;
          }
          float l = dot( col.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
          col.rgb = max( mix( vec3( l ), col.rgb, ${(1 + TILT_SATURATE).toFixed(3)} ), 0.0 );
        }
        if ( aoOn > 0.5 ) {
          float a = 0.0;
          for ( int x = -2; x < 2; x++ ) for ( int y = -2; y < 2; y++ ) a += texture2D( tAO, uv + ( vec2( x, y ) + 0.5 ) * px ).r;
          a /= 16.0;
          if ( show > 1.5 ) { gl_FragColor = texture2D( tAO, uv ); return; }
          if ( show > 0.5 ) { gl_FragColor = vec4( vec3( a ), 1.0 ); return; }
          col.rgb *= mix( 1.0, a, strength );
        }
        if ( edgeOn > 0.5 ) {
          vec2 o = edgeStep * px;
          float z = zAt( uv ), l = zAt( uv - vec2( o.x, 0.0 ) ), r = zAt( uv + vec2( o.x, 0.0 ) );
          float b = zAt( uv - vec2( 0.0, o.y ) ), t = zAt( uv + vec2( 0.0, o.y ) );
          float k = 2.0 * edgeStep / ( proj[1][1] * size.y );           // a step in world units (at depth 1 for perspective)
          float e = proj[3][3] > 0.5
            ? ( abs( l + r - 2.0 * z ) + abs( b + t - 2.0 * z ) ) / k
            : ( abs( 1.0 / l + 1.0 / r - 2.0 / z ) + abs( 1.0 / b + 1.0 / t - 2.0 / z ) ) * z / k;
          float edge = smoothstep( 0.3, 0.9, e ) * edgeStrength;
          if ( show > 2.5 ) { gl_FragColor = vec4( vec3( 1.0 - edge ), 1.0 ); return; }
          col.rgb *= 1.0 - edge;
        }
        if ( shaftOn > 0.5 ) {
          vec2 hp = 2.0 * px;                                         // the shaft target is half size
          vec4 s = 0.25 * ( texture2D( tShaft, uv + vec2( -0.75, -0.75 ) * hp ) + texture2D( tShaft, uv + vec2( 0.75, -0.75 ) * hp )
                          + texture2D( tShaft, uv + vec2( -0.75, 0.75 ) * hp ) + texture2D( tShaft, uv + vec2( 0.75, 0.75 ) * hp ) );
          if ( show > 3.5 ) { gl_FragColor = vec4( s.rgb, 1.0 ); return; }
          col.rgb = col.rgb * ( 1.0 - shaftDim * s.a ) + s.rgb;
        }
        gl_FragColor = col;
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`;

    function shaderMat(core, frag, key, toneMapped) {
      const K = core.classes();
      const m = new K.Basic({ color: 0xffffff });
      m.depthTest = m.depthWrite = false;
      m.blending = 0;                             // NoBlending
      m.toneMapped = toneMapped;
      m.onBeforeCompile = (sh) => { Object.assign(sh.uniforms, U); sh.vertexShader = VERT; sh.fragmentShader = frag; };
      m.customProgramCacheKey = () => key;
      return m;
    }

    function setup(core) {
      const K = core.classes();
      if (!K || !RT || !Depth) return false;
      const M4 = K.M4;
      U.proj.value = new M4(); U.projInv.value = new M4(); U.viewInv.value = new M4(); U.shadowMat.value = new M4();
      U.size.value = { x: 1, y: 1, isVector2: true };
      const g = new K.Geometry();
      g.setAttribute('position', new K.Attr(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
      aoMat = shaderMat(core, AO_FRAG, 'sc-ssao', false);
      // two builds: with the sun's shadow map, and without it for bursts only (a sampler2DShadow with
      // no shadow map bound makes WebGL skip the whole draw – the rays never showed)
      shaftMat = shaderMat(core, '#define SUN\n' + SHAFT_FRAG, 'sc-shafts-sun', false);
      burstMat = shaderMat(core, SHAFT_FRAG, 'sc-shafts', false);
      outMat = shaderMat(core, OUT_FRAG, 'sc-post-out', true);
      quad = new K.Mesh(g, aoMat);
      quad.frustumCulled = false;
      quadScene = new core.scene.constructor();
      quadScene.add(quad);
      return true;
    }
    // compiled at load (core 1.16), not when the first explosion turns the rays on: every pass, for
    // the screen and for render targets (they draw full-screen, so not through the core's stand-ins)
    whenCore((c) => c.warm && c.warm(() => {
      if (!quad && !setup(c)) return null;
      if (!c.camera || !c.compile) return [];
      const was = quad.material;
      for (const m of [aoMat, shaftMat, burstMat, outMat]) { quad.material = m; c.compile(quadScene, c.camera); }
      quad.material = was;
      return [];
    }));

    // Bursts: anyone can put a light source in window.scLightBursts (a Set; load order doesn't
    // matter) – { x, y, z, radius, strength, color: [r, g, b] } in world units, changed every frame by
    // its owner and deleted when done. The strongest one gets rays; its strength also kicks the lens.
    const bursts = window.scLightBursts = window.scLightBursts || new Set();
    function strongestBurst() {
      let best = null;
      for (const b of bursts) if (b && !b.lightOnly && b.strength > 0.01 && (!best || b.strength > best.strength)) best = b;   // lightOnly: a light, no rays or lens kick (a flying rocket or meteor)
      return best;
    }
    // where a world point lands on screen: uv (0…1) and the uv height of `radius` there; null behind the camera
    function project(c, x, y, z, radius) {
      const v = c.matrixWorldInverse.elements, p = c.projectionMatrix.elements;
      const vx = v[0] * x + v[4] * y + v[8] * z + v[12], vy = v[1] * x + v[5] * y + v[9] * z + v[13], vz = v[2] * x + v[6] * y + v[10] * z + v[14];
      const cx = p[0] * vx + p[4] * vy + p[8] * vz + p[12], cy = p[1] * vx + p[5] * vy + p[9] * vz + p[13], cw = p[3] * vx + p[7] * vy + p[11] * vz + p[15];
      if (cw <= 1e-6) return null;
      return { u: cx / cw * 0.5 + 0.5, v: cy / cw * 0.5 + 0.5, r: radius * p[5] / cw * 0.5 };
    }

    function findSun(core) {
      if (sun && sun.parent) return sun;
      sun = null;
      if (core.scene) core.scene.traverse((o) => { if (!sun && o.isDirectionalLight) sun = o; });
      return sun;
    }

    // something blew up (rockets, cars, meteors…): a short lens kick
    window.addEventListener('sc:blast', () => { kick = Math.min(1, kick + BLAST_KICK); });

    function draw(core, s, c, raw, S) {
      if (failed) return false;
      const r = core.renderer;
      if (!r || s !== core.scene || !c || s.overrideMaterial || !c.projectionMatrix) return false;
      const now = performance.now(), dt = lastT ? Math.min(0.1, (now - lastT) / 1000) : 0;
      lastT = now;
      kick *= Math.exp(-dt / KICK_DECAY);
      const v = core.view ? core.view() : null;
      const night = v && v.night > 0.5;
      const shafts = S.get('shafts'), lens = S.get('lens');
      const L = findSun(core);
      const burst = shafts > 0 ? strongestBurst() : null;
      if (burst && lens > 0) kick = Math.max(kick, Math.min(1, (burst.strength - 0.6) * BURST_KICK));   // the flash, not the glow after it
      const aoOn = S.get('ao') && !night;
      U.radius.value = eyeLevel(c) ? AO_RADIUS_WALK : AO_RADIUS;
      const edgeOn = S.get('outlines');
      const sunOn = shafts === 2 && !night && L && L.castShadow && r.shadowMap.enabled && L.shadow && L.shadow.map
        && L.shadow.map.depthTexture && L.intensity > 0.05;
      const always = lens === 2 ? 1 : 0, kicked = lens > 0 ? kick : 0;
      const tiltPx = eyeLevel(c) ? 0 : TILT_BLUR[S.get('tiltShift')] || 0;   // from above only
      if (!aoOn && !edgeOn && !sunOn && !burst && !always && kicked < 0.01 && !tiltPx) return false;
      if (!quad && !setup(core)) return false;
      try {
        const w = Math.max(1, Math.round(r.domElement.width)), h = Math.max(1, Math.round(r.domElement.height));
        if (!sceneRT || sceneRT.width !== w || sceneRT.height !== h) {
          if (sceneRT) { sceneRT.dispose(); aoRT.dispose(); shaftRT.dispose(); }
          sceneRT = new RT(w, h, { type: 1016, samples: 4, depthTexture: new Depth(w, h, 1015) });   // HalfFloatType colour, FloatType depth (24 bits is too coarse over the app's 400 units)
          aoRT = new RT(w, h);
          shaftRT = new RT(Math.max(1, w >> 1), Math.max(1, h >> 1), { type: 1016 });
        }
        const prev = r.getRenderTarget();
        r.setRenderTarget(sceneRT);
        // The app's bloom composer clears its own target and then renders with autoClear off, so our
        // target would never be cleared: every frame piled onto the last (moving things smeared).
        r.clear(true, true, true);
        raw(s, c);
        U.tDepth.value = sceneRT.depthTexture; U.tColor.value = sceneRT.texture; U.tAO.value = aoRT.texture; U.tShaft.value = shaftRT.texture;
        U.proj.value.copy(c.projectionMatrix); U.projInv.value.copy(c.projectionMatrixInverse); U.viewInv.value.copy(c.matrixWorld);
        U.size.value.x = w; U.size.value.y = h;
        U.aoOn.value = aoOn ? 1 : 0;
        U.edgeOn.value = edgeOn ? 1 : 0;
        U.edgeStep.value = r.getPixelRatio() >= 1.5 ? 2 : 1;          // about one CSS pixel
        U.sunOn.value = sunOn ? 1 : 0;
        if (sunOn) {
          U.tShadow.value = L.shadow.map.depthTexture;
          U.shadowMat.value.copy(L.shadow.matrix);
          U.shadowBias.value = L.shadow.bias;
          const k = L.intensity * (1 - (v ? v.night : 0));
          U.sunCol.value.x = L.color.r * k; U.sunCol.value.y = L.color.g * k; U.sunCol.value.z = L.color.b * k;
          const H = haze.get();
          U.shaftTop.value = H.top; U.shaftExt.value = H.thick; U.shaftDim.value = H.dim; U.shaftScatter.value = H.glow;
          U.tint.value = H.tint; U.wind.value = H.wind;
          const lin = (c) => Math.pow(c / 255, 2.2), hex = parseInt(String(H.color).slice(1), 16) || 0;
          U.hazeCol.value.x = lin(hex >> 16 & 255); U.hazeCol.value.y = lin(hex >> 8 & 255); U.hazeCol.value.z = lin(hex & 255);
          windT += dt * WIND_SPEED * H.wind;                            // the haze drifts along x, a bit along z, and churns slowly
          U.windOff.value.x = -windT; U.windOff.value.y = -windT * 0.15; U.windOff.value.z = -windT * 0.4;
        } else U.tShadow.value = null;
        let bOn = 0;
        if (burst) {
          const pr = project(c, burst.x, burst.y, burst.z, burst.radius || 1);
          if (pr) {
            bOn = burst.strength * BURST_STRENGTH;
            U.burstUv.value.x = pr.u; U.burstUv.value.y = pr.v; U.burstUv.value.z = Math.max(0.01, pr.r);
            const col = burst.color || [1, 0.85, 0.6];
            U.burstCol.value.x = col[0]; U.burstCol.value.y = col[1]; U.burstCol.value.z = col[2];
          }
        }
        U.burstOn.value = bOn;
        U.shaftOn.value = sunOn || bOn > 0 ? 1 : 0;
        U.ca.value = LENS_CA * always + KICK_CA * kicked;
        U.distort.value = LENS_DISTORT * always + KICK_DISTORT * kicked;
        U.tilt.value = tiltPx * r.getPixelRatio();
        const ac = r.autoClear;
        r.autoClear = false;
        if (aoOn) { quad.material = aoMat; r.setRenderTarget(aoRT); raw(quadScene, c); }
        if (U.shaftOn.value) { quad.material = sunOn ? shaftMat : burstMat; r.setRenderTarget(shaftRT); raw(quadScene, c); }
        quad.material = outMat;
        r.setRenderTarget(prev);
        raw(quadScene, c);
        r.autoClear = ac;
        frames++;
        return true;
      } catch (e) {
        failed = true;
        console.warn('[graphics] post-processing off:', e);
        return false;
      }
    }

    return {
      borrow, draw, U, bursts, get aoRT() { return aoRT; }, get RT() { return RT; },
      kick: (k = 1) => { kick = Math.min(1, kick + k); },
      state: () => ({ RT: !!RT, Depth: !!Depth, quad: !!quad, failed, frames, kick: +kick.toFixed(3) }),
    };
  })();

  // ---------- window reflections and window relief ----------
  // Reflections: a reflection probe (an environment map, the "reflection texture"). The scene is
  // drawn from one point in six directions (90° each, like the faces of a cube) into one small
  // render target laid out as a 3×2 atlas – three.js' cube render target isn't reachable from here,
  // the 2D one is (borrowed from the shadow map like the post chain's). One face per frame (Laag:
  // every other frame), so the probe follows the camera: in walk mode it sits at your eye, from
  // above on the street level under the middle of the view. The facade shader looks up the mirror
  // direction of the view in it on the glass panes, by Fresnel (more mirror at grazing angles).
  // Near panes correct the direction for where the mirrored ray ends (scParallax); far panes fade
  // to the average colour per face (scEnvFar), so a change far off doesn't flash in every window.
  // Screen-space reflections don't work for this view (the steep camera sees walls at an angle
  // where the mirrored ray leaves the screen at once) and ray tracing isn't something WebGL does
  // per frame for a whole city; a probe is how games do it.
  // Relief: per-pixel normals on walls from a height field of the window (frame sticks out, sill,
  // glass set back, each pane tilted a little so reflections break up window by window). Computed
  // in the shader from the window texture's layout – no normal-map texture, a few dozen
  // instructions per pixel; faded out where a window is only a few pixels wide (it would shimmer).
  // Both go into the app's facade shader through the core's shader hook (registered at page start,
  // before the program is first compiled); the settings only change uniforms after that.
  const reflect = (() => {
    const FACES = [                // [forward, up] per probe face; atlas tile i = column i % 3, row floor(i / 3)
      [[1, 0, 0], [0, 1, 0]], [[-1, 0, 0], [0, 1, 0]],
      [[0, 1, 0], [0, 0, 1]], [[0, -1, 0], [0, 0, -1]],
      [[0, 0, 1], [0, 1, 0]], [[0, 0, -1], [0, 1, 0]],
    ];
    const U = {
      scReflMap: { value: null }, scReflOn: { value: 0 }, scReflHalf: { value: 0.01 },
      scReflF0: { value: REFL_F0 }, scReflMax: { value: REFL_MAX }, scDetail: { value: 0 }, scReflShow: { value: 0 },
      scSkyH: { value: [0.75, 0.8, 0.9] }, scSkyZ: { value: [0.2, 0.45, 0.75] },
      scFrame: { value: [0, 0, 0, 0] }, scSill: { value: [0, 0, 0, 0] },
      scTime: { value: 0 }, scSunDir: { value: [0, 1, 0] }, scSunCol: { value: [0, 0, 0] }, scGlint: { value: 0 },
      scNightWin: { value: 0 }, scCloud: { value: 0 }, scCloudCover: { value: 1 }, scCloudOff: { value: [0, 0] },
      scBounce: { value: 0 }, scGround: { value: [0, 0, 0] }, scWet: { value: 0 }, scWater: { value: 0 },
      scInterior: { value: 0 },
      scReflPos: { value: [0, 0, 0] }, scReflBox: { value: [0, 0, 0, 0] }, scParOn: { value: 0 }, scReflAvg: { value: null }, scAvgOn: { value: 0 },
    };
    // The window texture: the app draws it (ym() in the bundle) on a 128² canvas with fillRect –
    // colour into rgb, a black/white copy into alpha (where the building's own colour shows) – and
    // keeps it as a DataTexture (row 0 = the canvas' bottom row). WINDOWS has the app's layout and a
    // symmetric one (no grey strip down the left, an even frame); the setting swaps the texture's
    // pixels. The glass must stay at x 55…80, y 25…96: the app's lit windows use that box.
    // Rects: [colour, x, y, w, h, alpha] in canvas pixels (y down); frame and sill also set the relief.
    const WINDOWS = {
      original: { frame: [45, 14, 38, 86], sill: [42, 99, 44, 7], rects: [
        ['#f3f3f3', 43, 106, 42, 4, 0], ['#fbfaf9', 45, 14, 38, 86, 255], ['#fbfaf9', 42, 99, 44, 7, 255],
        ['#eceaef', 48, 17, 7, 80, 255], ['#efdce7', 55, 25, 25, 71, 255], ['#f7ecf2', 55, 76, 25, 20, 255]] },
      even: { frame: [51, 21, 33, 79], sill: [46, 99, 44, 7], rects: [
        ['#f3f3f3', 47, 106, 42, 4, 0], ['#fbfaf9', 51, 21, 33, 79, 255], ['#fbfaf9', 46, 99, 44, 7, 255],
        ['#efdce7', 55, 25, 25, 71, 255], ['#f7ecf2', 55, 76, 25, 20, 255]] },
    };
    const uvBox = ([x, y, w, h]) => [x / 128, (128 - y - h) / 128, (x + w) / 128, (128 - y) / 128];
    let shownWindow = null;
    function setWindow(name) {
      const W = WINDOWS[name] || WINDOWS.original;
      U.scFrame.value = uvBox(W.frame); U.scSill.value = uvBox(W.sill);
      const t = mat && mat.map, d = t && t.image && t.image.data;
      if (!d || d.length !== 128 * 128 * 4 || shownWindow === name) return;
      d.fill(255);
      for (let i = 3; i < d.length; i += 4) d[i] = 0;
      for (const [hex, x0, y0, w, h, a] of W.rects) {
        const n = parseInt(hex.slice(1), 16), c = [n >> 16 & 255, n >> 8 & 255, n & 255];
        for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
          const o = ((127 - y) * 128 + x) * 4;
          d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = a;
        }
      }
      t.needsUpdate = true;
      shownWindow = name;
    }
    const lin = (hex) => { const n = parseInt(String(hex).slice(1), 16) || 0; return [n >> 16 & 255, n >> 8 & 255, n & 255].map((c) => Math.pow(c / 255, 2.2)); };
    const ZEN = lin(SKY_ZENITH), NH = lin(SKY_NIGHT_HORIZON), NZ = lin(SKY_NIGHT_ZENITH);
    let clearCol = null;
    let mat = null, cam = null, atlas = null, size = 0, face = 0, captured = 0;
    // the probe's average colour per face (3×2 pixels), for far windows: a full-screen pass over the
    // atlas, blended into what was there by REFL_SETTLE (the first time in full)
    let avgRT = null, avgMat = null, avgScene = null, avgFresh = true;
    const AVG_U = { tAtlas: { value: null }, k: { value: 1 }, scSkyH: U.scSkyH, scSkyZ: U.scSkyZ };
    const AVG_FRAG = `
      uniform sampler2D tAtlas;
      uniform float k;
      uniform vec3 scSkyH, scSkyZ;
      void main() {
        vec2 tile = floor( gl_FragCoord.xy );
        float f = tile.x + 3.0 * tile.y;
        vec3 F = vec3( 0.0, 0.0, -1.0 ), Up = vec3( 0.0, 1.0, 0.0 );
        if ( f < 0.5 ) F = vec3( 1.0, 0.0, 0.0 );
        else if ( f < 1.5 ) F = vec3( -1.0, 0.0, 0.0 );
        else if ( f < 2.5 ) { F = vec3( 0.0, 1.0, 0.0 ); Up = vec3( 0.0, 0.0, 1.0 ); }
        else if ( f < 3.5 ) { F = vec3( 0.0, -1.0, 0.0 ); Up = vec3( 0.0, 0.0, -1.0 ); }
        else if ( f < 4.5 ) F = vec3( 0.0, 0.0, 1.0 );
        vec3 Rt = cross( F, Up ), sum = vec3( 0.0 );
        for ( int i = 0; i < 12; i++ ) for ( int j = 0; j < 12; j++ ) {
          vec2 uv = ( vec2( float( i ), float( j ) ) + 0.5 ) / 12.0;
          vec3 d = normalize( F + Rt * ( uv.x * 2.0 - 1.0 ) + Up * ( uv.y * 2.0 - 1.0 ) );
          vec3 sky = d.y > 0.0 ? mix( scSkyH, scSkyZ, smoothstep( 0.0, 0.7, d.y ) ) : scSkyH * 0.55;
          vec4 hit = texture2D( tAtlas, ( tile + uv ) / vec2( 3.0, 2.0 ) );
          sum += mix( sky, hit.rgb, hit.a );
        }
        gl_FragColor = vec4( sum / 144.0, k );
      }`;
    // the walls around the probe for the parallax, in walk mode only (from above the windows are
    // small and the probe isn't in a street): walk mode's building ray along +x, −x, +z, −z, one ray
    // per capture in turn (a ray costs about a millisecond in a big city). Stored as world
    // coordinates, so they stay put while the probe moves on.
    const AXES = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    let boxRay = 0, boxCount = 0;
    function measureBox(x, y, z, walking) {
      const w = window.scWalk, B = U.scReflBox.value;
      if (!walking || !w || !w.rayBuildings) { U.scParOn.value = 0; boxCount = 0; return; }
      const i = boxRay, [dx, dz] = AXES[i];
      boxRay = (boxRay + 1) % 4;
      const h = w.rayBuildings({ x, y, z }, { x: dx, y: 0, z: dz }, REFL_OPEN);
      const t = h ? Math.max(0.05, h.t) : REFL_OPEN;
      B[i] = i < 2 ? x + dx * t : z + dz * t;
      if (boxCount < 4) boxCount++;
      U.scParOn.value = boxCount >= 4 ? 1 : 0;
    }
    function avgSetup(core) {
      if (avgMat) return true;
      const K = core.classes();
      if (!K) return false;
      avgMat = new K.Basic({ color: 0xffffff });
      avgMat.depthTest = avgMat.depthWrite = false;
      avgMat.transparent = true; avgMat.blending = 1;             // NormalBlending: new × k + old × (1 − k)
      avgMat.toneMapped = false;
      avgMat.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, AVG_U);
        sh.vertexShader = 'void main() { gl_Position = vec4( position.xy, 0.0, 1.0 ); }';
        sh.fragmentShader = AVG_FRAG;
      };
      avgMat.customProgramCacheKey = () => 'sc-refl-avg';
      const g = new K.Geometry();
      g.setAttribute('position', new K.Attr(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
      const quad = new K.Mesh(g, avgMat);
      quad.frustumCulled = false;
      avgScene = new core.scene.constructor();
      avgScene.add(quad);
      return true;
    }
    whenCore((c) => c.warm && c.warm(() => {
      if (!avgSetup(c)) return null;
      if (c.camera && c.compile) c.compile(avgScene, c.camera);
      return [];
    }));
    let frame = 0, lastFrame = -1, failed = false, done = 0, slot = 0;
    // which probe face to draw next: the four sideways ones (what walls mirror most) twice as often
    // as straight down, four times as often as the sky straight up
    const ORDER = [0, 4, 1, 5, 3, 0, 4, 1, 5, 2];
    setWindow('original');                                              // the relief boxes until the material is found

    // GLSL for every surface (the facade and all the app's Lambert materials)
    const W_PARS = `
      uniform sampler2D scReflMap;
      uniform float scReflOn, scReflHalf, scTime, scGlint, scCloud, scCloudCover, scBounce, scWet, scWater;
      uniform vec3 scSkyH, scSkyZ, scSunDir, scSunCol, scGround;
      uniform vec2 scCloudOff;
      float scHash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
      float scNoise( vec2 p ) {
        vec2 i = floor( p ), f = fract( p ), u = f * f * ( 3.0 - 2.0 * f );
        return mix( mix( scHash( i ), scHash( i + vec2( 1.0, 0.0 ) ), u.x ), mix( scHash( i + vec2( 0.0, 1.0 ) ), scHash( i + vec2( 1.0, 1.0 ) ), u.x ), u.y );
      }
      float scFbm( vec2 p ) { return 0.55 * scNoise( p ) + 0.3 * scNoise( p * 2.03 + 7.1 ) + 0.15 * scNoise( p * 4.07 + 3.3 ); }
      // direction → the probe atlas (3×2 tiles, one per face, the same bases as FACES in the script)
      vec2 scAtlas( vec3 d ) {
        vec3 a = abs( d ), F, Up;
        float face;
        if ( a.y >= a.x && a.y >= a.z ) { F = vec3( 0.0, sign( d.y ), 0.0 ); Up = vec3( 0.0, 0.0, sign( d.y ) ); face = d.y > 0.0 ? 2.0 : 3.0; }
        else if ( a.x >= a.z ) { F = vec3( sign( d.x ), 0.0, 0.0 ); Up = vec3( 0.0, 1.0, 0.0 ); face = d.x > 0.0 ? 0.0 : 1.0; }
        else { F = vec3( 0.0, 0.0, sign( d.z ) ); Up = vec3( 0.0, 1.0, 0.0 ); face = d.z > 0.0 ? 4.0 : 5.0; }
        vec2 uv = clamp( vec2( dot( d, cross( F, Up ) ), dot( d, Up ) ) / dot( d, F ) * 0.5 + 0.5, scReflHalf, 1.0 - scReflHalf );
        return ( vec2( mod( face, 3.0 ), floor( face / 3.0 ) ) + uv ) / vec2( 3.0, 2.0 );
      }
      vec3 scSky( vec3 R ) { return R.y > 0.0 ? mix( scSkyH, scSkyZ, smoothstep( 0.0, 0.7, R.y ) ) : scSkyH * 0.55; }
      // what a mirror sees in direction R: the probe (looked up in direction L), and the sky where the probe saw nothing (alpha 0)
      vec3 scEnvL( vec3 R, vec3 L ) {
        vec3 sky = scSky( R );
        if ( scReflOn <= 0.0 ) return sky;
        vec4 hit = texture2D( scReflMap, scAtlas( L ) );
        return mix( sky, hit.rgb, hit.a );
      }
      vec3 scEnv( vec3 R ) { return scEnvL( R, R ); }
      vec3 scViewDir( vec3 p ) {
        return isOrthographic ? -vec3( viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2] ) : normalize( p - cameraPosition );
      }
      // cloud shadow at a world point: the noise is looked up where the sun ray through it meets the ground
      float scClouds( vec3 p ) {
        if ( scCloud <= 0.0 ) return 1.0;
        vec2 q = p.xz - scSunDir.xz / max( scSunDir.y, 0.15 ) * p.y;
        vec2 c = q * ${CLOUD_SCALE.toFixed(4)} + scCloudOff;
        float n = 0.65 * scNoise( c ) + 0.35 * scNoise( c * 2.03 + 7.1 );   // two soft layers: no fine streaks at grazing angles
        return 1.0 - scCloud * smoothstep( scCloudCover, scCloudCover + 0.3, n );
      }
      // how much sun reaches here (building shadows, clouds): what the lights left in directDiffuse
      // against a fully sunlit surface (Lambert: irradiance × diffuse / π)
      float scSunSeen( vec3 direct, vec3 diffuse, vec3 N ) {
        float w = dot( diffuse * scSunCol * max( dot( N, scSunDir ), 0.0 ) * RECIPROCAL_PI, vec3( 1.0 ) );
        return w > 1e-4 ? clamp( dot( direct, vec3( 1.0 ) ) / w, 0.0, 1.0 ) : 0.0;
      }
      vec3 scGlintOf( vec3 R, float seen ) {
        return scSunCol * pow( max( dot( R, scSunDir ), 0.0 ), ${GLINT_POWER.toFixed(1)} ) * ${GLINT_STRENGTH.toFixed(2)} * scGlint * seen;
      }`;
    // right after the lights: cloud shadows on the sunlight, light bounced from the ground
    const W_LIGHT = `
      {
        reflectedLight.directDiffuse *= scClouds( vNightPos );
        if ( scBounce > 0.0 ) {
          float scL = length( vNightNormal );
          float scDown = scL > 1e-6 ? clamp( 0.5 - 0.5 * vNightNormal.y / scL, 0.0, 1.0 ) : 0.0;
          reflectedLight.indirectDiffuse += BRDF_Lambert( diffuseColor.rgb ) * scGround * scDown * scBounce;
        }
      }`;
    // the facade's own
    const PARS = W_PARS + `
      uniform float scReflF0, scReflMax, scDetail, scReflShow, scNightWin, scAvgOn;
      uniform vec3 scReflPos;
      uniform vec4 scReflBox;                                    // walls around the probe (world x max, x min, z max, z min)
      uniform float scParOn;
      uniform sampler2D scReflAvg;
      // Parallax (a box-projected probe, walk mode only): the street around the probe is a box – its
      // walls where rays from the probe met buildings, the street at the bottom, open at the top. The
      // mirrored ray from glass on one of those walls ends on the box and the probe is read in the
      // direction of that point, not of the ray, so walking away from a window shrinks what it
      // mirrors. Any other glass (not on a box wall, round a corner, far down the street), and rays
      // the relief turns along or into the wall, keep the plain direction.
      vec3 scParallax( vec3 X, vec3 R, vec3 Nw ) {
        if ( scParOn <= 0.0 ) return R;
        vec3 lo = vec3( scReflBox.y, ${REFL_GROUND.toFixed(3)}, scReflBox.w ), hi = vec3( scReflBox.x, 1e4, scReflBox.z );
        float wall = abs( Nw.x ) > abs( Nw.z ) ? ( Nw.x < 0.0 ? hi.x - X.x : X.x - lo.x ) : ( Nw.z < 0.0 ? hi.z - X.z : X.z - lo.z );
        vec3 o = max( lo - X, 0.0 ) + max( X - hi, 0.0 );
        float k = ( 1.0 - smoothstep( 0.06, 0.2, abs( wall ) ) ) * ( 1.0 - smoothstep( 0.03, 0.25, max( o.x, o.z ) ) )
                * smoothstep( 0.05, 0.25, dot( R, Nw ) );
        if ( k <= 0.0 ) return R;
        vec3 Rs = vec3( R.x >= 0.0 ? 1.0 : -1.0, R.y >= 0.0 ? 1.0 : -1.0, R.z >= 0.0 ? 1.0 : -1.0 ) * max( abs( R ), vec3( 1e-4 ) );
        vec3 tb = ( mix( lo, hi, step( 0.0, Rs ) ) - X ) / Rs;
        tb = mix( tb, vec3( 1e4 ), step( tb, vec3( 0.01 ) ) );    // a plane the glass is on, or behind it
        float t = min( min( tb.x, tb.y ), tb.z );
        vec3 D = X + R * t - scReflPos;
        float l = length( D );
        return l > 1e-4 ? normalize( mix( R, D / l, k ) ) : R;
      }
      // far away: no detail, only the probe's average colour per face (an ambient cube, settled over
      // time) and the sky above, so a change somewhere in the city doesn't flash in every window
      vec3 scFace( float f ) { return texture2D( scReflAvg, ( vec2( mod( f, 3.0 ), floor( f / 3.0 ) ) + 0.5 ) / vec2( 3.0, 2.0 ) ).rgb; }
      vec3 scEnvFar( vec3 R ) {
        if ( scAvgOn <= 0.0 ) return scSky( R );
        vec3 q = R * R;
        vec3 c = q.x * scFace( R.x > 0.0 ? 0.0 : 1.0 ) + q.y * scFace( R.y > 0.0 ? 2.0 : 3.0 ) + q.z * scFace( R.z > 0.0 ? 4.0 : 5.0 );
        return mix( c, scSky( R ), smoothstep( 0.1, 0.6, R.y ) );
      }
      uniform vec4 scFrame, scSill;                              // uv boxes (u0, v0, u1, v1) of the window in use
      float scBox( vec2 c, vec4 r, float w ) {
        vec2 a = smoothstep( r.xy - w, r.xy + w, c ) * ( 1.0 - smoothstep( r.zw - w, r.zw + w, c ) );
        return a.x * a.y;
      }
      // height in front of the wall (world units) over one window cell (the 128² window texture)
      float scRelief( vec2 c ) {
        return 0.006 * scBox( c, scFrame, 0.01 )                                // frame
             + 0.005 * scBox( c, scSill, 0.008 )                                // sill
             - 0.02 * scBox( c, vec4( 0.43, 0.25, 0.625, 0.805 ), 0.012 );     // glass, set back
      }
      // One number per wall, the same in every pixel of it. Interpolated positions differ in their last
      // bits from pixel to pixel, and a hash (sin × 43758) turns that into per-pixel noise: grain in
      // the reflections. So the wall's plane offset is rounded first, its direction and colour too.
      float scWallId( vec3 pos, vec3 n, vec3 col ) {
        return floor( dot( pos, n ) * 4.0 + 0.37 ) + dot( floor( n * 4.0 + 0.5 ), vec3( 3.0, 5.0, 7.0 ) ) * 17.0
             + dot( floor( col * 255.0 + 0.5 ), vec3( 0.13, 0.29, 0.41 ) );
      }
      // ---- rooms behind the windows ----
      uniform float scInterior;
      float scRh( vec2 p, float s ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) + s * 17.13 ) * 43758.5453 ); }
      // a piece of furniture: a box in room space (x across the bay, y up the storey, z into the room; 0…1); the nearest hit wins
      void scFurn( vec3 p, vec3 inv, vec3 lo, vec3 hi, vec3 c, float id, inout float t, inout vec3 col, inout vec3 nf, inout float hid ) {
        vec3 a = ( lo - p ) * inv, b = ( hi - p ) * inv;
        vec3 n = min( a, b ), f = max( a, b );
        float tn = max( max( n.x, n.y ), n.z ), tf = min( min( f.x, f.y ), f.z );
        if ( tn <= tf && tn > 0.0 && tn < t ) {
          t = tn; col = c; hid = id;
          nf = tn == n.x ? vec3( 1.0, 0.0, 0.0 ) : tn == n.y ? vec3( 0.0, 1.0, 0.0 ) : vec3( 0.0, 0.0, 1.0 );
        }
      }
      // The room behind this window cell (interior mapping): the view ray goes into a box one bay wide,
      // one storey high and ROOM_DEPTH deep; returns the colour where it lands (shaded per face), how
      // deep that is (0…1), whether it is a lamp or a screen, and the room's average colour (far away).
      vec3 scRoom( vec2 uv, vec3 V, vec3 N, float bld, out float dep, out float lamp, out vec3 avg ) {
        vec3 T = vec3( N.z, 0.0, -N.x );                           // along the wall, where u grows
        vec2 id = floor( uv ) + vec2( bld * 113.0, bld * 271.0 );
        float h0 = scRh( id, 1.0 ), h1 = scRh( id, 2.0 ), h2 = scRh( id, 3.0 ), h3 = scRh( id, 4.0 );
        bool office = fract( bld * 7.31 ) < ${OFFICE_SHARE.toFixed(3)};
        vec3 wall = office ? mix( vec3( 0.82, 0.82, 0.8 ), vec3( 0.7, 0.74, 0.76 ), h0 )
          : h0 < 0.3 ? vec3( 0.85, 0.82, 0.74 ) : h0 < 0.5 ? vec3( 0.72, 0.8, 0.72 ) : h0 < 0.7 ? vec3( 0.86, 0.74, 0.7 )
          : h0 < 0.85 ? vec3( 0.7, 0.76, 0.86 ) : vec3( 0.9, 0.88, 0.84 );
        vec3 flo = office ? vec3( 0.36, 0.37, 0.4 ) : h1 < 0.55 ? mix( vec3( 0.45, 0.28, 0.16 ), vec3( 0.68, 0.52, 0.34 ), h3 )
          : h1 < 0.8 ? vec3( 0.55, 0.55, 0.57 ) : vec3( 0.75, 0.73, 0.68 );
        vec3 fab = h1 < 0.33 ? vec3( 0.55, 0.2, 0.18 ) : h1 < 0.66 ? vec3( 0.25, 0.32, 0.45 ) : vec3( 0.45, 0.45, 0.38 );
        vec3 wood = mix( vec3( 0.35, 0.22, 0.12 ), vec3( 0.62, 0.48, 0.3 ), h0 );
        avg = mix( wall, flo, 0.45 ) * 0.8;
        lamp = 0.0;
        vec3 p = vec3( fract( uv ), 0.0 );
        vec3 d = vec3( dot( V, T ) / ${ROOM_BAY.toFixed(3)}, V.y / ${ROOM_STOREY.toFixed(3)}, max( -dot( V, N ), 0.02 ) / ${ROOM_DEPTH.toFixed(3)} );
        d.xy = vec2( d.x >= 0.0 ? 1.0 : -1.0, d.y >= 0.0 ? 1.0 : -1.0 ) * max( abs( d.xy ), vec2( 1e-4 ) );
        vec3 inv = 1.0 / d;
        vec3 tb = ( step( 0.0, d ) - p ) * inv;                     // to the far wall along each axis
        float t = min( min( tb.x, tb.y ), tb.z );
        vec3 q = p + d * t;
        vec3 col = wall;
        float sh = 0.7;                                              // side walls
        if ( t == tb.z ) {                                           // back wall, sometimes a picture
          sh = 0.85;
          if ( !office && h2 > 0.5 && abs( q.x - 0.3 - 0.4 * h3 ) < 0.08 && abs( q.y - 0.55 ) < 0.09 )
            col = mix( vec3( 0.25, 0.35, 0.5 ), vec3( 0.7, 0.45, 0.25 ), h2 );
        } else if ( t == tb.y && d.y < 0.0 ) {                       // floor: planks, tiles or plain, sometimes a rug
          col = flo; sh = 0.8;
          if ( !office && h1 < 0.55 ) col *= 0.88 + 0.24 * scRh( vec2( floor( q.x * 9.0 ), id.x ), 5.0 );
          else if ( !office && h1 < 0.8 ) col *= 0.9 + 0.15 * mod( floor( q.x * 6.0 ) + floor( q.z * 5.0 ), 2.0 );
          if ( !office && h3 > 0.5 && abs( q.x - 0.5 ) < 0.25 && abs( q.z - 0.5 ) < 0.2 ) col = fab * 1.2;
        } else if ( t == tb.y ) {                                    // ceiling with lamps
          col = vec3( 0.86 ); sh = 0.6;
          if ( office ? fract( q.x * 3.0 + 0.2 ) < 0.4 && fract( q.z * 2.5 ) < 0.35 : length( q.xz - vec2( 0.5, 0.45 ) ) < 0.06 ) {
            col = vec3( 1.0, 0.98, 0.92 ); sh = 1.0; lamp = 1.0;
          }
        }
        if ( scInterior > 1.5 ) {
          float tf = t, hid = 0.0;
          vec3 fc = col, nf = vec3( 0.0 );
          float a = 0.2 + 0.3 * h2, b = 0.15 + 0.5 * h3;
          if ( office ) {
            vec3 desk = vec3( 0.78, 0.75, 0.68 ), dark = vec3( 0.08, 0.08, 0.09 );
            scFurn( p, inv, vec3( 0.08, 0.15, 0.3 ), vec3( 0.92, 0.17, 0.5 ), desk, 1.0, tf, fc, nf, hid );
            scFurn( p, inv, vec3( 0.1, 0.0, 0.47 ), vec3( 0.9, 0.15, 0.5 ), desk * 0.8, 1.0, tf, fc, nf, hid );
            scFurn( p, inv, vec3( a, 0.17, 0.42 ), vec3( a + 0.12, 0.27, 0.44 ), dark, 2.0, tf, fc, nf, hid );
            if ( h1 > 0.4 ) scFurn( p, inv, vec3( a + 0.3, 0.17, 0.42 ), vec3( a + 0.42, 0.27, 0.44 ), dark, 2.0, tf, fc, nf, hid );
            scFurn( p, inv, vec3( a + 0.02, 0.0, 0.18 ), vec3( a + 0.1, 0.11, 0.26 ), vec3( 0.2, 0.2, 0.22 ), 1.0, tf, fc, nf, hid );
            if ( h0 > 0.5 ) scFurn( p, inv, vec3( b, 0.0, 0.85 ), vec3( b + 0.3, 0.3, 1.0 ), vec3( 0.55, 0.57, 0.6 ), 1.0, tf, fc, nf, hid );
          } else {
            if ( h2 < 0.35 ) {                                       // sofa
              scFurn( p, inv, vec3( a, 0.0, 0.5 ), vec3( a + 0.3, 0.1, 0.68 ), fab, 1.0, tf, fc, nf, hid );
              scFurn( p, inv, vec3( a, 0.0, 0.68 ), vec3( a + 0.3, 0.22, 0.74 ), fab * 0.85, 1.0, tf, fc, nf, hid );
            } else if ( h2 < 0.6 ) {                                 // bed
              scFurn( p, inv, vec3( a, 0.0, 0.35 ), vec3( a + 0.3, 0.1, 0.95 ), vec3( 0.88, 0.87, 0.84 ), 1.0, tf, fc, nf, hid );
              scFurn( p, inv, vec3( a + 0.02, 0.1, 0.35 ), vec3( a + 0.28, 0.11, 0.75 ), fab, 1.0, tf, fc, nf, hid );
              scFurn( p, inv, vec3( a, 0.0, 0.95 ), vec3( a + 0.3, 0.25, 0.99 ), wood, 1.0, tf, fc, nf, hid );
            } else if ( h2 < 0.85 ) {                                // table
              scFurn( p, inv, vec3( a, 0.15, 0.35 ), vec3( a + 0.25, 0.17, 0.65 ), wood, 1.0, tf, fc, nf, hid );
              scFurn( p, inv, vec3( a + 0.11, 0.0, 0.48 ), vec3( a + 0.14, 0.15, 0.52 ), wood * 0.8, 1.0, tf, fc, nf, hid );
            }
            if ( h3 < 0.3 ) {                                        // bookcase
              scFurn( p, inv, vec3( b, 0.0, 0.9 ), vec3( b + 0.22, 0.48, 1.0 ), wood, 4.0, tf, fc, nf, hid );
            } else if ( h3 < 0.55 ) {                                // tv on a cabinet
              scFurn( p, inv, vec3( b, 0.0, 0.88 ), vec3( b + 0.3, 0.1, 1.0 ), wood, 1.0, tf, fc, nf, hid );
              scFurn( p, inv, vec3( b + 0.04, 0.12, 0.96 ), vec3( b + 0.26, 0.28, 0.98 ), vec3( 0.04 ), 2.0, tf, fc, nf, hid );
            } else if ( h3 < 0.75 ) {                                // plant
              scFurn( p, inv, vec3( b, 0.0, 0.85 ), vec3( b + 0.06, 0.07, 0.92 ), vec3( 0.6, 0.3, 0.18 ), 1.0, tf, fc, nf, hid );
              scFurn( p, inv, vec3( b - 0.03, 0.07, 0.82 ), vec3( b + 0.09, 0.22, 0.95 ), vec3( 0.2, 0.42, 0.18 ), 1.0, tf, fc, nf, hid );
            }
          }
          if ( hid > 0.0 ) {
            q = p + d * tf; col = fc;
            sh = nf.x > 0.5 ? 0.72 : nf.y > 0.5 ? ( d.y < 0.0 ? 1.0 : 0.5 ) : 0.88;
            if ( hid == 4.0 && nf.z > 0.5 )                          // books on shelves
              col *= fract( q.y * 6.0 ) < 0.15 ? 0.6 : 0.35 + 0.6 * scRh( floor( q.xy * vec2( 40.0, 6.0 ) ), 6.0 );
            lamp = hid == 2.0 && nf.z > 0.5 ? 0.5 : 0.0;             // screens: a glow of their own at night
          }
        }
        dep = q.z;
        // in front, on the glass itself: blinds (offices) or curtains (homes)
        vec2 w = ( fract( uv ) - vec2( 0.43, 0.25 ) ) / vec2( 0.195, 0.555 );
        if ( office && w.y > 1.0 - 0.6 * h1 ) {
          col = vec3( 0.8, 0.8, 0.78 ) * ( fract( w.y * 14.0 ) < 0.2 ? 0.7 : 1.0 ); sh = 0.9; dep = 0.0; lamp = 0.0;
        } else if ( !office && h0 > 0.4 && min( w.x, 1.0 - w.x ) < 0.08 + 0.25 * h3 ) {
          col = mix( vec3( 0.85, 0.8, 0.7 ), fab, h2 ) * ( 0.85 + 0.15 * sin( w.x * 25.0 ) ); sh = 0.85; dep = 0.0; lamp = 0.0;
        }
        return col * sh;
      }`;
    // before the lights: the pane mask (as the app's lit windows have it) and the relief's normal
    const NORMAL = `
      vec3 scN = scNormalW;                                          // the geometric normal, or the textured wall's
      float scPane = 0.0, scSharp = 0.0;
      if ( abs( vFacadeNormal.y ) < 0.5 ) {
        vec2 scC = fract( vMapUv );
        vec2 scPx = max( fwidth( vMapUv ), vec2( 1e-5 ) );
        scSharp = 1.0 - smoothstep( ${REFL_DETAIL[0].toFixed(3)}, ${REFL_DETAIL[1].toFixed(3)}, max( scPx.x, scPx.y ) );
        vec2 scIn = clamp( ( scC - vec2( 0.43, 0.25 ) ) / scPx + 0.5, 0.0, 1.0 ) * clamp( ( vec2( 0.625, 0.805 ) - scC ) / scPx + 0.5, 0.0, 1.0 );
        scPane = scIn.x * scIn.y;
        if ( scDetail > 0.0 ) {
          vec3 scT = vec3( vFacadeNormal.z, 0.0, -vFacadeNormal.x );     // along the wall, where u grows
          float scFade = scDetail * ( 1.0 - smoothstep( ${RELIEF_FADE[0].toFixed(3)}, ${RELIEF_FADE[1].toFixed(3)}, max( scPx.x, scPx.y ) ) );
          vec2 scG = vec2( 0.0 );
          if ( scFade > 0.0 ) {
            const float e = 0.004;
            scG = vec2( scRelief( scC + vec2( e, 0.0 ) ) - scRelief( scC - vec2( e, 0.0 ) ),
                        scRelief( scC + vec2( 0.0, e ) ) - scRelief( scC - vec2( 0.0, e ) ) ) / ( 2.0 * e ) * scFade;
          }
          vec2 scWin = floor( vMapUv );
          float scWall = scWallId( vFacadePos, vFacadeNormal, vColor.rgb );
          vec2 scTilt = fract( sin( vec2( dot( scWin, vec2( 127.1, 311.7 ) ), dot( scWin, vec2( 269.5, 183.3 ) ) ) + scWall * 1.731 ) * 43758.5453 ) - 0.5;
          // a window bay is about 0.5 wide, a storey 0.22 high (uv units → world units)
          scN = normalize( scN - scT * ( scG.x / 0.5 ) - vec3( 0.0, scG.y / 0.22, 0.0 )
                           + ( scT * scTilt.x + vec3( 0.0, scTilt.y, 0.0 ) ) * ${(PANE_TILT * 2).toFixed(3)} * scPane * scDetail );
          scNormalW = scN;
          normal = normalize( ( viewMatrix * vec4( scN, 0.0 ) ).xyz );
        }
        // Livelier windows at night. First undo exactly what the app's lit-windows code just did (the
        // same pane, the same pick, the same glow), then light the windows our way: about one in ten
        // changes (on ↔ off) every NIGHT_CYCLE s, warm / soft / cool white and a few TV-blue ones
        // that flicker, and curtains drawn in from both sides in half the lit windows.
        if ( scNightWin > 0.0 && uWindows > 0.0 ) {
          vec2 scWin = floor( vMapUv );
          float scWall = dot( vFacadePos, vFacadeNormal ) + dot( vFacadeNormal.xz, vec2( 3.1, 7.7 ) ) + dot( vColor.rgb, vec3( 13.3, 29.1, 41.7 ) );
          float scPick = fract( sin( dot( scWin, vec2( 12.9898, 78.233 ) ) + scWall * 4.137 ) * 43758.5453 );
          float scAppLit = scPane * step( scPick, 0.62 * uWindows );
          vec3 scAppGlow = mix( vec3( 1.0, 0.74, 0.38 ), vec3( 1.0, 0.9, 0.7 ), fract( scPick * 7.13 ) );
          float scBright = 0.35 + 0.55 * uNight;
          totalEmissiveRadiance -= scAppGlow * scAppLit * scBright;
          diffuseColor.rgb /= 1.0 - 0.55 * scPane * uNight * ( 1.0 - scAppLit );
          // our own pick from here on: the app's hash is noisy per pixel (see scWallId)
          scPick = fract( sin( dot( scWin, vec2( 12.9898, 78.233 ) ) + scWallId( vFacadePos, vFacadeNormal, vColor.rgb ) * 4.137 ) * 43758.5453 );
          float scCycle = floor( scTime / ${NIGHT_CYCLE.toFixed(1)} + scPick * 31.0 );
          float scFlip = fract( sin( scCycle * 12.9898 + scPick * 78.233 ) * 43758.5453 );
          float scOn = step( scPick, 0.62 * uWindows );
          if ( scFlip < ${NIGHT_CHANGE.toFixed(3)} && uWindows > 0.3 ) scOn = 1.0 - scOn;
          float scLit = scPane * scOn;
          float scKind = fract( scPick * 7.13 );
          vec3 scGlow = scKind < 0.4 ? vec3( 1.0, 0.74, 0.38 ) : scKind < 0.75 ? vec3( 1.0, 0.88, 0.66 ) : scKind < 0.94 ? vec3( 0.86, 0.92, 1.0 ) : vec3( 0.42, 0.6, 1.0 );
          if ( scKind >= 0.94 ) scGlow *= 0.5 + 0.5 * scNoise( vec2( scTime * 7.0, scPick * 100.0 ) );
          if ( fract( scPick * 3.71 ) < 0.5 ) {                          // curtains
            float scX = clamp( ( scC.x - 0.43 ) / 0.195, 0.0, 1.0 );
            float scOpen = 0.2 + 0.7 * fract( scPick * 11.3 );
            float scCover = 1.0 - smoothstep( ( 1.0 - scOpen ) * 0.5 - 0.03, ( 1.0 - scOpen ) * 0.5 + 0.03, min( scX, 1.0 - scX ) );
            scGlow = mix( scGlow, scGlow * vec3( 1.0, 0.7, 0.5 ) * ( 0.45 + 0.1 * sin( scX * 70.0 ) ), scCover );
          }
          diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * 0.45, scPane * uNight * ( 1.0 - scLit ) );
          totalEmissiveRadiance += scGlow * scLit * scBright;
        }
      }`;
    // after the lights, before the mirror: the room behind the glass. Lit by day with the light that
    // reached the wall (its ambient part, a little sun), darker towards the back; at night by the
    // window's own glow (the app's or ours: the emissive on the pane), which stays emissive so the
    // reflection comes under it. Far away (small windows) the room's average colour.
    const INTERIOR = `
      if ( scInterior > 0.0 && scPane > 0.0 ) {
        vec2 scUvPx = max( fwidth( vMapUv ), vec2( 1e-5 ) );
        float scNear = 1.0 - smoothstep( ${ROOM_FADE[0].toFixed(3)}, ${ROOM_FADE[1].toFixed(3)}, max( scUvPx.x, scUvPx.y ) );
        float scDep, scLampHit;
        vec3 scAvg;
        vec3 scAlb = scRoom( vMapUv, scViewDir( vFacadePos ), normalize( vFacadeNormal ),
                             fract( dot( floor( vColor.rgb * 255.0 + 0.5 ), vec3( 0.1313, 0.2917, 0.4171 ) ) ), scDep, scLampHit, scAvg );
        scAlb = mix( scAvg, scAlb, scNear );
        float scFall = mix( 0.75, mix( 1.0, ${ROOM_BACK.toFixed(2)}, scDep ), scNear );
        vec3 scAmb = reflectedLight.indirectDiffuse / max( diffuseColor.rgb, vec3( 0.03 ) );
        vec3 scDay = ( scAmb + scSunCol * max( scSunDir.y, 0.0 ) * 0.25 * RECIPROCAL_PI ) * ${ROOM_DAY.toFixed(2)} * scFall;
        vec3 scE = totalEmissiveRadiance;
        // the lamp: the glow's colour only (the glow itself carries curtains and stripes), as bright as the app's lit window
        float scEMax = max( max( scE.r, scE.g ), scE.b );
        vec3 scLamp = scEMax > 0.02 ? scE / scEMax * ( 0.35 + 0.55 * uNight ) : vec3( 0.0 );
        vec3 scLampLit = scAlb * scLamp *${ROOM_LAMP.toFixed(2)} * mix( 1.0, 0.75, scDep ) * ( 1.0 + 1.5 * scLampHit * scNear );
        outgoingLight = mix( outgoingLight - scE, scAlb * scDay, scPane ) + mix( scE, scLampLit, scPane );
        totalEmissiveRadiance = mix( scE, scLampLit, scPane );
      }`;
    // after the lights: mirror the probe on the glass (lit windows keep their glow on top), the sun's glint
    const REFLECT = `
      if ( scPane > 0.0 ) {
        vec3 scV = scViewDir( vFacadePos );
        vec3 scR = reflect( scV, scN );
        if ( scReflOn > 0.0 ) {
          float scF = scReflF0 + ( 1.0 - scReflF0 ) * pow( 1.0 - clamp( dot( -scV, scN ), 0.0, 1.0 ), 5.0 );
          // the relief turns rays at the glass' edges along or into the wall: kept just out of it (no noise there)
          vec3 scNw = normalize( vFacadeNormal );
          vec3 scRo = normalize( scR - scNw * min( dot( scR, scNw ) - 0.05, 0.0 ) );
          vec3 scRefl = scEnvFar( scRo );
          if ( scSharp > 0.0 ) scRefl = mix( scRefl, scEnvL( scRo, scParallax( vFacadePos, scRo, scNw ) ), scSharp );
          float scK = min( scF, scReflMax ) * scPane;
          outgoingLight = mix( outgoingLight - totalEmissiveRadiance, scRefl, scK ) + totalEmissiveRadiance;
          if ( scReflShow > 0.5 ) outgoingLight = scRefl * scPane;
        }
        if ( scGlint > 0.0 ) {
          vec3 scWN = normalize( ( vec4( normal, 0.0 ) * viewMatrix ).xyz );
          outgoingLight += scGlintOf( scR, scSunSeen( reflectedLight.directDiffuse, diffuseColor.rgb, scWN ) ) * scPane;
        }
      }`;
    // every other surface, before the output: wet streets (grey surfaces facing up) and water (the
    // app's water surface is the only material with NO_SNOW), both mirroring the probe, with glints
    const W_OUT = `
      {
        vec3 scWN = normalize( ( vec4( normal, 0.0 ) * viewMatrix ).xyz );
        vec3 scP = vNightPos;
        #if defined( SC_BLOOD )
        {
          // wet blood: a glossy film that mirrors the surroundings (stronger at grazing angles), a broad
          // sun sheen plus the sharp glint, and lamp light gleaming in it at night. A slight unevenness
          // tilts the mirror so a pool doesn't look like glass.
          vec2 scQ = ( abs( scWN.y ) > 0.5 ? scP.xz : scP.xy + scP.zy ) * ${BLOOD_RIPPLE.toFixed(1)};
          float fw = length( fwidth( scQ ) ), a = 1.0 - smoothstep( 0.3, 0.9, fw );   // none where it would shimmer
          vec3 scN = normalize( scWN + 0.07 * a * vec3( scNoise( scQ ) - 0.5, 0.0, scNoise( scQ + 17.3 ) - 0.5 ) );
          vec3 scV = scViewDir( scP ), scR = reflect( scV, scN );
          float scF = ${BLOOD_MIRROR[0].toFixed(3)} + ${(BLOOD_MIRROR[1] - BLOOD_MIRROR[0]).toFixed(3)} * pow( 1.0 - clamp( dot( -scV, scN ), 0.0, 1.0 ), 5.0 );
          float seen = scSunSeen( reflectedLight.directDiffuse, diffuseColor.rgb, scWN );
          // the reflection comes on top of the red (half of it kept even at grazing angles), so it stays blood
          outgoingLight = outgoingLight * ${BLOOD_DARKEN.toFixed(2)} * ( 1.0 - 0.5 * scF ) + scEnv( scR ) * scF
                        + scGlintOf( scR, seen )
                        + scSunCol * pow( max( dot( scR, scSunDir ), 0.0 ), ${BLOOD_SHEEN[0].toFixed(1)} ) * ${BLOOD_SHEEN[1].toFixed(2)} * seen;
          if ( uNightStrength > 0.0 ) {
            vec3 lit = reflectedLight.directDiffuse / max( diffuseColor.rgb, vec3( 0.05 ) );
            outgoingLight += lit * ${BLOOD_NIGHT.toFixed(2)} * ( 0.15 + 0.85 * scF ) * min( uNightStrength * 2.0, 1.0 );
          }
        }
        #elif defined( NO_SNOW )
        if ( scWater > 0.0 && scWN.y > 0.5 ) {
          vec2 scQ = scP.xz * ${WATER_RIPPLE.toFixed(1)}, scT = vec2( scTime * 0.35, scTime * 0.27 );
          const float e = 0.15;
          float h0 = scNoise( scQ + scT ), hx = scNoise( scQ + vec2( e, 0.0 ) + scT ), hz = scNoise( scQ + vec2( 0.0, e ) + scT );
          vec3 scN = normalize( vec3( -( hx - h0 ) / e * 0.08, 1.0, -( hz - h0 ) / e * 0.08 ) );
          vec3 scV = scViewDir( scP ), scR = reflect( scV, scN );
          scR.y = abs( scR.y );
          float scF = 0.04 + 0.96 * pow( 1.0 - clamp( dot( -scV, scN ), 0.0, 1.0 ), 5.0 );
          outgoingLight = mix( outgoingLight, scEnv( scR ), scWater * mix( 0.25, 0.9, scF ) )
                        + scGlintOf( scR, scSunSeen( reflectedLight.directDiffuse, diffuseColor.rgb, scWN ) ) * scWater;
        }
        #else
        if ( scWet > 0.0 && scWN.y > 0.85 ) {
          vec3 c = diffuseColor.rgb;
          float sat = max( max( c.r, c.g ), c.b ) - min( min( c.r, c.g ), c.b );
          float lum = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
          float wet = ( 1.0 - smoothstep( 0.04, 0.1, sat ) ) * ( 1.0 - smoothstep( 0.45, 0.6, lum ) ) * min( scWet * 2.0, 1.0 );
          // wetter and drier stretches: wet asphalt only in patches, so a street seen from close by
          // isn't one long mirror
          wet *= smoothstep( 0.22, 0.5, scFbm( scP.xz * ${DAMP_SCALE.toFixed(2)} + 5.0 ) );
          if ( wet > 0.0 ) {
            float puddle = smoothstep( 0.52, 0.6, scFbm( scP.xz * ${PUDDLE_SCALE.toFixed(2)} + 11.0 ) ) * step( 0.75, scWet );
            vec3 scV = scViewDir( scP );
            // rough asphalt: grain (two sizes, faded out where it would be smaller than a pixel)
            // tilts the mirror normal, two reflections averaged; puddles stay smooth
            float fw = length( fwidth( scP.xz ) );
            vec2 g1 = scP.xz * ${GRAIN[0].toFixed(1)}, g2 = scP.xz * ${GRAIN[1].toFixed(1)};
            float a1 = 1.0 - smoothstep( 0.25, 0.8, fw * ${GRAIN[0].toFixed(1)} ), a2 = 1.0 - smoothstep( 0.25, 0.8, fw * ${GRAIN[1].toFixed(1)} );
            vec2 tilt = ( vec2( scNoise( g1 ), scNoise( g1 + 31.7 ) ) - 0.5 ) * a1 + ( vec2( scNoise( g2 ), scNoise( g2 + 17.3 ) ) - 0.5 ) * a2;
            float rough = ${GRAIN_TILT.toFixed(2)} * ( 1.0 - puddle );
            vec3 nA = normalize( vec3( tilt.x * rough, 1.0, tilt.y * rough ) );
            vec3 nB = normalize( vec3( -tilt.y * rough + rough * 0.25, 1.0, tilt.x * rough - rough * 0.25 ) );
            vec3 scR = reflect( scV, nA ), scR2 = reflect( scV, nB );
            scR.y = abs( scR.y ); scR2.y = abs( scR2.y );
            float scF = 0.04 + 0.96 * pow( 1.0 - clamp( dot( -scV, nA ), 0.0, 1.0 ), 5.0 );
            // wet asphalt: a dull sheen, darker with grain specks; a puddle: a real mirror
            float speck = 0.85 + 0.3 * scNoise( g2 * 1.7 + 3.0 ) * a2;
            float k = wet * mix( ( 0.1 + 0.4 * scF ) * speck, 0.5 + 0.4 * scF, puddle );
            float seen = scSunSeen( reflectedLight.directDiffuse, diffuseColor.rgb, scWN );
            vec3 env = 0.5 * ( scEnv( scR ) + scEnv( scR2 ) );
            outgoingLight = mix( outgoingLight * mix( 1.0, 0.6, wet * ( 1.0 - puddle ) ), env, k )
                          + scGlintOf( scR, seen ) * wet * mix( 0.35, 1.0, puddle );
            // at night: the light of lamps and windows (the app's night map, added to directDiffuse;
            // the sun is down then) gleams on the wet road – grainy on asphalt, smooth in puddles
            if ( uNightStrength > 0.0 ) {
              vec3 lit = reflectedLight.directDiffuse / max( diffuseColor.rgb, vec3( 0.05 ) );
              float gleam = mix( 0.5 + 0.9 * scNoise( g2 * 0.9 + 9.0 ) * a2, 1.3, puddle );
              outgoingLight += lit * wet * ${WET_NIGHT.toFixed(2)} * gleam * min( uNightStrength * 2.0, 1.0 );
            }
          }
        }
        #endif
      }`;
    // trees on open land (instanced polyhedra: dodecahedron crowns): the crowns sway a little (per material: scSway, set on the crowns' material)
    const W_SWAY = `
      #ifdef USE_INSTANCING
      if ( scSway > 0.0 ) {
        vec2 scBase = instanceMatrix[3].xz;
        float scPh = dot( scBase, vec2( 1.7, 2.3 ) );
        transformed.xz += vec2( 0.8, 0.6 ) * scSway * ( sin( scTime * 1.3 + scPh ) + 0.45 * sin( scTime * 2.7 + scPh * 1.9 ) );
      }
      #endif`;

    // The code goes into the app's shaders through the core's shader hook (core.onShader): the facade
    // program gets the pane mask, relief, night windows, rooms and the mirror; every other Lambert
    // material (the world) cloud shadows, bounce light, water, wet streets and swaying crowns. The
    // world's program key is the same for all its materials, so its code is too: only uniforms
    // differ (shared ones from U, scSway per material).
    function register(core) {
      core.onShader('facade', { id: 'graphics', order: 50, uniforms: U, pars: PARS, normal: NORMAL, light: W_LIGHT, out: `${INTERIOR}\n${REFLECT}` });
      core.onShader('world', { id: 'graphics', order: 50,
        uniforms: (m) => Object.assign({}, U, { scSway: (m.userData.scSwayU = m.userData.scSwayU || { value: 0 }) }),
        vpars: 'uniform float scSway, scTime;', vbegin: W_SWAY, pars: W_PARS, light: W_LIGHT, out: W_OUT });
    }
    const mats = (o) => (!o.material ? [] : Array.isArray(o.material) ? o.material : [o.material]);

    // Now and then through the scene: the crowns of the trees on open land, instanced polyhedra
    // (the app's trees and bushes), get their own sway uniform.
    const swayMats = new Set();
    let scans = 0, lastScan = -1e9;
    function scanScene(core, s) {
      s.traverse((o) => {
        if (!(o.isInstancedMesh && o.geometry && /hedronGeometry$/.test(o.geometry.type))) return;
        for (const m of mats(o)) { m.userData.scSwayU = m.userData.scSwayU || { value: 0 }; swayMats.add(m); }
      });
    }

    // the facade material (the window texture's pixels are swapped for the "Ramen" setting)
    function find(core, s) {
      if (s !== core.scene || mat) return false;
      if (core.facadeMaterial) mat = core.facadeMaterial();
      return false;
    }

    function makeCamera(r) {
      // ArrayCamera (used for VR) extends PerspectiveCamera – take its parent class (as walk mode does)
      const arrayCam = r.xr && r.xr.getCamera && r.xr.getCamera();
      const Perspective = arrayCam && Object.getPrototypeOf(arrayCam.constructor.prototype).constructor;
      if (!Perspective || !new Perspective().isPerspectiveCamera) throw new Error('PerspectiveCamera not found');
      return new Perspective(90, 1, 0.02, REFL_FAR);
    }

    // ---- every frame, before the scene is drawn: uniforms, sharper shadows ----
    let sun = null, appMapSize = 0, lastT = 0, cloudOff = [0, 0];
    const GROUND = lin(BOUNCE_GROUND);
    // The app's bloom (view.bloom.bloomPass, three's UnrealBloomPass) gets strength = constant × night
    // every frame; a getter/setter on that pass scales what it reads by the setting.
    let bloomPass = null;
    function tameBloom(v, S) {
      const bp = v && v.bloom && v.bloom.bloomPass;
      if (!bp || bp === bloomPass) return;
      bloomPass = bp;
      let raw = bp.strength;
      Object.defineProperty(bp, 'strength', {
        configurable: true,
        get: () => raw * (BLOOM[S.get('bloom')] ?? 1),
        set: (x) => { raw = x; },
      });
    }
    function update(core, s, c, S) {
      const now = performance.now(), dt = lastT ? Math.min(0.1, (now - lastT) / 1000) : 0;
      lastT = now;
      U.scTime.value = (now / 1000) % 3600;
      if (!sun || frame % 120 === 0) { sun = null; s.traverse((o) => { if (!sun && o.isDirectionalLight) sun = o; }); }
      if (frame - lastScan >= (scans < 4 ? 15 : 120)) { lastScan = frame; scans++; scanScene(core, s); }
      const v = core.view ? core.view() : null, night = Math.min(1, Math.max(0, v ? v.night || 0 : 0));
      // the sun: direction (towards it) and colour × intensity
      let sx = 0, sy = 1, sz = 0, k = 0;
      if (sun) {
        sx = sun.position.x - sun.target.position.x; sy = sun.position.y - sun.target.position.y; sz = sun.position.z - sun.target.position.z;
        const l = Math.hypot(sx, sy, sz) || 1; sx /= l; sy /= l; sz /= l;
        k = sun.intensity;
      }
      const sc = sun ? sun.color : { r: 0, g: 0, b: 0 };
      U.scSunDir.value[0] = sx; U.scSunDir.value[1] = sy; U.scSunDir.value[2] = sz;
      tameBloom(v, S);
      U.scSunCol.value[0] = sc.r * k; U.scSunCol.value[1] = sc.g * k; U.scSunCol.value[2] = sc.b * k;
      // the sky: by day the fog colour at the horizon, darker at night
      const fog = s.fog && s.fog.color ? [s.fog.color.r, s.fog.color.g, s.fog.color.b] : [0.75, 0.8, 0.9];
      for (let i = 0; i < 3; i++) {
        U.scSkyH.value[i] = fog[i] + (NH[i] - fog[i]) * night;
        U.scSkyZ.value[i] = ZEN[i] + (NZ[i] - ZEN[i]) * night;
      }
      // the settings
      U.scDetail.value = S.get('relief') ? 1 : 0;
      if (mat) setWindow(S.get('windows') === 0 ? 'even' : 'original');
      U.scGlint.value = S.get('glints') ? 1 : 0;
      U.scNightWin.value = S.get('nightWindows') ? 1 : 0;
      U.scInterior.value = S.get('interiors') || 0;
      U.scReflF0.value = U.scInterior.value ? REFL_F0_ROOMS : REFL_F0;
      const cl = S.get('clouds');
      U.scCloud.value = CLOUD_DARK[cl] || 0; U.scCloudCover.value = CLOUD_COVER[cl] ?? 1;
      cloudOff[0] -= dt * CLOUD_SPEED * CLOUD_SCALE; cloudOff[1] -= dt * CLOUD_SPEED * CLOUD_SCALE * 0.35;
      U.scCloudOff.value[0] = cloudOff[0] % 1000; U.scCloudOff.value[1] = cloudOff[1] % 1000;
      U.scBounce.value = S.get('bounce') ? BOUNCE : 0;
      const up = Math.max(0, sy);                                   // sunlight on the ground → bounced up
      for (let i = 0; i < 3; i++) U.scGround.value[i] = GROUND[i] * U.scSunCol.value[i] * up;
      const snow = !!(v && v.season && v.season.snow);
      U.scWet.value = snow ? 0 : WET[S.get('wetStreets')] || 0;     // no rain in the app's winter: snow instead
      U.scWater.value = S.get('waterMirror') ? 1 : 0;
      const sw = S.get('sway') ? SWAY_AMP : 0;
      for (const m of swayMats) m.userData.scSwayU.value = sw;
      sharpShadows(c, S.get('sharpShadows'));
    }

    // sharper shadows: a bigger map; in walk mode the sun's shadow camera fitted around the walker
    // (the app fits it to the whole view from above, every 250 ms in placeSun – we fit it after that, every frame)
    function sharpShadows(c, on) {
      const L = sun;
      if (!L || !L.shadow) return;
      if (!appMapSize) appMapSize = L.shadow.mapSize.x;
      const want = on ? SHARP_MAP : appMapSize;
      if (L.shadow.mapSize.x !== want) {
        L.shadow.mapSize.set(want, want);
        if (L.shadow.map) { L.shadow.map.dispose(); L.shadow.map = null; }
      }
      if (!on || !eyeLevel(c) || !(L.intensity > 0)) return;
      const e = c.matrixWorld.elements;
      let fx = -e[8], fz = -e[10]; const fl = Math.hypot(fx, fz) || 1; fx /= fl; fz /= fl;
      const cx = e[12] + fx * SHARP_RADIUS * 0.5, cz = e[14] + fz * SHARP_RADIUS * 0.5;
      const dx = L.position.x - L.target.position.x, dy = L.position.y - L.target.position.y, dz = L.position.z - L.target.position.z;
      L.target.position.set(cx, 0, cz);
      L.position.set(cx + dx, dy, cz + dz);
      L.target.updateMatrixWorld(); L.updateMatrixWorld();
      const cam = L.shadow.camera;
      cam.left = -SHARP_RADIUS; cam.right = SHARP_RADIUS; cam.top = SHARP_RADIUS; cam.bottom = -SHARP_RADIUS;
      cam.updateProjectionMatrix();
    }

    // ---- the probe: faces before the scene is drawn (core onDraw; never handles the draw itself) ----
    function capture(core, s, c, raw, S) {
      if (s !== core.scene || !c || !c.matrixWorld || s.overrideMaterial) return false;
      if (frame === lastFrame) return false;                       // once per frame (the app draws the scene more than once at night)
      lastFrame = frame;
      update(core, s, c, S);
      const level = S.get('reflections');
      if (!level || !mat || failed) { U.scReflOn.value = 0; return false; }
      if (!post.RT && frame % 30 === 0) {                          // borrow the render target class from the sun's shadow map ourselves
        let L = null;
        s.traverse((o) => { if (!L && o.isDirectionalLight && o.shadow && o.shadow.map) L = o; });
        if (L) post.borrow(L.shadow.map);
      }
      const r = core.renderer, RT = post.RT;
      if (!r || !RT) return false;
      const per = REFL_FACES[level] || 1;
      if (per < 1 && frame % Math.round(1 / per)) return false;
      try {
        const want = REFL_SIZES[level];
        if (!atlas || size !== want) {
          if (atlas) atlas.dispose();
          atlas = new RT(want * 3, want * 2, { type: 1016 });      // HalfFloat: the sky and lit windows stay brighter than white
          size = want; captured = 0; done = 0; slot = 0; avgFresh = true;
          U.scReflHalf.value = 0.5 / want;
          if (!avgRT) avgRT = new RT(3, 2, { type: 1016, depthBuffer: false });
        }
        if (!cam) cam = makeCamera(r);
        // where the probe is: at the eye in walk mode; from above, at street level under the middle of the view
        const e = c.matrixWorld.elements;
        let x = e[12], y = e[13], z = e[14];
        if (!eyeLevel(c)) {
          const fx = -e[8], fy = -e[9], fz = -e[10];
          if (fy < -0.05) { const t = (REFL_HEIGHT - y) / fy; x += fx * t; z += fz * t; }
          y = REFL_HEIGHT;
        }
        if (!clearCol) { const K = core.classes(); clearCol = K && new K.Color(); }
        const prev = r.getRenderTarget(), ac = r.autoClear, su = r.shadowMap.autoUpdate;
        const ca = r.getClearAlpha();
        if (clearCol) r.getClearColor(clearCol);
        r.setClearColor(0x000000, 0);                              // alpha 0 where nothing is drawn (the shader puts sky there)
        U.scReflMap.value = null; U.scReflOn.value = 0;            // never read the atlas while drawing into it
        r.shadowMap.autoUpdate = false;
        r.autoClear = true;
        try {
          for (let n = 0; n < Math.max(1, per); n++) {
            face = ORDER[slot];
            slot = (slot + 1) % ORDER.length;
            const [F, Up] = FACES[face];
            cam.position.set(x, Math.max(0.05, y), z);
            cam.up.set(Up[0], Up[1], Up[2]);
            cam.lookAt(x + F[0], cam.position.y + F[1], z + F[2]);
            cam.updateMatrixWorld();
            cam.layers.mask = c.layers.mask;
            const col = face % 3, row = Math.floor(face / 3);
            atlas.viewport.set(col * size, row * size, size, size);
            atlas.scissor.set(col * size, row * size, size, size);
            atlas.scissorTest = true;                              // the clear stays inside this face's tile
            r.setRenderTarget(atlas);
            raw(s, cam);
            done |= 1 << face;
            captured++;
          }
          if (done === 63 && avgSetup(core)) {
            AVG_U.tAtlas.value = atlas.texture;
            AVG_U.k.value = avgFresh ? 1 : REFL_SETTLE;
            r.autoClear = false;
            r.setRenderTarget(avgRT);
            raw(avgScene, cam);
            avgFresh = false;
          }
        } finally {
          r.setRenderTarget(prev);
          if (clearCol) r.setClearColor(clearCol, ca);
          r.autoClear = ac;
          r.shadowMap.autoUpdate = su;
        }
        U.scReflMap.value = atlas.texture;
        U.scReflOn.value = done === 63 ? 1 : 0;                     // once every face has been drawn
        U.scReflAvg.value = avgRT && !avgFresh ? avgRT.texture : null;
        U.scAvgOn.value = U.scReflAvg.value ? 1 : 0;
        U.scReflPos.value[0] = x; U.scReflPos.value[1] = Math.max(0.05, y); U.scReflPos.value[2] = z;
        measureBox(x, Math.max(0.05, y), z, eyeLevel(c));
      } catch (err) {
        failed = true; U.scReflOn.value = 0; U.scReflMap.value = null;
        console.warn('[graphics] reflections off:', err);
      }
      return false;
    }

    return {
      U, find, register, capture, tick: () => { frame++; },
      // for testing: state() shows whether the shaders got the code; U.scReflShow.value = 1 shows only the window reflections
      state: () => ({ ...(window.scCore && window.scCore.shaderState ? window.scCore.shaderState() : {}), borrowed: !!post.RT, captured, size, failed,
        swayMats: swayMats.size,
        shadowMap: sun && sun.shadow ? sun.shadow.mapSize.x : 0 }),
      get atlas() { return atlas; },
    };
  })();

  // ---------- explosions light up the city ----------
  // Every light burst in window.scLightBursts (rockets, alien hits, petrol pumps, the nuke) and every
  // sc:blast / sc:car-exploded without one (meteors, exploding cars) becomes a real point light: the
  // fireball lights walls, streets and people around it, and (Licht en schaduw) casts shadows.
  // Moving lights use the same set: a flying rocket or meteor puts in a burst with lightOnly: true
  // (no rays, no lens kick, sits at the object) and its own reach. The brightest (strength × reach)
  // get the lights; the first of those casts the shadows.
  // The app's three.js build has no PointLight class (tree-shaken), but its renderer still handles
  // point lights and their cube shadow maps: the classes are built here from the sun's base classes
  // (Light, LightShadow) and the PerspectiveCamera behind the renderer's VR camera.
  // A fixed pool of lights stays in the scene at intensity 0 when idle: adding, removing or hiding
  // a light (or switching castShadow) makes three.js recompile every shader. The shadow cube is only
  // drawn while its light is busy (shadow.autoUpdate off, needsUpdate once per frame, so the
  // reflection probe's extra render doesn't draw it again).
  const blastLight = (() => {
    let pool = [], scene = null, mode = -1, Classes = null, failed = false;
    const own = [];                                               // bursts made here for blasts that had none
    const busy = new Set();

    function classes(core) {
      if (Classes) return Classes;
      const r = core.renderer, s = core.scene;
      let sun = null;
      if (s) s.traverse((o) => { if (!sun && o.isDirectionalLight && o.shadow) sun = o; });
      const arrayCam = r && r.xr && r.xr.getCamera && r.xr.getCamera();
      const Perspective = arrayCam && Object.getPrototypeOf(arrayCam.constructor.prototype).constructor;
      if (!sun || !Perspective) return null;
      const Light = Object.getPrototypeOf(sun.constructor.prototype).constructor;
      const LightShadow = Object.getPrototypeOf(sun.shadow.constructor.prototype).constructor;
      class PointShadow extends LightShadow {
        constructor() { super(new Perspective(90, 1, LIGHT_NEAR, 50)); this.isPointLightShadow = true; }
      }
      class PointLight extends Light {
        constructor() {
          super(0xffffff, 0);
          this.isPointLight = true; this.type = 'PointLight';
          this.distance = 1; this.decay = 2;
          this.shadow = new PointShadow();
        }
      }
      return (Classes = { PointLight });
    }

    function build(core, S) {
      const want = S.get('blastLight');
      if (want === mode && scene === core.scene) return true;
      for (const L of pool) { L.removeFromParent(); if (L.shadow && L.shadow.map) L.shadow.map.dispose(); }
      pool = []; mode = want; scene = core.scene;
      if (!want || !scene) return true;
      const K = classes(core);
      if (!K) { mode = -1; return false; }                       // no sun yet: try again next frame
      for (let i = 0; i < LIGHT_POOL; i++) {
        const L = new K.PointLight();
        L.userData.scBurstLight = true;                          // the nuke's light boost leaves these alone
        L.castShadow = want === 2 && i === 0;                    // only the strongest burst casts shadows
        L.shadow.mapSize.set(LIGHT_SHADOW_MAP, LIGHT_SHADOW_MAP);
        L.shadow.bias = -0.002; L.shadow.normalBias = 0.01; L.shadow.radius = 2;
        // draw the shadow cube once right away: every lit shader samples it, and with no texture
        // there WebGL refuses the draw calls – the whole city (buildings, roads) disappears (1.8)
        L.shadow.autoUpdate = false; L.shadow.needsUpdate = L.castShadow;
        L.position.set(0, -100, 0);
        scene.add(L);
        pool.push(L);
      }
      return true;
    }

    // a blast without a light burst of its own (meteors, cars): a short one, like a rocket's
    function addOwn(x, y, z, size, source) {
      const set = window.scLightBursts = window.scLightBursts || new Set();
      for (const b of set) if (b && !b.lightOnly && b.strength > 0.4 && Math.hypot(b.x - x, b.z - z) < Math.max(0.5, b.radius * 2)) return;   // already lit
      const s = Math.max(0.5, Math.min(2.5, size));
      const b = { x, y: y || 0.08, z, radius: 0.12 * s, strength: 2.2, color: [1, 0.7, 0.4], source: source || 'blast', t: 0, s };
      set.add(b); own.push(b);
    }
    window.addEventListener('sc:blast', (e) => {
      const d = e && e.detail; if (!d || d.x === undefined || d.source === 'yuletide') return;
      addOwn(d.x, d.y, d.z, Math.max(d.gib || 0, d.knock || 0, 0.3) / 0.35, d.source);
    });
    window.addEventListener('sc:car-exploded', (e) => {
      const d = e && e.detail; if (d && d.x !== undefined) addOwn(d.x, 0.08, d.z, 0.8, 'car');
    });

    function frame(core, S, dt) {
      // our own bursts fade like a rocket's
      for (let i = own.length - 1; i >= 0; i--) {
        const b = own[i]; b.t += dt;
        b.strength = 2.2 * Math.exp(-b.t / 0.18) + 0.9 * Math.max(0, 1 - b.t / 1.2);
        b.radius = (0.12 + 0.25 * Math.min(1, b.t / 0.4)) * b.s;
        b.y += dt * 0.15;
        if (b.t > 1.2) { window.scLightBursts && window.scLightBursts.delete(b); own.splice(i, 1); }
      }
      if (failed) return;
      try {
        if (!core.scene || !build(core, S) || !pool.length) return;
        // the strongest bursts get a light (strength × size, so a big far fireball beats a spark)
        busy.clear();
        const list = [];
        const set = window.scLightBursts;
        if (set) for (const b of set) if (b && b.strength > 0.02 && isFinite(b.x)) list.push(b);
        const reach = (b) => b.reach || Math.max(LIGHT_REACH_MIN, b.radius * LIGHT_REACH);
        list.sort((a, b) => b.strength * reach(b) - a.strength * reach(a));
        for (let i = 0; i < pool.length; i++) {
          const L = pool[i], b = list[i];
          if (!b) {
            if (L.intensity !== 0) { L.intensity = 0; L.position.set(0, -100, 0); }
            L.shadow.autoUpdate = false; L.shadow.needsUpdate = L.castShadow && !L.shadow.map;   // until the cube exists
            continue;
          }
          const R = reach(b);
          // lifted above the burst: a rocket in a wall or on the street lights more than the ground under it
          L.position.set(b.x, b.y + (b.lightOnly ? 0 : Math.max(0.05, b.radius * LIGHT_LIFT)), b.z);
          L.distance = R;
          const c = b.color || [1, 0.75, 0.45];
          L.color.setRGB(c[0], c[1], c[2]);
          // illuminance ≈ LIGHT_STRENGTH × strength at a quarter of the reach (I / d²)
          L.intensity = LIGHT_STRENGTH * Math.min(3, b.strength) * (R * 0.25) ** 2;
          if (L.castShadow) {
            const cam = L.shadow.camera;
            const near = Math.max(LIGHT_NEAR, b.radius * 0.3);
            if (cam.near !== near) { cam.near = near; cam.updateProjectionMatrix(); }
            L.shadow.needsUpdate = true;                         // once per frame (three.js clears it after drawing)
          }
        }
      } catch (err) {
        failed = true;
        console.warn('[graphics] explosion light off:', err);
        for (const L of pool) L.removeFromParent();
        pool = [];
      }
    }
    return { frame, state: () => ({ mode, lights: pool.length, failed, active: pool.filter((L) => L.intensity > 0).length,
      shadow: !!(pool[0] && pool[0].castShadow), map: !!(pool[0] && pool[0].shadow.map), own: own.length }), get pool() { return pool; } };
  })();

  whenCore((core) => {
    const S = core.settings;
    S.define({ id: 'winter', label: 'Winter (sneeuw en kerst)', options: ['Volgens datum', 'Aan', 'Uit'], value: 0, reload: true,
      help: 'Volgens datum: november t/m februari sneeuw, kerst tot 6 januari.' });
    S.define({ id: 'daynight', label: 'Dag en nacht', options: ['Echte tijd', 'Altijd dag', 'Altijd nacht'], value: 0, reload: true,
      help: 'Echte tijd: de zon staat zoals hij nu echt staat.' });
    S.define({ id: 'shadows', label: 'Schaduwen', type: 'toggle', value: true });
    S.define({ id: 'sharpShadows', label: 'Scherpe schaduwen', type: 'toggle', value: false,
      help: 'Een fijnere schaduwkaart, en als je rondloopt een die alleen om je heen ligt: scherpe schaduwen van dichtbij. Iets zwaarder.' });
    S.define({ id: 'reflections', label: 'Reflecties', options: ['Uit', 'Laag', 'Hoog', 'Ultra'], value: 1,
      help: 'De stad spiegelt in ramen, natte straten en water (een reflectiekaart rond de camera, elke frame een stukje bijgewerkt). Hoger is scherper en volgt sneller, maar zwaarder; Ultra is het zwaarst.' });
    S.define({ id: 'windows', label: 'Ramen', options: ['Symmetrisch', 'Zoals de app'], value: 0,
      help: 'Symmetrisch: een even breed kozijn rondom, zonder de grijze streep links.' });
    S.define({ id: 'relief', label: 'Reliëf in gevels', type: 'toggle', value: true,
      help: 'Kozijnen, vensterbanken en ramen die iets terug liggen vangen het licht (van dichtbij te zien, bijvoorbeeld als je rondloopt).' });
    S.define({ id: 'interiors', label: 'Kamers achter ramen', options: ['Uit', 'Kamers', 'Kamers en meubels'], value: 2,
      help: 'Door de ramen zie je kamers met diepte: muren, vloer, plafond en lampen, en met meubels ook banken, bedden, bureaus en kasten. Woningen en kantoren. \'s Nachts verlicht als het raam aan is. Van ver weg alleen hun kleur.' });
    S.define({ id: 'glints', label: 'Zon in het glas', type: 'toggle', value: true,
      help: 'Een felle schittering waar de zon spiegelt in ramen, water en natte straten: ramen flitsen als je de camera beweegt.' });
    S.define({ id: 'tiltShift', label: 'Miniatuur (tilt-shift)', options: ['Uit', 'Licht', 'Sterk'], value: 0,
      help: 'Van bovenaf wordt de boven- en onderkant van het beeld wazig, zodat de stad op een schaalmodel lijkt. Kost een extra beeldbewerking.' });
    S.define({ id: 'nightWindows', label: "Levendige ramen 's nachts", type: 'toggle', value: true,
      help: 'Lampen gaan aan en uit in de loop van de avond, verschillende kleuren licht, gordijnen en hier en daar een flikkerende tv.' });
    S.define({ id: 'bounce', label: 'Licht van de grond', type: 'toggle', value: true,
      help: 'Zonlicht dat van gras en straat terugkaatst kleurt de onderkant van muren een beetje mee.' });
    S.define({ id: 'clouds', label: 'Wolkenschaduwen', options: ['Uit', 'Licht', 'Bewolkt'], value: 1,
      help: 'Zachte schaduwen van wolken drijven langzaam over de stad.' });
    S.define({ id: 'sway', label: 'Bomen in de wind', type: 'toggle', value: true,
      help: 'De bomen op open terrein wiegen een beetje (de bomen op kavels staan stil).' });
    S.define({ id: 'wetStreets', label: 'Natte straten', options: ['Uit', 'Nat', 'Plassen'], value: 0,
      help: 'Straten en stoepen glimmen alsof het net geregend heeft en spiegelen de stad; met plassen. Niet in de winter (dan ligt er sneeuw).' });
    S.define({ id: 'waterMirror', label: 'Spiegelend water', type: 'toggle', value: true,
      help: 'Water spiegelt de lucht en de stad, met kleine golfjes.' });
    S.define({ id: 'bloom', label: "Gloed 's avonds", options: ['Normaal', 'Minder', 'Weinig', 'Uit'], value: 1,
      help: 'Hoe ver lampen, koplampen en verlichte ramen in het donker uitstralen (de gloed van de app).' });
    S.define({ id: 'ao', label: 'Ambient occlusion', type: 'toggle', value: false,
      help: 'Donkere hoeken waar muren, daken en grond samenkomen. Zwaarder voor de computer; alleen overdag.' });
    S.define({ id: 'outlines', label: 'Omlijning', type: 'toggle', value: false,
      help: 'Donkere lijnen langs randen en hoeken, als een tekening of een maquette.' });
    S.define({ id: 'shafts', label: 'Lichtstralen', options: ['Uit', 'Alleen explosies', 'Zon en explosies'], value: 1,
      help: 'Stralen van licht uit de atoombom. Zon: zonnestralen door de nevel tussen de gebouwen (overdag, met schaduwen aan; zwaarder voor de computer).' });
    S.define({ id: 'blastLight', label: 'Licht van explosies', options: ['Uit', 'Licht', 'Licht en schaduw'], value: 2, tab: 'Graphics', group: 'Licht',
      help: 'Raketten, meteorieten, ontploffende auto\'s en pompen en de atoombom verlichten de straten en gevels om zich heen, het mooist \'s nachts. Met schaduw werpen gebouwen, mensen en auto\'s schaduwen van de vuurbal (iets zwaarder, alleen tijdens een explosie).' });
    S.define({ id: 'lens', label: 'Lenseffect', options: ['Uit', 'Alleen bij explosies', 'Altijd'], value: 1,
      help: 'Kleurranden en een licht bolle lens, als door een camera. Bij explosies even veel sterker.' });
    S.define({ id: 'pixel', label: 'Pixelgrootte', options: ['Normaal', '2×', '3×', '4×'], value: 0,
      help: 'Grotere pixels: blokkerig als een oude game, en lichter voor de computer.' });

    applyClock(S);
    haze.define(S);
    core.onRenderer((r) => setupRenderer(core, r, S));
    reflect.register(core);
    core.onRender((s) => reflect.find(core, s));
    core.onFrame(() => reflect.tick());
    core.onFrame((dt) => blastLight.frame(core, S, dt || 0));
    core.onDraw((s, c, draw) => reflect.capture(core, s, c, draw, S));      // uniforms, shadows, probe – before the post chain (it ends the draw)
    core.onDraw((s, c, draw) => post.draw(core, s, c, draw, S));
    // for testing: scGraphics.post.U.show.value = 1 AO buffer, 2 normals, 3 outlines, 4 shafts;
    // scGraphics.reflect.state(), scGraphics.reflect.U.scReflShow.value = 1 shows only the reflections
    // scGraphics.blastLight.state(): the explosion lights (pool, how many are lit, shadow map made)
    window.scGraphics = { post, ao: post, haze, reflect, blastLight, settings: S };
  });
})();
