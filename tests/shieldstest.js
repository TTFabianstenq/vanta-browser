'use strict';
// The ad blocker from download to page (with made-up lists, no internet), "Block an element", pop-up ads, and how
// Vanta introduces itself to sites. SHOT_OUT=<folder> also saves pictures.
// Run: node_modules\electron\dist\electron.exe tests\shieldstest.js <out.json>
const { app, webContents, dialog, net } = require('electron');
const path = require('path'); const fs = require('fs'); const os = require('os'); const http = require('http');
const OUT = process.argv[process.argv.length - 1];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vanta-shields-'));
app.setPath('userData', tmp);
fs.writeFileSync(path.join(tmp, 'vanta.json'), JSON.stringify({
  settings: { restoreSession: false, autoUpdate: false, httpsUpgrade: false, httpsOnly: false, fingerprint: true, clearOnExit: false },
  hiddenParts: { 'other.test': ['.fine', 'x{}</style>', 7], '../bad': ['a'] }, filters: { choice: { nope: true, 'r-de': true }, custom: 'x', mine: 'page.test##.mybox' },
}));
for (const f of ['default-browser-asked', 'taskbar-pin-asked']) fs.writeFileSync(path.join(tmp, f), '1');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('host-resolver-rules', 'MAP *.test 127.0.0.1, MAP *.hcaptcha.com 127.0.0.1');
dialog.showMessageBox = async () => ({ response: 1 });
const errs = []; process.on('uncaughtException', (e) => errs.push(String(e.stack))); process.on('unhandledRejection', (e) => errs.push(`unhandled: ${e && e.stack || e}`));
app.on('web-contents-created', (_e, wc) => wc.on('console-message', (e) => { if (e.level === 'error' && !/^https?:/.test(wc.getURL()) && !/ERR_|Failed to load resource/.test(e.message)) errs.push(`${wc.getURL().slice(-30)}: ${String(e.message).slice(0, 300)}`); }));

