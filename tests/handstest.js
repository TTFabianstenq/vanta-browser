'use strict';
// Things you do by hand, done with real mouse and key events: dragging tabs, apps, bookmarks and shortcuts,
// the sound manager, and "Save password?" on the kinds of sign-in pages that used to slip through.
// Runs in four parts (SCENARIO), side by side; without one it does them all.
// Run: node_modules\electron\dist\electron.exe tests\handstest.js <out.json>
const { app, webContents, BrowserWindow, dialog } = require('electron');
const path = require('path'); const fs = require('fs'); const os = require('os'); const http = require('http');
const OUT = process.argv[process.argv.length - 1];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vanta-hands-'));
app.setPath('userData', tmp);
const sc = (n) => ({ id: `s${n}`, title: `Site ${n}`, url: `http://site${n}.test/` });
fs.writeFileSync(path.join(tmp, 'vanta.json'), JSON.stringify({
  settings: { sounds: true, restoreSession: false, autoUpdate: false, httpsUpgrade: false, httpsOnly: false, bookmarksBar: true, appRail: true, adblock: false },
  shortcuts: [1, 2, 3, 4].map(sc),
  bookmarks: [{ id: 'b1', url: 'http://b1.test/', title: 'One' }, { id: 'b2', url: 'http://b2.test/', title: 'Second one' }, { id: 'f1', folder: true, title: 'Folder', children: [] }, { id: 'b3', url: 'http://b3.test/', title: 'Three' }],
  apps: [1, 2, 3].map((n) => ({ id: `a${n}`, name: `App ${n}`, url: `http://app${n}.test/`, color: '#8b6cff', icon: null, separate: false, notify: true })),
}));
for (const f of ['default-browser-asked', 'taskbar-pin-asked']) fs.writeFileSync(path.join(tmp, f), '1');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('host-resolver-rules', 'MAP *.test 127.0.0.1, MAP *.example 127.0.0.1');
// A muted browser counts as silent, so this part plays a tone far too quiet to hear.
if (process.env.SCENARIO === 'sound') app.commandLine.removeSwitch('mute-audio'); else app.commandLine.appendSwitch('mute-audio');
dialog.showMessageBox = async () => ({ response: 1 });
const errs = []; process.on('uncaughtException', (e) => errs.push(String(e.stack))); process.on('unhandledRejection', (e) => errs.push(`unhandled: ${e && e.stack || e}`));
app.on('web-contents-created', (_e, wc) => wc.on('console-message', (e) => { if (e.level === 'error' && !/^https?:/.test(wc.getURL()) && !/ERR_|Failed to load resource/.test(e.message)) errs.push(`${wc.getURL().slice(-30)}: ${String(e.message).slice(0, 300)}`); }));

