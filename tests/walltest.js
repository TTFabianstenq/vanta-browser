'use strict';
process.env.VANTA_DATE = '2026-07-01T12:00:00'; // no Christmas looks in here
// Wallpapers: every one draws, colors can be changed (new tab page and Settings), are checked, saved and reset, and
// your own photo has no color controls. SHOT_OUT=<folder> also saves pictures.
// Run: node_modules\electron\dist\electron.exe tests\walltest.js <out.json>
const { app, webContents, dialog } = require('electron');
const path = require('path'); const fs = require('fs'); const os = require('os');
const OUT = process.argv[process.argv.length - 1];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vanta-wall-'));
app.setPath('userData', tmp);
fs.writeFileSync(path.join(tmp, 'vanta.json'), JSON.stringify({
  settings: { restoreSession: false, autoUpdate: false, adblock: false, ntpWallColors: { retro: { a: '#00FF88', b: '#0033ff', sat: 900, light: 100, speed: 'x' }, image: { a: '#ffffff', b: '#ffffff' }, silk: { a: 'red;}', b: '#000000' }, zzz: { a: '#ffffff', b: '#ffffff' } } },
}));
for (const f of ['default-browser-asked', 'taskbar-pin-asked']) fs.writeFileSync(path.join(tmp, f), '1');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
dialog.showMessageBox = async () => ({ response: 1 });
const errs = []; process.on('uncaughtException', (e) => errs.push(String(e.stack))); process.on('unhandledRejection', (e) => errs.push(`unhandled: ${e && e.stack || e}`));
app.on('web-contents-created', (_e, wc) => wc.on('console-message', (e) => { if (e.level === 'error' && !/ERR_|Failed to load resource/.test(e.message)) errs.push(`${wc.getURL().slice(-30)}: ${String(e.message).slice(0, 300)}`); }));
require(path.join(__dirname, '..', 'src', 'main.js'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const all = () => webContents.getAllWebContents().filter((w) => !w.isDestroyed());
const js = (wc, c) => Promise.race([wc.executeJavaScript(c), wait(10000).then(() => 'JS-TIMEOUT')]);
const until = async (fn, ms = 5000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await wait(80); } };
const out = { checks: {} };
const ok = (n, c, d) => { out.checks[n] = c ? 'PASS' : `FAIL ${d === undefined ? '' : JSON.stringify(d)}`; };
const SHOT = process.env.SHOT_OUT;
const grab = async (wc, n) => { if (SHOT) { await wait(500); fs.writeFileSync(path.join(SHOT, `${n}.jpg`), (await wc.capturePage()).toJPEG(88)); } };
const saved = () => JSON.parse(fs.readFileSync(path.join(tmp, 'vanta.json'), 'utf8')).settings.ntpWallColors;
// Average color and spread of what's on screen.
const look = async (wc) => { const b = (await wc.capturePage()).resize({ width: 120 }).toBitmap(); let r = 0, g = 0, bl = 0, min = 255, max = 0; const n = b.length / 4; for (let i = 0; i < b.length; i += 4) { bl += b[i]; g += b[i + 1]; r += b[i + 2]; const l = (b[i] + b[i + 1] + b[i + 2]) / 3; min = Math.min(min, l); max = Math.max(max, l); } return { r: r / n, g: g / n, b: bl / n, l: (r + g + bl) / n / 3, spread: max - min }; };
setTimeout(() => { errs.push('too slow'); out.errs = errs; fs.writeFileSync(OUT, JSON.stringify(out, null, 1)); app.exit(0); }, 150000);

app.whenReady().then(async () => {
  try {
    const tab = await until(() => all().find((w) => /^vanta:\/\/newtab/.test(w.getURL())), 15000);
    await until(() => js(tab, `document.body.classList.contains('live')`), 5000);
    const set = (k, v) => js(tab, `window.vanta.custom.set(${JSON.stringify(k)}, ${JSON.stringify(v)})`);
    const get = () => js(tab, `window.vanta.custom.get()`);
    const c0 = (await get()).wallColors;
    ok('colors from the file are checked', JSON.stringify(Object.keys(c0)) === '["retro"]' && c0.retro.a === '#00ff88' && c0.retro.sat === 200 && c0.retro.speed === 100, c0);
    const list = await js(tab, 'window.vantaWall.list.map((w) => w.id)');
    ok('there are plenty of wallpapers', list.length >= 16, list.length);
    const flat = []; const jobs = [];
    for (const w of list.filter((x) => x !== 'solid')) {
      await set('ntpWallpaper', w); await until(() => js(tab, `document.body.dataset.wall === '${w}' && document.body.classList.contains('live')`), 4000); await wait(350);
      const l = await look(tab); if (l.spread < 40) flat.push([w, l]);
      jobs.push(js(tab, 'window.__wallFrames')); await grab(tab, `w-${w}`);
    }
    ok('every wallpaper draws', !flat.length, flat);
    const f0 = await js(tab, 'window.__wallFrames'); await wait(1000); const f1 = await js(tab, 'window.__wallFrames');
    ok('they move', f1 - f0 > 8, [f0, f1]);

    // ── the Customize panel ──
    await set('ntpWallpaper', 'peaks'); await wait(300);
    await js(tab, `document.querySelector('#customize').click(); 1`); await until(() => js(tab, `!!document.querySelector('#cz .wcol')`), 3000);
    ok('every picture is drawn', await until(async () => (await js(tab, `document.querySelectorAll('.cz-wall.shot').length`)) === list.length - 1, 15000), await js(tab, `document.querySelectorAll('.cz-wall.shot').length`));
    await grab(tab, 'panel');
    const before = await look(tab);
    // Dragging shows it at once, letting go saves it.
    await js(tab, `(() => { const i = document.querySelector('#cz input[data-wc="a"]'); i.value = '#00ff00'; i.dispatchEvent(new Event('input', { bubbles: true })); const b = document.querySelector('#cz input[data-wc="b"]'); b.value = '#008800'; b.dispatchEvent(new Event('input', { bubbles: true })); })(); 1`);
    await wait(250); const during = await look(tab);
    ok('dragging a color shows it at once', during.g - during.r > before.g - before.r + 15 && !((await get()).wallColors.peaks), [before, during]);
    await js(tab, `(() => { const p = document.querySelector('.cz-body'); p.scrollTop = 220; window.was = p.scrollTop; const i = document.querySelector('#cz input[data-wc="light"]'); i.focus(); i.value = '60'; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); })(); 1`);
    await until(async () => (await get()).wallColors.peaks, 3000); await wait(300);
    const pk = (await get()).wallColors.peaks;
    ok('letting go saves it', pk && pk.a === '#00ff00' && pk.b === '#008800' && pk.light === 60, pk);
    ok('the panel stays where you were', (await js(tab, `document.querySelector('.cz-body').scrollTop === window.was && document.activeElement.dataset.wc === 'light'`)) === true);
    ok('other wallpapers keep theirs', (await get()).wallColors.retro.a === '#00ff88');
    await js(tab, `document.querySelector('#cz [data-pre]').click(); 1`); await until(async () => (await get()).wallColors.peaks.a === '#ff8a3d', 3000);
    ok('a preset changes the two colors only', (await get()).wallColors.peaks.a === '#ff8a3d' && (await get()).wallColors.peaks.light === 60);
    await js(tab, `document.querySelector('#cz [data-wcact="shuffle"]').click(); 1`); await wait(400);
    ok('surprise me picks something', /^#[0-9a-f]{6}$/.test((await get()).wallColors.peaks.a) && (await get()).wallColors.peaks.a !== '#ff8a3d');
    await grab(tab, 'panel-colored');
    await js(tab, `document.querySelector('#cz [data-wcact="reset"]').click(); 1`); await until(async () => !(await get()).wallColors.peaks, 3000); await wait(250);
    const after = await look(tab);
    ok('back to normal', !(await get()).wallColors.peaks && Math.abs(after.r - before.r) < 6 && Math.abs(after.g - before.g) < 6, [before, after]);
    ok('nonsense is refused', (await set('wallColors', { id: 'peaks', colors: { a: 'red', b: '#000000' } })) === false && (await set('wallColors', { id: 'image', colors: { a: '#ffffff', b: '#000000' } })) === false && (await set('wallColors', { id: '__proto__', colors: { a: '#ffffff', b: '#000000' } })) === false && (await set('ntpWallColors', {})) === false);
    // Speed 0 stands still.
    await set('wallColors', { id: 'peaks', colors: { a: '#f2b8a0', b: '#33507f', sat: 100, light: 100, speed: 0 } }); await wait(500);
    const s0 = await js(tab, 'window.__wallFrames'); await wait(600); ok('speed 0 stands still', (await js(tab, 'window.__wallFrames')) - s0 <= 1);
    await set('wallColors', { id: 'peaks', colors: null });

    // ── Plain ──
    await js(tab, `document.querySelector('.cz-x').click(); 1`);
    await set('ntpWallpaper', 'solid'); await set('wallColors', { id: 'solid', colors: { a: '#fff2cc', b: '#fff2cc' } }); await wait(500);
    const pl = await js(tab, `[getComputedStyle(document.querySelector('#wall')).backgroundColor, getComputedStyle(document.querySelector('#clock')).color, document.body.style.colorScheme].join('|')`);
    ok('Plain in a light color gets dark text', /255, 242, 204/.test(pl) && /light$/.test(pl), pl); await grab(tab, 'plain-light');
    await set('wallColors', { id: 'solid', colors: { a: '#101c3a', b: '#4a1030' } }); await wait(400);
    ok('and light text on a dark one', (await js(tab, 'document.body.style.colorScheme')) === 'dark'); await grab(tab, 'plain-dark');
    { const l = await look(tab); ok('fading into the second one', l.b > l.g + 12 && l.r > l.g + 12, l); }
    await set('wallColors', { id: 'solid', colors: null }); await wait(300);
    ok('Plain goes back to the theme', (await js(tab, `document.body.style.colorScheme + document.querySelector('#wall').style.background`)) === '');

    // ── light theme ──
    await set('themeBase', 'daylight'); await set('ntpWallpaper', 'topo'); await wait(800); await grab(tab, 'light-topo');
    ok('theme wallpapers are light on a light theme', (await look(tab)).l > 150, await look(tab));
    await set('ntpWallpaper', 'snow'); await wait(800); await grab(tab, 'light-snow');
    ok('picture wallpapers stay dark with light text', (await look(tab)).l < 130 && (await js(tab, `getComputedStyle(document.body).colorScheme`)) === 'dark');
    await set('themeBase', 'midnight'); await wait(300);

    // ── Settings ──
    await set('ntpWallpaper', 'clouds');
    await tab.loadURL('vanta://settings/#newtab').catch(() => {}); await until(() => js(tab, `!!document.querySelector('.wcol')`), 5000);
    ok('Settings draws them too', await until(async () => (await js(tab, `document.querySelectorAll('.wall-card .wc-prev.shot').length`)) === list.length - 1, 15000), await js(tab, `document.querySelectorAll('.wall-card .wc-prev.shot').length`));
    await js(tab, `document.querySelector('.wall-grid').scrollIntoView(); 1`); await grab(tab, 'settings');
    await js(tab, `document.querySelector('.wcol [data-pre]:nth-child(2)').click(); 1`); await wait(900);
    ok('and changes colors', (await js(tab, `window.vanta.settings.get().then((s) => s.settings.ntpWallColors.clouds)`) || {}).a === '#a5e8ff');
    await js(tab, `document.querySelector('.wcol').scrollIntoView({ block: 'center' }); 1`); await grab(tab, 'settings-colors');
    await until(() => { try { return saved().clouds; } catch { return 0; } }, 6000);
    ok('it is all saved', saved().clouds && saved().clouds.a === '#a5e8ff' && saved().retro && !saved().silk);
    // Your own photo: no color controls anywhere.
    const { nativeImage } = require('electron');
    const dir = path.join(tmp, 'pic'); fs.mkdirSync(dir); const pic = path.join(dir, 'p.png'); const bmp = Buffer.alloc(64 * 40 * 4, 120); fs.writeFileSync(pic, nativeImage.createFromBitmap(bmp, { width: 64, height: 40 }).toPNG());
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [pic] });
    await js(tab, `window.vanta.settings.action('uploadWallpaper')`); await wait(300); await tab.loadURL('vanta://settings/#newtab').catch(() => {}); await until(() => js(tab, `!!document.querySelector('.wall-grid')`), 5000); await wait(300);
    const st = await js(tab, `window.vanta.settings.get().then((s) => s.settings.ntpWallpaper)`);
    ok('no color controls for your photo in Settings', st === 'image' && !(await js(tab, `!!document.querySelector('.wcol')`)), st);
    await tab.loadURL('vanta://newtab/').catch(() => {}); await wait(700); await js(tab, `document.querySelector('#customize').click(); 1`); await wait(700);
    ok('nor on the new tab page', (await js(tab, `document.body.dataset.wall`)) === 'image' && !(await js(tab, `!!document.querySelector('.wcol')`)));
  } catch (e) { errs.push(String(e.stack)); }
  out.errs = errs;
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
  app.exit(0);
});
