'use strict';
process.env.VANTA_DATE = '2026-07-01T12:00:00'; // no Christmas looks in here
// Tab groups, the preview when you point at a tab, the overview of all tabs, peeking at links, and light themes,
// with real mouse and key events. Runs in parts (SCENARIO), side by side; without one it does them all but "restore".
// SHOT_OUT=<folder> also saves pictures of the window.
// Run: node_modules\electron\dist\electron.exe tests\tabstest.js <out.json>
const { app, webContents, BrowserWindow, dialog, nativeTheme, desktopCapturer } = require('electron');
const path = require('path'); const fs = require('fs'); const os = require('os'); const http = require('http');
const OUT = process.argv[process.argv.length - 1];
const part = process.env.SCENARIO || '';
const doing = (p) => (!part && p !== 'restore') || part === p;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vanta-tabs-'));
app.setPath('userData', tmp);
const saved0 = part === 'restore' ? {
  session: [{ url: 'http://one.test/', ws: 'w1', group: 'gaaaa1' }, { url: 'http://two.test/', ws: 'w1', group: 'gaaaa1' }, { url: 'http://three.test/', ws: 'w1', active: true }, { url: 'http://four.test/', ws: 'w1', group: 'gone99' }],
  groups: [{ id: 'gaaaa1', name: 'Work <b>', color: '#4c8dff', collapsed: true }, { id: '../bad', name: 'x', color: 'red' }],
} : {};
fs.writeFileSync(path.join(tmp, 'vanta.json'), JSON.stringify({
  settings: { restoreSession: part === 'restore', autoUpdate: false, httpsUpgrade: false, httpsOnly: false, bookmarksBar: true, appRail: true, adblock: false },
  shortcuts: [1, 2, 3].map((n) => ({ id: `s${n}`, title: `Site ${n}`, url: `http://site${n}.test/` })),
  bookmarks: [{ id: 'b1', url: 'http://b1.test/', title: 'One' }, { id: 'f1', folder: true, title: 'Folder', children: [] }],
  history: [{ url: 'http://one.test/', title: 'One', lastVisit: Date.now(), visits: 2 }], ...saved0,
}));
for (const f of ['default-browser-asked', 'taskbar-pin-asked']) fs.writeFileSync(path.join(tmp, f), '1');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('host-resolver-rules', 'MAP *.test 127.0.0.1');
app.commandLine.appendSwitch('mute-audio');
dialog.showMessageBox = async () => ({ response: 1 });
const errs = []; process.on('uncaughtException', (e) => errs.push(String(e.stack))); process.on('unhandledRejection', (e) => errs.push(`unhandled: ${e && e.stack || e}`));
app.on('web-contents-created', (_e, wc) => wc.on('console-message', (e) => { if (e.level === 'error' && !/^https?:/.test(wc.getURL()) && !/ERR_|Failed to load resource/.test(e.message)) errs.push(`${wc.getURL().slice(-30)}: ${String(e.message).slice(0, 300)}`); }));

