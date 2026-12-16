// ==UserScript==
// @name         Savings City – camera
// @namespace    savings-city-tweaks
// @version      1.0
// @description  A freer overview camera (needs the core): zoom much further in and out, turn and tilt the view with the right (or middle) mouse button and keep it there, and a choice between the app's orthographic view and a perspective one.
// @match        https://your-savings-city-host.example/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

/*
 * Works on the app's view (scCore.view()), on that instance only:
 * - zoom: zoomBy, zoomLimit and the zoom keys get wider limits; within the app's own limits its
 *   zoomBy still runs (with its sound).
 * - turning: right drag (view mode; in the road and water tools right is delete) and middle drag
 *   (always) set the app's own orbit flag (its Ctrl + left drag). orbitBy is replaced: the azimuth
 *   is kept by making azIndex fractional, the tilt by an `elevation` accessor that ignores the
 *   app's spring back to its default. Q/E still turn a quarter; Home puts the view back.
 * - projection: view.camera becomes a PerspectiveCamera with the same direction and the same
 *   height of view at the target, so picking, labels and sound follow without more changes.
 *   updateCamera runs the app's code on the orthographic camera and copies from it.
 * - far out the cameras move back from the target and the fog moves with them (placeHaze is
 *   wrapped: the app puts its camera 150 away with a far plane of 400 and sets the fog for that,
 *   also from updateDaylight).
 */
