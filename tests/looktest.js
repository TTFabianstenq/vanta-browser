'use strict';
process.env.VANTA_DATE = '2026-07-01T12:00:00'; // no Christmas looks in here
// The look of Vanta: floating pages, the site's color, tab animations, sounds and live wallpapers, and that
// each of them can be turned off. No sound is really played.
// Run: node_modules\electron\dist\electron.exe tests\looktest.js <out.json>
const { app, webContents, BrowserWindow, dialog } = require('electron');
const path = require('path'); const fs = require('fs'); const os = require('os'); const http = require('http');
const OUT = process.argv[process.argv.length - 1];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vanta-look-'));
app.setPath('userData', tmp);
fs.writeFileSync(path.join(tmp, 'vanta.json'), JSON.stringify({ settings: { restoreSession: false, autoUpdate: false, sounds: true }, stats: { blocked: 1234, upgraded: 5, paramsStripped: 6, cookiesBlocked: 7 } }));
for (const f of ['default-browser-asked', 'taskbar-pin-asked']) fs.writeFileSync(path.join(tmp, f), '1');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('mute-audio');
dialog.showMessageBox = async () => ({ response: 1 });
const errs = []; process.on('uncaughtException', (e) => errs.push(String(e.stack))); process.on('unhandledRejection', (e) => errs.push(`unhandled: ${e && e.stack || e}`));
app.on('web-contents-created', (_e, wc) => wc.on('console-message', (e) => { if (e.level === 'error' && !/^https?:/.test(wc.getURL())) errs.push(`${wc.getURL().slice(-30)}: ${String(e.message).slice(0, 300)}`); }));
const srv = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(`<!doctype html><title>Site</title>${q.url === '/red' ? '<meta name="theme-color" content="#ff0033">' : q.url === '/gray' ? '<meta name="theme-color" content="#222222">' : ''}<p>page`); }).listen(0, '127.0.0.1');
require(path.join(__dirname, '..', 'src', 'main.js'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const all = () => webContents.getAllWebContents().filter((w) => !w.isDestroyed());
const js = (wc, c) => Promise.race([wc.executeJavaScript(c), wait(10000).then(() => 'JS-TIMEOUT')]);
const out = { checks: {} };
const ok = (n, c, d) => { out.checks[n] = c ? 'PASS' : `FAIL ${d === undefined ? '' : JSON.stringify(d)}`; };
app.whenReady().then(async () => {
  try {
    await wait(4000);
    const bw = BrowserWindow.getAllWindows().find((w) => w.isVisible());
    const ui = all().find((w) => /ui[\\/]index\.html$/.test(w.getURL()));
    const tab = all().find((w) => /^vanta:\/\/newtab/.test(w.getURL()));
    const url = `http://127.0.0.1:${srv.address().port}`;
    const newest = () => all().filter((w) => /^vanta:\/\/newtab/.test(w.getURL())).sort((a, b) => b.id - a.id)[0];
    const viewOf = (wc) => bw.contentView.children.find((v) => v.webContents === wc);
    const played = async () => { const r = await js(ui, 'window.__s.splice(0)'); return r; };
    await js(ui, 'window.__s = []; Sound.play = (n) => { window.__s.push(n); return true; }; 1');

    // Settings are changed the way a person does: on the settings page.
    await js(ui, `cmd('newTab'); 1`); await wait(700);
    const set = newest(); await set.loadURL('vanta://settings/#appearance'); await wait(900);
    const setting = async (k, v) => { const r = await js(set, `vanta.settings.set(${JSON.stringify(k)}, ${JSON.stringify(v)})`); await wait(450); return r; };
    ok('a new tab makes the open sound', (await played()).join() === 'open');

    // ── wallpapers ──
    const live = await js(tab, `!document.querySelector('#live').hidden`);
    out.liveWallpaper = live; // false on a PC without a graphics card: then the plain one shows
    ok('a wallpaper shows either way', await js(tab, `!document.querySelector('#live').hidden || !document.querySelector('.aurora').classList.contains('off')`));
    if (live) {
      const look = `{ a: '#8b6cff', b: '#2ed3f0', base: '#0c0c11', move: false }`;
      const bad = [];
      for (const s of ['aurora', 'nebula', 'silk', 'dusk', 'ocean', 'mesh']) if (!(await js(tab, `vantaWall.show('${s}', ${look})`))) bad.push(s);
      ok('every live wallpaper draws', !bad.length, bad);
      await js(tab, `vantaWall.show('aurora', { a: '#8b6cff', b: '#2ed3f0', base: '#0c0c11', move: true })`);
      const a = await js(tab, 'window.__wallFrames'); await wait(1000);
      ok('a wallpaper in a hidden tab uses no power', (await js(tab, 'window.__wallFrames')) - a <= 1);
    }

    // ── floating pages ──
    await js(ui, `cmd('newTab'); 1`); await wait(700);
    const page = newest(); await page.loadURL(`${url}/red`); await wait(900);
    const gap = () => js(ui, `(() => { const r = document.querySelector('#content').getBoundingClientRect(); return Math.round(innerWidth - r.right); })()`);
    ok('pages float with round corners', viewOf(page).vantaRadius > 0 && (await gap()) > 0, [viewOf(page).vantaRadius, await gap()]);
    const v = viewOf(page).getBounds(); const [cw, ch] = bw.getContentSize();
    ok('and stay inside the window', v.x >= 0 && v.x + v.width < cw && v.y + v.height < ch && v.width > cw * 0.8, v);
    bw.setFullScreen = () => {};
    page.emit('enter-html-full-screen'); await wait(200);
    const f = viewOf(page).getBounds();
    ok('a full screen video has square corners and fills it all', viewOf(page).vantaRadius === 0 && f.x === 0 && f.y === 0 && f.width === cw, f);
    page.emit('leave-html-full-screen'); await wait(200);
    ok('round again afterwards', viewOf(page).vantaRadius > 0);
    await setting('pageFrame', 'edge');
    ok('edge to edge: square, no margin', viewOf(page).vantaRadius === 0 && (await gap()) === 0, [viewOf(page).vantaRadius, await gap()]);
    await setting('pageFrame', 'floating');

    // ── the site's color ──
    const glow = () => js(ui, `document.querySelector('#ambient').style.getPropertyValue('--tint')`);
    ok('the toolbar takes the site’s color', (await glow()) === '#ff0033', await glow());
    await setting('siteTint', false); ok('not when turned off', (await glow()) === '', await glow()); await setting('siteTint', true);
    await page.loadURL(`${url}/plain`); await wait(600); ok('gone on a page without one', (await glow()) === '', await glow());
    await page.loadURL(`${url}/gray`); await wait(600); ok('gray isn’t used', (await glow()) === '', await glow());

    // ── tabs ──
    const strip = () => js(ui, `({ n: document.querySelectorAll('.tab').length, want: state.tabs.length, order: state.tabs.every((t, i) => document.querySelectorAll('.tab')[i] === tabEls.get(t.id)) })`);
    for (let i = 0; i < 5; i++) { await js(ui, `cmd('newTab'); 1`); await wait(50); }
    for (let i = 0; i < 4; i++) { await js(ui, `send('ui:close', state.tabs[state.tabs.length - 1 - ${i % 2}].id); 1`); await wait(70); }
    await wait(800); const st = await strip();
    ok('quickly opening and closing tabs leaves the strip right', st.n === st.want && st.order, st);
    ok('a short title isn’t cut off when there’s room', await js(ui, `(() => { const t = document.querySelector('.tab.active .title'); return t.scrollWidth <= t.clientWidth; })()`));

    // ── sounds ──
    await played();
    await js(ui, `cmd('newPrivateTab'); 1`); await wait(500); await js(ui, `send('ui:close', state.activeId); 1`); await wait(500);
    const p = await played(); ok('private tab and closing have their own sounds', p.join() === 'private,close', p);
    await setting('sounds', false); await played();
    await js(ui, `cmd('newTab'); 1`); await wait(500); ok('no sounds when turned off', !(await played()).length);
    await setting('sounds', true); ok('turning them on plays a sample', (await played()).length === 1);
    await js(ui, `cmd('dnd'); 1`); await wait(400); await js(ui, `cmd('newTab'); 1`); await wait(500);
    ok('no sounds in do not disturb', !(await played()).length); await js(ui, `cmd('dnd'); 1`); await wait(300);

    // ── animations off ──
    await setting('motion', false);
    await js(ui, `cmd('newTab'); 1`); await wait(60);
    ok('no movement when animations are off', (await js(ui, `document.querySelectorAll('.entering, .leaving').length`)) === 0 && (await js(ui, `getComputedStyle(document.querySelector('.icon-btn')).transitionDuration`)) === '0s');
    await wait(900); ok('the wallpaper holds still too', await js(newest(), `document.body.classList.contains('calm')`));
    ok('wrong values are refused', (await setting('pageFrame', 'sideways')) !== true && (await setting('soundVolume', 11)) !== true && (await js(ui, 'state.settings.pageFrame')) === 'floating');
  } catch (e) { errs.push(String(e.stack)); }
  out.errs = errs; fs.writeFileSync(OUT, JSON.stringify(out, null, 1)); srv.close(); app.exit(0);
});
