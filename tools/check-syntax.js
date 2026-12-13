#!/usr/bin/env node
// Syntax check: every userscript, tool and local script must parse (node --check).
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const files = [
  ...fs.readdirSync(ROOT).filter((f) => /\.user\.js$/.test(f)),
  ...['tools', 'local'].flatMap((d) => fs.readdirSync(path.join(ROOT, d)).filter((f) => f.endsWith('.js')).map((f) => path.join(d, f))),
];
const bad = [];
for (const f of files) {
  try { execFileSync(process.execPath, ['--check', path.join(ROOT, f)], { stdio: ['ignore', 'ignore', 'pipe'] }); }
  catch (e) { bad.push(`${f}\n${String(e.stderr || e.message).trim()}`); }
}
if (bad.length) { console.error('check-syntax: these files do not parse:\n' + bad.join('\n\n')); process.exit(1); }
console.log(`check-syntax: OK – ${files.length} files parse.`);
