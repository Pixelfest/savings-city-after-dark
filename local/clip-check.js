#!/usr/bin/env node
// Clipping check for the AK-47's reload pose (walk mode): samples the hands and forearms along the
// keyframes (AK_HAND_KEYS, AK_ELBOW_KEYS, AK_RHAND_KEYS, AK_RELBOW_KEYS) and reports every share of
// the reload where one sits inside a solid part of the gun. Run it before looking at a pose in the
// browser. Contact where a hand holds something (handguard, grip, magazine) is expected.
//
//   node local/clip-check.js [margin]     margin: tiles a point must be inside to count (default 0.004)
// The gun's boxes below mirror the model in makeGun(): change both together.
'use strict';
const path = require('path');
const src = require('fs').readFileSync(path.join(__dirname, '..', 'savings-city-walk-mode.user.js'), 'utf8'), M = +(process.argv[2] || 0.004);
const grab = (n) => eval('(' + src.match(new RegExp('const ' + n + ' = (\\[[\\s\\S]*?\\]\\]);'))[1] + ')');
const H = grab('AK_HAND_KEYS'), E = grab('AK_ELBOW_KEYS'), RH = grab('AK_RHAND_KEYS'), RE = grab('AK_RELBOW_KEYS');
function keyed(keys, f) { if (f <= keys[0][0]) return keys[0].slice(1); for (let i = 1; i < keys.length; i++) if (f <= keys[i][0]) { const a = keys[i-1], b = keys[i], u = (f-a[0])/(b[0]-a[0]||1), k = u*u*(3-2*u); return a.slice(1).map((v,j)=>v+(b[j+1]-v)*k); } return keys[keys.length-1].slice(1); }
const gun = { receiver: [[0,0,-0.07],[0.034,0.04,0.2]], dustcover: [[0,0.025,-0.06],[0.031,0.012,0.165]], trunnion: [[0,0.006,-0.175],[0.038,0.048,0.03]],
  sightblock: [[0,0.034,-0.172],[0.022,0.014,0.03]], grip: [[0,-0.065,0.012],[0.026,0.075,0.034]], guard: [[0,-0.034,-0.034],[0.011,0.024,0.06]],
  magtop: [[0,-0.06,-0.1],[0.022,0.08,0.05]], upperhg: [[0,0.03,-0.25],[0.03,0.022,0.12]], lowerhg: [[0,-0.01,-0.25],[0.04,0.034,0.13]], stock: [[0,-0.016,0.1],[0.032,0.05,0.14]] };
const inside = (p, [c, s]) => Math.abs(p[0]-c[0]) < s[0]/2 - M && Math.abs(p[1]-c[1]) < s[1]/2 - M && Math.abs(p[2]-c[2]) < s[2]/2 - M;
const LB = [[[0,0,0],[0.05,0.036,0.06]], [[-0.019,0.026,0],[0.011,0.034,0.055]], [[0.024,0.02,-0.002],[0.01,0.022,0.05]]];
const RB = [[[0,0,0],[0.044,0.062,0.054]], [[-0.02,0.046,-0.02],[0.011,0.026,0.05]], [[0.002,-0.003,-0.032],[0.042,0.04,0.02]]];
const hits = {};
const boxPts = (boxes, c0, roll) => { const out = [], cr = Math.cos(roll), sr = Math.sin(roll); for (const [c, s] of boxes) for (const a of [-0.5,0,0.5]) for (const b of [-0.5,0,0.5]) for (const d of [-0.5,0,0.5]) { const x = c[0]+a*s[0], y = c[1]+b*s[1]; out.push([c0[0]+x*cr-y*sr, c0[1]+x*sr+y*cr, c0[2]+c[2]+d*s[2]]); } return out; };
// the forearm from the wrist (its first stretch is inside the hand, skipped) to the elbow
const armPts = (w, e, r) => { const out = []; for (let t = 0.15; t <= 1; t += 0.05) { const q = [0,1,2].map((i) => w[i] + (e[i]-w[i])*t); for (const o of [[0,0],[r,0],[-r,0],[0,r],[0,-r]]) out.push([q[0]+o[0], q[1]+o[1], q[2]]); } return out; };
for (let f = 0; f <= 1.0001; f += 0.01) {
  const h = keyed(H, f), e = keyed(E, f), rh = keyed(RH, f), re = keyed(RE, f);
  const groups = { lhand: boxPts(LB, h, h[3]), larm: armPts([h[0], h[1], h[2]+0.028], e, 0.022), rhand: boxPts(RB, rh, 0), rarm: armPts([rh[0], rh[1]-0.025, rh[2]+0.03], re, 0.03) };
  const rest = f < 0.12 || f > 0.92;
  for (const [who, pts] of Object.entries(groups)) for (const p of pts) for (const [name, b] of Object.entries(gun)) {
    if (who === 'lhand' && (name === 'upperhg' || name === 'lowerhg') && (f < 0.12 || f > 0.63)) continue;   // holds the handguard
    if (who === 'rhand' && (name === 'grip' || name === 'guard') && (f < 0.52 || f > 0.88)) continue;          // holds the grip
    if (inside(p, b)) { const k = who + '→' + name; (hits[k] = hits[k] || new Set()).add(f.toFixed(2)); }
  }
}
for (const [k, v] of Object.entries(hits)) console.log(k, [...v].join(' '));
console.log('done');