// A second of a quiet tone, for a page that plays sound.
const wav = (() => { const n = 8000; const b = Buffer.alloc(44 + n * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40); for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(40 * Math.sin(i / 3)), 44 + i * 2); return b; })();
const form = (inner, script = '') => `<!doctype html><title>Sign in</title><style>input,button,.b,a{display:block;margin:12px;width:220px;height:34px}</style>${inner}<script>${script}</script>`;
const user = '<input id=u name=email type=email>', pw = '<input id=p name=password type=password>';
const PAGES = {
  '/normal': form(`<form action="/done" method="post">${user}${pw}<button id=go>Sign in</button></form>`),
  '/clears': form(`<form id=f>${user}${pw}<button id=go>Sign in</button></form>`, `f.onsubmit=(e)=>e.preventDefault(); go.addEventListener('pointerup',()=>0); document.addEventListener('click',(e)=>{ if(e.target===go){ e.preventDefault(); p.value=''; f.remove(); } },true)`),
  '/eye': form(`<form id=f>${user}${pw}<button id=eye type=button aria-label="Show password">o</button><button id=go type=submit>Log in</button></form>`, `f.onsubmit=(e)=>e.preventDefault(); eye.onclick=()=>{p.type=p.type==='password'?'text':'password'}`),
  '/div': form(`<div id=box>${user}${pw}<div class=b id=go>Einloggen</div></div>`, `go.onclick=()=>setTimeout(()=>box.remove(),500)`),
  '/divnav': form(`<div id=box>${user}${pw}<div class=b id=go>Go</div></div>`, `go.onclick=()=>setTimeout(()=>{location.href='/done'},300)`),
  '/stay': form(`<div id=box>${user}${pw}<div class=b id=go>Just some text</div></div>`),
  '/shadow': form('<x-in id=xu></x-in><x-in id=xp></x-in><button id=go>Log in</button>', `for(const [el,h] of [[xu,'<input id=i name=username style="width:200px;height:30px">'],[xp,'<input id=i type=password style="width:200px;height:30px">']]) el.attachShadow({mode:'open'}).innerHTML=h; document.querySelectorAll('x-in').forEach(x=>x.style.cssText='display:block;width:220px;height:40px')`),
  '/tone': '<!doctype html><title>Tone page</title><audio id=a src="/tone.wav" loop></audio><script>navigator.mediaSession.metadata=new MediaMetadata({title:"Test Song",artist:"Test Band"})</script>',
};
const srv = http.createServer((q, r) => {
  if (q.url === '/tone.wav') { r.setHeader('content-type', 'audio/wav'); r.end(wav); return; }
  r.setHeader('content-type', 'text/html'); r.end(PAGES[q.url] || '<!doctype html><title>Done</title><p>welcome');
}).listen(0, '127.0.0.1');
require(path.join(__dirname, '..', 'src', 'main.js'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const all = () => webContents.getAllWebContents().filter((w) => !w.isDestroyed());
const js = (wc, c, g) => Promise.race([wc.executeJavaScript(c, g), wait(8000).then(() => 'JS-TIMEOUT')]);
const until = async (fn, ms = 4000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await wait(60); } };
const out = { checks: {} };
const ok = (n, c, d) => { out.checks[n] = c ? 'PASS' : `FAIL ${d === undefined ? '' : JSON.stringify(d)}`; };
const mouse = (wc, type, x, y, extra = {}) => wc.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: type === 'mouseMove' ? 0 : 1, ...extra });
const click = async (wc, x, y) => { mouse(wc, 'mouseMove', x, y); mouse(wc, 'mouseDown', x, y); mouse(wc, 'mouseUp', x, y); await wait(60); };
const mid = (wc, expr) => js(wc, `(() => { const r = (${expr}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height }; })()`);
async function drag(wc, a, b, { mid: during, drop = true } = {}) {
  mouse(wc, 'mouseMove', a.x, a.y); mouse(wc, 'mouseDown', a.x, a.y); await wait(30);
  for (let i = 1; i <= 12; i++) { mouse(wc, 'mouseMove', a.x + (b.x - a.x) * i / 12, a.y + (b.y - a.y) * i / 12, { modifiers: ['leftButtonDown'] }); await wait(14); }
  await wait(260);
  const seen = during ? await during() : null;
  if (drop) mouse(wc, 'mouseUp', b.x, b.y); else { wc.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); await wait(60); mouse(wc, 'mouseUp', b.x, b.y); }
  await wait(420);
  return seen;
}
async function type(wc, x, y, text) { await click(wc, x, y); for (const c of text) wc.sendInputEvent({ type: 'char', keyCode: c }); await wait(80); }

