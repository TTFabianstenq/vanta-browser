'use strict';
// Christmas looks: there from December 1 to January 6, gone after, and your own look comes back.
// SCENARIO=during (default) or after (Vanta starts in July with a Christmas look still in its file).
// SHOT_OUT=<folder> also saves pictures. Run: node_modules\electron\dist\electron.exe tests\seasontest.js <out.json>
const { app, webContents, dialog, BaseWindow } = require('electron');
const path = require('path'); const fs = require('fs'); const os = require('os');
const OUT = process.argv[process.argv.length - 1];
const AFTER = process.env.SCENARIO === 'after';
process.env.VANTA_DATE = AFTER ? '2027-07-01T12:00:00' : '2026-12-23T12:00:00';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vanta-season-'));
app.setPath('userData', tmp);
const own = { ntpWallpaper: 'retro', accent: 'rose', themeBase: 'forest', themeNight: 'forest' };
fs.writeFileSync(path.join(tmp, 'vanta.json'), JSON.stringify(AFTER
  ? { settings: { restoreSession: false, autoUpdate: false, adblock: false, ntpWallpaper: 'fireplace', accent: 'holly', themeBase: 'santa', themeNight: 'santa', themeDay: 'snowday' }, seasonBefore: { ntpWallpaper: 'image', accent: 'rose', themeBase: 'forest', themeNight: 'constructor', themeDay: 'santa' } }
  : { settings: { restoreSession: false, autoUpdate: false, adblock: false, ...own } }));
for (const f of ['default-browser-asked', 'taskbar-pin-asked']) fs.writeFileSync(path.join(tmp, f), '1');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
dialog.showMessageBox = async () => ({ response: 1 });
const errs = []; process.on('uncaughtException', (e) => errs.push(String(e.stack))); process.on('unhandledRejection', (e) => errs.push(`unhandled: ${e && e.stack || e}`));
app.on('web-contents-created', (_e, wc) => wc.on('console-message', (e) => { if ((e.level === 'error' || /wallpaper|shader|ERROR:/i.test(e.message)) && !/ERR_|Failed to load resource/.test(e.message)) errs.push(`${wc.getURL().slice(-30)}: ${String(e.message).slice(0, 400)}`); }));
require(path.join(__dirname, '..', 'src', 'main.js'));
const { inSeason, seasonYear, SEASON } = require('../src/season');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const all = () => webContents.getAllWebContents().filter((w) => !w.isDestroyed());
const js = (wc, c) => Promise.race([wc.executeJavaScript(c), wait(10000).then(() => 'JS-TIMEOUT')]);
const until = async (fn, ms = 5000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await wait(80); } };
const out = { checks: {} };
const ok = (n, c, d) => { out.checks[n] = c ? 'PASS' : `FAIL ${d === undefined ? '' : JSON.stringify(d)}`; };
const SHOT = process.env.SHOT_OUT;
const grab = async (wc, n) => { if (SHOT) { await wait(600); fs.writeFileSync(path.join(SHOT, `${n}.png`), (await wc.capturePage()).toPNG()); } };
const saved = () => JSON.parse(fs.readFileSync(path.join(tmp, 'vanta.json'), 'utf8')).settings;
const spread = async (wc) => { const b = (await wc.capturePage()).resize({ width: 120 }).toBitmap(); let min = 255, max = 0; for (let i = 0; i < b.length; i += 4) { const l = (b[i] + b[i + 1] + b[i + 2]) / 3; min = Math.min(min, l); max = Math.max(max, l); } return max - min; };
setTimeout(() => { errs.push('too slow'); out.errs = errs; fs.writeFileSync(OUT, JSON.stringify(out, null, 1)); app.exit(0); }, 100000);

