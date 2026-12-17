'use strict';
// Broad smoke test: every built-in page and Settings section, the main toolbar panels, normal and private
// tabs, hiding and showing the sidebars. Fails on any uncaught error or console error in Vanta's own pages.
// Run: node_modules\electron\dist\electron.exe tests\smoketest.js <out.json>
const { app, webContents, BrowserWindow, dialog } = require('electron');
const path = require('path'); const fs = require('fs'); const os = require('os'); const http = require('http');
const OUT = process.argv[process.argv.length - 1];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vanta-smoke-'));
app.setPath('userData', tmp);
fs.writeFileSync(path.join(tmp, 'vanta.json'), JSON.stringify({ settings: { restoreSession: false, autoUpdate: false } }));
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
dialog.showMessageBox = async () => ({ response: 1 }); // "Cancel" anything that asks
const errs = []; process.on('uncaughtException', (e) => errs.push(String(e.stack))); process.on('unhandledRejection', (e) => errs.push(`unhandled: ${e && e.stack || e}`));
const consoleErrs = [];
app.on('web-contents-created', (_e, wc) => wc.on('console-message', (e) => {
  if (e.level !== 'error') return;
  const url = wc.getURL();
  if (/^https?:/.test(url)) return; // websites' own errors aren't ours
  consoleErrs.push(`${url.replace(/^.*[\\/](ui[\\/])/, '$1').slice(0, 50)}: ${String(e.message).slice(0, 240)}`);
}));
const page = '<!doctype html><title>Smoke page</title><h1>Hello</h1><p>' + 'text '.repeat(400) + '</p>';
const srv = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end(page); }).listen(0, '127.0.0.1');
require(path.join(__dirname, '..', 'src', 'main.js'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const all = () => webContents.getAllWebContents().filter((w) => !w.isDestroyed());
const js = (wc, c) => Promise.race([wc.executeJavaScript(c), wait(10000).then(() => 'JS-TIMEOUT')]);
const out = { checks: {} };
const ok = (n, c, d) => { out.checks[n] = c ? 'PASS' : `FAIL ${d === undefined ? '' : JSON.stringify(d)}`; };
const load = (wc, url) => new Promise((r) => { const t = setTimeout(r, 8000); wc.once('did-finish-load', () => { clearTimeout(t); r(); }); wc.loadURL(url); });
app.whenReady().then(async () => {
  try {
    await wait(4000);
    const bw = BrowserWindow.getAllWindows().find((w) => w.isVisible());
    const ui = all().find((w) => /ui[\\/]index\.html$/.test(w.getURL()));
    const ov = all().find((w) => /ui[\\/]overlay\.html$/.test(w.getURL()));
    const activeTab = () => all().filter((w) => w !== ui && w !== ov && w.getType() !== 'remote' && !/overlay|index\.html/.test(w.getURL())).find((w) => w.isFocused && bw.contentView.children.some((v) => v.webContents === w)) ;
    const tab = all().find((w) => /^vanta:\/\/newtab/.test(w.getURL()));
    ok('new tab page loads', await js(tab, 'document.body.innerText.length > 0'));
    // Every built-in page.
    for (const p of ['history', 'passwords', 'settings']) {
      await load(tab, `vanta://${p}/`); await wait(700);
      const n = await js(tab, 'document.body.innerText.length');
      ok(`${p} page renders`, typeof n === 'number' && n > 40, n);
    }
    // Every Settings section.
    await load(tab, 'vanta://settings/'); await wait(600);
    const ids = await js(tab, `[...document.querySelectorAll('[data-section], nav a[href^="#"]')].map((a) => a.dataset.section || a.getAttribute('href').slice(1)).filter(Boolean)`);
    const sections = [...new Set(Array.isArray(ids) ? ids : [])];
    ok('settings lists sections', sections.length >= 10, ids);
    ok('settings shows Vanta Early Beta, no version number', (await js(tab, `document.getElementById('side-foot').textContent`)) === 'Vanta Early Beta');
    await js(tab, `location.hash = '#about'; 1`); await wait(400);
    const about = await js(tab, `document.body.innerText`);
    ok('about page: Vanta Early Beta, no Vanta version', /Vanta Early Beta/.test(about) && !about.includes('Vanta ' + require('electron').app.getVersion()), about.match(/.{0,30}Vanta \S+.{0,30}/g));
    const empty = [];
    for (const s of sections) {
      await js(tab, `location.hash = ${JSON.stringify('#' + s)}; 1`); await wait(350);
      const len = await js(tab, `(document.querySelector('main') || document.body).innerText.length`);
      if (!(len > 60)) empty.push(s);
    }
    ok('every settings section has content', !empty.length, empty);
    // A real page in a normal tab.
    const url = `http://127.0.0.1:${srv.address().port}/`;
    await load(tab, url); await wait(800);
    ok('web page loads', (await js(tab, 'document.title')) === 'Smoke page');
    const shot = await tab.capturePage();
    if (process.env.SMOKE_SHOT) fs.writeFileSync(process.env.SMOKE_SHOT, shot.toPNG());
    out.pageInfo = await js(tab, `({ bg: getComputedStyle(document.body).backgroundColor, scheme: getComputedStyle(document.documentElement).colorScheme, dark: matchMedia('(prefers-color-scheme: dark)').matches, url: location.href })`);
    const bmp = shot.toBitmap(); let bright = 0; for (let i = 0; i < bmp.length; i += 4 * 97) if (bmp[i] + bmp[i + 1] + bmp[i + 2] > 300) bright++;
    ok('web page is not black', bright > 50, bright);
    // Going back to a Vanta page uses the dark base again (no white flash behind it).
    await load(tab, 'vanta://newtab/'); await wait(900);
    const nb = (await tab.capturePage()).toBitmap(); let lit = 0, cnt = 0; for (let i = 0; i < nb.length; i += 4 * 97) { cnt++; if (nb[i] + nb[i + 1] + nb[i + 2] > 600) lit++; }
    ok('new tab page is not white', lit / cnt < 0.5, { lit, cnt });
    await load(tab, url); await wait(500);
    // Toolbar panels open without errors.
    const panels = { '#b-menu': '.menu, .vm, [role="menu"]', '#b-downloads': '.dlp, .downloads, .dl', '#b-vpn': '.vpp', '#shields': '.shp, .shields, .sh', '#b-ext': '.extp, .ext' };
    for (const [btn, sel] of Object.entries(panels)) {
      await js(ui, `document.querySelector(${JSON.stringify(btn)}) && document.querySelector(${JSON.stringify(btn)}).click(); 1`); await wait(800);
      const txt = await js(ov, `document.body.innerText.trim().length`);
      ok(`panel ${btn} opens`, txt > 5, txt);
      await js(ov, `(() => { const b = document.querySelector('.backdrop'); if (b) { b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); b.click(); } return 1; })()`);
      await wait(300);
    }
    // Hide and show the vertical tabs sidebar and the apps rail, then make sure the page still shows.
    for (const c of ['verticalTabs', 'appRail', 'appRail', 'verticalTabs']) { await js(ui, `cmd(${JSON.stringify(c)}); 1`); await wait(500); }
    const after = (await tab.capturePage()).toBitmap(); let b2 = 0; for (let i = 0; i < after.length; i += 4 * 97) if (after[i] + after[i + 1] + after[i + 2] > 300) b2++;
    ok('page still visible after hiding/showing sidebars', b2 > 50, b2);
    const bounds = all().filter((w) => w.getURL() === url).map((w) => { const v = bw.contentView.children.find((x) => x.webContents === w); return v ? v.getBounds() : null; })[0];
    ok('page has a real size', bounds && bounds.width > 400 && bounds.height > 200, bounds);
    // Private tab.
    await js(ui, `cmd('newPrivateTab'); 1`); await wait(1500);
    const priv = all().filter((w) => /^vanta:\/\/newtab/.test(w.getURL())).pop();
    ok('private tab opens', !!priv);
    if (priv) { await load(priv, url); await wait(600); ok('private tab loads a page', (await js(priv, 'document.title')) === 'Smoke page'); }
    ok('private pill shown', await js(ui, `!document.querySelector('#private-pill').hidden`));
    // Command palette.
    await js(ui, `cmd('palette'); 1`); await wait(700);
    ok('command palette opens', (await js(ov, 'document.body.innerText.trim().length')) > 5);
    void activeTab;
  } catch (e) { errs.push(String(e.stack)); }
  await wait(500);
  ok('no console errors in Vanta pages', !consoleErrs.length, consoleErrs.slice(0, 8));
  out.errs = errs;
  out.failed = Object.values(out.checks).filter((v) => v !== 'PASS').length;
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
  srv.close();
  app.exit(0);
});