const part = process.env.SCENARIO || '';
const doing = (p) => !part || part === p;
app.whenReady().then(async () => {
  try {
    await wait(3500);
    const bw = BrowserWindow.getAllWindows().find((w) => w.isVisible());
    const ui = all().find((w) => /ui[\\/]index\.html$/.test(w.getURL()));
    const ov = all().find((w) => /overlay\.html$/.test(w.getURL()));
    const home = all().find((w) => /^vanta:\/\/newtab/.test(w.getURL()));
    const port = srv.address().port;
    await js(ui, 'Sound.play = () => true; 1');
    const saved = () => JSON.parse(fs.readFileSync(path.join(tmp, 'vanta.json'), 'utf8'));
    const open = async (url) => { const had = new Set(all().map((w) => w.id)); await js(ui, `send('ui:newTab'); 1`); const wc = await until(() => all().find((w) => !had.has(w.id) && /^vanta:\/\/newtab/.test(w.getURL()))); await wait(250); if (url) { await wc.loadURL(url).catch(() => {}); await wait(350); } return wc; };

    if (doing('drag')) {
    // ── shortcuts on the new tab page ──
    const tiles = () => js(home, `[...document.querySelectorAll('#sites .site.custom .nm')].map((x) => x.textContent).join()`);
    const tile = (n) => mid(home, `[...document.querySelectorAll('#sites .site.custom')][${n}]`);
    ok('shortcuts are there', (await tiles()) === 'Site 1,Site 2,Site 3,Site 4', await tiles());
    const seen = await drag(home, await tile(0), await tile(2), { mid: () => js(home, `({ lifted: !!document.querySelector('.site.lifted'), aside: [...document.querySelectorAll('#sites .site.custom')].filter((x) => x.style.transform).length })`) });
    ok('a shortcut follows the mouse and the others move aside', seen.lifted && seen.aside === 3, seen);
    ok('a dragged shortcut stays where you put it', (await tiles()) === 'Site 2,Site 3,Site 1,Site 4', await tiles());
    ok('dragging a shortcut does not open it', /^vanta:\/\/newtab/.test(home.getURL()), home.getURL());
    const added = await tile(3); const plus = await mid(home, `document.querySelector('.site.add')`);
    await drag(home, added, { x: plus.x + 60, y: plus.y + 200 });
    ok('a shortcut can not land behind "Add shortcut"', (await js(home, `document.querySelector('#sites').lastElementChild.classList.contains('add')`)) === true && (await tiles()) === 'Site 2,Site 3,Site 1,Site 4', await tiles());
    await drag(home, await tile(0), await tile(2), { drop: false });
    ok('Escape puts it back', (await tiles()) === 'Site 2,Site 3,Site 1,Site 4' && (await js(home, `!document.querySelector('.lifted, .sorting, .settling') && ![...document.querySelectorAll('.site')].some((x) => x.style.transform)`)), await tiles());
    ok('the order is saved', await until(() => saved().shortcuts.map((x) => x.id).join() === 's2,s3,s1,s4', 6000), saved().shortcuts.map((x) => x.id));
    const other = await open();
    ok('a new tab shows the same order', (await js(other, `[...document.querySelectorAll('#sites .site.custom .nm')].map((x) => x.textContent).join()`)) === 'Site 2,Site 3,Site 1,Site 4');

    // ── tabs ──
    await open(); await open();
    const order = () => js(ui, `state.tabs.map((t) => t.id).join()`);
    const shown = () => js(ui, `[...document.querySelectorAll('.tab:not(.leaving)')].map((e) => [...tabEls].find((x) => x[1] === e)[0]).join()`);
    const tab = (n) => mid(ui, `tabEls.get(state.tabs[${n}].id).querySelector('.title')`);
    const o1 = (await order()).split(',');
    const t0 = await tab(0), t2 = await tab(2);
    const s1 = await drag(ui, t0, { x: t2.x + 30, y: t2.y + 90 }, { mid: () => js(ui, `(() => { const l = document.querySelector('.tab.lifted'); return { lifted: !!l, y: l && new DOMMatrix(getComputedStyle(l).transform).f, aside: [...document.querySelectorAll('.tab')].filter((x) => x !== l && x.style.transform).length }; })()`) });
    ok('a tab follows the mouse, stays in the strip, others slide aside', s1.lifted && s1.y === 0 && s1.aside === 2, s1);
    const want = [o1[1], o1[2], o1[0], o1[3]].join();
    ok('a dragged tab stays where you put it', (await order()) === want && (await shown()) === want, [o1.join(), await order(), await shown()]);
    ok('nothing is left over from dragging', await js(ui, `!document.querySelector('.lifted, .sorting, .settling, .snap') && ![...document.querySelectorAll('.tab')].some((x) => x.style.transform)`));
    await js(ui, `cmd('pinTab'); 1`); await wait(400);
    const pinned = await js(ui, `state.tabs.filter((t) => t.pinned).length`);
    const o2 = await order();
    await drag(ui, await tab(2), { x: 5, y: t0.y });
    const o3 = (await order()).split(',');
    ok('a tab can not go in front of a pinned one', pinned === 1 && o3[0] === o2.split(',')[0] && o3[1] === o2.split(',')[2], [o2, o3]);
    await js(ui, `send('ui:activate', state.tabs.find((t) => t.pinned).id); 1`); await wait(200); await js(ui, `cmd('pinTab'); 1`); await wait(300);
    // A tab closing in the middle of a drag must not break the strip.
    const a = await tab(1), b = await tab(3);
    const victim = await js(ui, `state.tabs[0].id`);
    await drag(ui, a, b, { mid: async () => { await js(ui, `send('ui:close', ${victim}); 1`); await wait(400); } });
    ok('a tab closing while you drag is fine', (await order()) === (await shown()) && !(await order()).split(',').includes(String(victim)) && await js(ui, `!document.querySelector('.lifted, .sorting, .settling')`), [await order(), await shown()]);
    await js(ui, `cmd('verticalTabs'); 1`); await wait(500); await open();
    const v = (await order()).split(',');
    await drag(ui, await tab(0), await tab(v.length - 1));
    ok('dragging works with vertical tabs', (await order()) === [...v.slice(1), v[0]].join() && (await shown()) === (await order()), [v.join(), await order()]);
    await js(ui, `cmd('verticalTabs'); 1`); await wait(500);

    // ── bookmarks and apps ──
    const bms = () => js(ui, `state.bookmarksBar.map((x) => x.id + (x.count != null ? ':' + x.count : '')).join()`);
    const bm = (id) => mid(ui, `document.querySelector('.bm[data-id="${id}"]')`);
    const b3 = await bm('b3');
    await drag(ui, await bm('b1'), { x: b3.x + 25, y: b3.y });
    ok('a bookmark moves', (await bms()) === 'b2,f1:0,b3,b1', await bms());
    await drag(ui, await bm('b2'), await bm('f1'));
    ok('a bookmark goes into a folder', (await bms()) === 'f1:1,b3,b1', await bms());
    ok('dragging bookmarks opened nothing', !all().some((w) => /b\d\.test/.test(w.getURL())));
    const rail = (n) => mid(ui, `document.querySelectorAll('.rail-app')[${n}]`);
    await drag(ui, await rail(2), await rail(0));
    ok('an app moves', (await js(ui, `state.apps.map((x) => x.id).join()`)) === 'a3,a1,a2', await js(ui, `state.apps.map((x) => x.id).join()`));
    ok('dragging an app did not open it', !(await js(ui, `state.apps.some((x) => x.open)`)));

    }
    if (doing('sound')) {
    // ── sound manager ──
    const song = await open(`http://tone.test:${port}/tone`);
    await js(song, 'a.play().then(() => 1)', true);
    ok('the speaker button moves while something plays', await until(() => js(ui, `document.querySelector('#b-sound').classList.contains('playing')`), 5000));
    const sb = await mid(ui, `document.querySelector('#b-sound')`);
    await click(ui, sb.x, sb.y);
    ok('the button opens the sound manager with the tab in it', await until(() => js(ov, `!!document.querySelector('.mx-row') && /Tone page|Test Song/.test(document.querySelector('.mx-row').innerText)`)), await js(ov, 'document.body.innerText'));
    ok('it shows the song', await until(() => js(ov, `/Test Song · Test Band/.test(document.querySelector('.mx-row').innerText)`)), await js(ov, 'document.body.innerText'));
    const real = () => js(song, `(() => { const f = document.createElement('iframe'); document.body.append(f); const g = Object.getOwnPropertyDescriptor(f.contentWindow.HTMLMediaElement.prototype, 'volume').get.call(a); f.remove(); return Math.round(g * 100); })()`);
    const slide = (key, val) => js(ov, `(() => { const r = document.querySelector('.mx-range[data-key="${key}"]'); r.value = ${val}; r.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
    const songId = await js(ui, 'state.activeId');
    await slide(songId, 50); await wait(300);
    ok('the slider turns the tab down', (await real()) === 25, await real());
    ok('the site still sees its own volume', (await js(song, 'a.volume')) === 1);
    await js(song, 'a.volume = 0.8; 1'); ok('the site changing its volume stays turned down', (await real()) === 20, await real());
    await js(song, 'a.volume = 1; 1');
    await slide('master', 50); await wait(300);
    ok('"All tabs" turns it down too', (await real()) === 6, await real());
    await js(song, `window.b2 = new Audio('/tone.wav'); b2.loop = true; b2.play().then(() => 1)`, true); await wait(200);
    await song.loadURL(`http://tone.test:${port}/tone`); await js(song, 'a.play().then(() => 1)', true); await wait(500);
    ok('it stays turned down on the next page', (await real()) === 6, await real());
    if (!(await js(ov, `!!document.querySelector('.mixer')`))) await click(ui, sb.x, sb.y); // clicking into a page closes panels
    await until(() => js(ov, `!!document.querySelector('.mx-row')`));
    const press = (act, row = '') => js(ov, `document.querySelector('${row} [data-act="${act}"]').click(); 1`);
    await press('mute', '.mx-row'); await wait(300);
    ok('mute works', song.isAudioMuted()); await press('mute', '.mx-row'); await wait(300);
    ok('unmute works', !song.isAudioMuted());
    await until(() => js(ov, `!!document.querySelector('.mx-row [data-act="play"]')`));
    await press('play', '.mx-row'); await wait(500);
    ok('pause works', (await js(song, 'a.paused')) === true);
    await press('play', '.mx-row'); await wait(500);
    ok('play works', (await js(song, 'a.paused')) === false);
    await press('muteAll', '.mx-master'); await wait(300);
    const quietTab = await open(); await wait(300);
    ok('mute all mutes every tab, new ones too', song.isAudioMuted() && quietTab.isAudioMuted(), [song.isAudioMuted(), quietTab.isAudioMuted()]);
    ok('and the button says so', await js(ui, `document.querySelector('#b-sound').classList.contains('off')`));
    await js(ui, `document.querySelector('#b-sound').click(); 1`); await until(() => js(ov, `!!document.querySelector('.mixer')`));
    await press('reset'); await wait(400);
    ok('"Everything back to normal"', !song.isAudioMuted() && !quietTab.isAudioMuted() && (await real()) === 100, await real());
    await js(ov, `document.querySelector('.mixer [data-act="own"]').click(); 1`); await wait(300);
    ok('Vanta’s own sounds switch', (await js(ui, 'state.settings.sounds')) === false);
    await js(ov, 'close(); 1'); await wait(200);
    await js(ui, `cmd('soundManager'); 1`);
    ok('the command palette can open it', await until(() => js(ov, `!!document.querySelector('.mixer')`)));
    await js(ov, 'close(); 1'); await wait(200);
    await js(song, 'a.pause(); 1');
    }
    if (doing('passwords')) {
    const elsewhere = await js(ui, 'state.activeId');
    // ── "Save password?" ──
    const site = await open();
    const card = () => js(ov, `(() => { const c = document.querySelector('.pwsave:not(.pwreuse)'); return c ? c.querySelector('#pws-user').value + '|' + c.querySelector('.pws-dots').textContent.length : ''; })()`);
    const answer = async (id) => { await js(ov, `document.querySelector('${id}').click(); 1`); await wait(200); };
    const at = (id, off = { x: 0, y: 0 }) => mid(site, id).then((r) => ({ x: r.x + off.x, y: r.y + off.y }));
    const tryPage = async (name, p, { u = '#u', w = '#p', secret, before, press: how = 'click', wrap = (x) => `document.querySelector('${x}')` } = {}) => {
      await site.loadURL(`http://${name}.example:${port}${p}`).catch(() => {}); await wait(300);
      const uu = await at(wrap(u)), pp = await at(wrap(w));
      await type(site, uu.x, uu.y, 'me@example.com'); await type(site, pp.x, pp.y, secret);
      if (before) await before();
      if (how === 'click') { const g = await at(`document.querySelector('#go')`); await click(site, g.x, g.y); } else { site.sendInputEvent({ type: 'keyDown', keyCode: 'Return' }); site.sendInputEvent({ type: 'char', keyCode: '\r' }); site.sendInputEvent({ type: 'keyUp', keyCode: 'Return' }); }
    };
    const good = (s, len) => s === `me@example.com|${len}`;
    let got;
    await tryPage('one', '/normal', { secret: 'secret-one' }); got = await until(card);
    ok('asks after a normal sign-in', good(got, 10), got); await answer('#pws-save');
    await tryPage('two', '/normal', { secret: 'secret-two', press: 'enter' }); got = await until(card);
    ok('asks after pressing Enter', good(got, 10), got); await answer('.pws-x');
    await tryPage('three', '/clears', { secret: 'secret-three' }); got = await until(card);
    ok('asks when the page clears its fields right away', good(got, 12), got); await answer('.pws-x');
    await tryPage('four', '/eye', { secret: 'secret-four', before: async () => { const e = await at(`document.querySelector('#eye')`); await click(site, e.x, e.y); await wait(300); ok('"show password" itself does not ask', !(await card()), await card()); } }); got = await until(card);
    ok('asks when the password is shown as text', good(got, 11), got); await answer('.pws-x');
    await tryPage('five', '/div', { secret: 'secret-five' }); got = await until(card);
    ok('asks when the button is not a real button', good(got, 11), got); await answer('.pws-x');
    await tryPage('six', '/divnav', { secret: 'secret-six' }); got = await until(card);
    ok('and when that one opens another page', good(got, 10), got); await answer('.pws-x');
    await tryPage('seven', '/stay', { secret: 'secret-seven' }); await wait(1500);
    ok('a click that is not a sign-in does not ask', !(await card()), await card());
    await tryPage('eight', '/shadow', { secret: 'secret-eight', u: '#xu', w: '#xp', wrap: (x) => `document.querySelector('${x}').shadowRoot.querySelector('input')` }); got = await until(card);
    ok('asks when the fields are hidden inside the page’s own parts', got === 'me@example.com|12' , got); await answer('.pws-x');
    // Something else opens before you answer: the question comes back.
    await tryPage('ten', '/normal', { secret: 'secret-ten' }); await until(card);
    await js(ui, `document.querySelector('#b-sound').click(); 1`); await until(() => js(ov, `!!document.querySelector('.mixer')`)); await js(ov, 'close(); 1');
    got = await until(card); ok('the question comes back after another panel', good(got, 10), got);
    const here = await js(ui, 'state.activeId'); await js(ui, `send('ui:activate', ${elsewhere}); 1`); await wait(400);
    ok('it is not shown on another tab', !(await card()));
    await js(ui, `send('ui:activate', ${here}); 1`); got = await until(card);
    ok('and is back on the tab it belongs to', good(got, 10), got); await answer('.pws-x'); await wait(300);
    ok('"Not now" means not now', !(await card()));
    // The password saved for "one", used on another site.
    await tryPage('eleven', '/normal', { secret: 'secret-one' });
    ok('a password from another site warns first', await until(() => js(ov, `!!document.querySelector('.pwreuse')`)));
    await answer('#pwr-fine'); got = await until(card);
    ok('"This site is fine" then asks to save', good(got, 10), got); await answer('#pws-save');
    await tryPage('eleven', '/normal', { secret: 'secret-one' }); await wait(700);
    ok('does not ask for one that is already saved', !(await card()), await card());
    ok('no password ever reached the settings file', !/secret-(one|two|ten)/.test(fs.readFileSync(path.join(tmp, 'vanta.json'), 'utf8')) && !/secret-one/.test(fs.readFileSync(path.join(tmp, 'passwords.vault'), 'latin1')));

    }
    if (doing('buttons')) {
    // ── every button in the toolbar does something ──
    const w = await open(`http://one.test:${port}/done`);
    void w;
    for (const [btn, sel] of [['#b-ext', '.extp, .card'], ['#b-sound', '.mixer'], ['#b-vpn', '.card'], ['#b-palette', '.palette, .card'], ['#b-menu', '.card, .menu'], ['#shields', '.card'], ['#security', '.card'], ['#ws-btn', '.card, .menu'], ['#rail-add', '.card']]) {
      const p = await mid(ui, `document.querySelector('${btn}')`);
      if (!p.w) { ok(`${btn} is on screen`, false, p); continue; }
      await click(ui, p.x, p.y);
      ok(`${btn} opens its panel`, await until(() => js(ov, `!!document.querySelector('${sel}')`), 2500));
      const box = await js(ov, `(() => { const r = (document.querySelector('.card') || document.querySelector('${sel}')).getBoundingClientRect(); return { l: r.left, t: r.top, r: innerWidth - r.right, b: innerHeight - r.bottom }; })()`);
      ok(`${btn}: the panel fits the window`, box.l >= 0 && box.t >= 0 && box.r >= 0 && box.b >= 0, box);
      await js(ov, 'close(); 1'); await wait(150);
    }
    const flips = [['#b-split', 's.split'], ['#rail-dnd', 's.settings.dnd']];
    for (const [btn, what] of flips) {
      const read = () => js(ui, `(() => { const s = state; return !!(${what}); })()`);
      const was = await read(); const p = await mid(ui, `document.querySelector('${btn}')`);
      await click(ui, p.x, p.y); ok(`${btn} switches`, await until(async () => (await read()) !== was)); await click(ui, p.x, p.y); await wait(300);
    }
    }
    out.window = bw.getContentSize();
  } catch (e) { errs.push(String(e.stack)); }
  out.errs = errs;
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
  app.exit(0);
});
