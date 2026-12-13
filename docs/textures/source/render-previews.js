// Screenshots of preview.html for docs/textures.md: node render-previews.js <out dir> [shot:mode[:extra] …]
// Uses the repo's Playwright. With THREE_DIR=<path to an installed three@0.186.1> it serves three
// from there instead of unpkg.com.
'use strict';
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const OUT = path.resolve(process.argv[2] || 'shots');
const SHOTS = process.argv.slice(3).length ? process.argv.slice(3)
  : ['street:after', 'street:before', 'top:after', 'top:before', 'car:after', 'car:before', 'tree:after', 'tree:before', 'pom:after:pom=0', 'pom:after:pom=1'];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg' };
const srv = http.createServer((q, r) => {
  const p = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]));
  if (!p.startsWith(ROOT) || !fs.existsSync(p)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(r);
}).listen(8765);
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const pg = await b.newPage({ viewport: { width: 1400, height: 800 } });
  if (process.env.THREE_DIR) {
    await pg.route('https://unpkg.com/three@0.186.1/**', (route) => route.fulfill({
      path: path.join(process.env.THREE_DIR, new URL(route.request().url()).pathname.replace('/three@0.186.1/', '')),
      contentType: 'text/javascript',
    }));
  }
  pg.on('pageerror', (e) => console.log('  pageerror', e.message));
  for (const spec of SHOTS) {
    const [shot, mode, extra] = spec.split(':');
    await pg.goto(`http://localhost:8765/source/preview.html?shot=${shot}&mode=${mode}${extra ? '&' + extra : ''}`);
    await pg.waitForFunction('window.done === true', null, { timeout: 240000 });
    await pg.screenshot({ path: path.join(OUT, `${shot}-${mode}${extra ? '-' + extra.replace(/=/g, '') : ''}.png`) });
    console.log('shot', spec);
  }
  await b.close(); srv.close();
})();