// ── pretend filter list servers ──
const fill = Array.from({ length: 40 }, (_, i) => `||filler${i}.invalid^`).join('\n');
const LISTS = {
  main: `! Title: Made up\n||securepubads.g.doubleclick.net^$script\n||ads.test^$third-party\n||hcaptcha.com^\n||popads.test^$popup
/^https?:\\/\\/[a-z.]+/$xhr,script,header=etag:x\n||page.test^$removeparam=trackme\npage.test##.plainad\npage.test##.row:has-text(Sponsored)
www.youtube.com##+js(set, a, 1)\npage.test,frame.test##+js(set, marker, v1%[-%0-9])\n!#if env_firefox\npage.test##.onlyfirefox\n!#endif\n!#if env_chromium\npage.test##.onlychromium\n!#endif\n${fill}`,
  custom: `! Title: My <b>list</b>\npage.test##.fromcustom\n${fill}`, other: `! nothing much\n${fill}`,
};
const asked = []; let down = false; let first = true;
const realFetch = net.fetch.bind(net);
net.fetch = async (u, o) => {
  u = String(u && u.url ? u.url : u);
  if (!/^https:/.test(u)) return realFetch(u, o);
  asked.push(u);
  const isMirror = /jsdelivr/.test(u);
  if (down || (first && !isMirror && /filters\/filters(\.min)?\.txt/.test(u))) return new Response('<html>Sorry</html>', { status: 200 });
  if (/resources\.json/.test(u)) return new Response(JSON.stringify({ scriptlets: [{ name: 'set-constant.js', aliases: ['set.js'], body: 'function setC(k, v) { window[k] = v; }', dependencies: [], executionWorld: 'MAIN', requiresTrust: false }], redirects: [] }));
  if (/custom\.example/.test(u)) return new Response(LISTS.custom);
  if (/nolist\.example/.test(u)) return new Response('<!doctype html><title>404</title>');
  if (/uBlockOrigin.*filters\/filters\.txt|uAssets.*filters\/filters\.txt|filters\/filters(\.min)?\.txt/.test(u)) return new Response(LISTS.main);
  return new Response(LISTS.other);
};
let seen = []; const heads = {};
const srv = http.createServer((q, r) => {
  const host = (q.headers.host || '').replace(/:.*/, ''); seen.push(`${host}${q.url}`); heads[`${host}${q.url}`] = q.headers; const port = srv.address().port;
  r.setHeader('access-control-allow-origin', '*');
  if (/\.js/.test(q.url)) { r.setHeader('content-type', 'text/javascript'); r.end(`window.got = (window.got || []).concat('${host}')`); return; }
  r.setHeader('content-type', 'text/html');
  if (host === 'localhost') r.setHeader('accept-ch', 'Sec-CH-UA-Full-Version-List, Sec-CH-UA-Arch, Made-Up');
  if (host === 'frame.test') { r.end('<title>f</title><script>parent.postMessage(["frame", window.marker, typeof window.vanta, typeof require, typeof process], "*")</script>'); return; }
  if (host !== 'page.test') { r.end(`<title>${host}</title><h1>${host}</h1><script src="http://ads.test:${port}/ad.js"></script>`); return; }
  r.end(`<!doctype html><title>Page</title><style>body{font:17px/1.6 system-ui;margin:0}main{max-width:820px;margin:30px auto}.promo{background:#fde68a;border-radius:12px;padding:30px;width:400px;height:90px;margin:14px 0}.row,.plainad,.mybox,.fromcustom,.onlychromium,.onlyfirefox{padding:6px 0}</style>
  <script>window.early = window.marker; addEventListener('message', (e) => { window.fromFrame = e.data; });</script>
  <main><h1>A page with ads</h1><div class="plainad">plain ad</div><div class="mybox">my rule</div><div class="fromcustom">custom list</div><div class="onlychromium">c</div><div class="onlyfirefox">f</div>
  <div class="row" id=r1>Sponsored thing</div><div class="row" id=r2>Real thing</div>
  <div class="promo big-promo"><b id=inner>Buy this now!</b></div><p id=text>Some text that stays where it is.</p>
  <button id=pop onclick="window.w1 = window.open('http://popads.test:${port}/x')">pop</button> <button id=pop2 onclick="window.w2 = window.open('about:blank', 'z', 'width=300,height=200'); setTimeout(() => { try { w2.location = 'http://popads.test:${port}/late'; } catch {} }, 200)">pop2</button> <button id=good onclick="window.open('http://good.test:${port}/')">good</button></main>
  <iframe src="http://frame.test:${port}/" width=200 height=40></iframe><script src="http://ads.test:${port}/ad.js"></script><script src="http://fine.test:${port}/ok.js"></script><script src="http://js.hcaptcha.com:${port}/1/api.js"></script>`);
}).listen(0, '127.0.0.1');
require(path.join(__dirname, '..', 'src', 'main.js'));
const shields = require(path.join(__dirname, '..', 'src', 'shields.js'));

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const all = () => webContents.getAllWebContents().filter((w) => !w.isDestroyed());
const js = (wc, c, g) => Promise.race([wc.executeJavaScript(c, g).catch((e) => `ERR ${e.message}`), wait(8000).then(() => 'JS-TIMEOUT')]);
const until = async (fn, ms = 5000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await wait(80); } };
const out = { checks: {} };
const ok = (n, c, d) => { out.checks[n] = c ? 'PASS' : `FAIL ${d === undefined ? '' : JSON.stringify(d)}`; };
const mouse = (wc, type, x, y) => wc.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: type === 'mouseMove' ? 0 : 1 });
const click = async (wc, p) => { mouse(wc, 'mouseMove', p.x, p.y); await wait(40); mouse(wc, 'mouseDown', p.x, p.y); mouse(wc, 'mouseUp', p.x, p.y); await wait(150); };
const key = async (wc, keyCode) => { wc.sendInputEvent({ type: 'keyDown', keyCode }); wc.sendInputEvent({ type: 'keyUp', keyCode }); await wait(150); };
const mid = (wc, s) => js(wc, `(() => { const r = document.querySelector(${JSON.stringify(s)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
const vis = (wc, s) => js(wc, `getComputedStyle(document.querySelector(${JSON.stringify(s)})).display !== 'none'`);
const grab = async (wc, n) => { if (process.env.SHOT_OUT) { await wait(300); fs.writeFileSync(path.join(process.env.SHOT_OUT, `${n}.png`), (await wc.capturePage()).toPNG()); } };
setTimeout(() => { errs.push('too slow'); out.errs = errs; fs.writeFileSync(OUT, JSON.stringify(out, null, 1)); app.exit(0); }, 110000);

app.whenReady().then(async () => {
  try {
    // ── on its own ──
    ok('human checks are known', shields.humanCheck('https://challenges.cloudflare.com/turnstile/v0/api.js') === 'check' && shields.humanCheck('https://geo.captcha-delivery.com/captcha/') === 'check' && shields.humanCheck('https://www.google.com/recaptcha/api.js') === 'google' && shields.humanCheck('https://site.com/cdn-cgi/challenge-platform/h/b') === 'check');
    ok('look-alikes are not', !shields.humanCheck('https://nothcaptcha.com/x') && !shields.humanCheck('https://www.google.com/ads') && !shields.humanCheck('https://hcaptcha.com.evil.io/') && !shields.humanCheck('nonsense'));
    ok('a rule with unknown parts is left out', !shields.usable('||a.com^$script,header=x:y\n||b.com^').includes('a.com') && shields.usable('||a.com^$script\n||b.com^').includes('a.com'));
    const ids = (o) => shields.chosen(o).map((l) => l.id);
    ok('language lists follow Windows', ids({ langs: ['de'] }).includes('r-de') && !ids({ langs: ['de'] }).includes('r-fr') && !ids({}).some((x) => x.startsWith('r-')));
    ok('lists can be switched by hand', !ids({ choice: { easylist: false } }).includes('easylist') && ids({ choice: { 'r-fr': true } }).includes('r-fr') && !ids({ annoyances: false }).includes('cookies'));

    const ui = await until(() => all().find((w) => /ui[\\/]index\.html$/.test(w.getURL())), 15000);
    const ov = await until(() => all().find((w) => /overlay\.html$/.test(w.getURL())), 5000);
    const tab = await until(() => all().find((w) => /^vanta:\/\/newtab/.test(w.getURL())), 8000);
    const port = srv.address().port;
    const go = async (wc, url) => { await wc.loadURL(url).catch(() => {}); await wait(500); };
    const info = () => { try { return JSON.parse(fs.readFileSync(path.join(tmp, 'shields-engine.json'), 'utf8')); } catch { return null; } };
    const got = await until(info, 30000);
    ok('the lists are downloaded and put together', got && got.rules > 60 && fs.existsSync(path.join(tmp, 'shields-engine.bin')) && fs.existsSync(path.join(tmp, 'shields-popups.bin')), got);
    ok('a broken download falls back to the other address', asked.filter((u) => /filters\/filters(\.min)?\.txt$/.test(u)).length === 2 && got, asked.filter((u) => /filters\/filters/.test(u)));
    first = false;

    // ── a page ──
    await go(tab, `http://page.test:${port}/?a=1&trackme=5`);
    await until(() => js(tab, '!!window.fromFrame'), 4000);
    ok('tracking parts of a link go', (await js(tab, 'location.search')) === '?a=1', await js(tab, 'location.href'));
    ok('ads from other sites are blocked', !seen.some((u) => u.startsWith('ads.test')));
    ok('normal scripts are not', (await js(tab, 'JSON.stringify(window.got)')).includes('fine.test'), await js(tab, 'JSON.stringify(window.got)'));
    ok('a human check is never blocked', seen.some((u) => u.startsWith('js.hcaptcha.com')));
    ok('page scripts run before the page, % signs included', (await js(tab, 'window.early')) === 'v1%[-%0-9]', await js(tab, 'window.early'));
    const fr = await js(tab, 'window.fromFrame');
    ok('frames are covered too', fr && fr[1] === 'v1%[-%0-9]', fr);
    ok('frames get nothing of Vanta’s', fr && fr[2] === 'undefined' && fr[3] === 'undefined' && fr[4] === 'undefined', fr);
    ok('plain ads are hidden', !(await vis(tab, '.plainad')));
    ok('advanced rules hide by text', await until(async () => !(await vis(tab, '#r1')), 2000) && await vis(tab, '#r2'));
    ok('advanced rules see what comes later', await (async () => { await js(tab, `document.querySelector('#r2').insertAdjacentHTML('afterend', '<div class=row id=r3>Sponsored later</div>'); 1`); return until(async () => !(await vis(tab, '#r3')), 2000); })());
    ok('your own rules count', !(await vis(tab, '.mybox')));
    ok('parts for other browsers don’t', await vis(tab, '.onlyfirefox') && !(await vis(tab, '.onlychromium')));

    // ── pop-ups ──
    const tabsNow = () => all().filter((w) => /^https?:/.test(w.getURL())).map((w) => w.getURL());
    await click(tab, await mid(tab, '#pop')); await wait(500);
    ok('a pop-up ad doesn’t open', !seen.some((u) => u.startsWith('popads.test/x')) && !tabsNow().some((u) => /popads/.test(u)), tabsNow());
    await click(tab, await mid(tab, '#pop2')); await wait(1200);
    ok('nor one that opens empty first', !seen.some((u) => u.startsWith('popads.test/late')) && !tabsNow().some((u) => /popads/.test(u)), tabsNow());
    await click(tab, await mid(tab, '#good')); const good = await until(() => all().find((w) => /good\.test/.test(w.getURL())), 4000);
    ok('normal windows still open', !!good);
    if (good) { await wait(300); await js(ui, `send('ui:command', 'closeTab', null); 1`); await wait(600); }

    // ── the shield panel and "Block an element" ──
    const panel = async () => { await js(ui, `document.querySelector('#shields').click(); 1`); return until(() => js(ov, `!!document.querySelector('#sh-pick')`), 3000); };
    ok('the shield opens', await panel());
    ok('it counts pop-ups', /2 pop-ups stopped/.test(await js(ov, 'document.body.innerText')), await js(ov, 'document.body.innerText'));
    await grab(ov, 'shield');
    await js(ov, `document.querySelector('#sh-pick').click(); 1`); await wait(500);
    const p = await mid(tab, '#inner');
    mouse(tab, 'mouseMove', p.x, p.y); await wait(200); await grab(tab, 'pick1');
    await click(tab, p); await wait(200);
    ok('the page can’t see the picker', (await js(tab, `[document.documentElement.lastElementChild.shadowRoot, typeof window.vantaPicking, typeof pickElement].join()`)) === ',undefined,undefined');
    await key(tab, 'Up'); await grab(tab, 'pick2'); await key(tab, 'Enter');
    ok('picking hides it', await until(async () => !(await vis(tab, '.promo')), 2000) && await vis(tab, '#text'));
    await go(tab, `http://page.test:${port}/again`);
    ok('it stays hidden next time', !(await vis(tab, '.promo')) && await vis(tab, '#text') && await vis(tab, 'main'));
    await until(() => { try { return JSON.parse(fs.readFileSync(path.join(tmp, 'vanta.json'), 'utf8')).hiddenParts['page.test']; } catch { return 0; } }, 6000);
    const saved = JSON.parse(fs.readFileSync(path.join(tmp, 'vanta.json'), 'utf8'));
    ok('it is saved, and junk in the file is dropped', saved.hiddenParts['page.test'].length === 1 && JSON.stringify(saved.hiddenParts['other.test']) === '[".fine"]' && !saved.hiddenParts['../bad'] && JSON.stringify(saved.filters.choice) === '{"r-de":true}' && Array.isArray(saved.filters.custom), [saved.hiddenParts, saved.filters]);
    await panel(); await js(ov, `document.querySelector('#sh-unhide').click(); 1`);
    ok('undo brings it back', await until(async () => (await vis(tab, '.promo')) === true, 5000));
    await js(ui, `document.querySelector('#shields').click(); 1`); await wait(300); await key(ov, 'Escape');
    // Esc leaves without hiding anything
    await panel(); await js(ov, `document.querySelector('#sh-pick').click(); 1`); await wait(400); await key(tab, 'Escape');
    ok('Esc cancels the picker', await vis(tab, '.promo') && (await js(tab, `document.elementFromPoint(${p.x}, ${p.y}).id`)) === 'inner');

    // ── settings ──
    await go(tab, 'vanta://settings/#privacy'); await until(() => js(tab, `!!document.querySelector('.fl-chip')`), 5000);
    const act = (n, a) => js(tab, `window.vanta.settings ? window.vanta.settings.action(${JSON.stringify(n)}, ${JSON.stringify(a)}) : 'no api'`);
    ok('settings list every list', (await js(tab, `document.querySelectorAll('.fl-chip').length`)) === shields.LISTS.length);
    const bad = await act('filterAdd', 'https://nolist.example/a'); const plain = await act('filterAdd', 'http://custom.example/a');
    ok('a page that isn’t a list is refused', bad && bad.ok === false && plain && plain.ok === false, [bad, plain]);
    const at0 = info().key; const add = await act('filterAdd', 'https://custom.example/list.txt');
    ok('your own list can be added', add && add.ok && await until(() => info() && info().key !== at0, 15000), add);
    await wait(500); await js(tab, `document.querySelector('.fl-chip').scrollIntoView({ block: 'center' }); 1`); await grab(tab, 'lists');
    ok('its name is shown as text', (await js(tab, `document.body.innerText`)).includes('My <b>list</b>'));
    await go(tab, `http://page.test:${port}/custom`);
    ok('and it works', !(await vis(tab, '.fromcustom')) && !(await vis(tab, '.plainad')));
    down = true;
    await go(tab, 'vanta://settings/#privacy'); await wait(500); const upd = await act('updateFilters');
    ok('lists being offline changes nothing', upd && upd.ok === true, upd);
    await go(tab, `http://page.test:${port}/offline`);
    ok('blocking goes on with the saved copies', !(await vis(tab, '.plainad')) && !(await vis(tab, '.fromcustom')));
    down = false;

    // ── how Vanta introduces itself ──
    const major = process.versions.chrome.split('.')[0];
    await go(tab, `http://localhost:${port}/one`); await go(tab, `http://localhost:${port}/two`); await go(tab, `http://good.test:${port}/plain`);
    const one = heads['localhost/one'] || {}, two = heads['localhost/two'] || {}, noTls = heads['good.test/plain'] || {};
    const uad = await (async () => { await go(tab, `http://localhost:${port}/js`); return js(tab, `(async () => ({ b: navigator.userAgentData.brands.map((x) => '"' + x.brand + '";v="' + x.version + '"').join(', '), l: navigator.languages.join(), ua: navigator.userAgent, gpc: navigator.globalPrivacyControl, cores: navigator.hardwareConcurrency }))()`); })();
    ok('client hints match the page’s view', one['sec-ch-ua'] === uad.b && one['sec-ch-ua-platform'] === '"Windows"' && one['sec-ch-ua-mobile'] === '?0', [one['sec-ch-ua'], uad.b]);
    ok('extra hints only when asked', !one['sec-ch-ua-arch'] && !!two['sec-ch-ua-arch'] && /Chromium/.test(two['sec-ch-ua-full-version-list'] || '') && !two['sec-ch-ua-model'], two);
    ok('none on unencrypted sites', !noTls['sec-ch-ua']);
    ok('the version is short, as in other browsers', one['user-agent'].includes(`Chrome/${major}.0.0.0`) && uad.ua === one['user-agent'] && !/electron|vanta/i.test(uad.ua), uad.ua);
    ok('languages match', one['accept-language'].split(',').map((x) => x.split(';')[0]).join() === uad.l, [one['accept-language'], uad.l]);
    ok('Do Not Sell is asked in both places', one['sec-gpc'] === '1' && uad.gpc === true && !one.dnt);
    ok('made-up fingerprints are off after updating', JSON.parse(fs.readFileSync(path.join(tmp, 'vanta.json'), 'utf8')).settings.fingerprint === false && uad.cores === os.cpus().length, uad.cores);
    // Turned on by hand: noise in drawn text only, and nothing a page can catch.
    await go(tab, 'vanta://settings/#privacy'); await js(tab, `window.vanta.settings.set('fingerprint', true)`); await wait(300); await go(tab, `http://localhost:${port}/fp`);
    const fp = await js(tab, `(() => { const c = document.createElement('canvas'); c.width = 300; c.height = 60; const x = c.getContext('2d'); x.fillStyle = '#336699'; x.fillRect(0, 0, 300, 60); const a = x.getImageData(0, 0, 300, 60).data; let flat = 0; for (let i = 0; i < a.length; i += 4) if (a[i] !== 0x33 || a[i + 1] !== 0x66 || a[i + 2] !== 0x99) flat++;
      const u1 = c.toDataURL(); x.font = '30px Arial'; x.fillStyle = '#fff'; x.fillText('Vanta', 5, 40); const t1 = c.toDataURL(), t2 = c.toDataURL();
      const b = x.getImageData(0, 0, 300, 60).data; let odd = 0; for (let i = 0; i < 300 * 4; i += 4) if (b[i] !== 0x33 || b[i + 1] !== 0x66 || b[i + 2] !== 0x99) odd++;
      let threw = ''; try { CanvasRenderingContext2D.prototype.getImageData.call({}, 0, 0, 1, 1); } catch (e) { threw = e.name; }
      return { flat, odd, same: t1 === t2, native: /native code/.test(CanvasRenderingContext2D.prototype.getImageData.toString()) && !('prototype' in CanvasRenderingContext2D.prototype.getImageData), threw, cores: navigator.hardwareConcurrency }; })()`);
    ok('fingerprint noise only where there is text, and hard to notice', fp.flat === 0 && fp.odd > 0 && fp.same && fp.native && fp.threw === 'TypeError' && fp.cores === os.cpus().length, fp);
  } catch (e) { errs.push(String(e.stack)); }
  out.errs = errs;
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
  app.exit(0);
});
