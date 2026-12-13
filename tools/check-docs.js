#!/usr/bin/env node
// Docs check: README.md and docs/ say how things work now, not how they got there (AGENTS.md →
// "Docs are a rulebook, not a log"). Flags release history: script versions in headings or
// parentheses ("(core 1.3)", "walk mode 1.48"), "since 1.2", dated "since 25 Nov", "Fixed:",
// "no longer", "used to", "before 1.3", "as before", "(new)". History lives in git.
// Also: README's script table has a row per script whose text is the script's @description.
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const files = ['README.md', 'CONTEXT.md', ...['docs', 'docs/context'].flatMap((d) =>
  fs.readdirSync(path.join(ROOT, d)).filter((f) => f.endsWith('.md')).map((f) => d + '/' + f))];
const SCRIPT = '(?:core|walk mode|residents|cops|buildings|graphics|landmarks|services|drive|meteors|aliens|snap|nuke|loader|rocket launcher|flamethrower|minigun|yuletide|black hole|balloon|cryo|skinner|c4|monster|billboard|fireworks|weather|seasons|night|time)';
const RULES = [
  [new RegExp(`\\b${SCRIPT} \\d+\\.\\d+`, 'i'), 'a script version'],
  [/\b(?:since|before) (?:v?\d+\.\d+|\d{1,2} (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))/i, 'a "since/before" version or date'],
  [/\bfixed:|\bwas fixed\b/i, '"fixed:"'],
  [/\bno longer\b/i, '"no longer"'],
  [/\bused to\b/i, '"used to"'],
  [/\bas before\b/i, '"as before"'],
  [/\(new\)|\bnew setting\b/i, '"new"'],
];
// README's install section names the loader's own update mechanics, not history.
const problems = [];
for (const f of files) {
  const lines = fs.readFileSync(path.join(ROOT, f), 'utf8').split(/\r?\n/);
  let fence = false;
  lines.forEach((line, i) => {
    if (/^\s*```/.test(line)) fence = !fence;
    if (fence || /^\| `savings-city-/.test(line)) return;   // script rows: checked below
    for (const [re, what] of RULES) if (re.test(line)) { problems.push(`${f}:${i + 1}: ${what}: ${line.trim().slice(0, 100)}`); break; }
  });
}
// README's script table: one row per script, its text = the script's @description (the single source)
const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
for (const f of fs.readdirSync(ROOT).filter((n) => /^savings-city-.*\.user\.js$/.test(n) && n !== 'savings-city-after-dark.user.js')) {
  const desc = (fs.readFileSync(path.join(ROOT, f), 'utf8').match(/^\/\/ @description\s+(.*)$/m) || [])[1];
  const row = readme.split(/\r?\n/).find((l) => l.startsWith('| `' + f + '` |'));
  if (!row) problems.push(`README.md: no row for ${f} in the script table`);
  else if (desc && !row.endsWith(' | ' + desc.trim().replace(/\|/g, '\\|') + ' |')) problems.push(`README.md: the row for ${f} must end with its @description`);
}
if (problems.length) {
  console.error(`check-docs: release history in the docs (it belongs in git; AGENTS.md → "Docs are a rulebook, not a log"):`);
  for (const p of problems) console.error('  ' + p);
  process.exit(1);
}
console.log(`check-docs: OK – ${files.length} files.`);
