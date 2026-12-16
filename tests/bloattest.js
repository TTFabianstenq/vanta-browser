'use strict';
// Clear Bloat: removes caches (web cache, offline caches) and shows the space freed, but keeps
// cookies (logins), local storage, IndexedDB and history.
// Run: node_modules\electron\dist\electron.exe tests\bloattest.js <out.json>
const { app, webContents } = require('electron');
const path = require('path'); const fs = require('fs'); const os = require('os'); const http = require('http');
const OUT = process.argv[process.argv.length - 1];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vanta-bloat-'));
app.setPath('userData', tmp);
fs.writeFileSync(path.join(tmp, 'vanta.json'), JSON.stringify({ settings: { restoreSession: false, autoUpdate: false } }));
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
const errs = []; process.on('uncaughtException', (e) => errs.push(String(e.stack)));
const big = Buffer.alloc(6 * 1024 * 1024, 7);
const srv = http.createServer((q, r) => {
  if (q.url.startsWith('/big')) { r.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'public, max-age=86400' }); return r.end(big); }
  r.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'login=kept; Max-Age=86400; Path=/' }); r.end('<!doctype html><title>Site</title><p>site</p>');
}).listen(0, '127.0.0.1');
require(path.join(__dirname, '..', 'src', 'main.js'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const all = () => webContents.getAllWebContents().filter((w) => !w.isDestroyed());
const js = (wc, c) => Promise.race([wc.executeJavaScript(c), wait(15000).then(() => 'JS-TIMEOUT')]);
const out = { checks: {} };
const ok = (n, c, d) => { out.checks[n] = c ? 'PASS' : `FAIL ${d === undefined ? '' : JSON.stringify(d)}`; };
const load = (wc, url) => new Promise((r) => { const t = setTimeout(r, 8000); wc.once('did-finish-load', () => { clearTimeout(t); r(); }); wc.loadURL(url); });
const mb = (s) => { const m = /Using ([\d.]+) (GB|MB|KB|bytes)/.exec(s || ''); return m ? Number(m[1]) * { GB: 1024, MB: 1, KB: 1 / 1024, bytes: 1 / 1048576 }[m[2]] : null; };
app.whenReady().then(async () => {
  try {
    await wait(4000);
    const tab = all().find((w) => /^vanta:\/\/newtab/.test(w.getURL()));
    const site = `http://127.0.0.1:${srv.address().port}/`;
    await load(tab, site); await wait(500);
    // Fill the caches and the things that must stay.
    await js(tab, `(async () => {
      for (let i = 0; i < 4; i++) await fetch('/big' + i + '.bin').then((r) => r.arrayBuffer());
      const c = await caches.open('offline'); await c.put('/offline-copy', new Response(new Uint8Array(8 * 1024 * 1024)));
      localStorage.setItem('kept', 'yes');
      await new Promise((res, rej) => { const q = indexedDB.open('keepdb', 1); q.onupgradeneeded = () => q.result.createObjectStore('s'); q.onsuccess = () => { const tx = q.result.transaction('s', 'readwrite'); tx.objectStore('s').put('yes', 'k'); tx.oncomplete = res; }; q.onerror = rej; });
      return 1; })()`);
    await wait(2500);
    await load(tab, 'vanta://settings/#data'); await wait(1500);
    const rowText = () => js(tab, `(() => { const r = [...document.querySelectorAll('.row, .item, [class*="row"]')].find((x) => x.innerText.trim().startsWith('Clear Bloat')); return r ? r.innerText : ''; })()`);
    let row = await rowText();
    for (let i = 0; i < 10 && !/Using/.test(row); i++) { await wait(700); row = await rowText(); }
    const before = mb(row);
    ok('settings shows how much bloat there is', before !== null && before >= 20, row);
    ok('says what stays', /logins, history, passwords, bookmarks and settings stay/.test(row), row);
    const toasts = [];
    await js(tab, `(() => { const o = new MutationObserver(() => { const t = document.querySelector('.toast, #toast'); if (t && t.textContent) window.__t = t.textContent; }); o.observe(document.body, { subtree: true, childList: true, characterData: true }); return 1; })()`);
    await js(tab, `document.querySelector('[data-action="clearBloat"]').click(); 1`);
    for (let i = 0; i < 30; i++) { await wait(500); const t = await js(tab, 'window.__t || ""'); if (t) { toasts.push(t); break; } }
    ok('toast says how much was cleared', /Cleared \d+(\.\d)? (MB|GB) of bloat/.test(toasts[0] || ''), toasts);
    await wait(800);
    row = await rowText();
    const after = mb(row);
    ok('bloat size dropped a lot', after !== null && before !== null && after < before / 2, { before, after, row });
    // What must stay.
    await load(tab, site); await wait(600);
    const kept = await js(tab, `(async () => ({
      cookie: document.cookie, ls: localStorage.getItem('kept'), offline: (await caches.keys()).length,
      idb: await new Promise((res) => { const q = indexedDB.open('keepdb', 1); q.onsuccess = () => { try { const g = q.result.transaction('s').objectStore('s').get('k'); g.onsuccess = () => res(g.result); g.onerror = () => res(null); } catch { res(null); } }; q.onerror = () => res(null); }),
    }))()`);
    ok('offline caches cleared', kept.offline === 0, kept);
    ok('login cookie kept', /login=kept/.test(kept.cookie), kept);
    ok('local storage kept', kept.ls === 'yes', kept);
    ok('IndexedDB kept', kept.idb === 'yes', kept);
    await load(tab, 'vanta://history/'); await wait(800);
    ok('history kept', /127\.0\.0\.1|Site/.test(await js(tab, 'document.body.innerText')));
    // Pressing it again right away has nothing big left to clear.
    await load(tab, 'vanta://settings/#data'); await wait(1200);
    const again = await js(tab, `window.vanta.settings.action('clearBloat')`);
    ok('second run frees little', again && again.ok && again.freed < 2 * 1048576, again);
  } catch (e) { errs.push(String(e.stack)); }
  out.errs = errs;
  out.failed = Object.values(out.checks).filter((v) => v !== 'PASS').length;
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
  srv.close();
  app.exit(0);
});