(function () {
  'use strict';

  const MIN_ZOOM = 0.03;          // view height = 16 / zoom tiles (app: 0.2 … 4)
  const MAX_ZOOM = 16;
  const MIN_TILT = 10;            // degrees above the ground (app: 15 … 80, springs back to 35)
  const MAX_TILT = 89.5;
  const TURN_SPEED = 0.006;       // radians per pixel of mouse movement
  const FOV = 40;                 // perspective: vertical field of view in degrees
  const APP_DIST = 150, APP_FAR = 400, APP_MIN_ZOOM = 0.2, APP_MAX_ZOOM = 4;
  const MARGIN = 40;              // tiles beyond the ground in view (buildings, mountains)
  const PERSP_FAR = 3000;

  const whenCore = (fn) => (window.scCore ? fn(window.scCore) : (window.scCoreWaiting = window.scCoreWaiting || []).push(fn));
  const rad = Math.PI / 180;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  let core = null, view = null, ortho = null, persp = null, tilt = 0, homeTilt = 0, fogShift = 0;
  const perspective = () => !!(core && core.settings && core.settings.get('projection') === 1);
  const walking = () => !!(window.scWalk && window.scWalk.walking);

  function makePerspective(v) {
    const xr = v.renderer && v.renderer.xr && v.renderer.xr.getCamera && v.renderer.xr.getCamera();
    const P = xr && Object.getPrototypeOf(xr.constructor.prototype).constructor;
    if (!P || !new P().isPerspectiveCamera) throw new Error('PerspectiveCamera not found');
    return new P(FOV, 1, 0.1, PERSP_FAR);
  }

  function fit(v) {
    const h = ortho.top - ortho.bottom;
    const dir = ortho.position.clone().sub(v.target).normalize();
    const reach = Math.min(2500, h / 2 / Math.tan(tilt) + h / 2 + MARGIN);
    const d = Math.max(APP_DIST, reach + 10);
    let shift = d - APP_DIST;
    if (d !== APP_DIST) {
      ortho.position.copy(v.target).addScaledVector(dir, d);
      ortho.far = Math.max(APP_FAR, d + reach);
      ortho.updateProjectionMatrix(); ortho.updateMatrixWorld();
    }
    if (perspective() && persp) {
      const pd = h / 2 / Math.tan((FOV * rad) / 2);
      persp.aspect = v.width / v.height;
      persp.position.copy(v.target).addScaledVector(dir, pd);
      persp.near = Math.max(0.005, pd * 0.02);
      persp.far = pd + PERSP_FAR;
      persp.lookAt(v.target);
      persp.updateProjectionMatrix(); persp.updateMatrixWorld();
      shift = pd - APP_DIST;
    }
    fogShift = shift;
    v.placeHaze();
  }

  function applyProjection() {
    if (!view || !persp) return;
    view.camera = perspective() ? persp : ortho;
    view.updateCamera();
  }

  function install(v) {
    view = v; ortho = v.camera; tilt = homeTilt = v.elevation;
    try { persp = makePerspective(v); } catch (e) { console.warn('[camera]', e); }
    Object.defineProperty(v, 'elevation', { configurable: true, get: () => tilt, set: () => {} });

    v.orbitBy = function (dx, dy) {
      this.az -= dx * TURN_SPEED;
      if (this.driving) this.driveOffset -= dx * TURN_SPEED;
      else this.azIndex = (this.az - Math.PI / 4) / (Math.PI / 2);
      tilt = clamp(tilt + dy * TURN_SPEED, MIN_TILT * rad, MAX_TILT * rad);
      this.updateCamera();
    };

    const limit = v.zoomLimit;
    v.zoomLimit = function () { return Math.max(limit.call(this), MAX_ZOOM); };
    const zoomBy = v.zoomBy;
    v.zoomBy = function (f, x = this.width / 2, y = this.height / 2) {
      if (this.zoom * f >= APP_MIN_ZOOM) return zoomBy.call(this, f, x, y);
      this.zoomGoal = undefined;
      const before = this.groundAt(x, y);
      this.zoom = clamp(this.zoom * f, MIN_ZOOM, this.zoomLimit());
      this.updateCamera();
      if (this.followPoint()) return;
      const after = this.groundAt(x, y);
      if (before && after) { this.target.add(before.sub(after)); this.updateCamera(); }
    };
    // the app clamps key zoom to its own limits: its frame sees no keys, we apply them
    const keys = v.zoomKeys;
    keys.values = () => [][Symbol.iterator]();
    core.onFrame((dt) => {
      let a = 0;
      for (const k of Map.prototype.values.call(keys)) a += k;
      if (!a || view.tour) return;
      view.zoomGoal = undefined;
      view.zoom = a > 0 ? Math.min(view.zoomLimit(), view.zoom * (1 + dt * 1.5)) : Math.max(MIN_ZOOM, view.zoom / (1 + dt * 1.5));
      view.updateCamera();
    });

    const haze = v.placeHaze;
    v.placeHaze = function () {
      haze.apply(this, arguments);
      if (fogShift && this.fog) { this.fog.near += fogShift; this.fog.far += fogShift; }
    };
    const update = v.updateCamera;
    v.updateCamera = function () {
      const cam = this.camera;
      this.camera = ortho;
      try { update.apply(this, arguments); } finally { this.camera = cam; }
      fit(this);
    };

    const el = v.renderer.domElement;
    window.addEventListener('pointerdown', (e) => {
      if (e.target !== el || !view.down || walking()) return;
      if (e.button === 1 || (e.button === 2 && view.mode && view.mode.kind === 'view')) view.down.orbit = true;
    });
    el.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Home' || e.ctrlKey || e.altKey || e.metaKey || walking() || view.driving) return;
      const t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      tilt = homeTilt;
      view.azIndex = Math.round(view.azIndex);
      view.updateCamera();
    });

    applyProjection();
  }

  whenCore((c) => {
    core = c;
    c.settings.define({ id: 'projection', label: 'Camera', options: ['Orthografisch', 'Perspectief'], value: 0, tab: 'Overig', group: 'Scherm',
      help: 'Orthografisch: zoals de app, zonder diepte. Perspectief: dichtbij is groter. Draaien en kantelen: rechter- of middelste muisknop slepen; Home zet de camera terug.' });
    c.settings.onChange('projection', applyProjection);
    const off = c.onFrame(() => {
      const v = c.view && c.view();
      if (!v || !v.camera || typeof v.updateCamera !== 'function' || typeof v.zoomBy !== 'function') return;
      off();
      try { install(v); } catch (e) { console.warn('[camera]', e); }
    });
  });

  window.scCamera = {
    get perspective() { return perspective(); },
    get tilt() { return tilt / rad; },
    set tilt(deg) { tilt = clamp(deg * rad, MIN_TILT * rad, MAX_TILT * rad); if (view) view.updateCamera(); },
    get camera() { return view && view.camera; },
  };
})();
