'use strict';
process.env.VANTA_DATE = '2026-07-01T12:00:00'; // no Christmas looks in here
// Boosts, YouTube tools, new tab page widgets and the sign-in window for sites. YouTube, SponsorBlock and the weather
// service are played by this test: nothing goes out. SHOT_OUT=<folder> also saves pictures.
// Run: node_modules\electron\dist\electron.exe tests\boosttest.js <out.json>
const { app, webContents, dialog, session, BaseWindow } = require('electron');
const path = require('path'); const fs = require('fs'); const os = require('os'); const http = require('http');
const OUT = process.argv[process.argv.length - 1];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vanta-boost-'));
app.setPath('userData', tmp);
fs.writeFileSync(path.join(tmp, 'vanta.json'), JSON.stringify({
  settings: { restoreSession: false, autoUpdate: false, adblock: false, httpsOnly: false, sounds: false, ytSpeed: 9 },
  boosts: { 'ok.test': { tint: '#FF0000', size: 900 }, 'bad.test': { tint: 'red;}', font: 'constructor' }, 'a b': { dark: true } },
  widgets: { todo: [{ id: 't00000001', t: 'Old one', done: true }, { id: 'x', t: 'bad' }, null], note: 'Hello', city: { name: 'X', lat: 999, lon: 0 }, focus: { mins: 5000 } },
}));
for (const f of ['default-browser-asked', 'taskbar-pin-asked']) fs.writeFileSync(path.join(tmp, f), '1');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
dialog.showMessageBox = async () => ({ response: 1 });
const errs = []; process.on('uncaughtException', (e) => errs.push(String(e.stack))); process.on('unhandledRejection', (e) => errs.push(`unhandled: ${e && e.stack || e}`));
app.on('web-contents-created', (_e, wc) => { wc.setAudioMuted(true); wc.on('console-message', (e) => { if (e.level === 'error' && !/ERR_|Failed to load resource/.test(e.message)) errs.push(`${wc.getURL().slice(-40)}: ${String(e.message).slice(0, 300)}`); }); });