app.whenReady().then(async () => {
  try {
    const tab = await until(() => all().find((w) => /^vanta:\/\/newtab/.test(w.getURL())), 15000);
    await until(() => js(tab, `document.body.classList.contains('live')`), 5000);
    const set = (k, v) => js(tab, `window.vanta.custom.set(${JSON.stringify(k)}, ${JSON.stringify(v)})`);
    const get = () => js(tab, `window.vanta.custom.get()`);
    if (AFTER) {
      const c = await get();
      ok('the old look is back at start', c.wallpaper === 'aurora' && c.accent === 'rose' && c.themeBase === 'forest', c);
      ok('nothing of it on offer', !c.season && !c.themes.some((t) => t.season) && !c.accents.some((a) => a.season));
      ok('and it can’t be set', !(await set('ntpWallpaper', 'xmaseve')) && !(await set('themeBase', 'santa')) && !(await set('accent', 'holly')) && (await get()).wallpaper === 'aurora');
      await set('season', 'on'); ok('not with the button either', (await get()).wallpaper === 'aurora');
      ok('no note', !(await js(tab, `!!document.querySelector('#season')`)));
      await js(tab, `document.querySelector('#customize').click()`); await wait(500);
      ok('no Christmas in Customize', !(await js(tab, `!!document.querySelector('.cz-season')`)));
    } else {
      const d = (s) => inSeason(new Date(`${s}T00:00:01`));
      ok('the dates', !d('2026-11-30') && d('2026-12-01') && d('2026-12-31') && d('2027-01-01') && d('2027-01-06') && !d('2027-01-07') && !d('2026-07-01'));
      ok('last minute counts', inSeason(new Date('2027-01-06T23:59:59')) && !inSeason(new Date('2027-01-07T00:00:00')));
      ok('January belongs to last Christmas', seasonYear(new Date('2027-01-03T00:00:00')) === 2026 && seasonYear(new Date('2026-12-03T00:00:00')) === 2026);
      ok('one switch turns it off', !inSeason(new Date('2026-12-24'), { ...SEASON, enabled: false }) && inSeason(new Date('2026-07-10'), { ...SEASON, from: [7, 1], to: [7, 31] }) && !inSeason(new Date('2026-08-01T00:00:00'), { ...SEASON, from: [7, 1], to: [7, 31] }));
      ok('note on the new tab page', await until(() => js(tab, `(document.querySelector('#season') || {}).innerText`)));
      await wait(1300); await grab(tab, 'x-note');
      if (SHOT) { BaseWindow.getAllWindows()[0].setBounds({ x: 0, y: 0, width: 1800, height: 1000 }); await wait(500); }
      const flat = [];
      for (const w of SEASON.walls) {
        await set('ntpWallpaper', w); await until(() => js(tab, `document.body.dataset.wall === '${w}'`)); await wait(500);
        const live = await js(tab, `document.body.classList.contains('live')`); const s = await spread(tab); if (!live || s < 40) flat.push([w, live, s]);
        if (SHOT) { await js(tab, `document.head.insertAdjacentHTML('beforeend', '<style id="bare">main, .w-side, #customize, #season, #w-tray { visibility: hidden !important }</style>')`); await grab(tab, `x-${w}`); await js(tab, `document.querySelector('#bare').remove()`); }
      }
      ok('all five draw', !flat.length, flat);
      const f0 = await js(tab, 'window.__wallFrames'); await wait(1500); const fps = ((await js(tab, 'window.__wallFrames')) - f0) / 1.5; ok('and move', fps > 5, fps); out.fps = fps;
      ok('note goes once you use one', await until(() => js(tab, `!document.querySelector('#season')`)));
      await set('season', 'back'); let c = await get();
      ok('back to my own', c.wallpaper === 'retro' && c.accent === 'rose' && c.themeBase === 'forest' && !c.season.on, c);
      await js(tab, `document.querySelector('#customize').click()`); await until(() => js(tab, `!!document.querySelector('.cz-season')`));
      ok('Customize has its own part', (await js(tab, `document.querySelectorAll('.cz-season .cz-wall').length + ',' + document.querySelectorAll('.cz-season .cz-theme').length + ',' + document.querySelectorAll('.cz-season .cz-accent').length`)) === '5,4,2');
      await js(tab, `document.querySelector('.cz-all').click()`); await until(async () => (await get()).season.on); c = await get();
      ok('dress up everything', c.wallpaper === 'xmaseve' && c.accent === 'holly' && c.themeBase === 'santa', c);
      ok('pictures in Customize', await until(() => js(tab, `document.querySelectorAll('.cz-season .cz-wall.shot').length === 5`), 8000));
      await grab(tab, 'x-customize'); await js(tab, `document.querySelector('.cz-x').click()`); await wait(400); await grab(tab, 'x-newtab');
      const ui = all().find((w) => /ui\/index\.html/.test(w.getURL())); await grab(ui, 'x-ui');
      await set('themeBase', 'snowday'); await set('accent', 'tinsel'); await grab(tab, 'x-light');
      await js(ui, `window.vanta.send('ui:command', 'settings')`); const st = await until(() => all().find((w) => /^vanta:\/\/settings/.test(w.getURL()))); await wait(900); await js(st, `location.hash = 'appearance'`); await wait(1200);
      ok('Settings has them', await js(st, `/Christmas looks/.test(document.body.innerText) && !!document.querySelector('.wall-card.w-fireplace') && !!document.querySelector('.theme-card[data-value="gingerbread"]')`)); await grab(st, 'x-settings');
      ok('saved', await until(() => saved().themeBase === 'snowday'));
      process.env.VANTA_DATE = '2027-01-07T00:00:05';
      ok('January 7: own look returns while open', await until(async () => { const s = await get(); return s.wallpaper === 'retro' && s.accent === 'rose' && s.themeBase === 'forest' && !s.season; }), await get());
      ok('new tab page follows', await until(() => js(tab, `document.body.dataset.wall === 'retro'`)));
      ok('Settings too', await until(() => js(st, `!/Christmas looks/.test(document.body.innerText) && !document.querySelector('.wall-card.w-fireplace')`)));
      ok('and it’s saved', await until(() => { const s = saved(); return Object.keys(own).every((k) => s[k] === own[k]); }), saved());
      process.env.VANTA_DATE = '2027-12-01T00:00:05';
      ok('next December it’s there again', await until(async () => { const s = await get(); return s.season && s.season.hint && s.wallpaper === 'retro'; }));
    }
  } catch (e) { errs.push(String(e.stack)); }
  out.errs = errs; fs.writeFileSync(OUT, JSON.stringify(out, null, 1)); app.exit(0);
});