const COLORS = { one: '#3557d6', two: '#c2410c', three: '#0f766e', four: '#7c3aed', five: '#be185d' };
const srv = http.createServer((q, r) => {
  const host = (q.headers.host || '').split('.')[0].replace(/:.*/, ''); const c = COLORS[host] || '#334155';
  r.setHeader('content-type', 'text/html');
  r.end(`<!doctype html><title>${host[0].toUpperCase() + host.slice(1)} ${q.url === '/' ? '' : q.url.slice(1)}</title><meta name=theme-color content="${c}">
  <style>body{margin:0;font:18px/1.6 system-ui;background:#fff;color:#1c1e26}header{background:${c};color:#fff;padding:70px 60px 40px}h1{margin:0;font-size:52px}main{padding:34px 60px;max-width:760px}a{color:${c};font-weight:600}</style>
  <header><h1>${host}</h1><p>A page to look at</p></header><main><p>Some text with <a id=l href="http://two.test:${srv.address().port}/linked">a link to another site</a> and <a id=b target=_blank href="http://three.test:${srv.address().port}/blank">one that opens a tab</a>.</p><p>${'The quick brown fox jumps over the lazy dog. '.repeat(8)}</p><input id=typed></main>`);
}).listen(0, '127.0.0.1');
require(path.join(__dirname, '..', 'src', 'main.js'));

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const all = () => webContents.getAllWebContents().filter((w) => !w.isDestroyed());
const js = (wc, c, g) => Promise.race([wc.executeJavaScript(c, g), wait(8000).then(() => 'JS-TIMEOUT')]);
const until = async (fn, ms = 4000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await wait(60); } };
const out = { checks: {} };
const ok = (n, c, d) => { out.checks[n] = c ? 'PASS' : `FAIL ${d === undefined ? '' : JSON.stringify(d)}`; };
const mouse = (wc, type, x, y, extra = {}) => wc.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: type === 'mouseMove' ? 0 : 1, ...extra });
const click = async (wc, x, y, extra = {}) => { mouse(wc, 'mouseMove', x, y, extra); mouse(wc, 'mouseDown', x, y, extra); mouse(wc, 'mouseUp', x, y, extra); await wait(80); };
const key = async (wc, keyCode, modifiers = []) => { wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers }); wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers }); await wait(120); };
const type = async (wc, text) => { for (const c of text) for (const t of ['keyDown', 'char', 'keyUp']) wc.sendInputEvent({ type: t, keyCode: c === ' ' ? 'Space' : c }); await wait(120); };
const mid = (wc, expr) => js(wc, `(() => { const r = (${expr}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height, l: r.x, r: r.right, t: r.y, b: r.bottom }; })()`);
async function drag(wc, a, b, during) {
  mouse(wc, 'mouseMove', a.x, a.y); mouse(wc, 'mouseDown', a.x, a.y); await wait(30);
  for (let i = 1; i <= 12; i++) { mouse(wc, 'mouseMove', a.x + (b.x - a.x) * i / 12, a.y + (b.y - a.y) * i / 12, { modifiers: ['leftButtonDown'] }); await wait(14); }
  await wait(260);
  const seen = during ? await during() : null;
  mouse(wc, 'mouseUp', b.x, b.y); await wait(480);
  return seen;
}
// Text that's hard to read: every visible piece against the color really behind it.
const CONTRAST = `(() => {
  const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = (s) => { c.clearRect(0, 0, 1, 1); c.fillStyle = '#000'; c.fillStyle = s; c.fillRect(0, 0, 1, 1); const d = c.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const over = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3]));
  const lum = (x) => x.map((v) => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
  const base = rgba(getComputedStyle(document.documentElement).getPropertyValue('--bg') || '#fff').slice(0, 3);
  const bad = new Map(); let n = 0;
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let t; (t = w.nextNode());) {
    const el = t.parentElement; if (!t.data.trim() || !el || el.closest('script, style, .keep-font, .tc-prev, .wc-prev')) continue;
    const r = el.getBoundingClientRect(); if (!r.width || !r.height || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const st = getComputedStyle(el); const fg = rgba(st.color); if (!fg[3]) continue;
    const chain = []; let skip = false; let op = 1;
    for (let e = el; e; e = e.parentElement) { const s = getComputedStyle(e); op *= Number(s.opacity); if (s.backgroundImage !== 'none') skip = true; const b = rgba(s.backgroundColor); if (b[3]) chain.push(b); if (b[3] > .98) break; }
    if (skip || el.closest('[disabled], :disabled')) continue;
    let bg = base; for (const b of chain.reverse()) bg = over(b, bg);
    const f = over([fg[0], fg[1], fg[2], fg[3] * op], bg); const a = lum(f), b = lum(bg); const k = (Math.max(a, b) + .05) / (Math.min(a, b) + .05); n++;
    if (k < 2.7) bad.set((el.id ? '#' + el.id : el.tagName.toLowerCase()) + '.' + String(el.className && el.className.baseVal === undefined ? el.className : '').split(' ').join('.'), k.toFixed(1) + ' ' + t.data.trim().slice(0, 24));
  }
  return { n, bad: [...bad].slice(0, 25).map((x) => x.join(' ')) };
})()`;