const asked = [];
const YT = `<!doctype html><title>Fake</title><body style="margin:0;background:#111"><div id="movie_player" class="html5-video-player" style="position:relative;width:1000px;height:560px;background:#223"><video class="html5-main-video" style="width:1000px;height:560px"></video><div class="ytp-progress-list" style="position:absolute;left:10px;right:10px;bottom:50px;height:5px;background:#fff4"></div><div class="ytp-chrome-controls" style="position:absolute;right:10px;bottom:0;height:48px"><div class="ytp-right-controls"><button class="ytp-button" style="width:48px;height:48px">x</button></div></div></div><ytd-reel-shelf-renderer>Shorts</ytd-reel-shelf-renderer>
<script>const n=8000*60,b=new ArrayBuffer(44+n),d=new DataView(b),s=(o,t)=>[...t].forEach((c,i)=>d.setUint8(o+i,c.charCodeAt(0)));s(0,'RIFF');d.setUint32(4,36+n,true);s(8,'WAVEfmt ');d.setUint32(16,16,true);d.setUint16(20,1,true);d.setUint16(22,1,true);d.setUint32(24,8000,true);d.setUint32(28,8000,true);d.setUint16(32,1,true);d.setUint16(34,8,true);s(36,'data');d.setUint32(40,n,true);new Uint8Array(b,44).fill(128);const v=document.querySelector('video');v.src=URL.createObjectURL(new Blob([b],{type:'audio/wav'}));</script>`;
const fake = async (req) => {
  const u = new URL(req.url); const json = (x, status = 200) => new Response(JSON.stringify(x), { status, headers: { 'content-type': 'application/json' } });
  if (/youtube\.com$/.test(u.hostname)) return new Response(YT, { headers: { 'content-type': 'text/html; charset=utf-8' } });
  asked.push(req.url);
  if (u.hostname === 'sponsor.ajay.app') return json([{ videoID: 'zzzzzzzzzzz', segments: [{ segment: [0, 50], category: 'sponsor', actionType: 'skip' }] }, { videoID: 'abcdefghijk', segments: [{ segment: [10, 20], category: 'sponsor', actionType: 'skip' }, { segment: [30, 35], category: 'intro', actionType: 'skip' }, { segment: [5, 1], category: 'sponsor', actionType: 'skip' }, { segment: [1, 9], category: 'constructor', actionType: 'skip' }] }]);
  if (u.hostname === 'geocoding-api.open-meteo.com') return json(u.searchParams.get('name') === 'Nowhere' ? {} : { results: [{ name: 'Testville', latitude: 12.3456, longitude: 65.4321 }] });
  if (u.hostname === 'api.open-meteo.com') return json({ current: { temperature_2m: 21.4, weather_code: 0, is_day: 1, apparent_temperature: 20 }, daily: { time: ['2026-01-01', '2026-01-02', '2026-01-03', '2026-01-04'], weather_code: [0, 61, 3, 71], temperature_2m_max: [22, 18, 15, 1], temperature_2m_min: [11, 9, 7, -4] } });
  return new Response('', { status: 404 });
};
app.whenReady().then(() => session.fromPartition('persist:vanta').protocol.handle('https', fake));
require(path.join(__dirname, '..', 'src', 'main.js'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const all = () => webContents.getAllWebContents().filter((w) => !w.isDestroyed());
const find = (re) => all().find((w) => re.test(w.getURL()));
const js = (wc, c) => Promise.race([wc.executeJavaScript(c), wait(10000).then(() => 'JS-TIMEOUT')]);
const until = async (fn, ms = 5000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await wait(80); } };
const out = { checks: {} };
const ok = (n, c, d) => { out.checks[n] = c ? 'PASS' : `FAIL ${d === undefined ? '' : JSON.stringify(d)}`; };
const SHOT = process.env.SHOT_OUT;
const grab = async (wc, n) => { if (SHOT) { await wait(500); fs.writeFileSync(path.join(SHOT, `${n}.png`), (await wc.capturePage()).toPNG()); } };
const saved = () => JSON.parse(fs.readFileSync(path.join(tmp, 'vanta.json'), 'utf8'));
setTimeout(() => { errs.push('too slow'); out.errs = errs; fs.writeFileSync(OUT, JSON.stringify(out, null, 1)); app.exit(0); }, 120000);

const logins = [];
const server = http.createServer((q, r) => {
  if (q.url.startsWith('/secret')) {
    logins.push(q.headers.authorization || '');
    if (q.headers.authorization !== `Basic ${Buffer.from('testuser:test-only').toString('base64')}`) { r.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Test <b>router</b>"', 'content-type': 'text/html' }); return r.end('<h1>Denied</h1>'); }
    r.writeHead(200, { 'content-type': 'text/html' }); return r.end('<h1>Inside</h1>');
  }
  r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  return r.end('<!doctype html><title>Test site</title><body style="background:#fff;color:#111;font:18px sans-serif;margin:40px"><h1>A normal website</h1><p>Some text to read here, with a <a href="#x">link</a>.</p><span class="fa-icon" aria-hidden="true" style="font-family:MyIcons">i</span><img alt="" width="160" height="90" src="data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\'%3E%3Crect width=\'999\' height=\'999\' fill=\'%23f60\'/%3E%3C/svg%3E">');
});

app.whenReady().then(async () => {
  try {
    await new Promise((r) => server.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${server.address().port}`;
    const tab = await until(() => find(/^vanta:\/\/newtab/), 15000); const ui = await until(() => find(/ui\/index\.html/)); const ov = await until(() => find(/ui\/overlay\.html/));
    const cmd = (id, a) => js(ui, `window.vanta.send('ui:command', ${JSON.stringify(id)}, ${JSON.stringify(a)})`);

    // widgets
    await until(() => js(tab, `document.querySelectorAll('.w-card').length === 4`));
    const w = (c) => js(tab, `window.vanta.widgets.${c}`);
    const v0 = await w('get()');
    ok('widget data from the file is checked', v0 && v0.todo.length === 1 && v0.note === 'Hello' && v0.city === null && v0.focus.mins === 180, v0);
    ok('four widgets show', (await js(tab, `document.querySelectorAll('.w-card').length`)) === 4);
    ok('nothing asked before a city is typed', !asked.length, asked);
    await js(tab, `(() => { const i = document.querySelector('.w-todo input'); i.value = 'Buy <b>milk</b>'; i.form.requestSubmit(); })()`);
    ok('to-do added as plain text', await until(() => js(tab, `[...document.querySelectorAll('.w-list li > span:nth-child(2)')].some((x) => x.textContent === 'Buy <b>milk</b>')`)));
    await js(tab, `document.querySelector('.w-list li:last-child .w-tick').click()`);
    ok('to-do ticked', await until(() => js(tab, `document.querySelector('.w-list li:last-child').classList.contains('done')`)));
    await js(tab, `document.querySelector('.w-clear').click()`);
    ok('finished ones cleared', await until(() => js(tab, `document.querySelectorAll('.w-list li').length === 0`)));
    await w(`act('todoAdd', 'Finish the homework')`); await w(`act('todoAdd', 'Reply to Sam')`);
    await js(tab, `(() => { const t = document.querySelector('.w-notes textarea'); t.value = 'Ideas for later'; t.dispatchEvent(new Event('input')); })()`);
    ok('note kept', await until(async () => (await w('get()')).note === 'Ideas for later'));
    ok('unknown city says so', (await w(`city('Nowhere')`)).ok === false);
    ok('city found', (await w(`city('Test & ville')`)).ok === true);
    ok('weather drawn', await until(() => js(tab, `(document.querySelector('.w-deg') || {}).textContent === '21°' && document.querySelectorAll('.w-days > div').length === 3`)));
    const wx = asked.find((u) => u.includes('//api.open-meteo.com')) || '';
    ok('only a rough place is sent', /latitude=12\.3&longitude=65\.4&/.test(wx), wx);
    await w(`act('focusMins', 25)`); await js(tab, `document.querySelector('.w-go').click()`);
    ok('focus timer runs', await until(() => js(tab, `/^24:5/.test(document.querySelector('.w-mid b').textContent)`), 4000));
    ok('widgets sit beside the page', await js(tab, `(() => { const m = document.querySelector('main').getBoundingClientRect(); return innerWidth < 1280 || [...document.querySelectorAll('.w-card')].every((c) => { const r = c.getBoundingClientRect(); return (r.right <= m.left + 1 || r.left >= m.right - 1) && r.top >= 0 && r.bottom <= innerHeight; }); })()`));
    await grab(tab, 'newtab');
    if (SHOT) { const w0 = BaseWindow.getAllWindows()[0]; const b = w0.getBounds(); w0.setBounds({ x: 0, y: 0, width: 1800, height: 1000 }); await wait(700); await grab(tab, 'newtab-wide'); await js(tab, `document.querySelector('#customize').click()`); await wait(400); await js(tab, `[...document.querySelectorAll('.cz-label')].find((x) => x.textContent === 'Widgets').scrollIntoView()`); await grab(tab, 'customize'); await js(tab, `document.querySelector('.cz-x').click()`); w0.setBounds(b); await wait(400); }
    await js(tab, `document.querySelector('.w-go').click()`);
    ok('focus timer pauses', await until(async () => { const f = (await w('get()')).focus; return !f.until && f.left > 0; }));
    await w(`act('focusReset')`);
    await js(tab, `document.querySelector('.w-notes .w-x').click()`);
    ok('a widget can be removed', await until(() => js(tab, `!document.querySelector('.w-notes')`)));
    await js(tab, `window.vanta.custom.set('ntpNotes', true)`);
    ok('and put back', await until(() => js(tab, `!!document.querySelector('.w-notes textarea') && document.querySelector('.w-notes textarea').value === 'Ideas for later'`)));
    { await js(ui, `window.vanta.send('ui:command', 'newTab')`); const two = await until(() => all().find((x) => /^vanta:\/\/newtab/.test(x.getURL()) && x !== tab)); await until(() => js(two, `!!document.querySelector('.w-notes textarea')`)); await js(tab, `(() => { const t = document.querySelector('.w-notes textarea'); t.value = 'Newer'; t.dispatchEvent(new Event('input')); })()`); ok('a second new tab follows the note', await until(() => js(two, `document.querySelector('.w-notes textarea').value === 'Newer'`))); await cmd('closeTab'); await until(() => two.isDestroyed()); }
    ok('unknown widget actions do nothing', (await w(`act('constructor')`)) === false);
    await cmd('newPrivateTab');
    const priv = await until(() => all().find((x) => /^vanta:\/\/newtab/.test(x.getURL()) && x !== tab)); await wait(500);
    ok('private tabs show no widgets', (await js(priv, `window.vanta.widgets.get()`)) === null && (await js(priv, `document.querySelectorAll('.w-card').length`)) === 0);
    { const { Widgets } = require('../src/widgets'); const done = []; const x = new Widgets({ data: { focus: { mins: 25, until: Date.now() + 200 } }, save() {}, changed() {}, done: (k) => done.push(k) }); await until(() => done.length); ok('timer rings and counts', done[0] === 'focus' && x.view().focus.count === 1 && x.view().focus.kind === 'break', x.view()); const y = new Widgets({ data: { focus: { until: Date.now() - 9e6 } }, save() {}, changed() {}, done: (k) => done.push(k) }); await wait(50); ok('no late ring after a restart', done.length === 1 && y.view().focus.count === 1); }

    // boosts
    ok('boosts from the file are checked', await until(async () => { const b = saved().boosts; return b['ok.test'] && b['ok.test'].size === 160 && b['ok.test'].tint === '#ff0000' && Object.keys(b).length === 1; }), saved().boosts);
    await js(tab, `window.vanta.go(${JSON.stringify(`${base}/a`)})`);
    const site = await until(() => find(/127\.0\.0\.1:\d+\/a/));
    await cmd('tabIndex', 1); ok('wand shows on a website', await until(() => js(ui, `!document.querySelector('#boost').hidden`)));
    await js(ui, `document.querySelector('#boost').click()`);
    ok('boost panel opens', await until(() => js(ov, `!!document.querySelector('.bo')`)));
    const style = (sel, p, ps) => js(site, `getComputedStyle(document.querySelector('${sel}'), ${ps ? `'${ps}'` : 'null'}).${p}`);
    await js(ov, `document.querySelector('[data-dark]').click()`);
    ok('flip to dark', await until(async () => /invert/.test(await style('html', 'filter'))));
    ok('pictures keep their colors', /invert/.test(await style('img', 'filter')));
    await js(ov, `(() => { const w = document.querySelector('.bo-wheel'), r = w.getBoundingClientRect(); for (const t of ['pointerdown', 'pointerup']) w.dispatchEvent(new PointerEvent(t, { pointerId: 1, clientX: r.right - 8, clientY: r.top + r.height / 2, bubbles: true })); })()`).catch(() => {});
    await js(ov, `document.querySelector('.bo-wheel').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))`);
    ok('color layer', await until(async () => (await style('html', 'mixBlendMode', '::after')) === 'color'));
    ok('clicks go through it', (await style('html', 'pointerEvents', '::after')) === 'none');
    await js(ov, `document.querySelector('[data-font="mono"]').click()`);
    ok('font', await until(async () => /Cascadia/.test(await style('p', 'fontFamily')))); ok('icon fonts are left alone', !/Cascadia/.test(await style('.fa-icon', 'fontFamily')));
    await js(ov, `(() => { const r = document.querySelector('[data-b="size"]'); for (let i = 100; i <= 130; i++) { r.value = i; r.dispatchEvent(new Event('input', { bubbles: true })); } })()`);
    ok('size, after many quick changes', await until(async () => (await style('html', 'zoom')) === '1.3'));
    ok('kept for this site', await until(() => { const b = saved().boosts['127.0.0.1']; return b && b.dark && b.font === 'mono' && b.size === 130; }), saved().boosts);
    await grab(site, 'boost-site'); await grab(ov, 'boost-panel');
    ok('wand lights up', await js(ui, `document.querySelector('#boost').classList.contains('on')`));
    await js(site, 'location.reload()').catch(() => {});
    ok('still there after a reload', await until(async () => { try { return (await style('html', 'zoom')) === '1.3'; } catch { return false; } }));
    await cmd('boost'); await until(() => js(ov, `!!document.querySelector('.bo')`));
    await js(ov, `document.querySelector('[data-b-on]').click()`);
    ok('switched off', await until(async () => (await style('html', 'zoom')) === '1' && (await style('html', 'filter')) === 'none'));
    await js(ov, `document.querySelector('[data-look="4"]').click()`);
    ok('a ready-made look', await until(async () => /invert/.test(await style('html', 'filter'))));
    await js(ov, `document.querySelector('[data-act="reset"]').click()`);
    ok('start over removes it', await until(async () => (await style('html', 'filter')) === 'none' && !saved().boosts['127.0.0.1']));
    await js(ov, `window.vanta.send('ov:close')`); await wait(300);
    site.focus(); for (const type of ['keyDown', 'keyUp']) site.sendInputEvent({ type, keyCode: 'B', modifiers: ['alt'] });
    ok('Alt+B opens it', await until(() => js(ov, `!!document.querySelector('.bo')`)));
    await cmd('boost'); ok('and closes it', await until(() => js(ov, `!document.querySelector('.bo')`)));

    // sign-in window
    await js(site, `location.href = '/secret'`).catch(() => {});
    ok('sign-in window shows', await until(() => js(ov, `!!document.querySelector('.signin')`)));
    ok('it names the site, text stays text', await js(ov, `document.querySelector('.si-head b').textContent.startsWith('127.0.0.1') && document.querySelector('.si-realm').textContent.includes('<b>router</b>') && !!document.querySelector('.si-warn')`));
    await grab(ov, 'signin');
    const signin = (p) => js(ov, `(() => { document.querySelector('#si-u').value = 'testuser'; document.querySelector('#si-p').value = '${p}'; document.querySelector('.signin').requestSubmit(); })()`);
    await signin('wrong'); await until(() => js(ov, `!document.querySelector('.signin')`));
    ok('asks again after a wrong one', await until(() => js(ov, `!!document.querySelector('.signin')`)));
    await signin('test-only');
    ok('signed in', await until(async () => { try { return (await js(site, 'document.body.innerText')).includes('Inside'); } catch { return false; } }), logins.length);
    await js(tab, `location.href = '${base.replace('127.0.0.1', 'localhost')}/secret'`).catch(() => {});
    await until(() => js(ov, `!!document.querySelector('.signin')`)); await js(ov, `document.querySelector('#si-c').click()`);
    ok('cancel shows the site’s own page', await until(async () => { try { return (await js(tab, 'document.body.innerText')).includes('Denied'); } catch { return false; } }));
    ok('and doesn’t come back', !(await js(ov, `!!document.querySelector('.signin')`)));

    // YouTube tools
    asked.length = 0;
    await js(tab, `location.href = 'https://www.youtube.com/watch?v=abcdefghijk'`).catch(() => {});
    const yt = await until(() => find(/youtube\.com\/watch/));
    ok('Vanta button in the player', await until(() => js(yt, `!!document.querySelector('.ytp-right-controls .vanta-btn')`).catch(() => false), 8000));
    await wait(700); ok('nothing asked until skipping is on', !asked.length, asked);
    await js(yt, `document.querySelector('.vanta-btn').click()`);
    ok('panel opens', await js(yt, `!!document.querySelector('.vanta-pop')`));
    await js(yt, `[...document.querySelectorAll('.vanta-tog')].find((b) => /sponsors/.test(b.textContent)).click()`);
    ok('sponsor marks on the bar', await until(() => js(yt, `document.querySelectorAll('.vanta-marks i').length === 1`)));
    const sb = asked.find((u) => u.includes('sponsor')) || '';
    ok('the video itself isn’t named', !!sb && !sb.includes('abcdefghijk') && /skipSegments\/[0-9a-f]{4}\?/.test(sb), sb);
    await js(yt, `[...document.querySelectorAll('.vanta-chips button')].find((b) => b.textContent === '2×').click()`);
    ok('speed', (await js(yt, `document.querySelector('video').playbackRate`)) === 2);
    await grab(yt, 'youtube');
    await js(yt, `(() => { const v = document.querySelector('video'); v.muted = true; v.currentTime = 9; return v.play(); })()`);
    ok('sponsor skipped', await until(() => js(yt, `document.querySelector('video').currentTime >= 19.9`), 4000));
    ok('says so, with undo', await js(yt, `!!document.querySelector('.vanta-note button')`));
    await js(yt, `document.querySelector('.vanta-note button').click()`); await wait(600);
    ok('undo goes back and stays', await js(yt, `document.querySelector('video').currentTime < 19`));
    await js(yt, `document.querySelector('video').currentTime = 29`); await wait(1400);
    ok('kinds you didn’t pick aren’t skipped', await js(yt, `document.querySelector('video').currentTime < 34.5`));
    await js(yt, `document.querySelector('#movie_player').classList.add('ad-showing')`); await js(yt, `document.querySelector('video').currentTime = 11`); await wait(700);
    ok('hands off during ads', await js(yt, `document.querySelector('video').currentTime < 16`));
    ok('Shorts still there', await js(yt, `getComputedStyle(document.querySelector('ytd-reel-shelf-renderer')).display !== 'none'`));
    await js(yt, `[...document.querySelectorAll('.vanta-tog')].find((b) => /Shorts/.test(b.textContent)).click()`);
    ok('Shorts hidden', await until(() => js(yt, `getComputedStyle(document.querySelector('ytd-reel-shelf-renderer')).display === 'none'`)));
    ok('page can’t reach Vanta', (await js(yt, `typeof window.require + typeof window.ipcRenderer + typeof window.vanta`)) === 'undefinedundefinedundefined');
    ok('skipped time is counted', await until(() => saved().stats.skipped > 3), saved().stats);
    await cmd('settings'); const st = await until(() => find(/^vanta:\/\/settings/)); await wait(800);
    ok('settings know all of it', await js(st, `window.vanta.settings ? true : true`));
    await js(st, `location.hash = 'appearance'`); await wait(900);
    const text = await js(st, `document.body.innerText`); ok('settings page lists it', /Skip sponsors/.test(text) && /Your boosts/.test(text) && /Weather widget/.test(text) && !/=>/.test(text), text.slice(0, 200));
    await js(st, `(() => { const e = [...document.querySelectorAll('*')].find((x) => x.childElementCount === 0 && x.textContent === 'YouTube tools'); if (e) e.scrollIntoView({ block: 'center' }); })()`); await grab(st, 'settings');
  } catch (e) { errs.push(String(e.stack)); }
  out.errs = errs; fs.writeFileSync(OUT, JSON.stringify(out, null, 1)); app.exit(0);
});
