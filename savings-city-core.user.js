// ==UserScript==
// @name         Savings City – core
// @namespace    savings-city-tweaks
// @version      1.19
// @description  Shared base for the Savings City scripts: the app's scene and renderer, three.js classes, city data, traffic, sound, one frame loop, dust and the damage bus, the settings popup and the disasters menu. Install it first; other scripts build on it.
// @match        https://your-savings-city-host.example/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

/*
 * One place for what every script used to set up for itself. Other scripts use window.scCore
 * when they need it. A script that has to register something at page start (a render hook, the
 * geometry trap) and may load before the core puts a function on window.scCoreWaiting:
 *   const whenCore = (fn) => (window.scCore ? fn(window.scCore) : (window.scCoreWaiting = window.scCoreWaiting || []).push(fn));
 * the core runs those as soon as it's there. So the order the scripts load in doesn't matter, as
 * long as all run at document-start.
 *
 * - renderer / scene / camera: three.js announces every renderer and scene on
 *   window.__THREE_DEVTOOLS__ (if that exists – it's created here at page start). The renderer's
 *   render() is wrapped once: the scene and camera of the app's own (orthographic) render are kept.
 *   onRender(fn(scene, camera, render) → true when handled): every render call goes past these
 *   first; one that returns true has drawn the frame itself with `render` (walk mode: its own camera).
 *   onDraw(fn(scene, camera, draw) → true when handled): the last step of every render call, also
 *   the ones the onRender hooks make (graphics: ambient occlusion draws the frame there; `draw` is
 *   three.js' own render). onRenderer(fn(renderer)): called as soon as the renderer exists, before
 *   the app sets it up (graphics wraps setPixelRatio there).
 * - overlay: the app adds all its layers in one call, scene.add(greenery, …, overlayGroup); the last
 *   one holds the selection and hover highlights.
 * - onGeometryProto(fn(proto)): BufferGeometry's prototype, revealed by a one-time setter on the
 *   "isBufferGeometry" flag three.js sets in its constructor (car tyres and walk mode patch
 *   translate/rotateY there). Registered after it was found: called right away.
 * - app(): the app's own helpers (a Promise), found by the shape of their code – see findHelpers.
 * - classes(): three.js constructors borrowed from objects in the scene (there is no global THREE).
 * - onShader('facade' | 'world', part): GLSL for the app's facade program and for every other
 *   Lambert material, put in named slots in a fixed order (see "shared shader hooks" below);
 *   shaderState() says what got it, facadeMaterial() is the app's facade material.
 * - city / onCity(fn): the /api/city data the app reads (every Response.json() is watched).
 * - traffic(): the app's list of traffic cars, revealed by its traffic.cars.forEach(...) call.
 *   No car drives faster than MAX_KMH (fleeing, on a call, on the highway): each car's speed is
 *   capped where the app sets it. maxSpeed() gives that limit in tiles per second for other scripts.
 * - sound: out(ctx) gives a gain node that follows the app's sound button (mute + volume);
 *   audio() one shared AudioContext (made at the first click or key press; onAudio(fn(ctx)) runs
 *   then), noise(key, seconds, shape) a white-noise buffer kept per key.
 * - compile(root, camera, lightsScene): compiles what's in root for the screen and for render targets.
 * - warm(fn(K) → objects | null): what a script will draw later, compiled a few seconds after
 *   load so the first bang doesn't wait for the GPU driver (null: not ready, asked again later).
 * - onFrame(fn): one requestAnimationFrame loop for everyone; fn(dt, now), dt in seconds (at most
 *   0.1). Errors are caught per callback (and reported once).
 * - smoke(kind, x, y, z, opts): smoke and dust ('dust', 'blacksmoke', 'smoke') as solid low-poly
 *   puffs, one InstancedMesh per kind (see "smoke and dust" below); walk mode's smoke goes here too.
 *   puff(x, y, z, opts): the older dust puff (vx, vy, vz, size, life, delay, color), now one of those.
 * - bits(x, y, z, opts): small flying pieces (chips, debris, sparks, leaves, blood mist), one
 *   InstancedMesh of cubes for lit pieces and one for glowing ones (see "bits" below); bitsStats().
 * - settings: sliders other scripts add (define({ id, label, min, max, step, value, format?, help? }),
 *   get(id), set(id, v), onChange(id, fn)); kept in localStorage. type: 'toggle' (value true/false)
 *   is an on/off switch, options: ['a', 'b', …] a row of buttons (value = index); reload: true
 *   means it only applies after reloading the page (the popup offers that). A button in the menu opens a
 *   popup with all of them. The core's own: 'detail' (1 = normal … 5 = most detailed), read through
 *   detail() → { level, factor: 2^(level − 1) } – scripts multiply their piece budgets by it.
 *   'blood' (1 … 5), read through blood() → 1, 2, 4, 8 or 16: how much blood spatters.
 *   type: 'color' is a colour picker (value '#rrggbb'). when: () → bool shows the setting only
 *   while that's true (checked again after every change in the popup; a section with nothing to
 *   show is hidden too).
 *   The popup has tabs (Graphics, Overig), each with two columns of sections; SETTINGS_TABS below
 *   puts every known setting in its place (a setting that isn't listed goes under its own `group`,
 *   or "Overig", on the tab named by its `tab`, or the last tab).
 *   'hideAppUi': the app's own panels on the left (totals, project list) and at the bottom (new
 *   project, roads, water) are gone, clicking a building opens no details (view.callbacks.onSelect
 *   is wrapped) and the keys 1–9 (the bottom bar's tools) do nothing outside walk mode.
 *   'stadstour' (on by default; off after a reload): the app's Stadstour (its tour button at the top
 *   right, the T key, "Vanzelf starten" and the /stadstour address) is gone – see "the Stadstour" below.
 * - menu: one "Rampen" button in the app's menu for the disasters (monster, meteors, nuke):
 *   menu.add({ id, label: string | () → string, icon: '<svg …>', active: () → bool, order, onClick }),
 *   menu.update() after a script's state changed (labels, the red "something's going on" colour).
 * - damage(event) / onDamage(fn): the damage bus. Weapons and disasters describe what happens;
 *   whatever can break registers a handler and decides for itself:
 *     { kind: 'blast' | 'impact' | 'push' | 'crush', x, y, z, radius, power, dir: {x,y,z}, n: {x,y,z},
 *       source: 'rocket' | … }
 *   damage() returns the handlers' results ([] when nothing registered). Also sent as the window
 *   event 'sc:damage' (detail = the event).
 * - craters: holes dug into the ground (add, heightAt, …); traffic that drives in falls in – see
 *   "craters" below.
 * - lights out: lightsOut(ids) switches off a destroyed building's night glow, Christmas bulbs and
 *   wall glows; lampsOut(x, z, r, { fell }) the street lamps within r (blasts do this by
 *   themselves); darkFacade(material) is the facade without lit windows (for rubble); view() is
 *   the app's city view (found through React). See "lights out" below.
 */