app.whenReady().then(async () => {
  try {
    await wait(3300);
    const bw = BrowserWindow.getAllWindows().find((w) => w.isVisible());
    bw.setContentSize(1280, 800); await wait(250);
    const ui = all().find((w) => /ui[\\/]index\.html$/.test(w.getURL()));
    const ov = all().find((w) => /overlay\.html$/.test(w.getURL()));
    const home = () => all().find((w) => /^vanta:\/\/newtab/.test(w.getURL()));
    const port = srv.address().port;
    const site = (h, p = '/') => `http://${h}.test:${port}${p}`;
    const saved = () => JSON.parse(fs.readFileSync(path.join(tmp, 'vanta.json'), 'utf8'));
    const st = (expr) => js(ui, `(() => { const s = state; return ${expr}; })()`);
    const cmd = async (c, a) => { await js(ui, `send('ui:command', ${JSON.stringify(c)}, ${JSON.stringify(a ?? null)}); 1`); await wait(160); };
    const open = async (url, how = 'newTab') => { const had = new Set(all().map((w) => w.id)); await cmd(how); const wc = await until(() => all().find((w) => !had.has(w.id) && /^vanta:\/\/newtab/.test(w.getURL()))); await wait(150); if (url) { await wc.loadURL(url).catch(() => {}); await wait(250); } return wc; };
    const at = (url) => all().find((w) => w.getURL() === url);
    const overlayIn = () => js(ov, 'mode');
    const grab = async (n) => {
      if (!process.env.SHOT_OUT) return;
      const [w, h] = bw.getContentSize();
      const src = (await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: w, height: h } })).find((x) => x.id === bw.getMediaSourceId());
      if (src) fs.writeFileSync(path.join(process.env.SHOT_OUT, `${n}.png`), src.thumbnail.toPNG());
    };
    const theme = (k, v) => js(home(), `window.vanta.custom.set(${JSON.stringify(k)}, ${JSON.stringify(v)})`);
    const tabAt = (n) => mid(ui, `tabEls.get(state.tabs[${n}].id)`);
    const groupsNow = () => st('s.tabs.map((t) => { const g = s.groups.find((x) => x.id === t.group); return g ? g.name : "-"; }).join()');
    const hosts = () => st('s.tabs.map((t) => t.title.split(" ")[0]).join()');

    if (doing('groups')) {
      for (const h of ['one', 'two', 'one', 'three', 'two']) await open(site(h));
      ok('five sites are open', (await hosts()) === 'New,One,Two,One,Three,Two', await hosts());
      await cmd('groupSites'); await wait(400);
      ok('tabs of one website sit together in a group', (await hosts()) === 'New,One,One,Two,Two,Three' && (await groupsNow()) === '-,One,One,Two,Two,-', [await hosts(), await groupsNow()]);
      ok('each group has a label and its own color', await js(ui, `document.querySelectorAll('.g-chip').length === 2 && new Set(state.groups.map((g) => g.color)).size === 2 && [...document.querySelectorAll('.g-chip .g-name')].map((x) => x.textContent).join() === 'One,Two'`));
      ok('the labels stand in front of their tabs', await js(ui, `[...tabsEl.children].map((x) => x.classList.contains('g-chip') ? 'L' : 't').join('') === 'tLttLttt'`), await js(ui, `[...tabsEl.children].map((x) => x.className).join('|')`));
      await grab('groups');
      // A loose tab between two tabs of a group joins it; dragged out, it leaves.
      const three = await tabAt(5), g2 = await tabAt(3);
      await drag(ui, three, { x: g2.x + g2.w / 2 + 24, y: three.y }, () => grab('groups-drag'));
      ok('a tab dropped inside a group joins it', (await hosts()) === 'New,One,One,Two,Three,Two' && (await groupsNow()) === '-,One,One,Two,Two,Two', [await hosts(), await groupsNow()]);
      const three2 = await tabAt(4), last = await tabAt(5);
      await drag(ui, three2, { x: last.r + 160, y: last.y });
      ok('at the end of its own group it stays in', (await hosts()) === 'New,One,One,Two,Two,Three' && (await groupsNow()) === '-,One,One,Two,Two,Two', [await hosts(), await groupsNow()]);
      const three3 = await tabAt(5), first = await tabAt(0);
      await drag(ui, three3, { x: first.x - 4, y: first.y });
      ok('a tab dragged out of a group leaves it', (await hosts()) === 'Three,New,One,One,Two,Two' && (await groupsNow()) === '-,-,One,One,Two,Two', [await hosts(), await groupsNow()]);
      // The label carries the whole group.
      const chip = (n) => mid(ui, `document.querySelectorAll('.g-chip')[${n}]`);
      const c2 = await chip(1), t0 = await tabAt(0);
      const held = await drag(ui, c2, { x: t0.l + 6, y: c2.y }, () => js(ui, `document.querySelectorAll('.lifted').length`));
      ok('dragging a label moves its whole group', held === 3 && (await hosts()) === 'Two,Two,Three,New,One,One' && (await groupsNow()) === 'Two,Two,-,-,One,One', [held, await hosts(), await groupsNow()]);
      ok('nothing is left over from dragging', await js(ui, `!document.querySelector('.lifted, .sorting, .settling, .snap') && ![...tabsEl.children].some((x) => x.style.transform)`));
      // Folding.
      const c1 = await chip(1); // One, holds no active tab? make it the active one first
      await click(ui, (await tabAt(5)).x, (await tabAt(5)).y); await wait(200);
      ok('clicking a tab still opens it', (await st('s.tabs.findIndex((t) => t.id === s.activeId)')) === 5);
      await click(ui, c1.x, c1.y); await wait(500);
      const folded = await js(ui, `({ w: tabEls.get(state.tabs[5].id).getBoundingClientRect().width, n: [...document.querySelectorAll('.g-chip')][1].querySelector('.g-n').textContent, on: state.tabs.findIndex((t) => t.id === state.activeId) })`);
      ok('clicking a label folds its tabs away and moves you to the nearest other tab', folded.w === 0 && folded.n === '2' && folded.on === 3, folded);
      await grab('groups-folded');
      await key(ui, 'Tab', ['control']); await wait(200);
      ok('Ctrl+Tab skips folded tabs', (await st('s.tabs.findIndex((t) => t.id === s.activeId)')) === 0, await st('s.tabs.findIndex((t) => t.id === s.activeId)'));
      const f0 = await chip(1), t2 = await tabAt(2);
      await drag(ui, f0, { x: t2.x - 10, y: f0.y });
      ok('a folded group moves in one piece', (await hosts()) === 'Two,Two,One,One,Three,New' && (await st('s.groups.find((g) => g.name === "One").collapsed')), [await hosts()]);
      const c3 = await chip(1); await click(ui, c3.x, c3.y); await wait(400);
      ok('another click unfolds them', (await js(ui, `tabEls.get(state.tabs[3].id).getBoundingClientRect().width`)) > 60);
      // Naming, by hand.
      await click(ui, (await tabAt(4)).x, (await tabAt(4)).y); await cmd('groupTab'); await wait(300);
      ok('a new group asks for its name right away', await js(ui, `!!document.querySelector('.g-chip input') && document.activeElement.tagName === 'INPUT'`));
      await type(ui, 'Plans'); await key(ui, 'Return'); await wait(200);
      ok('the name you type is its name', (await groupsNow()) === 'Two,Two,One,One,Plans,-', await groupsNow());
      // Links stay in the group; a closed tab comes back into it.
      const page = at(site('three')); const b = await mid(page, 'document.querySelector("#b")'); await click(page, b.x, b.y); await wait(700);
      ok('a link opened from a group stays in it', (await hosts()) === 'Two,Two,One,One,Three,Three,New' && (await groupsNow()) === 'Two,Two,One,One,Plans,Plans,-', [await hosts(), await groupsNow()]);
      await cmd('closeTab'); await cmd('closeTab'); await wait(300);
      ok('a group without tabs is gone', !(await st('s.groups.some((g) => g.name === "Plans")')));
      await cmd('reopenTab'); await wait(300);
      ok('a reopened tab brings its group back', (await st('s.groups.some((g) => g.name === "Plans")')), await groupsNow());
      await cmd('ungroupAll'); await wait(200);
      ok('ungroup all', (await st('s.groups.length')) === 0 && !(await js(ui, `document.querySelector('.g-chip:not(.leaving)')`)));
      // A private tab's group is not written to disk.
      await open(null, 'newPrivateTab'); await cmd('groupTab'); await wait(250); await type(ui, 'Secretplan'); await key(ui, 'Return'); await wait(200);
      ok('a private tab can be in a group too', await st('s.groups.some((g) => g.name === "Secretplan")'));
      await click(ui, (await tabAt(0)).x, (await tabAt(0)).y); await cmd('groupTab'); await type(ui, 'Kept'); await key(ui, 'Return');
      bw.emit('session-end'); await wait(300);
      const disk = fs.readFileSync(path.join(tmp, 'vanta.json'), 'utf8');
      ok('groups are saved, but not one that only has private tabs', /"Kept"/.test(disk) && !/Secretplan/.test(disk) && saved().session.some((s) => s.group === saved().groups[0].id), saved().groups);
      // Vertical tabs.
      await cmd('verticalTabs'); await wait(400);
      const v = await js(ui, `(() => { const c = document.querySelector('.g-chip').getBoundingClientRect(), t = document.querySelector('.tab.grouped').getBoundingClientRect(); return { below: t.y >= c.bottom - 1, wide: c.width > 180 }; })()`);
      ok('groups work with vertical tabs', v.below && v.wide, v); await grab('groups-vertical');
    }

    if (doing('restore')) {
      ok('saved groups come back with their tabs, folded', (await groupsNow()) === 'Work b,Work b,-,-' && (await st('s.groups.length === 1 && s.groups[0].collapsed')), [await groupsNow(), await st('s.groups')]);
      ok('the tab you were on is in front', (await st('s.tabs.findIndex((t) => t.id === s.activeId)')) === 2);
      await js(ui, `send('ui:activate', state.tabs[0].id); 1`); await wait(300);
      ok('going to a folded tab unfolds its group', !(await st('s.groups[0].collapsed')));
    }

    if (doing('peek')) {
      const page = await open(site('one')); await wait(300);
      const tabsBefore = await st('s.tabs.length');
      const l = await mid(page, 'document.querySelector("#l")');
      await click(page, l.x, l.y, { modifiers: ['shift'] });
      const chrome = await until(() => all().find((w) => /peek\.html$/.test(w.getURL())));
      const peeked = await until(() => at(site('two', '/linked')));
      await wait(700);
      ok('Shift+click opens a floating window', !!chrome && !!peeked);
      ok('your tabs stay as they were', (await st('s.tabs.length')) === tabsBefore && page.getURL() === site('one'), await st('s.tabs.length'));
      const bar = await js(chrome, `({ t: document.querySelector('#txt b').textContent, w: document.querySelector('#frame').getBoundingClientRect().width, shown: !document.querySelector('#frame').hidden })`);
      const inner = await js(peeked, 'innerWidth');
      ok('the frame fits around the page', bar.shown && /^Two/.test(bar.t) && Math.abs(bar.w - inner) < 6, [bar, inner]);
      await grab('peek');
      await click(peeked, (await mid(peeked, 'document.querySelector("#typed")')).x, (await mid(peeked, 'document.querySelector("#typed")')).y); await type(peeked, 'half typed');
      const wcId = peeked.id;
      await key(peeked, 'Escape'); await wait(400);
      ok('Escape closes it, frame and all', !all().some((w) => w.id === wcId || /peek\.html$/.test(w.getURL())) && (await st('s.tabs.length')) === tabsBefore);
      // Keep it.
      await click(page, l.x, l.y, { modifiers: ['shift'] }); const p2 = await until(() => at(site('two', '/linked'))); await wait(700);
      const ty = await mid(p2, 'document.querySelector("#typed")'); await click(p2, ty.x, ty.y); await type(p2, 'half typed');
      const c2 = all().find((w) => /peek\.html$/.test(w.getURL())); const keep = await mid(c2, 'document.querySelector("#p-keep")');
      await click(c2, keep.x, keep.y); await wait(500);
      ok('kept, it becomes the tab next to yours without loading again', (await hosts()) === 'New,One,Two' && !p2.isDestroyed() && (await js(p2, 'document.querySelector("#typed").value')) === 'half typed' && (await st('s.tabs.findIndex((t) => t.id === s.activeId)')) === 2, [await hosts(), await js(p2, 'document.querySelector("#typed").value')]);
      ok('the page fills the window again', (await js(p2, 'innerWidth')) > inner, await js(p2, 'innerWidth'));
      // Ctrl+W closes the peek and not your tab; changing tabs closes it too.
      await js(ui, `send('ui:activate', state.tabs[1].id); 1`); await wait(300);
      await click(page, l.x, l.y, { modifiers: ['shift'] }); await wait(900);
      const p3 = all().filter((w) => w.getURL() === site('two', '/linked')).find((w) => w.id !== p2.id);
      await key(p3, 'W', ['control']); await wait(400);
      ok('Ctrl+W closes the peek, not your tab', p3.isDestroyed() && (await hosts()) === 'New,One,Two', await hosts());
      await click(page, l.x, l.y, { modifiers: ['shift'] }); await wait(900);
      await js(ui, `send('ui:activate', state.tabs[0].id); 1`); await wait(400);
      ok('going to another tab closes it', !all().some((w) => /peek\.html$/.test(w.getURL())) && (await st('s.tabs.length')) === 3);
      // Beside.
      await js(ui, `send('ui:activate', state.tabs[1].id); 1`); await wait(300);
      await click(page, l.x, l.y, { modifiers: ['shift'] }); await wait(900);
      const c3 = all().find((w) => /peek\.html$/.test(w.getURL())); const sp = await mid(c3, 'document.querySelector("#p-split")'); await click(c3, sp.x, sp.y); await wait(500);
      ok('it can go next to your page', (await st('s.split')) === true && (await st('s.tabs.length')) === 4);
      await cmd('split'); await wait(200);
      // An ordinary new-tab link is still a tab, and with the setting off Shift+click is too.
      await js(ui, `send('ui:activate', state.tabs[1].id); 1`); await wait(300);
      const n = await st('s.tabs.length'); const b = await mid(page, 'document.querySelector("#b")');
      await click(page, b.x, b.y); await wait(500);
      ok('ordinary new-tab links still open a tab', (await st('s.tabs.length')) === n + 1 && !all().some((w) => /peek\.html$/.test(w.getURL())));
      await cmd('toggle:peek'); await js(ui, `send('ui:activate', state.tabs[1].id); 1`); await wait(600);
      const page2 = at(site('one')); const l2 = await mid(page2, 'document.querySelector("#l")');
      await click(page2, l2.x, l2.y, { modifiers: ['shift'] }); await wait(600);
      ok('turned off, Shift+click opens a tab', (await st('s.tabs.length')) === n + 2 && !all().some((w) => /peek\.html$/.test(w.getURL())), await st('s.tabs.length'));
    }

    if (doing('overview')) {
      await open(site('one')); await wait(900); await open(site('two')); await wait(900); await open(site('three')); await wait(900);
      // Pointing at a tab.
      const t1 = await tabAt(1);
      mouse(ui, 'mouseMove', t1.x, t1.y); await wait(1000);
      const card = await js(ov, `({ mode, title: (document.querySelector('.tabcard b') || {}).textContent, img: !!document.querySelector('.tabcard img'), h: innerHeight })`);
      ok('pointing at a tab shows its title and a picture', card.mode === 'tabcard' && /^One/.test(card.title) && card.img && card.h < 300, card);
      await grab('hover');
      const page = at(site('three'));
      ok('the card leaves the keyboard alone', !ov.isFocused());
      const t2 = await tabAt(2); mouse(ui, 'mouseMove', t2.x, t2.y); await wait(350);
      ok('the next tab shows at once', /^Two/.test(await js(ov, `(document.querySelector('.tabcard b') || {}).textContent`)));
      mouse(ui, 'mouseMove', 700, 64); await wait(300);
      ok('it goes when you point elsewhere', (await overlayIn()) === null);
      mouse(ui, 'mouseMove', t1.x, t1.y); await wait(1000); await click(ui, t1.x, t1.y); await wait(300);
      ok('clicking the tab opens it and takes the card away', (await overlayIn()) === null && (await st('s.tabs.findIndex((t) => t.id === s.activeId)')) === 1);
      mouse(ui, 'mouseMove', 700, 64);
      // Private tabs never get a picture.
      const priv = await open(null, 'newPrivateTab'); await priv.loadURL(site('four')); await wait(1200); await js(ui, `send('ui:activate', state.tabs[1].id); 1`); await wait(300);
      const tp = await mid(ui, `document.querySelector('.tab.private')`); mouse(ui, 'mouseMove', tp.x, tp.y); await wait(1000);
      ok('a private tab has a card without a picture', await js(ov, `mode === 'tabcard' && !document.querySelector('.tabcard img') && /Private tab/.test(document.querySelector('.tabcard').textContent)`));
      mouse(ui, 'mouseMove', 700, 64); await wait(300);
      // All tabs.
      await open(site('two')); await wait(900); await cmd('groupSites'); await wait(300);
      const front = all().filter((w) => w.getURL() === site('two')).pop();
      await key(front, 'A', ['control', 'shift']); await until(async () => (await overlayIn()) === 'overview'); await wait(700);
      const o = await js(ov, `({ n: document.querySelectorAll('.ov-tab').length, pics: document.querySelectorAll('.ov-img > img').length, groups: [...document.querySelectorAll('.ov-group h2')].map((x) => x.textContent), twins: !!document.querySelector('[data-act=twins]'), priv: !!document.querySelector('.ov-tab.private .ov-img > img') })`);
      ok('Ctrl+Shift+A shows every tab with its picture', o.n === 6 && o.pics >= 4 && !o.priv, o);
      ok('groups are shown as groups', o.groups.length === 1 && /^Two2/.test(o.groups[0]), o.groups);
      await grab('overview');
      await type(ov, 'thr'); await wait(200);
      ok('typing searches your tabs', (await js(ov, `[...document.querySelectorAll('.ov-tab b')].map((x) => x.textContent.trim()).join()`)) === 'Three', await js(ov, `[...document.querySelectorAll('.ov-tab b')].map((x) => x.textContent).join()`));
      await key(ov, 'Return'); await wait(400);
      ok('Enter goes to the tab', (await overlayIn()) === null && /^Three/.test(await st('s.tabs.find((t) => t.id === s.activeId).title')));
      await cmd('overview'); await wait(500);
      const tw = await mid(ov, `document.querySelector('[data-act=twins]')`); await click(ov, tw.x, tw.y); await wait(600);
      ok('duplicates close with one click and the overview stays open', (await overlayIn()) === 'overview' && (await st('s.tabs.length')) === 5 && !(await js(ov, `document.querySelector('[data-act=twins]')`)), [await overlayIn(), await st('s.tabs.length')]);
      const x = await mid(ov, `document.querySelector('.ov-tab.active .ov-x')`); await click(ov, x.x, x.y); await wait(700);
      ok('closing the tab you are on keeps the overview open', (await overlayIn()) === 'overview' && (await js(ov, `document.querySelectorAll('.ov-tab').length`)) === 4, [await overlayIn(), await js(ov, `document.querySelectorAll('.ov-tab').length`)]);
      await key(ov, 'Right'); await key(ov, 'Escape'); await wait(200);
      ok('Escape closes it', (await overlayIn()) === null);
      await cmd('toggle:tabPreviews'); await wait(300); mouse(ui, 'mouseMove', t1.x, t1.y); await wait(900);
      ok('previews can be turned off', (await overlayIn()) === null && (await js(ui, `!!document.querySelector('.tab').title`)));
      void page;
    }

    if (doing('light')) {
      const bgOf = (wc) => js(wc, `getComputedStyle(document.body).backgroundColor`);
      const dark = await bgOf(ui); const darkText = await js(ui, `getComputedStyle(document.querySelector('.icon-btn')).color`);
      ok('dark looks as it always did', dark === 'rgb(12, 12, 17)' && darkText === 'rgb(196, 198, 211)', [dark, darkText]);
      await theme('ntpWallpaper', 'aurora'); await theme('themeBase', 'daylight'); await wait(700);
      ok('a light theme is light everywhere', (await bgOf(ui)) === 'rgb(236, 238, 244)' && (await bgOf(home())) === 'rgb(236, 238, 244)' && (await js(ov, `getComputedStyle(document.documentElement).colorScheme`)) === 'light', [await bgOf(ui), await bgOf(home())]);
      const report = {}; const look = async (name, wc) => { const r = await js(wc, CONTRAST); if (!r || r.bad === undefined || r.bad.length) report[name] = r && r.bad !== undefined ? r.bad : r; out.texts = (out.texts || 0) + (r.n || 0); };
      await wait(900); await look('new tab', home()); await grab('light-newtab');
      await open(site('one')); await cmd('groupTab'); await type(ui, 'Trip'); await key(ui, 'Return'); await open(site('two')); await wait(800);
      await look('toolbar', ui); await grab('light-page');
      await cmd('palette'); await wait(400); await look('palette', ov); await grab('light-palette'); await key(ov, 'Escape');
      await js(ui, `document.querySelector('#b-menu').click(); 1`); await wait(400); await look('menu', ov); await grab('light-menu'); await key(ov, 'Escape');
      await js(ui, `document.querySelector('#shields').click(); 1`); await wait(400); await look('shields', ov); await key(ov, 'Escape');
      await js(ui, `document.querySelector('#b-sound').click(); 1`); await wait(500); await look('sound', ov); await key(ov, 'Escape');
      await js(ui, `document.querySelector('#b-ext').click(); 1`); await wait(500); await look('extensions', ov); await key(ov, 'Escape');
      await js(ui, `document.querySelector('#b-vpn').click(); 1`); await wait(500); await look('vpn', ov); await key(ov, 'Escape');
      await cmd('bookmark'); await wait(500); await look('bookmark', ov); await key(ov, 'Escape');
      await cmd('overview'); await wait(600); await look('overview', ov); await grab('light-overview'); await key(ov, 'Escape');
      await cmd('settings', 'appearance'); await wait(1300); const set = all().find((w) => /^vanta:\/\/settings/.test(w.getURL())); await look('settings', set); await grab('light-settings');
      await cmd('history'); await wait(800); await look('history', all().find((w) => /^vanta:\/\/history/.test(w.getURL())));
      await cmd('passwords'); await wait(900); const pwp = all().find((w) => /^vanta:\/\/passwords/.test(w.getURL())); if (pwp) await look('passwords', pwp);
      const err = await open(); await err.loadURL('http://127.0.0.1:9/').catch(() => {}); await wait(700); await look('error page', err);
      out.contrast = report;
      ok('all text is readable in the light theme', Object.keys(report).length === 0, report);
      // The page arrives light: no dark flash while it loads.
      const fresh = await home() || (await open());
      ok('new tabs are light from the first moment', await js(fresh, `fetch(location.href).then((r) => r.text()).then((t) => /color-scheme: light/.test(t))`));
      // And back: nothing of the light theme stays behind, on pages opened in either.
      const still = await open(); const calmBg = await bgOf(still);
      for (const t of ['sky', 'paper', 'midnight']) await theme('themeBase', t); await wait(900); await grab('back-to-dark');
      const back = [await bgOf(ui), await js(ui, "getComputedStyle(document.querySelector('.icon-btn')).color"), await js(still, "getComputedStyle(document.documentElement).colorScheme"), await js(ov, "getComputedStyle(document.documentElement).colorScheme"), await js(set, "getComputedStyle(document.body).backgroundColor")];
      ok('back in the dark, everything is dark again', back.join() === [dark, darkText, 'dark', 'dark', 'rgb(10, 10, 15)'].join() && calmBg === 'rgb(236, 238, 244)', [back, calmBg]);
      // Following Windows.
      const base = await open();
      await theme('themeBase', 'daylight'); await theme('themeBase', 'forest'); nativeTheme.themeSource = 'light';
      await cmd('toggle:themeSync'); await wait(500);
      const day = await bgOf(ui); nativeTheme.themeSource = 'dark'; await wait(500); const night = await bgOf(ui);
      ok('it can follow Windows: your light theme by day, your dark one by night', day === 'rgb(236, 238, 244)' && night === 'rgb(11, 18, 14)', [day, night]);
      await cmd('toggle:themeSync'); await wait(300);
      ok('turning that off changes nothing you see', (await bgOf(ui)) === night); void base;
      nativeTheme.themeSource = 'system';
    }
    if (part === 'looks') {
      for (const w of ['aurora', 'nebula', 'silk', 'dusk', 'ocean', 'mesh', 'solid']) { await theme('ntpWallpaper', w); await theme('themeBase', 'daylight'); await wait(1500); await grab(`wall-${w}`); }
      await theme('ntpWallpaper', 'aurora');
      for (const t of ['paper', 'blossom', 'sky', 'midnight']) { await theme('themeBase', t); await wait(1100); await grab(`theme-${t}`); }
    }
  } catch (e) { errs.push(String(e.stack)); }
  out.errs = errs;
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
  app.exit(0);
});