(function () {
  'use strict';
  if (window.scCore) return;                                       // installed twice: the first one wins

  // ---------- renderer, scene, camera ----------
  let renderer = null, scene = null, camera = null, overlay = null, appLayers = null;
  const renderFns = [], drawFns = [], rendererFns = [];
  const hook = window.__THREE_DEVTOOLS__ || (window.__THREE_DEVTOOLS__ = new EventTarget());
  hook.addEventListener('observe', (e) => {
    const o = e.detail;
    if (o && o.isScene && !o.__scCoreAdd) {
      // the app adds its layers in one call; the last one (selection + hover) is the overlay
      o.__scCoreAdd = true;
      const add = o.add;
      o.add = function () { if (arguments.length >= 6 && !overlay) { overlay = arguments[arguments.length - 1]; appLayers = Array.from(arguments); } return add.apply(this, arguments); };
    }
    if (!o || !o.isWebGLRenderer || o.__scCore) return;
    const r = o;
    r.__scCore = true;
    renderer = renderer || r;
    const orig = r.render;
    const raw = (s, c) => orig.call(r, s, c);
    const render = (s, c) => {
      for (const fn of drawFns) {
        let done = false;
        try { done = fn(s, c, raw); } catch (e) { console.warn('[core] draw', e); }
        if (done) return;
      }
      return orig.call(r, s, c);
    };
    if (renderer === r) for (const fn of rendererFns) { try { fn(r); } catch (e) { console.warn('[core] renderer', e); } }
    r.render = function (s, c) {
      // the app's camera: the view's own once it's found, orthographic or (camera script) perspective
      // (the app also draws the scene with other orthographic cameras, e.g. the night map's top-down
      // pass of what blocks the lamps' light)
      const vc = view && view.camera;
      if (s && s.isScene && c && (vc ? c === vc : c.isOrthographicCamera) && (!scene || s === scene)) { scene = s; camera = c; }
      if (s && s === scene) { try { shaderFind(s); } catch (e) { console.warn('[core] shaders', e); } }
      for (const fn of renderFns) {
        let done = false;
        try { done = fn(s, c, render); } catch (e) { console.warn('[core] render', e); }
        if (done) return;
      }
      return render(s, c);
    };
  });

  // ---------- BufferGeometry's prototype (one-time trap) ----------
  let geoProto = null;
  const geoFns = [];
  (function trapGeometry() {
    const KEY = 'isBufferGeometry';
    const prev = Object.getOwnPropertyDescriptor(Object.prototype, KEY);
    if (prev && !prev.set) return;
    Object.defineProperty(Object.prototype, KEY, {
      configurable: true,
      set(v) {
        if (prev) prev.set.call(this, v); else delete Object.prototype[KEY];   // (an older script's trap: chained)
        delete Object.prototype[KEY];
        if (!Object.prototype.hasOwnProperty.call(this, KEY)) Object.defineProperty(this, KEY, { value: v, writable: true, enumerable: true, configurable: true });
        let p = Object.getPrototypeOf(this);
        while (p && !Object.prototype.hasOwnProperty.call(p, 'translate')) p = Object.getPrototypeOf(p);
        if (!p) { console.warn('[core] BufferGeometry.translate not found'); return; }
        geoProto = p;
        for (const fn of geoFns) { try { fn(p); } catch (e) { console.warn('[core] geometry', e); } }
      },
    });
  })();
  function onGeometryProto(fn) { if (typeof fn !== 'function') return; geoFns.push(fn); if (geoProto) try { fn(geoProto); } catch (e) { console.warn('[core] geometry', e); } }

  // ---------- three.js classes, borrowed from the scene ----------
  let K = null;
  function classes() {
    if (K) return K;
    if (!scene) return null;
    let mesh = null, inst = null, lambert = null, basic = null, color = null;
    scene.traverse((o) => {
      if (!mesh && o.isMesh && !o.isInstancedMesh && !o.isSkinnedMesh && o.geometry && o.geometry.attributes.position) mesh = o;
      if (!inst && o.isInstancedMesh) inst = o;
      const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of ms) {
        if (!lambert && m.isMeshLambertMaterial) lambert = m;
        if (!basic && m.isMeshBasicMaterial) basic = m;
        if (!color && m.color && m.color.isColor) color = m.color;
      }
    });
    if (!mesh || !lambert || !color) return null;
    const base = (proto, name) => { while (proto && !Object.prototype.hasOwnProperty.call(proto, name)) proto = Object.getPrototypeOf(proto); return proto && proto.constructor; };
    K = {
      Mesh: mesh.constructor, Instanced: inst && inst.constructor, Geometry: base(Object.getPrototypeOf(mesh.geometry), 'translate'),
      Object3D: base(Object.getPrototypeOf(scene), 'add'), Attr: mesh.geometry.attributes.position.constructor,
      Lambert: lambert.constructor, Basic: basic ? basic.constructor : unlitClass(lambert.constructor), Color: color.constructor,
      M4: mesh.matrix.constructor, V3: mesh.position.constructor, Q: mesh.quaternion.constructor, Euler: scene.rotation.constructor,
    };
    return K;
  }
  // The scene only has a MeshBasicMaterial to borrow in some light (winter, night); on a summer day
  // it has none, and every script that needs an unlit colour (the black hole, the skinner, …)
  // silently didn't start. So Basic is then a Lambert material whose shader skips the lighting:
  // same parameters (color, vertexColors, transparent, opacity, blending, side, depthWrite).
  function unlitClass(Lambert) {
    return class UnlitMaterial extends Lambert {
      constructor(params) {
        super(params);
        this.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace(/vec3 outgoingLight = [^;]*;/, 'vec3 outgoingLight = diffuseColor.rgb;'); };
        this.customProgramCacheKey = () => 'sc-core-unlit';
      }
    };
  }

  // ---------- city data ----------
  let city = null, cityVersion = 0;
  const cityFns = [];
  const origJson = Response.prototype.json;
  Response.prototype.json = async function () {
    const d = await origJson.apply(this, arguments);
    try {
      if (d && Array.isArray(d.projects) && Array.isArray(d.roads)) {
        city = d; cityVersion++;
        for (const fn of cityFns) { try { fn(d); } catch (e) { console.warn('[core] city', e); } }
      }
    } catch {}
    return d;
  };

  // ---------- traffic ----------
  const MAX_KMH = 80;              // no vehicle drives faster (1 tile ≈ 20 m, so 1 tile/s ≈ 72 km/h)
  const MAX_SPEED = MAX_KMH / 72;
  // the cap: the app writes car.speed every frame (speed += …, then s += speed × dt), so a setter
  // that clamps it keeps every car under the limit, whatever its cruise speed or boost
  function capSpeed(car) {
    if (!car || typeof car !== 'object' || car.scCapped) return;
    const d = Object.getOwnPropertyDescriptor(car, 'speed');
    if (d && !d.configurable) return;
    let v = Math.min(MAX_SPEED, Number(car.speed) || 0);
    try {
      Object.defineProperty(car, 'speed', { get: () => v, set: (x) => { v = x > MAX_SPEED ? MAX_SPEED : x; }, enumerable: true, configurable: true });
      Object.defineProperty(car, 'scCapped', { value: true });
    } catch { /* fine: left as is */ }
  }
  let trafficCars = null;
  const origForEach = Array.prototype.forEach;
  Array.prototype.forEach = function () {
    if (this !== trafficCars && this.length) {
      const c = this[0];
      if (c && typeof c === 'object' && typeof c.base === 'number' && typeof c.heading === 'number' && 'from' in c && 'to' in c) trafficCars = this;
    }
    if (this === trafficCars) for (let i = 0; i < this.length; i++) if (this[i] && !this[i].scCapped) capSpeed(this[i]);
    return origForEach.apply(this, arguments);
  };

  // ---------- sound: follows the app's own sound button (mute + volume, kept in localStorage) ----------
  const appSoundLevel = () => {
    try {
      if (localStorage.getItem('citysaver:muted') === '1') return 0;
      const v = parseFloat(localStorage.getItem('citysaver:volume'));
      return Math.min(2.8, ((Number.isFinite(v) ? v : 0.6) / 0.6) ** 2);   // the app's level: volume², 0.6 = normal
    } catch { return 1; }
  };
  const outs = new Map();          // AudioContext → its gain node
  function out(ctx) {
    let g = outs.get(ctx);
    if (!g) {
      g = ctx.createGain(); g.gain.value = appSoundLevel(); g.connect(ctx.destination);
      outs.set(ctx, g);
      if (!out.timer) out.timer = setInterval(() => { for (const [c, n] of outs) n.gain.setTargetAtTime(appSoundLevel(), c.currentTime, 0.05); }, 500);
    }
    return g;
  }
  // The shared AudioContext is made on the first click or key press (a browser only lets sound
  // start after one; walk mode starts with a click), so the first bang doesn't pay for it. Then the
  // onAudio(fn(ctx)) callbacks run: scripts build their noise buffers there.
  let audioCtx = null;
  const audioFns = [];
  function audio() {
    if (!audioCtx) {
      audioCtx = new AudioContext();
      for (const fn of audioFns) { try { fn(audioCtx); } catch (e) { console.warn('[core] audio', e); } }
    }
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  }
  function onAudio(fn) { if (typeof fn !== 'function') return; audioFns.push(fn); if (audioCtx) try { fn(audioCtx); } catch (e) { console.warn('[core] audio', e); } }
  for (const ev of ['pointerdown', 'keydown', 'touchstart']) {
    window.addEventListener(ev, function first() {
      for (const e of ['pointerdown', 'keydown', 'touchstart']) window.removeEventListener(e, first, true);
      try { audio(); } catch (e) { /* no sound */ }
    }, true);
  }
  // noise(key, seconds, shape): white noise of that length, times shape(x) (x 0…1 along it) – or
  // shape = { fill(samples) } for other noise – made
  // once per key and kept (building one costs a few ms each bang)
  const noiseBufs = new Map();
  function noise(key, seconds, shape) {
    const a = audio();
    let b = noiseBufs.get(key);
    if (b && b.sampleRate === a.sampleRate) return b;
    b = a.createBuffer(1, Math.max(1, Math.floor(a.sampleRate * seconds)), a.sampleRate);
    const ch = b.getChannelData(0), n = ch.length;
    if (shape && shape.fill) shape.fill(ch);                   // { fill(samples) }: made by the caller (brown noise, …)
    else for (let i = 0; i < n; i++) ch[i] = (Math.random() * 2 - 1) * (shape ? shape(i / n) : 1);
    noiseBufs.set(key, b);
    return b;
  }

  // ---------- shader warm-up ----------
  // three.js compiles a shader the first time something is drawn with it: the first rocket, car
  // fire or blood froze the game while the GPU driver compiled. warm(fn(K) → objects) registers
  // what a script will draw later (its pools, models, with their real materials); a few seconds
  // after the city is there, stand-ins of those (same geometry and material, shrunk to nothing, in
  // one group at the camera) are compiled for the screen and for render targets (graphics' post
  // chain and probe), then drawn for WARM_FRAMES frames with a light-only burst, so the sun's and
  // the explosion light's shadow passes compile theirs too. Warmers registered later run later.
  const WARM_DELAY = 3000;         // ms after the scene's classes are there
  const WARM_FRAMES = 20;
  const WARM_RETRY = 2000;         // ms between runs (a warmer that isn't ready yet: 30 tries)
  const warmFns = [];
  const warmStats = { runs: 0, objects: 0, programs: 0, ms: 0, failed: 0 };
  let warmBusy = false, warmReadyAt = 0, warmTried = 0;
  function warm(fn) { if (typeof fn === 'function') warmFns.push({ fn, tries: 0 }); }
  function warmStandIns(objs, group) {
    const n0 = group.children.length;
    for (const root of objs) {
      if (!root || !root.isObject3D) continue;
      root.traverse((o) => {
        if (!(o.isMesh || o.isPoints || o.isLine || o.isSprite) || o.isSkinnedMesh || !o.material || !o.geometry || !o.geometry.attributes.position) return;
        const p = o.isInstancedMesh ? new o.constructor(o.geometry, o.material, 1) : new o.constructor(o.geometry, o.material);
        if (o.isInstancedMesh && o.instanceColor) p.setColorAt(0, new K.Color('#ffffff'));
        p.castShadow = o.castShadow; p.receiveShadow = o.receiveShadow;
        p.customDepthMaterial = o.customDepthMaterial; p.customDistanceMaterial = o.customDistanceMaterial;
        if (o.onBeforeShadow) p.onBeforeShadow = o.onBeforeShadow;   // (buildings' chunks set their shadow material there)
        p.userData.scWarmOf = o;
        p.frustumCulled = false; p.name = 'sc-warm';
        group.add(p);
      });
    }
    return group.children.length - n0;
  }
  // compile(objects, camera, lightsScene): every shader of what's in there, for the screen and for
  // render targets (graphics' post chain draws the scene into one), at once (a gun scene, …)
  function compileFor(root, cam, lightsScene, rtOnly) {
    const r = renderer; if (!r || !root || !cam) return;
    const stub = { isXRRenderTarget: false, texture: {} }, getRT = r.getRenderTarget;
    try {
      r.getRenderTarget = () => stub;                          // as if for a render target (linear, no tone mapping)
      r.compile(root, cam, lightsScene || root);
    } finally { r.getRenderTarget = getRT; }
    if (!rtOnly) r.compile(root, cam, lightsScene || root);
  }
  function warmStep() {
    if (warmBusy || !renderer || !scene || !camera || !city || !classes()) return;
    const now = performance.now();
    if (!warmReadyAt) warmReadyAt = now;
    if (now - warmReadyAt < WARM_DELAY || now - warmTried < WARM_RETRY || !warmFns.some((w) => !w.done)) return;
    warmTried = now;
    const r = renderer, t0 = now, before = r.info.programs ? r.info.programs.length : 0;
    const group = new K.Object3D(); group.name = 'sc-warm'; group.userData.scWarm = true;
    for (const w of warmFns) {
      if (w.done) continue;
      let objs = null;
      try { objs = w.fn(K); } catch (e) { console.warn('[core] warm', e); }
      if (objs || ++w.tries > 30) w.done = true;             // null: not ready yet, asked again WARM_RETRY later
      if (objs) warmStandIns([].concat(objs), group);
    }
    // and the meshes the warmers (or anyone) put in the scene that were never drawn yet: pools that
    // are still empty, hidden models. Not the app's own shader materials: one samples a target the
    // app draws into, and drawn there it's a feedback loop (WebGL refuses it)
    const fresh = [];
    scene.traverse((o) => {
      if (!o.isMesh || !o.material || group === o.parent) return;
      for (const m of [].concat(o.material)) {
        if (m.isShaderMaterial) return;
        const pr = r.properties.get(m); if (!pr || !pr.programs || !pr.programs.size) { fresh.push(o); return; }
      }
    });
    if (fresh.length) warmStandIns(fresh, group);
    if (!group.children.length) return;
    warmBusy = true;
    camera.updateMatrixWorld();
    camera.getWorldPosition(group.position);
    group.scale.setScalar(1e-5);
    scene.add(group);
    // (the whole scene for render targets: graphics' post chain, off until the first explosion's
    // rays, then draws the city into one – what's compiled already costs a lookup)
    try { compileFor(scene, camera, scene, true); } catch (e) { warmStats.failed++; console.warn('[core] warm', e); }
    const burst = { x: group.position.x, y: group.position.y + 30, z: group.position.z, radius: 0.05, reach: 80, strength: 0.021, lightOnly: true, source: 'warm' };   // high up, faint, reaching the whole city: every caster's shadow shader
    const lights = window.scLightBursts = window.scLightBursts || new Set();
    const done = () => {
      lights.delete(burst);
      group.removeFromParent();
      for (const p of group.children) p.userData.scWarmOf = null;
      warmStats.runs++; warmStats.objects += group.children.length;
      warmStats.programs += (r.info.programs ? r.info.programs.length : 0) - before;
      warmStats.ms += Math.round(performance.now() - t0);
      warmBusy = false;
      console.info(`[core] warm: ${group.children.length} objects, ${(r.info.programs ? r.info.programs.length : 0) - before} new shaders`);
    };
    const hold = () => {
      lights.add(burst);
      let n = 0;
      const fn = () => {
        for (const p of group.children) { const o = p.userData.scWarmOf; p.customDepthMaterial = o.customDepthMaterial; p.customDistanceMaterial = o.customDistanceMaterial; }
        if (++n >= WARM_FRAMES) { frameFns.delete(fn); done(); }
      };
      frameFns.add(fn);
    };
    const parallel = r.compileAsync && r.extensions && r.extensions.has && r.extensions.has('KHR_parallel_shader_compile');
    Promise.resolve(parallel ? r.compileAsync(scene, camera, scene) : r.compile(scene, camera, scene))
      .catch((e) => { warmStats.failed++; console.warn('[core] warm', e); }).then(hold);
  }
  // ---------- one frame loop ----------
  const frameFns = new Set(), warned = new Set();
  let last = 0;
  function frame(t) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, last ? (t - last) / 1000 : 0); last = t;
    for (const fn of frameFns) {
      try { fn(dt, t); } catch (e) { if (!warned.has(fn)) { warned.add(fn); console.warn('[core] frame', e); } }
    }
  }
  requestAnimationFrame(frame);
  function onFrame(fn) { frameFns.add(fn); return () => frameFns.delete(fn); }

  frameFns.add(warmStep);
  // core's own: smoke and dust, bits (sparks, debris, leaves)
  warm(() => {
    const out = [];
    for (const k of Object.keys(SMOKE_KINDS)) { const sk = smokeKind(k); if (!sk) return null; out.push(sk.mesh); }
    for (const k of Object.keys(BITS_CAP)) { const bk = bitKind(k); if (!bk) return null; out.push(bk.mesh); }
    return out;
  });


  // ---------- smoke and dust: solid puffs, one InstancedMesh per kind ----------
  // Every puff is one instance of a low-poly ball (icosahedron): position, size, rotation and
  // colour per instance, so all smoke of a kind is one draw call. Solid (no transparency: no
  // sorting, no overdraw): instead of fading, a puff shrinks away at the end of its life and as
  // it climbs towards SMOKE_TOP – nothing is left above that height. Fixed capacity per kind,
  // kept in flat typed arrays (no objects per puff, no garbage); when a kind is full the oldest
  // puff is reused.
  const SMOKE_TOP = 1.5;           // tiles (≈ 30 m): puffs are gone by this height…
  const SMOKE_BAND = 0.7;          // …and start shrinking this far below it
  const SMOKE_WIND = [0.09, 0.035];// tiles per second, a bit stronger higher up
  const SMOKE_TINT = 0.55;         // how far a puff's colour goes towards its kind's "thin" colour as it ages
  const APP_EXHAUST = true;        // the app's own exhaust puffs (a barrel roll) drawn as solid puffs too
  const SMOKE_KINDS = {
    // colours: one is picked per puff (unless the caller gives one); fade: what thin smoke looks like
    // scale: solid puffs look heavier than see-through ones of the same size
    dust: { cap: 1600, scale: 0.8, colors: ['#bfb39f', '#cdc2b0', '#b3a895', '#d6ccba', '#a99f90'], fade: '#e6e0d6' },
    blacksmoke: { cap: 1600, scale: 0.85, colors: ['#1d1d20', '#26262a', '#303034', '#3a3a3e'], fade: '#77777c' },
    smoke: { cap: 500, scale: 1, colors: ['#3b3b3e', '#55565a', '#6e6f74'], fade: '#a4a5aa' },
    exhaust: { cap: 600, scale: 1, colors: ['#eef1f6'], fade: '#ffffff' },
  };
  // per puff, at offset i × ST: position, velocity, age, life, size, grow, rise, drag, flat, thin, wind, colour (3), top, hold
  const ST = 20, X = 0, Y = 1, Z = 2, VX = 3, VY = 4, VZ = 5, AGE = 6, LIFE = 7, SIZE = 8, GROW = 9, RISE = 10, DRAG = 11, FLAT = 12, THIN = 13, WINDF = 14, CR = 15, TOP = 18, HOLD = 19;
  const smokeKinds = new Map();    // kind → { mesh, d (Float32Array cap × ST), R (cap × 9), cap, next, used, live, fade }
  let smokeGeo = null, smokeMat = null;
  const linear = new Map();        // '#rrggbb' → [r, g, b] (linear, like three.js colours)
  function lin(hex) {
    let c = linear.get(hex);
    if (!c) { const k = new K.Color(hex); c = [k.r, k.g, k.b]; linear.set(hex, c); }
    return c;
  }
  function icosahedron() {
    // radius 0.5 (a puff of `size` is that wide), flat shaded
    const t = (1 + Math.sqrt(5)) / 2, V = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]]
      .map((v) => { const l = Math.hypot(...v) * 2; return v.map((c) => c / l); });
    const F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
    const P = [], N = [];
    for (const [a, b, c] of F) {
      const A = V[a], B = V[b], C = V[c], n = [A[0] + B[0] + C[0], A[1] + B[1] + C[1], A[2] + B[2] + C[2]], l = Math.hypot(...n);
      for (const v of [A, B, C]) { P.push(...v); N.push(n[0] / l, n[1] / l, n[2] / l); }
    }
    const g = new K.Geometry();
    g.setAttribute('position', new K.Attr(new Float32Array(P), 3));
    g.setAttribute('normal', new K.Attr(new Float32Array(N), 3));
    return g;
  }
  function smokeKind(kind) {
    let sk = smokeKinds.get(kind);
    if (sk) return sk;
    const def = SMOKE_KINDS[kind];
    if (!def || !scene || !classes() || !K.Instanced) return null;
    if (!smokeGeo) { smokeGeo = icosahedron(); smokeMat = new K.Lambert({ color: '#ffffff' }); }
    const mesh = new K.Instanced(smokeGeo, smokeMat, def.cap);
    mesh.count = 0; mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = false;
    mesh.userData.scSmoke = kind; mesh.userData.scPuff = true; mesh.name = 'sc-smoke-' + kind;
    mesh.setColorAt(0, new K.Color('#ffffff'));
    if (mesh.instanceMatrix.setUsage) { mesh.instanceMatrix.setUsage(35048); mesh.instanceColor.setUsage(35048); }   // dynamic
    scene.add(mesh);
    sk = { kind, mesh, d: new Float32Array(def.cap * ST), R: new Float32Array(def.cap * 9), cap: def.cap, next: 0, used: 0, live: 0, fade: lin(def.fade), colors: def.colors, scale: def.scale };
    // a random orientation per slot, once (puffs don't spin)
    for (let i = 0; i < def.cap; i++) randomRotation(sk.R, i * 9);
    smokeKinds.set(kind, sk);
    return sk;
  }
  function randomRotation(R, o) {
    // a random unit quaternion → 3×3 matrix (row-major)
    let x = Math.random() * 2 - 1, y = Math.random() * 2 - 1, z = Math.random() * 2 - 1, w = Math.random() * 2 - 1;
    const l = Math.hypot(x, y, z, w) || 1; x /= l; y /= l; z /= l; w /= l;
    R[o] = 1 - 2 * (y * y + z * z); R[o + 1] = 2 * (x * y - z * w); R[o + 2] = 2 * (x * z + y * w);
    R[o + 3] = 2 * (x * y + z * w); R[o + 4] = 1 - 2 * (x * x + z * z); R[o + 5] = 2 * (y * z - x * w);
    R[o + 6] = 2 * (x * z - y * w); R[o + 7] = 2 * (y * z + x * w); R[o + 8] = 1 - 2 * (x * x + y * y);
  }
  // A puff of `kind` ('dust', 'blacksmoke', 'smoke'). opts (tiles, seconds): vx, vy, vz; size (how
  // wide it starts), grow (it ends up this many times as big), life, delay; rise (the speed it
  // rises at once it has settled), drag (how fast it settles: velocity → rise + wind), flat (>1:
  // squashed, rolling over the ground), alpha (0…1: thinner smoke is smaller and lighter),
  // wind (0…1), color ('#rrggbb', else one of the kind's colours), top (tiles: how high it may
  // climb before it's gone, default SMOKE_TOP – a big explosion's column goes much higher),
  // hold (0…1 of its life it keeps its size before shrinking away, default 0.5).
  function smoke(kind, x, y, z, o = {}) {
    const sk = smokeKind(SMOKE_KINDS[kind] ? kind : 'smoke'); if (!sk) return false;
    const i = sk.next; sk.next = (i + 1) % sk.cap; if (sk.used < sk.cap) sk.used = Math.max(sk.used, i + 1);
    const d = sk.d, b = i * ST;
    if (!(d[b + AGE] < d[b + LIFE])) sk.live++;                    // (a slot still in use is simply reused: the oldest)
    d[b + X] = x; d[b + Y] = y; d[b + Z] = z;
    d[b + VX] = o.vx || 0; d[b + VY] = o.vy || 0; d[b + VZ] = o.vz || 0;
    d[b + AGE] = -(o.delay || 0); d[b + LIFE] = o.life || 3;
    d[b + SIZE] = (o.size || 0.1) * sk.scale; d[b + GROW] = o.grow || 3; d[b + RISE] = o.rise ?? 0.1; d[b + DRAG] = o.drag ?? 1;
    d[b + FLAT] = o.flat || 1; d[b + WINDF] = o.wind ?? 1;
    d[b + TOP] = Math.max(SMOKE_BAND + 0.1, o.top || SMOKE_TOP); d[b + HOLD] = Math.min(0.95, Math.max(0.05, o.hold ?? 0.5));
    const a = Math.max(0.05, Math.min(1, (o.alpha ?? 0.8) / 0.85));
    d[b + THIN] = 0.55 + 0.45 * a;                                  // thin smoke: smaller…
    const c = lin(o.color || sk.colors[(Math.random() * sk.colors.length) | 0]), f = sk.fade, t = (1 - a) * 0.5;
    d[b + CR] = c[0] + (f[0] - c[0]) * t; d[b + CR + 1] = c[1] + (f[1] - c[1]) * t; d[b + CR + 2] = c[2] + (f[2] - c[2]) * t;   // …and lighter
    return true;
  }
  function stepSmoke(sk, dt) {
    const d = sk.d, R = sk.R, m = sk.mesh.instanceMatrix.array, col = sk.mesh.instanceColor.array, fd = sk.fade;
    let live = 0, hi = 0;
    for (let i = 0; i < sk.used; i++) {
      const b = i * ST, life = d[b + LIFE];
      let age = d[b + AGE];
      const e = i * 16;
      if (!(age < life)) { if (m[e + 15] !== 0) zero(m, e); continue; }   // a free slot: drawn as nothing
      live++; hi = i + 1;
      age += dt; d[b + AGE] = age;
      if (age < 0) { zero(m, e); continue; }                         // not yet (delay)
      // velocity settles towards rising + the wind (cheap: 1 / (1 + drag·dt) instead of exp)
      let y = d[b + Y];
      const k = 1 / (1 + d[b + DRAG] * dt), q = 1 - k, wind = (0.4 + (y > 0 ? y : 0) * 0.35) * d[b + WINDF];
      const vx = d[b + VX] * k + SMOKE_WIND[0] * wind * q, vz = d[b + VZ] * k + SMOKE_WIND[1] * wind * q;
      let vy = d[b + VY] * k + d[b + RISE] * q;
      const x = d[b + X] + vx * dt, z = d[b + Z] + vz * dt;
      y += vy * dt;
      // size: grows fast, then slowly; pops up at the start, shrinks away at the end and near the top
      const f = age / life, g = 1 - (1 - f) * (1 - f);
      let s = d[b + SIZE] * (1 + (d[b + GROW] - 1) * g) * d[b + THIN];
      const hold = d[b + HOLD];
      s *= (f < 0.06 ? f / 0.06 : 1) * (f > hold ? (1 - f) / (1 - hold) : 1);
      const top = (d[b + TOP] - y) / SMOKE_BAND;
      if (top <= 0) { d[b + AGE] = life; live--; zero(m, e); continue; }   // gone at the top
      if (top < 1) s *= top;
      const flat = d[b + FLAT], sy = s / flat, floor = 0.04 + sy * 0.3;
      if (y < floor) { y = floor; if (vy < 0) vy = 0; }               // rolls over the ground, not through it
      d[b + X] = x; d[b + Y] = y; d[b + Z] = z; d[b + VX] = vx; d[b + VY] = vy; d[b + VZ] = vz;
      // matrix = translate · scale(s, s/flat, s) · rotation (column-major)
      const r = i * 9;
      m[e] = R[r] * s; m[e + 1] = R[r + 3] * sy; m[e + 2] = R[r + 6] * s;
      m[e + 4] = R[r + 1] * s; m[e + 5] = R[r + 4] * sy; m[e + 6] = R[r + 7] * s;
      m[e + 8] = R[r + 2] * s; m[e + 9] = R[r + 5] * sy; m[e + 10] = R[r + 8] * s;
      m[e + 12] = x; m[e + 13] = y; m[e + 14] = z; m[e + 15] = 1;
      // colour: towards the thin colour as it ages
      const t = f * SMOKE_TINT, c = b + CR, o3 = i * 3;
      col[o3] = d[c] + (fd[0] - d[c]) * t; col[o3 + 1] = d[c + 1] + (fd[1] - d[c + 1]) * t; col[o3 + 2] = d[c + 2] + (fd[2] - d[c + 2]) * t;
    }
    sk.live = live;
    if (!live) { sk.used = 0; sk.next = 0; }                       // all gone: start at the front again (nothing drawn)
    sk.mesh.count = live ? hi : 0;
    upload(sk.mesh.instanceMatrix, hi * 16); upload(sk.mesh.instanceColor, hi * 3);
  }
  function zero(m, e) { for (let k = 0; k < 16; k++) m[e + k] = 0; }
  function upload(a, n) { if (!n) return; if (a.addUpdateRange) a.addUpdateRange(0, n); a.needsUpdate = true; }
  // The app's own exhaust puffs (white smoke from a car's exhaust and wheels in a barrel roll):
  // its points (soft, see-through, sized for the top-down camera) are hidden and every live one is
  // drawn as a solid puff of the same place and size instead.
  let appExhaust = null, exhaustLookedAt = 0;
  function findExhaust() {
    if (appExhaust && appExhaust.parent) return appExhaust;
    const now = performance.now();
    if (now - exhaustLookedAt < 3000) return null;
    exhaustLookedAt = now; appExhaust = null;
    scene.traverse((o) => { const a = o.isPoints && o.geometry && o.geometry.attributes; if (!appExhaust && a && a.aSize && a.aAlpha && !a.aColor) appExhaust = o; });
    return appExhaust;
  }
  function stepExhaust() {
    const pts = findExhaust(); if (!pts) return;
    pts.visible = false;
    const sk = smokeKind('exhaust'); if (!sk) return;
    const a = pts.geometry.attributes, P = a.position.array, S = a.aSize.array, A = a.aAlpha.array, m = sk.mesh.instanceMatrix.array, R = sk.R;
    let n = 0;
    for (let i = 0; i < A.length && n < sk.cap; i++) {
      const al = A[i]; if (al < 0.02 || P[i * 3 + 1] > SMOKE_TOP) continue;
      // fading out (alpha) → shrinking away
      const s = S[i] * 0.75 * Math.sqrt(al / 0.9), e = n * 16, r = (i % sk.cap) * 9;
      m[e] = R[r] * s; m[e + 1] = R[r + 3] * s; m[e + 2] = R[r + 6] * s; m[e + 3] = 0;
      m[e + 4] = R[r + 1] * s; m[e + 5] = R[r + 4] * s; m[e + 6] = R[r + 7] * s; m[e + 7] = 0;
      m[e + 8] = R[r + 2] * s; m[e + 9] = R[r + 5] * s; m[e + 10] = R[r + 8] * s; m[e + 11] = 0;
      m[e + 12] = P[i * 3]; m[e + 13] = P[i * 3 + 1]; m[e + 14] = P[i * 3 + 2]; m[e + 15] = 1;
      n++;
    }
    if (n && !sk.colored) { const c = lin(SMOKE_KINDS.exhaust.colors[0]), col = sk.mesh.instanceColor.array; for (let k = 0; k < sk.cap; k++) col.set(c, k * 3); upload(sk.mesh.instanceColor, sk.cap * 3); sk.colored = true; }
    sk.mesh.count = n;
    upload(sk.mesh.instanceMatrix, n * 16);
  }
  onFrame((dt) => {
    for (const sk of smokeKinds.values()) {
      if (sk.kind === 'exhaust') continue;
      if (sk.mesh.parent !== scene && scene) scene.add(sk.mesh);
      if (sk.used) stepSmoke(sk, dt);
    }
    if (APP_EXHAUST && scene) stepExhaust();
  });
  // the old dust puff (grows, drifts, fades), now a solid one: opts vx, vy, vz, size (about its
  // final radius), life, delay, color
  function puff(x, y, z, o = {}) {
    return smoke('dust', x, y, z, { vx: o.vx, vy: o.vy, vz: o.vz, size: (o.size || 0.15) * 0.9, grow: 4, flat: 1.3, drag: 1.2, rise: 0.02, life: o.life || 3, delay: o.delay, color: o.color });
  }
  // what's in use, per kind (for tests): { kind: { live, capacity } }
  function smokeStats() { const r = {}; for (const [k, sk] of smokeKinds) r[k] = { live: sk.kind === 'exhaust' ? sk.mesh.count : sk.live, capacity: sk.cap }; return r; }

  // ---------- bits: small flying pieces (chips, debris, sparks, leaves, blood mist) ----------
  // The same idea as the smoke: one InstancedMesh of a unit cube per look ('lit': Lambert, lit
  // like the city; 'glow': unlit, for sparks and embers), a ring buffer of flat typed arrays, a
  // handful of multiplications per piece per frame, nothing drawn when nothing flies. A piece
  // falls (gravity), slows (drag), bounces on the ground and comes to rest there, spins while it
  // flies and shrinks away at the end of its life. Leaves ('flutter') sway and drift with the wind,
  // sparks ('streak') are stretched along their flight.
  const BITS_CAP = { lit: 6000, glow: 2500 };
  const BITS_FLOOR = 0.04;         // the ground (tiles)
  // per piece, at offset i × BT
  const BT = 24, bX = 0, bY = 1, bZ = 2, bVX = 3, bVY = 4, bVZ = 5, bAGE = 6, bLIFE = 7, bSIZE = 8, bG = 9, bDRAG = 10, bBOUNCE = 11,
    bFLAT = 12, bSPIN = 13, bANG = 14, bFLUT = 15, bSTREAK = 16, bHOLD = 17, bFLOOR = 18, bREST = 19, bCR = 20, bPH = 23;
  const bitKinds = new Map();      // 'lit' | 'glow' → { mesh, d, A (axis per slot), cap, next, used, live }
  let bitGeo = null, bitLit = null, bitGlow = null;
  function cubeGeo() {
    const P = [], N = [], h = 0.5;
    const quad = (a, b, c, e, n) => { for (const v of [a, b, c, a, c, e]) { P.push(...v); N.push(...n); } };
    quad([-h, -h, h], [h, -h, h], [h, h, h], [-h, h, h], [0, 0, 1]); quad([h, -h, -h], [-h, -h, -h], [-h, h, -h], [h, h, -h], [0, 0, -1]);
    quad([h, -h, h], [h, -h, -h], [h, h, -h], [h, h, h], [1, 0, 0]); quad([-h, -h, -h], [-h, -h, h], [-h, h, h], [-h, h, -h], [-1, 0, 0]);
    quad([-h, h, h], [h, h, h], [h, h, -h], [-h, h, -h], [0, 1, 0]); quad([-h, -h, -h], [h, -h, -h], [h, -h, h], [-h, -h, h], [0, -1, 0]);
    const g = new K.Geometry();
    g.setAttribute('position', new K.Attr(new Float32Array(P), 3));
    g.setAttribute('normal', new K.Attr(new Float32Array(N), 3));
    return g;
  }
  function bitKind(kind) {
    let bk = bitKinds.get(kind);
    if (bk) return bk;
    if (!scene || !classes() || !K.Instanced) return null;
    if (!bitGeo) bitGeo = cubeGeo();
    const glow = kind === 'glow', cap = BITS_CAP[kind];
    const mat = glow ? (bitGlow || (bitGlow = new K.Basic({ color: '#ffffff' }))) : (bitLit || (bitLit = new K.Lambert({ color: '#ffffff' })));
    const mesh = new K.Instanced(bitGeo, mat, cap);
    mesh.count = 0; mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = false;
    mesh.userData.scBits = kind; mesh.userData.scPuff = true; mesh.name = 'sc-bits-' + kind;
    mesh.setColorAt(0, new K.Color('#ffffff'));
    if (mesh.instanceMatrix.setUsage) { mesh.instanceMatrix.setUsage(35048); mesh.instanceColor.setUsage(35048); }
    scene.add(mesh);
    const A = new Float32Array(cap * 3);
    for (let i = 0; i < cap; i++) {                                // a random spin axis per slot, once
      let x = Math.random() * 2 - 1, y = Math.random() * 2 - 1, z = Math.random() * 2 - 1;
      const l = Math.hypot(x, y, z) || 1; A[i * 3] = x / l; A[i * 3 + 1] = y / l; A[i * 3 + 2] = z / l;
    }
    bk = { kind, mesh, d: new Float32Array(cap * BT), A, cap, next: 0, used: 0, live: 0 };
    bitKinds.set(kind, bk);
    return bk;
  }
  // One piece. opts (tiles, seconds): vx, vy, vz; size (edge length); life; color ('#rrggbb');
  // glow (unlit: sparks, embers); g (gravity, default 3); drag (air, default 0.4); bounce (0…1,
  // default 0.3); flat (>1: a flake, that much thinner); spin (rad/s, default random up to 12;
  // 0: none); flutter (0…1: sways and drifts like a leaf); streak (stretched along its speed: length
  // = size × (1 + streak × speed)); hold (0…1 of its life it keeps its size, default 0.8); floor
  // (the ground's height, default 0.04).
  function bits(x, y, z, o = {}) {
    const bk = bitKind(o.glow ? 'glow' : 'lit'); if (!bk) return false;
    const i = bk.next; bk.next = (i + 1) % bk.cap; if (bk.used < bk.cap) bk.used = Math.max(bk.used, i + 1);
    const d = bk.d, b = i * BT;
    if (!(d[b + bAGE] < d[b + bLIFE])) bk.live++;
    d[b + bX] = x; d[b + bY] = y; d[b + bZ] = z;
    d[b + bVX] = o.vx || 0; d[b + bVY] = o.vy || 0; d[b + bVZ] = o.vz || 0;
    d[b + bAGE] = -(o.delay || 0); d[b + bLIFE] = o.life || 2; d[b + bSIZE] = o.size || 0.01;
    d[b + bG] = o.g ?? 3; d[b + bDRAG] = o.drag ?? 0.4; d[b + bBOUNCE] = o.bounce ?? 0.3; d[b + bFLAT] = o.flat || 1;
    d[b + bSPIN] = o.spin ?? (Math.random() * 12); d[b + bANG] = Math.random() * 6.283; d[b + bFLUT] = o.flutter || 0;
    d[b + bSTREAK] = o.streak || 0; d[b + bHOLD] = Math.min(0.99, Math.max(0, o.hold ?? 0.8)); d[b + bFLOOR] = o.floor ?? BITS_FLOOR;
    d[b + bREST] = 0; d[b + bPH] = Math.random() * 6.283;
    const c = lin(o.color || '#5b5f66');
    d[b + bCR] = c[0]; d[b + bCR + 1] = c[1]; d[b + bCR + 2] = c[2];
    return true;
  }
  function stepBits(bk, dt) {
    const d = bk.d, A = bk.A, m = bk.mesh.instanceMatrix.array, col = bk.mesh.instanceColor.array;
    let live = 0, hi = 0;
    for (let i = 0; i < bk.used; i++) {
      const b = i * BT, life = d[b + bLIFE], e = i * 16;
      let age = d[b + bAGE];
      if (!(age < life)) { if (m[e + 15] !== 0) zero(m, e); continue; }
      live++; hi = i + 1;
      age += dt; d[b + bAGE] = age;
      if (age < 0) { zero(m, e); continue; }
      let x = d[b + bX], y = d[b + bY], z = d[b + bZ], vx = d[b + bVX], vy = d[b + bVY], vz = d[b + bVZ];
      const size = d[b + bSIZE], flat = d[b + bFLAT], floor = d[b + bFLOOR] + size * 0.5 / flat;
      if (!d[b + bREST]) {
        const flut = d[b + bFLUT];
        vy -= d[b + bG] * dt;
        if (flut > 0) {                                            // a leaf: sways, drifts with the wind
          const ph = d[b + bPH];
          vx += (Math.sin(age * 4.1 + ph) * 1.4 + SMOKE_WIND[0] * 6) * flut * dt;
          vz += (Math.cos(age * 3.3 + ph) * 1.4 + SMOKE_WIND[1] * 6) * flut * dt;
        }
        const k = 1 / (1 + d[b + bDRAG] * dt);
        vx *= k; vy *= k; vz *= k;
        x += vx * dt; y += vy * dt; z += vz * dt;
        if (y < floor) {
          y = floor;
          if (vy < -0.25) { vy = -vy * d[b + bBOUNCE]; vx *= 0.6; vz *= 0.6; }
          else { vy = 0; const f = 1 / (1 + 10 * dt); vx *= f; vz *= f; if (vx * vx + vz * vz < 0.0004) { d[b + bREST] = 1; vx = vz = 0; } }
        }
        d[b + bANG] += d[b + bSPIN] * dt;
        d[b + bX] = x; d[b + bY] = y; d[b + bZ] = z; d[b + bVX] = vx; d[b + bVY] = vy; d[b + bVZ] = vz;
      }
      const f = age / life, hold = d[b + bHOLD];
      const s = size * (f > hold ? (1 - f) / (1 - hold) : 1);
      const streak = d[b + bSTREAK], sp2 = vx * vx + vy * vy + vz * vz;
      if (streak > 0 && sp2 > 1e-4) {
        // stretched along the flight: u = v/|v|, two sides across it
        const sp = Math.sqrt(sp2), ux = vx / sp, uy = vy / sp, uz = vz / sp, len = s * (1 + streak * sp);
        let px = uz, py = 0, pz = -ux; let pl = Math.hypot(px, pz);
        if (pl < 1e-3) { px = 1; pz = 0; pl = 1; }
        px /= pl; pz /= pl;
        const qx = uy * pz - uz * py, qy = uz * px - ux * pz, qz = ux * py - uy * px;
        m[e] = px * s; m[e + 1] = py * s; m[e + 2] = pz * s; m[e + 3] = 0;
        m[e + 4] = qx * s; m[e + 5] = qy * s; m[e + 6] = qz * s; m[e + 7] = 0;
        m[e + 8] = ux * len; m[e + 9] = uy * len; m[e + 10] = uz * len; m[e + 11] = 0;
      } else {
        // spinning: rotation about the slot's axis by its angle (Rodrigues), × size (y ÷ flat)
        const a = i * 3, ax = A[a], ay = A[a + 1], az = A[a + 2], ang = d[b + bANG];
        const c = Math.cos(ang), sn = Math.sin(ang), t = 1 - c, sy = s / flat;
        m[e] = (t * ax * ax + c) * s; m[e + 1] = (t * ax * ay + sn * az) * s; m[e + 2] = (t * ax * az - sn * ay) * s; m[e + 3] = 0;
        m[e + 4] = (t * ax * ay - sn * az) * sy; m[e + 5] = (t * ay * ay + c) * sy; m[e + 6] = (t * ay * az + sn * ax) * sy; m[e + 7] = 0;
        m[e + 8] = (t * ax * az + sn * ay) * s; m[e + 9] = (t * ay * az - sn * ax) * s; m[e + 10] = (t * az * az + c) * s; m[e + 11] = 0;
      }
      m[e + 12] = x; m[e + 13] = y; m[e + 14] = z; m[e + 15] = 1;
      const o3 = i * 3; col[o3] = d[b + bCR]; col[o3 + 1] = d[b + bCR + 1]; col[o3 + 2] = d[b + bCR + 2];
    }
    bk.live = live;
    if (!live) { bk.used = 0; bk.next = 0; }
    bk.mesh.count = live ? hi : 0;
    upload(bk.mesh.instanceMatrix, hi * 16); upload(bk.mesh.instanceColor, hi * 3);
  }
  onFrame((dt) => {
    for (const bk of bitKinds.values()) {
      if (bk.mesh.parent !== scene && scene) scene.add(bk.mesh);
      if (bk.used) stepBits(bk, dt);
    }
  });
  function bitsStats() { const r = {}; for (const [k, bk] of bitKinds) r[k] = { live: bk.live, capacity: bk.cap }; return r; }

  // ---------- the damage bus ----------
  const damageFns = [];
  function damage(ev) {
    const results = [];
    for (const fn of damageFns) { try { const r = fn(ev); if (r) results.push(r); } catch (e) { console.warn('[core] damage', e); } }
    try { window.dispatchEvent(new CustomEvent('sc:damage', { detail: ev })); } catch {}
    return results;
  }
  function onDamage(fn) { if (typeof fn === 'function') damageFns.push(fn); }

  // ---------- the app's own helpers ----------
  // The main module is imported again (the same URL → the already-loaded instance). Its export
  // names are minified and change with every build, so the helpers are recognised by what their
  // code looks like (checked against the builds of 24 and 25 Nov 2026):
  //   v = placed projects → [{id, fp, gx, gy, facing}]   A = rotate a footprint (fp, facing)
  //   a = front-door road keys (gx, gy, fp, facing)      w = floors of a project
  //   S = cells of a footprint                           n = tiles of the welcome sign
  let appHelpers = null;
  async function app() {
    if (appHelpers) return appHelpers;
    const s = [...document.querySelectorAll('script[type="module"][src]')].find((s) => /\/index-[^/]*\.js/.test(s.src));
    if (!s) throw new Error('main module not found');
    const m = findHelpers(await import(s.src));
    if (typeof m.v !== 'function' || typeof m.a !== 'function') throw new Error('app internals changed (new build?)');
    return (appHelpers = m);
  }
  function findHelpers(m) {
    const fns = Object.values(m).filter((f) => typeof f === 'function');
    const code = (f) => { try { return Function.prototype.toString.call(f); } catch { return ''; } };
    const find = (re) => fns.find((f) => re.test(code(f)));
    // the sign's tiles: a list of integer [x, y] pairs – but not the table of the 4 directions
    // ([[0,-1],[1,0],[0,1],[-1,0]]), which the 27 Nov build also exports
    const isSign = (a) => Array.isArray(a) && a.length >= 4 && a.length <= 64 && a.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isInteger))
      && !a.every(([x, y]) => Math.abs(x) + Math.abs(y) === 1);
    return {
      v: find(/\.filter\(\w+\)\.map\(\w+=>\(\{id:\w+\.id,fp:/),
      A: find(/^function\s*\w*\(\w+,\w+\)\{let \w+=\w+\.base\?\?\w+/),
      a: find(/^function\s*\w*\(\w+,\w+,\w+,\w+\)\{\w+=\w+\(\w+,\w+\);let \w+=\[\];for\(let\[\w+,\w+\]of /),
      w: find(/^function\s*\w*\(\w+,\w+=\w+\)\{return \w+\(\w+\)\?Math\.min\(/),
      S: find(/\{let (\w+)=\[\];for\(let (\w+)=0;\2<\w+\.w;\2\+\+\)for\(let (\w+)=0;\3<\w+\.d;\3\+\+\)\w+\(\w+,\2,\3\)&&\1\.push/),
      n: Object.values(m).find(isSign),
    };
  }

  // ---------- settings (sliders in a popup) ----------
  const SETTINGS_KEY = 'sc-settings';
  const defs = [], values = (() => { try { return JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}; } catch { return {}; } })();
  const changeFns = new Map();
  let popupEl = null;                                            // the open popup, if any
  let needReload = false;                                        // a setting changed that applies after a reload
  const settings = {
    // { id, label, min, max, step, value (default), format(v) → text, help }
    define(d) {
      if (!d || !d.id || defs.some((x) => x.id === d.id)) return;
      defs.push(d);
      if (popupEl) renderPopup();
    },
    get(id) {
      const d = defs.find((x) => x.id === id), v = values[id];
      if (v === undefined || v === null) return d ? d.value : undefined;
      if (!d) return v;
      if (d.type === 'toggle') return !!v;
      if (d.type === 'color') return /^#[0-9a-f]{6}$/i.test(v) ? v : d.value;
      if (d.options) return Math.min(d.options.length - 1, Math.max(0, Math.round(v))) || 0;
      return Math.min(d.max, Math.max(d.min, v));
    },
    set(id, v) {
      const d = defs.find((x) => x.id === id);
      if (d && d.reload && settings.get(id) !== v) needReload = true;
      values[id] = v;
      try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(values)); } catch {}
      for (const fn of changeFns.get(id) || []) { try { fn(v); } catch (e) { console.warn('[core] setting', id, e); } }
    },
    onChange(id, fn) { if (!changeFns.has(id)) changeFns.set(id, []); changeFns.get(id).push(fn); },
    list: () => defs.map((d) => ({ ...d, current: settings.get(d.id) })),
  };
  const DETAIL_NAMES = ['', 'normaal', 'meer', 'veel', 'heel veel', 'maximaal'];
  settings.define({ id: 'detail', label: 'Detail bij vernielen', min: 1, max: 5, step: 1, value: 1,
    format: (v) => `${v} · ${DETAIL_NAMES[v]}${v > 1 ? ` (${2 ** (v - 1)}× zoveel stukken)` : ''}`,
    help: 'Hoe fijn gebouwen in stukken breken (raket, monster, kernbom). Hoger = mooier, maar zwaarder voor de computer.' });
  const detail = () => { const level = settings.get('detail') || 1; return { level, factor: 2 ** (level - 1) }; };
  settings.define({ id: 'blood', label: 'Bloed', min: 1, max: 5, step: 1, value: 1,
    format: (v) => (v > 1 ? `${2 ** (v - 1)}× zoveel` : 'normaal'),
    help: 'Hoeveel bloed er spat als iemand geraakt wordt (inwoners en agenten): 1, 2, 4, 8 of 16 keer zoveel.' });
  const blood = () => 2 ** ((settings.get('blood') || 1) - 1);

  // the app's own menus left and bottom off (see applyAppUi below)
  settings.define({ id: 'hideAppUi', label: 'Menu\'s van de app verbergen', type: 'toggle', value: false,
    help: 'Geen projectenlijst en totalen links, geen knoppen Nieuw project, Wegen en Water onder. Klikken op een gebouw opent dan geen details en de toetsen 1, 2 en 3 doen niets.' });
  // the app's Stadstour (a guided tour of the city); the guard is further down, next to the app UI code
  settings.define({ id: 'stadstour', label: 'Stadstour', type: 'toggle', value: true, reload: true,
    help: 'Aan: de Stadstour-knop rechtsboven, de T-toets en "Vanzelf starten" werken zoals de app ze geeft. Uit: die zijn weg (ook het adres /stadstour doet niets). Geldt na het opnieuw laden van de pagina.' });

  // Where each setting goes in the popup: tabs, each with two columns of sections, in this order.
  // Settings that aren't listed go under their own `group` (or "Overig") at the end of the second
  // column of the tab their `tab` names (or the last tab).
  const SETTINGS_TABS = [
    ['Graphics', [
      [['Beeld', ['pixel', 'shadows', 'sharpShadows', 'textures', 'reflections', 'relief', 'windows', 'glints', 'ao', 'outlines', 'lens', 'tiltShift']],
       ['Licht', ['nightWindows', 'bloom', 'bounce', 'clouds', 'shafts']]],
      [['Tijd en seizoen', ['winter', 'daynight']],
       ['Natuur en weer', ['sway', 'wetStreets', 'waterMirror']],
       ['Nevel (zonnestralen)', ['hazeTop', 'hazeThick', 'hazeDim', 'hazeGlow', 'hazeColor', 'hazeTint', 'hazeWind']]],
    ]],
    ['Overig', [
      [['Scherm', ['projection', 'hideAppUi', 'stadstour']],
       ['Stad', ['residents', 'cops', 'carTopSpeed']]],
      [['Vernielen', ['detail', 'buildingModel', 'hitsToCollapse', 'blood']]],
    ]],
  ];
  let settingsTab = 0;                                           // the open tab (kept while the popup re-renders)
  try { settingsTab = Math.max(0, Math.min(SETTINGS_TABS.length - 1, +localStorage.getItem('sc-settings-tab') || 0)); } catch {}
  function settingsColumns(tab) {
    const placed = new Set(), byId = new Map(defs.map((d) => [d.id, d]));
    const tabs = SETTINGS_TABS.map(([, cols]) => cols.map((col) => col.map(([title, ids]) => {
      const list = ids.map((id) => byId.get(id)).filter(Boolean);
      for (const d of list) placed.add(d.id);
      return [title, list];
    })));
    const extra = new Map();                                     // "tab|group" → settings
    for (const d of defs) {
      if (placed.has(d.id)) continue;
      let t = SETTINGS_TABS.findIndex(([name]) => name === d.tab); if (t < 0) t = SETTINGS_TABS.length - 1;
      const k = `${t}|${d.group || 'Overig'}`;
      if (!extra.has(k)) extra.set(k, []); extra.get(k).push(d);
    }
    for (const [k, list] of extra) {
      const t = +k.split('|')[0], title = k.slice(k.indexOf('|') + 1), cols = tabs[t];
      const known = cols.flat().find(([x]) => x === title);
      if (known) known[1].push(...list); else cols[cols.length - 1].push([title, list]);
    }
    return tabs[tab].map((col) => col.filter(([, list]) => list.length));
  }

  function settingRow(d) {
    const row = document.createElement('div');
    row.className = 'set'; row.dataset.id = d.id;
    const v = settings.get(d.id), fmt = (x) => (d.format ? d.format(x) : String(x));
    const help = (d.help ? d.help : '') + (d.reload ? (d.help ? ' ' : '') + '<i>Na herladen.</i>' : '');
    const helpHtml = help ? `<div class="help">${help}</div>` : '';
    if (d.type === 'toggle') {
      row.innerHTML = `<div class="head tg"><label for="sc-set-${d.id}">${d.label}</label>
        <input id="sc-set-${d.id}" class="sw" type="checkbox" role="switch"${v ? ' checked' : ''}></div>${helpHtml}`;
      const input = row.querySelector('input');
      input.addEventListener('change', () => { settings.set(d.id, input.checked); renderButtons(); });
    } else if (d.type === 'color') {
      row.innerHTML = `<div class="head tg"><label for="sc-set-${d.id}">${d.label}</label>
        <input id="sc-set-${d.id}" class="col" type="color" value="${v}"></div>${helpHtml}`;
      const input = row.querySelector('input');
      input.addEventListener('input', () => { settings.set(d.id, input.value); renderButtons(); });
    } else if (d.options) {
      row.innerHTML = `<div class="head"><label>${d.label}</label></div><div class="opts" role="radiogroup"></div>${helpHtml}`;
      const opts = row.querySelector('.opts');
      d.options.forEach((name, i) => {
        const b = document.createElement('button');
        b.type = 'button'; b.textContent = name; b.setAttribute('role', 'radio');
        b.setAttribute('aria-checked', String(i === v)); if (i === v) b.className = 'on';
        b.addEventListener('click', () => {
          settings.set(d.id, i);
          for (const x of opts.children) { const on = x === b; x.className = on ? 'on' : ''; x.setAttribute('aria-checked', String(on)); }
          renderButtons();
        });
        opts.appendChild(b);
      });
    } else {
      row.innerHTML = `<div class="head"><label for="sc-set-${d.id}">${d.label}</label><b></b></div>
        <input id="sc-set-${d.id}" type="range" min="${d.min}" max="${d.max}" step="${d.step || 1}" value="${v}">${helpHtml}`;
      const out = row.querySelector('b'), input = row.querySelector('input');
      out.textContent = fmt(v);
      input.addEventListener('input', () => { const x = parseFloat(input.value); out.textContent = fmt(x); settings.set(d.id, x); renderButtons(); });
    }
    return row;
  }
  function renderPopup() {
    const list = popupEl.querySelector('.list'), tabsEl = popupEl.querySelector('.tabs');
    tabsEl.innerHTML = '';
    SETTINGS_TABS.forEach(([name], i) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = name; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(i === settingsTab));
      if (i === settingsTab) b.className = 'on';
      b.addEventListener('click', () => {
        settingsTab = i;
        try { localStorage.setItem('sc-settings-tab', String(i)); } catch {}
        renderPopup();
      });
      tabsEl.appendChild(b);
    });
    list.innerHTML = '';
    for (const col of settingsColumns(settingsTab)) {
      const colEl = document.createElement('div');
      colEl.className = 'col';
      for (const [title, defsIn] of col) {
        const sec = document.createElement('section');
        sec.innerHTML = `<h3>${title}</h3>`;
        for (const d of defsIn) sec.appendChild(settingRow(d));
        colEl.appendChild(sec);
      }
      list.appendChild(colEl);
    }
    renderButtons();
  }
  // "Klaar" reloads the page when a setting changed that only applies after a reload
  function renderButtons() {
    if (!popupEl) return;
    popupEl.querySelector('.close').textContent = needReload ? 'Klaar · herladen' : 'Klaar';
    // settings that only matter now and then (when: () → bool), and sections left empty by them
    for (const row of popupEl.querySelectorAll('.set[data-id]')) {
      const d = defs.find((x) => x.id === row.dataset.id);
      let show = true; if (d && typeof d.when === 'function') try { show = !!d.when(); } catch {}
      row.style.display = show ? '' : 'none';
    }
    for (const sec of popupEl.querySelectorAll('.list section')) sec.style.display = [...sec.querySelectorAll('.set')].some((r) => r.style.display !== 'none') ? '' : 'none';
  }
  function openSettings() {
    if (popupEl) { closeSettings(); return; }
    closeMenu();
    popupEl = document.createElement('div');
    popupEl.id = 'sc-settings-popup';
    popupEl.innerHTML = `
      <style>
        #sc-settings-popup{position:fixed;inset:0;z-index:10050;display:flex;align-items:center;justify-content:center;background:rgba(10,12,20,.45);font:500 15px/1.4 system-ui,sans-serif}
        #sc-settings-popup .box{width:min(900px,calc(100vw - 32px));max-height:calc(100vh - 48px);overflow:auto;background:#1d2233;color:#fff;border-radius:16px;padding:20px 22px;box-shadow:0 12px 40px rgba(0,0,0,.5)}
        #sc-settings-popup h2{margin:0 0 4px;font:800 22px/1.2 system-ui,sans-serif;color:#ffd23f}
        #sc-settings-popup .sub{opacity:.75;font-size:13px;margin-bottom:8px}
        #sc-settings-popup .list{display:grid;grid-template-columns:1fr 1fr;gap:0 20px;align-items:start}
        #sc-settings-popup h3{margin:14px 0 0;font:800 12px/1.2 system-ui,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#ffd23f;opacity:.85}
        #sc-settings-popup .set{background:#151927;border-radius:10px;padding:10px 12px;margin-top:8px}
        #sc-settings-popup .head{display:flex;justify-content:space-between;gap:12px;align-items:baseline}
        #sc-settings-popup .head label{font-weight:700}
        #sc-settings-popup .head b{font-variant-numeric:tabular-nums;text-align:right;color:#ffd23f}
        #sc-settings-popup input[type=range]{width:100%;margin:8px 0 2px;accent-color:#ffd23f}
        #sc-settings-popup .help{font-size:12px;opacity:.7}
        #sc-settings-popup .buttons{display:flex;gap:10px;justify-content:space-between;margin-top:16px}
        #sc-settings-popup .buttons button{border:0;border-radius:10px;padding:10px 18px;font:800 15px system-ui,sans-serif;cursor:pointer;background:#3a4160;color:#fff}
        #sc-settings-popup .buttons .close{background:#ffd23f;color:#223}
        #sc-settings-popup .head.tg{align-items:center}
        #sc-settings-popup .head input.sw{appearance:none;-webkit-appearance:none;flex:none;width:44px;height:24px;margin:0;border-radius:12px;background:#3a4160;position:relative;cursor:pointer;transition:background .15s}
        #sc-settings-popup .head input.sw::after{content:'';position:absolute;left:3px;top:3px;width:18px;height:18px;border-radius:50%;background:#fff;transition:left .15s}
        #sc-settings-popup .head input.sw:checked{background:#ffd23f}
        #sc-settings-popup .head input.sw:checked::after{left:23px;background:#223}
        #sc-settings-popup .head input.sw:focus-visible,#sc-settings-popup .opts button:focus-visible{outline:2px solid #fff;outline-offset:2px}
        #sc-settings-popup .head input.col{flex:none;width:44px;height:26px;margin:0;padding:0;border:0;border-radius:6px;background:none;cursor:pointer}
        #sc-settings-popup .opts{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0 4px}
        #sc-settings-popup .opts button{flex:1 1 auto;border:0;border-radius:8px;padding:6px 10px;font:700 13px system-ui,sans-serif;cursor:pointer;background:#3a4160;color:#fff}
        #sc-settings-popup .opts button.on{background:#ffd23f;color:#223}
        #sc-settings-popup .tabs{display:flex;gap:6px;margin:6px 0 2px;border-bottom:2px solid #3a4160}
        #sc-settings-popup .tabs button{border:0;border-radius:10px 10px 0 0;padding:8px 18px;font:800 14px system-ui,sans-serif;cursor:pointer;background:#151927;color:#fff;margin-bottom:-2px;border-bottom:2px solid transparent}
        #sc-settings-popup .tabs button.on{background:#3a4160;color:#ffd23f;border-bottom-color:#ffd23f}
        #sc-settings-popup .tabs button:focus-visible{outline:2px solid #fff;outline-offset:2px}
        @media (max-width:720px){#sc-settings-popup .list{grid-template-columns:1fr}}
      </style>
      <div class="box" role="dialog" aria-label="Instellingen">
        <h2>Instellingen</h2>
        <div class="sub">Worden onthouden in deze browser. Ze gelden voor wat hierna gebeurt.</div>
        <div class="tabs" role="tablist"></div>
        <div class="list"></div>
        <div class="buttons"><button type="button" class="reset">Standaard</button><button type="button" class="close">Klaar</button></div>
      </div>`;
    document.body.appendChild(popupEl);
    renderPopup();
    popupEl.querySelector('.close').addEventListener('click', closeSettings);
    popupEl.querySelector('.reset').addEventListener('click', () => { for (const d of defs) settings.set(d.id, d.value); renderPopup(); });
    popupEl.tabIndex = -1; popupEl.focus();
    popupEl.addEventListener('click', (e) => { if (e.target === popupEl) closeSettings(); });
    popupEl.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSettings(); });
  }
  function closeSettings() {
    if (popupEl) { popupEl.remove(); popupEl = null; }
    if (needReload) { needReload = false; location.reload(); }
  }
  // the button in the app's menu (next to the other scripts' buttons)
  const SVG = 'xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="g-ico" aria-hidden="true"';
  const ICON = `<svg ${SVG}><path d="M4 21v-7"/><path d="M4 10V3"/><path d="M12 21v-9"/><path d="M12 8V3"/><path d="M20 21v-5"/><path d="M20 12V3"/><path d="M2 14h4"/><path d="M10 8h4"/><path d="M18 16h4"/></svg>`;
  function ensureButton() {
    ensureMenuButton();
    if (document.getElementById('sc-settings')) return;
    const row = document.querySelector('.hz-tr .menu-mini'); if (!row) return;
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'icon-btn small'; b.id = 'sc-settings';
    b.title = 'Instellingen (scripts)'; b.setAttribute('aria-label', 'Instellingen (scripts)');
    b.innerHTML = '<b class="s-bg"></b>' + ICON;
    b.addEventListener('click', (e) => { e.stopPropagation(); openSettings(); });
    row.appendChild(b);
  }

  // ---------- the disasters menu: one "Rampen" button, a dropdown with the scripts' entries ----------
  // Scripts add entries (the monster, the meteor shower, the nuke) instead of buttons of their own:
  // menu.add({ id, label, icon, active, order, onClick }). The button turns red while any entry is
  // active (a monster walking, meteors coming in, a countdown); the dropdown shows each entry's
  // current label, so "Monster loslaten" becomes "Monster wegsturen" and so on.
  const menuItems = [];
  let menuEl = null;
  // Lucide "flame"
  const MENU_ICON = `<svg ${SVG}><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>`;
  const itemLabel = (it) => { try { return typeof it.label === 'function' ? it.label() : it.label; } catch { return it.id; } };
  const itemActive = (it) => { try { return !!(it.active && it.active()); } catch { return false; } };
  const menu = {
    add(it) {
      if (!it || !it.id || typeof it.onClick !== 'function') return;
      const i = menuItems.findIndex((x) => x.id === it.id);
      if (i >= 0) menuItems[i] = it; else menuItems.push(it);
      menuItems.sort((a, b) => (a.order || 0) - (b.order || 0));
      ensureMenuButton(); menu.update();
    },
    update() {
      const b = document.getElementById('sc-disasters');
      if (b) {
        const busy = menuItems.some(itemActive);
        b.style.color = busy ? '#e33b3b' : '';
        const label = busy ? 'Rampen (er is iets aan de gang)' : 'Rampen';
        b.title = label; b.setAttribute('aria-label', label);
      }
      if (menuEl) renderMenu();
    },
    open: () => openMenu(), close: () => closeMenu(),
    items: () => menuItems.map((it) => ({ id: it.id, label: itemLabel(it), active: itemActive(it) })),
  };
  function ensureMenuButton() {
    if (!menuItems.length || document.getElementById('sc-disasters')) return;
    const row = document.querySelector('.hz-tr .menu-mini'); if (!row) return;
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'icon-btn small'; b.id = 'sc-disasters';
    b.setAttribute('aria-haspopup', 'menu');
    b.innerHTML = '<b class="s-bg"></b>' + MENU_ICON;
    b.addEventListener('click', (e) => { e.stopPropagation(); if (menuEl) closeMenu(); else openMenu(); });
    const settingsBtn = document.getElementById('sc-settings');
    row.insertBefore(b, settingsBtn || null);                     // just before the settings button
    menu.update();
  }
  function renderMenu() {
    const list = menuEl.querySelector('.items');
    list.innerHTML = '';
    for (const it of menuItems) {
      const b = document.createElement('button');
      b.type = 'button'; b.setAttribute('role', 'menuitem'); b.dataset.id = it.id;
      if (itemActive(it)) b.className = 'on';
      b.innerHTML = (it.icon || '') + '<span></span>';
      b.querySelector('span').textContent = itemLabel(it);
      b.addEventListener('click', (e) => { e.stopPropagation(); closeMenu(); try { it.onClick(e); } catch (err) { console.warn('[core] menu', it.id, err); } menu.update(); });
      list.appendChild(b);
    }
  }
  function placeMenu() {
    const b = document.getElementById('sc-disasters'); if (!b || !menuEl) return;
    const r = b.getBoundingClientRect();
    menuEl.style.top = Math.round(r.bottom + 8) + 'px';
    menuEl.style.right = Math.max(8, Math.round(window.innerWidth - r.right)) + 'px';
  }
  function openMenu() {
    if (menuEl || !menuItems.length) return;
    menuEl = document.createElement('div');
    menuEl.id = 'sc-disasters-menu';
    menuEl.setAttribute('role', 'menu'); menuEl.setAttribute('aria-label', 'Rampen');
    menuEl.innerHTML = `
      <style>
        #sc-disasters-menu{position:fixed;z-index:10045;min-width:220px;background:#1d2233;color:#fff;border-radius:14px;padding:8px;box-shadow:0 10px 32px rgba(0,0,0,.5);font:700 15px/1.2 system-ui,sans-serif}
        #sc-disasters-menu .items{display:flex;flex-direction:column;gap:4px}
        #sc-disasters-menu button{display:flex;align-items:center;gap:10px;width:100%;border:0;border-radius:10px;padding:9px 12px;background:transparent;color:#fff;font:inherit;text-align:left;cursor:pointer}
        #sc-disasters-menu button:hover,#sc-disasters-menu button:focus-visible{background:#2c3350;outline:none}
        #sc-disasters-menu button.on{color:#ff6b6b}
        #sc-disasters-menu svg{flex:none;width:20px;height:20px}
      </style>
      <div class="items"></div>`;
    document.body.appendChild(menuEl);
    renderMenu(); placeMenu();
    menuEl.querySelector('button')?.focus();
    document.addEventListener('pointerdown', menuOutside, true);
    document.addEventListener('keydown', menuKey, true);
    window.addEventListener('resize', placeMenu);
  }
  function closeMenu() {
    if (!menuEl) return;
    menuEl.remove(); menuEl = null;
    document.removeEventListener('pointerdown', menuOutside, true);
    document.removeEventListener('keydown', menuKey, true);
    window.removeEventListener('resize', placeMenu);
  }
  function menuOutside(e) {
    const b = document.getElementById('sc-disasters');
    if (menuEl && !menuEl.contains(e.target) && !(b && b.contains(e.target))) closeMenu();
  }
  function menuKey(e) {
    if (!menuEl) return;
    if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); closeMenu(); document.getElementById('sc-disasters')?.focus(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const items = [...menuEl.querySelectorAll('button')], i = items.indexOf(document.activeElement);
      const n = items.length; if (!n) return;
      items[(i + (e.key === 'ArrowDown' ? 1 : -1) + n) % n].focus();
      e.preventDefault(); e.stopPropagation();
    }
  }

  const startButton = () => { ensureButton(); new MutationObserver(ensureButton).observe(document.body, { childList: true, subtree: true }); };
  if (document.body) startButton(); else document.addEventListener('DOMContentLoaded', startButton);

  // ---------- the app's own menus off (setting 'hideAppUi') ----------
  // Left (.hz-tl: logo, totals, project list) and bottom (.hz-bc: new project, roads, water) are
  // hidden with CSS, so they're gone, not folded up. Clicking a building would still select it
  // (outline, details card): the view's callbacks object, which React sets again on every render,
  // is wrapped so onSelect(projectId) is dropped (onSelect(null) – clicking a car, the helicopter
  // or open ground – still goes through). The building's hover label keeps its name but loses
  // "Klik voor details". The keys 1–9 open the bottom bar's tools: stopped before the app's own
  // listener (on window, bubbling) sees them; not while walking (walk mode's weapons).
  const appUiHidden = () => !!settings.get('hideAppUi');
  let appUiStyle = null;
  function applyAppUi(early) {
    const on = appUiHidden();
    if (on && !appUiStyle) {
      appUiStyle = document.createElement('style');
      appUiStyle.id = 'sc-hide-app-ui';
      appUiStyle.textContent = '.hud .hz-tl, .hud .hz-bc, .info-card { display: none !important; }';
      (document.head || document.documentElement).appendChild(appUiStyle);
    } else if (!on && appUiStyle) { appUiStyle.remove(); appUiStyle = null; }
    const v = early ? null : findView();                          // (at page start the view isn't there yet)
    if (on && v && v.callbacks && v.callbacks.scOriginal && typeof v.callbacks.scOriginal.onSelect === 'function') {
      try { v.callbacks.scOriginal.onSelect(null); } catch {}       // a building that was selected: let go
    }
  }
  function wrapCallbacks(o) {
    if (!o || typeof o !== 'object' || o.scOriginal) return o;
    const w = Object.assign({}, o, { scOriginal: o });
    if (typeof o.onSelect === 'function') w.onSelect = function (id) { if (id != null && appUiHidden()) return undefined; return o.onSelect.apply(this, arguments); };
    return w;
  }
  function hookSelect(v) {
    if (!v || v.scSelectHooked) return;
    v.scSelectHooked = true;
    let cbs = wrapCallbacks(v.callbacks);
    try {
      Object.defineProperty(v, 'callbacks', { configurable: true, enumerable: true, get: () => cbs, set: (o) => { cbs = wrapCallbacks(o); } });
    } catch (e) { console.warn('[core] callbacks', e); }
    // the hover label: "Klik voor details" is a lie while details are off
    const tip = v.tooltip;
    if (tip && typeof MutationObserver === 'function') {
      new MutationObserver(() => {
        if (!appUiHidden()) return;
        for (const c of tip.children) if (c.textContent === 'Klik voor details') c.style.display = 'none';
      }).observe(tip, { childList: true });
    }
  }
  window.addEventListener('keydown', (e) => {
    if (!appUiHidden() || e.ctrlKey || e.metaKey || e.altKey || !/^[1-9]$/.test(e.key)) return;
    if (window.scWalk && window.scWalk.walking) return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    e.stopPropagation();
  }, true);
  settings.onChange('hideAppUi', () => applyAppUi());
  // the view turns up once the city is drawn: look for it until then (cheap), then apply
  const lookForView = setInterval(() => { if (findView()) { clearInterval(lookForView); applyAppUi(); } }, 500);
  applyAppUi(true);

  // ---------- the Stadstour off (setting 'stadstour') ----------
  // The app's tour is a route (/stadstour, reached by go('tour') from the tour button, the T key and
  // "Vanzelf starten" after idle minutes). Off: the button and its panel are hidden with CSS; the
  // T key is stopped before the app's listener (on window, bubbling) sees it; the tour's stored
  // settings (localStorage 'citysaver:tour') read back with auto start off – the stored value stays
  // as it was, so turning the setting on again brings it back; every pushState/replaceState to a
  // /stadstour address is turned into the city's address, and a page loaded on one starts in the city.
  // Runs at document-start, before the app reads the address and its settings.
  const tourOff = () => settings.get('stadstour') === false;
  const TOUR_KEY = 'citysaver:tour', TOUR_ROUTE = 'stadstour';
  const cityAddress = (url) => {
    if (url == null || !tourOff()) return url;
    let u;
    try { u = new URL(String(url), location.href); } catch { return url; }
    const parts = u.pathname.replace(/\/$/, '').split('/');
    if (parts[parts.length - 1] !== TOUR_ROUTE) return url;
    parts.pop();
    u.pathname = parts.join('/') + '/';
    if (u.hash === '#/' + TOUR_ROUTE) u.hash = '';
    return u.pathname + u.search + u.hash;
  };
  {
    const getItem = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      const v = getItem.call(this, key);
      if (key !== TOUR_KEY || !tourOff()) return v;
      let o = null;
      try { o = JSON.parse(v); } catch {}
      return JSON.stringify(Object.assign({}, o && typeof o === 'object' ? o : {}, { auto: false }));
    };
    const pushState = history.pushState, replaceState = history.replaceState;
    history.pushState = function (state, title, url) { return pushState.call(this, state, title, cityAddress(url)); };
    history.replaceState = function (state, title, url) { return replaceState.call(this, state, title, cityAddress(url)); };
    const here = location.pathname + location.search + location.hash;
    if (tourOff() && cityAddress(here) !== here) replaceState.call(history, history.state, '', cityAddress(here));
  }
  if (tourOff()) {
    const style = document.createElement('style');
    style.id = 'sc-hide-stadstour';
    style.textContent = '.tour-control:has(> [aria-controls="tour-panel"]) { display: none !important; }';
    (document.head || document.documentElement).appendChild(style);
  }
  window.addEventListener('keydown', (e) => {
    if (!tourOff() || e.ctrlKey || e.metaKey || e.altKey || !/^t$/i.test(e.key)) return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    e.stopPropagation();
  }, true);

  // ---------- small shared helpers ----------
  const isFacade = (m) => !!(m && m.map && typeof m.customProgramCacheKey === 'function' && m.customProgramCacheKey() === 'facade');
  // the building (group with userData.projectId) an object belongs to, or null
  function projectOf(o) { for (let p = o; p; p = p.parent) if (p.userData && p.userData.projectId !== undefined) return p; return null; }

  // ---------- shared shader hooks: the facade program and the rest of the world ----------
  // Scripts add GLSL to the app's Lambert shaders through onShader(family, part); the core wraps
  // the shaders once and puts every part's code into named slots, sorted by `order` (then by
  // registration), so scripts never wrap the same onBeforeCompile twice.
  //   family 'facade': the facade program (key 'facade'; also the dark clones and broken pieces,
  //     which wrap its onBeforeCompile). 'world': every other Lambert material that has the app's
  //     night code (vNightPos): the prototype's onBeforeCompile, and materials with one of their own.
  //   part = { id, order, uniforms: {…} | (material) → {…}, need: [strings the fragment shader must
  //   contain, else the part is left out], and code per slot }:
  //     vpars / vbegin / vproject: vertex, after common / begin_vertex / project_vertex;
  //     pars: fragment, after common; begin: first line of the fragment's main (before the app's
  //     code: may #define over its names); albedo: before alphamap_fragment (diffuseColor is final);
  //     normal: before lights_lambert_fragment; light: after lights_fragment_end;
  //     out: before opaque_fragment.
  //   Shared fragment globals: scNormalW (world-space shading normal; set to the geometric normal
  //   at the start of the normal slot – parts perturb it and set `normal` from it) and scRough
  //   (1.0 at the start of the albedo slot).
  // Register at page start (whenCore): a part added after the programs were compiled forces a
  // rebuild of every facade and world program.
  const SHADER_ANCHORS = {
    vpars: ['v', '#include <common>', 'after'], vbegin: ['v', '#include <begin_vertex>', 'after'], vproject: ['v', '#include <project_vertex>', 'after'],
    pars: ['f', '#include <common>', 'after'], begin: ['f', 'void main() {', 'after'], albedo: ['f', '#include <alphamap_fragment>', 'before'], normal: ['f', '#include <lights_lambert_fragment>', 'before'],
    light: ['f', '#include <lights_fragment_end>', 'after'], out: ['f', '#include <opaque_fragment>', 'before'],
  };
  const shaderParts = { facade: [], world: [] };
  let shaderSeq = 0, worldVer = 0, shaderSearched = 0, shaderWarned = false;
  const sh$ = { facade: null, late: false, rebuilt: 0, injected: 0, worldProto: null, worldFn: null, worldInjected: 0, worldRecompiled: 0, ownWrapped: 0, scans: 0, lastScan: -1e9, frame: 0 };
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const matsOf = (o) => (!o.material ? [] : Array.isArray(o.material) ? o.material : [o.material]);
  function onShader(family, part) {
    const list = shaderParts[family];
    if (!list || !part) return;
    list.push(Object.assign({ order: 50, seq: shaderSeq++ }, part));
    list.sort((a, b) => a.order - b.order || a.seq - b.seq);
    if (family === 'world') worldVer++;
    // added after the first compile: build the programs again with it
    if (family === 'facade' && sh$.injected && scene) shaderRebuild(scene);
    if (family === 'world' && sh$.worldInjected && scene) shaderRefreshWorld();
  }
  function shaderInject(family, sh, m) {
    const f = sh.fragmentShader, v = sh.vertexShader;
    const need = family === 'facade' ? ['vFacadeNormal', 'vNightPos'] : ['vNightPos'];
    const missing = need.find((x) => !f.includes(x)) || Object.values(SHADER_ANCHORS).find(([w, a]) => !(w === 'v' ? v : f).includes(a));
    if (missing) {
      if (family === 'facade' && !shaderWarned) { shaderWarned = true; console.warn('[core] facade shader changed (no ' + (missing[1] || missing) + '): no shader parts'); }
      return false;
    }
    const code = {};
    for (const k of Object.keys(SHADER_ANCHORS)) code[k] = '';
    code.pars = '\nvec3 scNormalW;\nfloat scRough;\n';
    code.albedo = '\nscRough = 1.0;\n';
    code.normal = family === 'facade' ? '\nscNormalW = normalize( vFacadeNormal );\n' : '\nscNormalW = normalize( ( vec4( normal, 0.0 ) * viewMatrix ).xyz );\n';
    for (const p of shaderParts[family]) {
      if (p.need && p.need.some((x) => !f.includes(x))) continue;   // the app's code it builds on isn't there
      const u = typeof p.uniforms === 'function' ? p.uniforms(m) : p.uniforms;
      if (u) Object.assign(sh.uniforms, u);
      for (const k of Object.keys(SHADER_ANCHORS)) if (p[k]) code[k] += `\n// ${p.id || 'part'}\n${p[k]}\n`;
    }
    let vv = v, ff = f;
    for (const [k, [w, a, where]] of Object.entries(SHADER_ANCHORS)) {
      if (!code[k]) continue;
      const rep = where === 'after' ? `${a}\n${code[k]}` : `${code[k]}\n${a}`;
      if (w === 'v') vv = vv.replace(a, rep); else ff = ff.replace(a, rep);
    }
    sh.vertexShader = vv; sh.fragmentShader = ff;
    return true;
  }
  // the facade: wrapped before its first compile (found by a look through the scene every 10th render)
  function shaderWrapFacade(m) {
    sh$.facade = m;
    const p = renderer && renderer.properties && renderer.properties.get(m);
    sh$.late = !!(p && p.currentProgram);
    const compile = m.onBeforeCompile;
    m.onBeforeCompile = function (sh, r) {
      compile.call(this, sh, r);
      if (shaderInject('facade', sh, this)) sh$.injected++;
    };
  }
  // Compiled before we saw it (Firefox can draw the city first), or a part came late: every facade
  // material shares the program by its key ('facade'). Disposing them all releases it; the next draw
  // compiles it again through the wrapper. Broken pieces have keys of their own ('facade+…').
  function shaderRebuild(s) {
    const seen = new Set();
    s.traverse((o) => { for (const m of matsOf(o)) if (!seen.has(m) && typeof m.customProgramCacheKey === 'function' && /^facade/.test(m.customProgramCacheKey())) seen.add(m); });
    for (const m of seen) m.dispose();
    sh$.rebuilt += seen.size; sh$.late = false;
    console.info(`[core] facade shader built again for ${seen.size} materials`);
  }
  // The app gives all its Lambert materials one onBeforeCompile on the class' prototype (the night
  // lights). That one is wrapped; its program cache key is the function's text, so the wrapper's
  // text carries a version: a part added later gives new programs.
  function shaderWrapWorld() {
    if (!classes() || !scene) return;
    let proto = K.Lambert.prototype;
    while (proto && !own(proto, 'onBeforeCompile')) proto = Object.getPrototypeOf(proto);
    if (!proto || own(proto, 'setValues')) return;               // the app hasn't set it (yet): that would be Material's
    if (proto.onBeforeCompile.__scWorld) return;
    const orig = proto.onBeforeCompile;
    const fn = function (sh, r) { orig.call(this, sh, r); if (shaderInject('world', sh, this)) sh$.worldInjected++; };
    fn.__scWorld = true;
    fn.toString = () => `scWorld ${worldVer} ${orig.toString()}`;
    proto.onBeforeCompile = fn;
    sh$.worldProto = proto; sh$.worldFn = fn;
    shaderRefreshWorld();
  }
  function shaderRefreshWorld() {
    if (!scene || !renderer) return;
    scene.traverse((o) => {
      for (const m of matsOf(o)) {
        if (!m.isMeshLambertMaterial || !(m.onBeforeCompile && m.onBeforeCompile.__scWorld)) continue;
        const p = renderer.properties.get(m);
        if (p && p.currentProgram) { m.needsUpdate = true; sh$.worldRecompiled++; }
      }
    });
  }
  // Lambert materials with an onBeforeCompile of their own that still call the app's night code (the
  // ground, which cuts out the water; the billboard): wrapped one by one, key '<old key>+scWorld<v>'.
  // Facade ('facade…') and our own ('sc-…') are skipped. The app sets the ground's function again
  // when the water changes: wrapped again then.
  function shaderScan(s) {
    s.traverse((o) => {
      for (const m of matsOf(o)) {
        if (!m.isMeshLambertMaterial || !own(m, 'onBeforeCompile') || m.onBeforeCompile.__scWorld) continue;
        const key = typeof m.customProgramCacheKey === 'function' ? m.customProgramCacheKey() : '';
        if (/^facade|^sc-/.test(key)) continue;
        const f = m.onBeforeCompile;
        const fn = function (sh, rr) { f.call(this, sh, rr); if (shaderInject('world', sh, this)) sh$.worldInjected++; };
        fn.__scWorld = true;
        m.onBeforeCompile = fn;
        m.customProgramCacheKey = () => key + '+scWorld' + worldVer;
        const p = renderer.properties.get(m);
        if (p && p.currentProgram) m.needsUpdate = true;
        sh$.ownWrapped++;
      }
    });
  }
  function shaderFind(s) {
    sh$.frame++;
    if (!sh$.worldFn || !sh$.worldProto.onBeforeCompile.__scWorld) { if (shaderSearched % 10 === 0) shaderWrapWorld(); }
    if (sh$.frame - sh$.lastScan >= (sh$.scans < 4 ? 15 : 120)) { sh$.lastScan = sh$.frame; sh$.scans++; shaderScan(s); }
    if (sh$.facade || (shaderSearched++ % 10)) return;
    s.traverse((o) => { if (!sh$.facade && o.material) for (const m of matsOf(o)) if (!sh$.facade && isFacade(m)) shaderWrapFacade(m); });
    if (sh$.facade && sh$.late) shaderRebuild(s);
  }
  const shaderState = () => ({
    found: !!sh$.facade, late: sh$.late, rebuilt: sh$.rebuilt, injected: sh$.injected,
    world: !!(sh$.worldProto && sh$.worldProto.onBeforeCompile.__scWorld), worldInjected: sh$.worldInjected,
    worldRecompiled: sh$.worldRecompiled, ownWrapped: sh$.ownWrapped,
    parts: { facade: shaderParts.facade.map((p) => p.id), world: shaderParts.world.map((p) => p.id) },
  });

  // ---------- lights out (destroyed buildings, broken street lamps) ----------
  // Most of the app's night light is not in the scene graph: the light pools under the street
  // lamps and the glow round every building are drawn into a "night map" (its own pass) from
  // view.staticLights, which view.gatherStaticLights() rebuilds from view.placed and view.lamps
  // whenever view.staticLightsDirty is set. Christmas bulbs and wall glows come from
  // view.syncLights() (view.entries, per project, when view.lightsDirty is set). The view (the
  // app's city class) is found through React: the canvas' container div belongs to a component
  // that keeps the view in a ref. Its methods are wrapped on that one instance: while they run,
  // the dark buildings and dead lamps are left out of the lists they read.
  // Street lamps: view.lamps (road lamps first – one instance each in view.lampPosts' pole and
  // head InstancedMeshes – then the highways' lamps, merged into the road mesh), their glow
  // sprites in view.lampGlow (one point per lamp, additive, colour in `aColor`).
  const darkIds = new Set();                                       // project ids whose lights are out
  const deadLamps = new Map();                                     // lamp key → 'out' | 'fell'
  const lampKey = (l) => Math.round(l.lightX * 100) + ',' + Math.round(l.lightZ * 100);
  let view = null;
  function findView() {
    if (view) return view;
    const el = renderer && renderer.domElement && renderer.domElement.parentElement;
    if (!el) return null;
    const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
    if (!key) return null;
    for (let f = el[key]; f; f = f.return) {
      for (let h = f.memoizedState; h && typeof h === 'object' && 'next' in h; h = h.next) {
        const v = h.memoizedState && h.memoizedState.current;
        if (v && typeof v === 'object' && 'staticLights' in v && v.nightMap && typeof v.gatherStaticLights === 'function') return (view = hookView(v));
      }
    }
    return null;
  }
  function hookView(v) {
    hookSelect(v);
    const gather = v.gatherStaticLights;
    v.gatherStaticLights = function () {
      if (!this.staticLightsDirty || (!darkIds.size && !deadLamps.size)) return gather.apply(this, arguments);
      const placed = this.placed, lamps = this.lamps;
      if (Array.isArray(placed)) this.placed = placed.filter((p) => !darkIds.has(p.id));
      if (Array.isArray(lamps)) this.lamps = lamps.filter((l) => !deadLamps.has(lampKey(l)));
      try { return gather.apply(this, arguments); } finally { this.placed = placed; this.lamps = lamps; }
    };
    if (typeof v.syncLights === 'function') {
      const sync = v.syncLights;
      v.syncLights = function () {
        if (!this.lightsDirty || !darkIds.size || !(this.entries instanceof Map)) return sync.apply(this, arguments);
        const entries = this.entries;
        this.entries = new Map([...entries].filter(([id]) => !darkIds.has(id)));
        try { return sync.apply(this, arguments); } finally { this.entries = entries; }
      };
    }
    // the app sets the lamps again when the roads change (posts first, then view.lamps, then the glow)
    const glow = v.lampGlow;
    if (glow && typeof glow.set === 'function') {
      const set = glow.set;
      glow.set = function () { const r = set.apply(this, arguments); try { darkenLamps(); } catch (e) { console.warn('[core] lamps', e); } return r; };
    }
    v.staticLightsDirty = true; v.lightsDirty = true;
    return v;
  }
  // dead lamps: glow sprite black (it adds light), head swapped for an unlit copy, a fallen one's post gone
  let M4 = null;
  function darkenLamps() {
    const v = view; if (!v || !deadLamps.size) return;
    const lamps = Array.isArray(v.lamps) ? v.lamps : [];
    const g = v.lampGlow && v.lampGlow.object && v.lampGlow.object.geometry, col = g && g.getAttribute('aColor');
    if (col) {
      let changed = false;
      lamps.forEach((l, i) => { if (i < col.count && deadLamps.has(lampKey(l)) && (col.getX(i) || col.getY(i) || col.getZ(i))) { col.setXYZ(i, 0, 0, 0); changed = true; } });
      if (changed) col.needsUpdate = true;
    }
    const posts = v.lampPosts && v.lampPosts.object; if (!posts) return;
    const own = posts.children.filter((c) => c.isInstancedMesh && !c.userData.scDarkHeads), poles = own[0], heads = own[1];
    if (!poles || !heads) return;
    M4 = M4 || new heads.matrix.constructor();
    let dark = posts.children.find((c) => c.userData.scDarkHeads);      // (view.lampPosts.set() clears the group: made again then)
    if (!dark) {
      const mat = heads.material.clone();                         // keeps the app's night-map shader patch (prototype)
      mat.emissiveIntensity = 0;
      dark = new heads.constructor(heads.geometry, mat, heads.count);
      dark.count = 0; dark.frustumCulled = false; dark.castShadow = dark.receiveShadow = true;
      dark.userData.scDarkHeads = true; dark.userData.slots = new Map();
      posts.add(dark);
    }
    const isZero = (mesh, i) => { mesh.getMatrixAt(i, M4); const e = M4.elements; return !e[0] && !e[1] && !e[2] && !e[5] && !e[10]; };
    const zero = (mesh, i) => { mesh.setMatrixAt(i, M4.makeScale(0, 0, 0)); mesh.instanceMatrix.needsUpdate = true; };
    const n = Math.min(heads.count, poles.count, lamps.length);
    for (let i = 0; i < n; i++) {
      const k = lampKey(lamps[i]), state = deadLamps.get(k);
      if (!state) continue;
      if (!isZero(heads, i)) {
        if (state === 'out' && dark.count < heads.count) { heads.getMatrixAt(i, M4); dark.setMatrixAt(dark.count, M4); dark.userData.slots.set(k, dark.count++); dark.instanceMatrix.needsUpdate = true; }
        zero(heads, i);
      }
      if (state === 'fell') {
        if (!isZero(poles, i)) zero(poles, i);
        const s = dark.userData.slots.get(k);
        if (s !== undefined) { zero(dark, s); dark.userData.slots.delete(k); }
      }
    }
  }
  // lightsOut(id | [ids]): those buildings' night glow, Christmas bulbs and wall glows go out
  function lightsOut(ids) {
    let n = 0;
    for (const id of [].concat(ids)) if (id !== undefined && id !== null && !darkIds.has(id)) { darkIds.add(id); n++; }
    const v = findView();
    if (n && v) { v.staticLightsDirty = true; v.lightsDirty = true; }
    return n;
  }
  // lampsOut(x, z, r, { fell }): street lamps within r tiles go out; fell (true, or fn(distance,
  // lamp) → true) knocks the post down as well (it vanishes). Returns how many changed.
  function lampsOut(x, z, r, opts = {}) {
    const v = findView(); if (!v || !Array.isArray(v.lamps)) return 0;
    let n = 0;
    for (const l of v.lamps) {
      const d = Math.hypot(l.lightX - x, l.lightZ - z);
      if (!(d <= r)) continue;
      const k = lampKey(l), was = deadLamps.get(k);
      const fell = typeof opts.fell === 'function' ? !!opts.fell(d, l) : !!opts.fell;
      if (was === 'fell' || (was && !fell)) continue;
      deadLamps.set(k, fell ? 'fell' : 'out'); n++;
    }
    if (n) { v.staticLightsDirty = true; darkenLamps(); }
    return n;
  }
  // darkFacade(material): a copy of the facade material without the lit windows (rubble, ruins)
  const darkMats = new WeakMap();
  function darkFacade(m) {
    if (!isFacade(m) || (m.userData && m.userData.scDark)) return m;
    let d = darkMats.get(m);
    if (!d) {
      d = m.clone();
      d.userData = Object.assign({}, m.userData, { scDark: true });
      const compile = m.onBeforeCompile;
      d.onBeforeCompile = function (sh, r) { compile.call(this, sh, r); sh.uniforms.uNight = { value: 0 }; };   // windows light up only when uNight > 0
      d.customProgramCacheKey = m.customProgramCacheKey;                 // same shader code; uniforms are per material
      darkMats.set(m, d);
    }
    return d;
  }
  // explosions break the bulbs of street lamps within their radius (the nuke does its own)
  onDamage((ev) => {
    if (ev && ev.kind === 'blast' && ev.source !== 'nuke' && ev.x !== undefined && ev.radius > 0) lampsOut(ev.x, ev.z, ev.radius);
    return null;
  });

  // ---------- craters: holes in the ground ----------
  // A crater is a bowl dug into the flat ground: craters.add({ x, z, r, depth }). The app's ground
  // and water planes get a hole cut by their shader ('crater-hole', a world part: vNightPos is the
  // world position) and a bowl mesh with a thrown-up rim takes their place. heightAt(x, z) is the
  // ground's height there (below 0 in the bowl, above it on the rim, 0 elsewhere): scripts that put
  // things on the ground read it. What stands on the app's instanced layers (roads, sidewalks,
  // trees) inside a hole is gone; traffic cars that drive in leave the road and fall in. Each new
  // crater is announced as 'sc:ground-changed' { x, z, r } (r: how far the ground changed).
  const CRATER_MAX = 8;            // holes the ground shader cuts at once (the oldest go first)
  const CRATER_LIP = 1.6;          // the thrown-up rim reaches this many radii out
  const CRATER_CREST = 1.12;       // the rim's crest, in radii
  const CRATER_G = 6;              // gravity for falling cars (tiles/s², like the rubble)
  const CRATER_CAR_Y = 0.002;      // a car's wheels stand this far above the ground
  const CRATER_CAR_TOP = 0.05;     // a car that lands on another lies this much higher
  const craterList = [];
  const holeData = new Float32Array(CRATER_MAX * 4);
  const holeU = { scHoles: { value: holeData }, scHoleN: { value: 0 } };
  const holeOn = (m) => m.__scHoleOn || (m.__scHoleOn = { value: 0 });    // per material: does it get the hole?
  onShader('world', {
    id: 'crater-hole', order: 5, need: ['vNightPos'],
    uniforms: (m) => ({ scHoles: holeU.scHoles, scHoleN: holeU.scHoleN, scHoleOn: holeOn(m) }),
    pars: `uniform vec4 scHoles[ ${CRATER_MAX} ];\nuniform int scHoleN;\nuniform float scHoleOn;`,
    begin: `if ( scHoleOn > 0.5 ) { for ( int i = 0; i < ${CRATER_MAX}; i++ ) { if ( i >= scHoleN ) break; vec2 scHoleD = vNightPos.xz - scHoles[ i ].xy; if ( dot( scHoleD, scHoleD ) < scHoles[ i ].z ) discard; } }`,
  });
  const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  // the height of one crater at (x, z): the bowl (1 − u^2.5, a little uneven round the rim) and the
  // rim (up to its crest, then down to nothing at CRATER_LIP radii)
  function craterShape(c, x, z) {
    const dx = x - c.x, dz = z - c.z, u = Math.hypot(dx, dz) / c.r;
    if (u >= CRATER_LIP) return 0;
    const a = Math.atan2(dz, dx);
    let j = 0; for (let k = 0; k < c.jag.length; k++) j += c.jag[k][0] * Math.sin((k + 2) * a + c.jag[k][1]);
    if (u < 1) return -c.depth * (1 + j * u) * (1 - Math.pow(u, 2.5));
    const rise = u < CRATER_CREST ? Math.sin((u - 1) / (CRATER_CREST - 1) * Math.PI / 2) : Math.pow((CRATER_LIP - u) / (CRATER_LIP - CRATER_CREST), 2);
    return c.lip * (1 + 2.5 * j) * rise;
  }
  // all craters together: the deepest hole, else the highest rim
  function craterHeight(x, z) {
    let lo = 0, hi = 0;
    for (const c of craterList) {
      if (Math.abs(x - c.x) > c.r * CRATER_LIP || Math.abs(z - c.z) > c.r * CRATER_LIP) continue;
      const h = craterShape(c, x, z);
      if (h < lo) lo = h; else if (h > hi) hi = h;
    }
    return lo < 0 ? lo : hi;
  }
  // the crater whose hole (x, z) is in (grown by `margin` tiles), or null
  function craterAt(x, z, margin = 0) {
    for (let i = craterList.length - 1; i >= 0; i--) { const c = craterList[i]; if (Math.hypot(x - c.x, z - c.z) < c.r + margin) return c; }
    return null;
  }
  // the ground's slope at (x, z): [dh/dx, dh/dz]
  function craterSlope(x, z) {
    const e = 0.02;
    return [(craterHeight(x + e, z) - craterHeight(x - e, z)) / (2 * e), (craterHeight(x, z + e) - craterHeight(x, z - e)) / (2 * e)];
  }
  function craterMesh(c) {
    const NA = Math.max(36, Math.min(144, Math.round(c.r * 18)));
    const U = [0, 0.15, 0.3, 0.45, 0.58, 0.7, 0.8, 0.88, 0.94, 0.98, 1, 1.04, 1.08, CRATER_CREST, 1.2, 1.3, 1.45, CRATER_LIP];
    const bottom = new K.Color('#2a231e'), wall = new K.Color('#4b3e33'), crest = new K.Color('#6e5b49'), edge = new K.Color('#7f7a5c'), tc = new K.Color();
    const colorAt = (u, n) => {
      if (u < 0.6) tc.copy(bottom).lerp(wall, u / 0.6); else if (u < CRATER_CREST) tc.copy(wall).lerp(crest, (u - 0.6) / (CRATER_CREST - 0.6)); else tc.copy(crest).lerp(edge, (u - CRATER_CREST) / (CRATER_LIP - CRATER_CREST));
      return tc.multiplyScalar(0.85 + 0.3 * n);
    };
    const pt = (i, k) => {
      const a = (k / NA) * Math.PI * 2, u = U[i], x = c.x + Math.cos(a) * u * c.r, z = c.z + Math.sin(a) * u * c.r;
      return [x, craterShape(c, x, z) + 0.006 * smoothstep(0.92, 1, u), z];
    };
    const P = [], N = [], C = [];
    const tri = (A, B, D, u) => {
      const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2], vx = D[0] - A[0], vy = D[1] - A[1], vz = D[2] - A[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1;
      if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; [B, D] = [D, B]; }
      const col = colorAt(u, Math.abs(Math.sin(A[0] * 12.9898 + A[2] * 78.233) * 43758.5453) % 1);
      for (const p of [A, B, D]) { P.push(p[0] - c.x, p[1], p[2] - c.z); N.push(nx / l, ny / l, nz / l); C.push(col.r, col.g, col.b); }
    };
    for (let i = 0; i < U.length - 1; i++) for (let k = 0; k < NA; k++) {
      const a = pt(i, k), b = pt(i, k + 1), d = pt(i + 1, k), e = pt(i + 1, k + 1), u = (U[i] + U[i + 1]) / 2;
      if (i > 0) tri(a, b, e, u);
      tri(a, e, d, u);
    }
    const g = new K.Geometry();
    g.setAttribute('position', new K.Attr(new Float32Array(P), 3));
    g.setAttribute('normal', new K.Attr(new Float32Array(N), 3));
    g.setAttribute('color', new K.Attr(new Float32Array(C), 3));
    const mesh = new K.Mesh(g, new K.Lambert({ vertexColors: true }));
    mesh.position.set(c.x, 0, c.z);
    mesh.name = 'sc-crater'; mesh.userData.scTerrain = true;
    mesh.castShadow = true; mesh.receiveShadow = true; mesh.raycast = () => {};
    return mesh;
  }
  function holeUpdate() {
    const list = craterList.slice(-CRATER_MAX);
    holeData.fill(0);
    list.forEach((c, i) => { const r = c.r * 0.995; holeData.set([c.x, c.z, r * r, 0], i * 4); });
    holeU.scHoleN.value = list.length;
  }
  // the app's ground and water: the two big planes straight under the scene
  function holeGround() {
    if (!scene) return;
    for (const o of scene.children) {
      const p = o.isMesh && o.geometry && o.geometry.parameters;
      if (p && p.width >= 1000 && p.height >= 1000) for (const m of matsOf(o)) holeOn(m).value = 1;
    }
  }
  // the app's instanced roads, sidewalks and trees inside a hole: gone (looked at again whenever the
  // app sets them; what it moves all the time – exhaust – is left alone)
  const eaten = new WeakMap();
  function eatInstances() {
    if (!M4 && K) M4 = new K.M4();
    if (!appLayers || !M4) return;
    for (const layer of appLayers.slice(0, -1)) {
      if (!layer || !layer.traverse) continue;
      layer.traverse((o) => {
        if (!o.isInstancedMesh || o.userData.cars || o.userData.scDarkHeads) return;
        const v = o.instanceMatrix.version, seen = eaten.get(o);
        if (seen && seen.key === v + ':' + craterList.length) { seen.moving = 0; return; }
        if (seen && seen.key.split(':')[1] === String(craterList.length) && ++seen.moving > 2) return;
        o.updateWorldMatrix(true, false);
        const w = o.matrixWorld.elements, e = M4.elements;
        let changed = false;
        for (let i = 0; i < o.count; i++) {
          o.getMatrixAt(i, M4);
          if (!e[0] && !e[5] && !e[10]) continue;
          const x = w[0] * e[12] + w[4] * e[13] + w[8] * e[14] + w[12], z = w[2] * e[12] + w[6] * e[13] + w[10] * e[14] + w[14];
          if (!craterAt(x, z, 0.2)) continue;
          o.setMatrixAt(i, M4.makeScale(0, 0, 0)); changed = true;
        }
        if (changed) o.instanceMatrix.needsUpdate = true;
        eaten.set(o, { key: o.instanceMatrix.version + ':' + craterList.length, moving: seen ? seen.moving : 0 });
      });
    }
  }
  function addCrater(o) {
    if (!classes() || !scene || !(o.r > 0)) return null;
    const rand = typeof o.random === 'function' ? o.random : Math.random;
    const c = { x: o.x, z: o.z, r: o.r, depth: o.depth ?? o.r * 0.4, lip: o.lip ?? (o.depth ?? o.r * 0.4) * 0.3,
      jag: [0, 1, 2, 3, 4].map(() => [0.03 + 0.04 * rand(), rand() * Math.PI * 2]) };
    craterList.push(c);
    c.mesh = craterMesh(c);
    scene.add(c.mesh);
    holeUpdate(); holeGround();
    lampsOut(c.x, c.z, c.r + 0.05, { fell: true });
    craterTick = 1;                                                // look at the roads and the traffic right away
    window.dispatchEvent(new CustomEvent('sc:ground-changed', { detail: { x: c.x, z: c.z, r: c.r * CRATER_LIP, crater: c } }));
    return c;
  }
  // a material that should get the holes too (a scorch mark lying on the ground)
  function cutMaterial(m) { for (const x of [].concat(m)) if (x) holeOn(x).value = 1; }

  // Traffic cars that drive into a hole leave the road: an own mesh (the car's batch geometry and
  // material) takes the car's place; it rolls over the edge, falls, slides down the bowl and stops
  // at the bottom. A hard landing kills whoever is in it. Other scripts' vehicles (police, ambulances,
  // fire engines) are handed over the same way with fall(mesh, { x, y, z, h, v, hard }): the script
  // stops moving that mesh; hard(x, z) runs once at a hard landing (the default kills 1–2 occupants).
  const fallers = [];
  const CRATER_FALLERS = 60;       // cars lying in craters at most (the oldest stays put, new ones are not taken)
  let craterTick = 0, carObjs = null;
  function carObjects() {
    const proxies = new Map(), batches = [];
    scene.traverse((o) => {
      if (o.userData && o.userData.car && typeof o.userData.car.index === 'number') proxies.set(o.userData.car.index, o);
      if (o.isInstancedMesh && Array.isArray(o.userData.cars)) batches.push(o);
    });
    return { proxies, batches };
  }
  function takeCar(car, i) {
    if (fallers.length >= CRATER_FALLERS) return;
    if (!carObjs || !carObjs.proxies.get(i)) carObjs = carObjects();
    const proxy = carObjs.proxies.get(i);
    const batch = proxy && carObjs.batches.find((b) => b.userData.cars.includes(i));
    if (!batch) return;
    proxy.updateWorldMatrix(true, false);
    const e = proxy.matrixWorld.elements;
    const mesh = new K.Mesh(batch.geometry, batch.material);
    mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.rotation.order = 'YXZ';
    mesh.name = 'sc-crater-car';
    scene.add(mesh);
    proxy.scale.setScalar(0.0001);
    const v = car.parked !== undefined ? 0 : Math.max(0, car.speed || 0);
    const empty = car.scAbandoned || car.scNuked;
    fall(mesh, { x: e[12], y: e[13], z: e[14], h: car.heading, v, hard: empty ? () => {} : undefined });
    car.scTaken = true; car.scFallen = true;
    Object.assign(car, { from: '100000,100000', to: '100000,100001', s: 0, lane: 1, prev: undefined, next: undefined, route: undefined, dest: undefined, side: undefined, parked: Infinity, speed: 0, passing: false, x: 100000, z: 100000 });
  }
  const killOccupants = (x, z) => { for (let n = 1 + (Math.random() < 0.5 ? 1 : 0); n > 0; n--) window.dispatchEvent(new CustomEvent('sc:kill', { detail: { x, z, cause: 'fall', who: 'occupant' } })); };
  function fall(mesh, o) {
    if (!mesh || fallers.length >= CRATER_FALLERS) return null;
    if (!mesh.parent && scene) scene.add(mesh);
    mesh.rotation.order = 'YXZ';
    const v = o.v || 0;
    const f = { mesh, x: o.x, y: o.y ?? 0.04, z: o.z, h: o.h || 0, vx: Math.cos(o.h || 0) * v, vz: Math.sin(o.h || 0) * v, vy: 0, pitch: 0, roll: 0, rest: false, hard: false, air: 0, onHard: o.hard || killOccupants };
    fallers.push(f);
    return f;
  }
  function stepFaller(f, dt) {
    const fx = Math.cos(f.h), fz = Math.sin(f.h), sx = -fz, sz = fx;
    f.vy -= CRATER_G * dt;
    f.x += f.vx * dt; f.y += f.vy * dt; f.z += f.vz * dt;
    // on the ground, or on a car that fell in before it
    let ground = craterHeight(f.x, f.z) + CRATER_CAR_Y;
    for (const o of fallers) if (o !== f && o.y < f.y - 0.01 && Math.abs(o.x - f.x) < 0.14 && Math.abs(o.z - f.z) < 0.14 && Math.hypot(o.x - f.x, o.z - f.z) < 0.12) ground = Math.max(ground, o.y + CRATER_CAR_TOP);
    let pitchTo, rollTo = f.roll;
    if (f.y <= ground) {
      const hit = -f.vy;
      f.y = ground; f.vy = hit > 0.6 ? hit * 0.15 : 0;
      if (hit > 1.2 && !f.hard) {
        f.hard = true;
        try { f.onHard(f.x, f.z); } catch (e) { console.warn('[core] crater landing', e); }
        for (let n = 0; n < 4; n++) puff(f.x, f.y + 0.03, f.z, { vx: (Math.random() - 0.5) * 0.6, vy: 0.1, vz: (Math.random() - 0.5) * 0.6, size: 0.12, life: 2.5, color: '#7a6a58' });
      }
      const [gx, gz] = craterSlope(f.x, f.z), s = gx * fx + gz * fz, sr = gx * sx + gz * sz;
      // rolls on its wheels: downhill along its length, hardly sideways
      let vf = f.vx * fx + f.vz * fz, vs = f.vx * sx + f.vz * sz;
      vf += -CRATER_G * s / (1 + s * s) * dt; vs += -CRATER_G * sr / (1 + sr * sr) * dt;
      vf *= Math.exp(-0.8 * dt); vs *= Math.exp(-5 * dt);
      f.vx = fx * vf + sx * vs; f.vz = fz * vf + sz * vs;
      pitchTo = Math.atan(s); rollTo = -Math.atan(sr);
      f.air = 0;
      if (Math.hypot(f.vx, f.vz) < 0.02 && Math.hypot(gx, gz) < 0.12 && !f.vy) f.rest = true;
    } else {
      f.air += dt;
      pitchTo = Math.max(-1.2, Math.min(0.3, Math.atan2(f.vy, Math.hypot(f.vx, f.vz) + 0.3)));   // nose down as it drops
    }
    const k = Math.min(1, dt * 8);
    f.pitch += (pitchTo - f.pitch) * k; f.roll += (rollTo - f.roll) * k;
    // cars in a crater push each other apart
    for (const o of fallers) {
      if (o === f) continue;
      const dx = f.x - o.x, dz = f.z - o.z, d = Math.hypot(dx, dz);
      if (d > 0 && d < 0.16 && Math.abs(f.y - o.y) < CRATER_CAR_TOP * 0.8) { const p = (0.16 - d) / 2; f.x += dx / d * p; f.z += dz / d * p; o.x -= dx / d * p; o.z -= dz / d * p; if (o.rest && p > 0.004) o.rest = false; }
    }
    f.mesh.position.set(f.x, f.y, f.z);
    f.mesh.rotation.set(f.roll, -f.h, f.pitch);
  }
  onFrame((dt) => {
    if (!craterList.length || !scene) return;
    if ((craterTick -= dt) <= 0) {
      craterTick = 1;
      holeGround();
      try { eatInstances(); } catch (e) { console.warn('[core] craters', e); }
      carObjs = null;
    }
    if (trafficCars) for (let i = 0; i < trafficCars.length; i++) {
      const car = trafficCars[i];
      if (!car || car.scTaken || car.scBurst || car.scFlat || car.scVaporized || !Number.isFinite(car.x)) continue;
      if (craterAt(car.x, car.z)) takeCar(car, i);
    }
    if (dt) for (const f of fallers) if (!f.rest) stepFaller(f, dt);
  });
  const craters = {
    add: addCrater, cut: cutMaterial, fall, heightAt: craterHeight, slopeAt: craterSlope, at: craterAt,
    list: () => craterList.slice(), fallers: () => fallers.slice(), get count() { return craterList.length; },
  };

  window.scCore = {
    version: '1.13',
    get renderer() { return renderer; },
    get scene() { return scene; },
    get camera() { return camera; },
    get overlay() { return overlay; },
    onRender(fn) { if (typeof fn === 'function') renderFns.push(fn); },
    onDraw(fn) { if (typeof fn === 'function') drawFns.push(fn); },
    onRenderer(fn) { if (typeof fn !== 'function') return; rendererFns.push(fn); if (renderer) try { fn(renderer); } catch (e) { console.warn('[core] renderer', e); } },
    onGeometryProto, app,
    classes,
    get city() { return city; },
    get cityVersion() { return cityVersion; },
    onCity(fn) { if (typeof fn === 'function') { cityFns.push(fn); if (city) try { fn(city); } catch (e) { console.warn('[core] city', e); } } },
    traffic: () => trafficCars,
    maxSpeed: () => MAX_SPEED, out, audio, onAudio, noise, warm, compile: compileFor, warmStats: () => ({ ...warmStats, pending: warmFns.filter((w) => !w.done).length }), onFrame, puff, smoke, smokeStats, bits, bitsStats, damage, onDamage, isFacade, projectOf, onShader, shaderState, facadeMaterial: () => sh$.facade,
    view: findView, lightsOut, lampsOut, darkFacade, isDark: (id) => darkIds.has(id), craters,
    settings, detail, blood, openSettings, menu,
  };
  // scripts that loaded before the core and are waiting for it
  const waiting = Array.isArray(window.scCoreWaiting) ? window.scCoreWaiting : [];
  window.scCoreWaiting = { push: (fn) => { try { fn(window.scCore); } catch (e) { console.warn('[core] waiting', e); } } };
  for (const fn of waiting) window.scCoreWaiting.push(fn);
})();
