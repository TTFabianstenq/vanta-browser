'use strict';
process.env.VANTA_DATE = '2026-07-01T12:00:00'; // no Christmas looks in here
// Bugs that were found and fixed once, and must stay fixed:
//   vpnicon  - with the VPN on, site icons in the tab strip load through the VPN too (they showed your real address)
//   bridge   - closing a tab while the SOCKS5 VPN is connecting isn't reported as a VPN problem
//   session  - tabs showing an error page (no internet) or reader view are kept for next time; the tab you were on comes back
//   screen   - a window last used on a monitor that's gone opens on one that's there
//   locked   - when Windows won't let Vanta read its data or password file, they're never overwritten
//   unclean  - "clear when Vanta closes" also happens after a crash or a Windows shutdown
//   quit     - cancelling "Close 2 tabs?" clears nothing
//   youtube  - the YouTube shield never makes a waiting player load its video again (that looped forever), and
//              leaves the ad data alone when the filter lists handle it
//   misc     - smaller ones, see below
// Run: node_modules\electron\dist\electron.exe tests\regresstest.js <out.json>
const { app, dialog, shell, BrowserWindow, webContents, session, screen, Menu } = require('electron');
const path = require('path'); const fs = require('fs'); const os = require('os'); const http = require('http'); const net = require('net');
const cp = require('child_process');
const OUT = process.argv[process.argv.length - 1];
const argOf = (k) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : ''; };
const MODE = argOf('mode');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 8000) => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v || Date.now() - t0 > ms) return v; await wait(100); } };
const out = { checks: {} };
const ok = (n, c, d) => { out.checks[n] = c ? 'PASS' : `FAIL ${d === undefined ? '' : JSON.stringify(d).slice(0, 600)}`; };
const errs = [];
const SRC = path.join(__dirname, '..', 'src');
const QUIET = { restoreSession: false, autoUpdate: false, breachAlerts: false, safeBrowsing: false, httpsOnly: false };
const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));

if (!MODE) {
  process.on('uncaughtException', (e) => errs.push(String(e.stack)));
  const newBase = (data) => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'vanta-regress-'));
    if (data) fs.writeFileSync(path.join(base, 'vanta.json'), JSON.stringify({ ...data, settings: { ...QUIET, ...(data.settings || {}) } }));
    for (const f of ['default-browser-asked', 'taskbar-pin-asked']) fs.writeFileSync(path.join(base, f), '1');
    return base;
  };
  const child = (mode, base, extra = []) => new Promise((resolve) => {
    if (argOf('only') && !argOf('only').split(',').includes(mode)) { resolve(null); return; }
    const res = path.join(os.tmpdir(), `vanta-regress-res-${mode}-${process.pid}.json`);
    const p = cp.spawn(process.execPath, [__filename, `--mode=${mode}`, `--base=${base}`, ...extra, res], { stdio: 'ignore' });
    const t = setTimeout(() => { try { p.kill(); } catch { /* gone */ } }, 60000);
    p.on('exit', () => {
      clearTimeout(t); let r = null;
      try { r = JSON.parse(fs.readFileSync(res, 'utf8')); fs.rmSync(res, { force: true }); } catch { /* none */ }
      if (!r) ok(`${mode}: child ran`, false, 'no result');
      else { for (const [k, v] of Object.entries(r.checks)) out.checks[`${mode}: ${k}`] = v; errs.push(...(r.errs || []).map((e) => `${mode}: ${e}`)); }
      resolve(r);
    });
  });
  const saved = (base) => JSON.parse(fs.readFileSync(path.join(base, 'vanta.json'), 'utf8'));
  app.on('window-all-closed', () => {}); // this process goes on
  app.whenReady().then(async () => {
    try {
      // ── vpnicon: an HTTP proxy that answers for every address ──
      const seen = [];
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
      const proxy = http.createServer((q, r) => {
        seen.push(q.url);
        if (/icon/.test(q.url)) { r.setHeader('content-type', 'image/png'); r.end(png); return; }
        r.setHeader('content-type', 'text/html'); r.end('<!doctype html><link rel="icon" href="http://icons.test/icon.png"><title>Via VPN</title>');
      });
      const port = await listen(proxy);
      await child('vpnicon', newBase({ vpn: { on: true, current: 'own001', servers: [{ id: 'own001', name: 'Mine', type: 'http', host: '127.0.0.1', port, pass: '' }] } }));
      ok('vpnicon: the page went through the VPN', seen.some((u) => u.startsWith('http://site.test/')), seen);
      ok('vpnicon: its icon went through the VPN too', seen.some((u) => u.startsWith('http://icons.test/')), seen);
      const missing = [0, 1, 2, 3, 4, 5, 6, 7].filter((i) => !seen.some((u) => u.startsWith(`http://private${i}.test/`)));
      ok('vpnicon: new private tabs start in the VPN', !missing.length, missing);
      proxy.close();

      // ── bridge: no Vanta window needed ──
      {
        const { startSocksBridge } = require(path.join(SRC, 'vpn.js'));
        const silent = net.createServer((s) => s.on('error', () => {})); const up = await listen(silent);
        const problems = [];
        const b = await startSocksBridge(() => ({ host: '127.0.0.1', port: up, user: 'u', pass: 'p' }), (e) => problems.push(e.message));
        const request = Buffer.from([5, 1, 0, 1, 1, 2, 3, 4, 0, 80]);
        const dial = () => new Promise((r) => { const c = net.connect(b.port, '127.0.0.1', () => { c.write(Buffer.from([5, 1, 0])); c.once('data', () => { c.write(request); setTimeout(() => r(c), 200); }); }); c.on('error', () => {}); });
        const c1 = await dial(); c1.destroy(); await wait(400);
        ok('bridge: a closed tab is not a VPN problem', !problems.length, problems);
        const refusing = net.createServer((s) => { s.on('error', () => {}); s.once('data', () => s.end(Buffer.from([5, 0xff]))); }); const rp = await listen(refusing);
        const b2 = await startSocksBridge(() => ({ host: '127.0.0.1', port: rp, user: 'u', pass: 'p' }), (e) => problems.push(e.message));
        await new Promise((r) => { const c = net.connect(b2.port, '127.0.0.1', () => { c.write(Buffer.from([5, 1, 0])); c.once('data', () => c.write(request)); }); c.on('error', () => {}); c.on('close', r); });
        await wait(100);
        ok('bridge: a server that refuses still is', problems.length === 1 && /refused/.test(problems[0]), problems);
        b.close(); b2.close(); silent.close(); refusing.close();
      }

      // ── session ──
      const web = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(`<title>${q.url}</title>hi`); });
      const wp = await listen(web); const site = `http://127.0.0.1:${wp}`; const dead = 'http://127.0.0.1:1/offline';
      const sb = newBase({ settings: { restoreSession: true }, session: [{ url: `${site}/a`, title: 'a' }, { url: dead, title: 'My offline page', active: true }, { url: `${site}/c`, title: 'c' }] });
      await child('session', sb, [`--dead=${dead}`]);
      const s1 = saved(sb).session;
      ok('session: a tab that couldn’t load is kept', s1.some((t) => t.url === dead), s1);
      ok('session: the other tabs too', s1.length === 3, s1);
      web.close();

      // ── screen ──
      await child('screen', newBase({ window: { x: -20000, y: -20000, width: 900, height: 700 } }));

      // ── locked ──
      const lb = newBase({ bookmarks: [{ id: 'b1', url: 'https://keep.example/', title: 'Keep me' }] });
      const before = fs.readFileSync(path.join(lb, 'vanta.json'), 'utf8');
      await child('locked', lb);
      ok('locked: the data file is untouched', fs.existsSync(path.join(lb, 'vanta.json')) && fs.readFileSync(path.join(lb, 'vanta.json'), 'utf8') === before);

      // ── unclean: the first run ends without a normal close, the second must clear what it left ──
      const ub = newBase({ settings: { clearOnExit: true, clearHistoryOnExit: true }, history: [{ url: 'https://visited.example/', title: 'v', visits: 1, lastVisit: Date.now() }] });
      await child('seed', ub);
      await child('unclean', ub);
      // The same without those settings: everything stays.
      const kb = newBase({ history: [{ url: 'https://visited.example/', title: 'v', visits: 1, lastVisit: Date.now() }] });
      await child('seed', kb);
      await child('kept', kb);

      // ── quit ──
      const qb = newBase({ settings: { confirmClose: true, clearHistoryOnExit: true }, history: [{ url: 'https://visited.example/', title: 'v', visits: 1, lastVisit: Date.now() }] });
      await child('quit', qb);
      ok('quit: history is still there after Cancel', (saved(qb).history || []).length === 1, saved(qb).history);

      // ── youtube: the shield on a pretend watch page whose player is waiting ──
      {
        const page = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end('<title>w</title><div id="movie_player"><video></video></div><script>window.loads = 0; Object.assign(document.querySelector("#movie_player"), { getPlayerState: () => 3, getVideoData: () => ({ video_id: "abc" }), getCurrentTime: () => 0, loadVideoById: () => { window.loads++; } });</script>'); });
        const yp = await listen(page);
        const src = fs.readFileSync(path.join(SRC, 'preload-page.js'), 'utf8');
        const from = src.indexOf('function ytShield('); const shield = src.slice(from, src.indexOf('\n}', from) + 2);
        const w = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
        const run = async (prune) => {
          await w.loadURL(`http://127.0.0.1:${yp}/watch?v=abc`);
          await w.webContents.executeJavaScript(`(${shield})('x', ${prune}); 1`);
          return w.webContents.executeJavaScript(`(() => { const o = JSON.parse(JSON.stringify({ adPlacements: [1], pad: 'x'.repeat(300) })); return { visible: document.visibilityState, ads: 'adPlacements' in o }; })()`);
        };
        const a = await run(true); await wait(4000);
        ok('youtube: a waiting video isn’t loaded again', a.visible === 'visible' && (await w.webContents.executeJavaScript('window.loads')) === 0, a);
        ok('youtube: ad data is removed without filter list fixes', a.ads === false, a);
        ok('youtube: and left to the filter lists when they do it', (await run(false)).ads === true);
        w.destroy(); page.close();
      }

      // ── misc ──
      const mb = newBase({ settings: { downloadDir: os.tmpdir(), secureDns: 'off' }, localExtensions: [{ slot: '0123456789abcdef', sub: '', id: 'a'.repeat(32), enabled: false }] });
      await child('misc', mb);
    } catch (e) { errs.push(String(e.stack)); }
    out.errs = errs; fs.writeFileSync(OUT, JSON.stringify(out, null, 1)); app.exit(0);
  });
} else {
  const base = argOf('base');
  app.setPath('userData', base);
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
  process.on('uncaughtException', (e) => errs.push(String(e.stack)));
  const realExit = app.exit.bind(app);
  let finished = false;
  const done = () => { if (finished) return; finished = true; out.errs = errs; fs.writeFileSync(OUT, JSON.stringify(out, null, 1)); realExit(0); };
  const asked = []; let answer = { response: 0 };
  dialog.showMessageBox = async (w, o) => { asked.push(o || w); return answer; };
  const opened = []; shell.openPath = async (p) => { opened.push(p); return ''; }; shell.showItemInFolder = () => {}; shell.openExternal = async () => {};
  let menu = null; const realBuild = Menu.buildFromTemplate.bind(Menu);
  Menu.buildFromTemplate = (t) => { menu = t; const m = realBuild(t); m.popup = () => {}; return m; };
  const dns = []; const realDns = app.configureHostResolver.bind(app); app.configureHostResolver = (o) => { dns.push(o); return realDns(o); };
  const hello = []; const realExec = cp.execFile;
  cp.execFile = function (file, args, opts, cb) {
    if (MODE === 'misc' && opts && opts.env && opts.env.VANTA_REASON) { hello.push(opts.env.VANTA_REASON); setTimeout(() => cb(Object.assign(new Error('timed out'), { killed: true }), '', ''), 50); return {}; }
    return realExec.apply(this, arguments);
  };
  if (MODE === 'locked') {
    app.exit = () => {}; app.relaunch = () => {};
    const real = fs.readFileSync;
    fs.readFileSync = function (f, ...a) { if (path.basename(String(f)) === 'vanta.json') throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' }); return real.call(this, f, ...a); };
  }
  require(path.join(SRC, 'main.js'));
  const all = () => webContents.getAllWebContents().filter((w) => !w.isDestroyed());
  const uiWc = () => all().find((w) => /ui[\\/]index\.html$/.test(w.getURL()));
  const ovWc = () => all().find((w) => /ui[\\/]overlay\.html$/.test(w.getURL()));
  const tabWc = (re = /^vanta:\/\/newtab/) => all().find((w) => re.test(w.getURL()));
  const load = (wc, url) => new Promise((r) => { const t = setTimeout(r, 8000); wc.once('did-finish-load', () => { clearTimeout(t); r(); }); wc.loadURL(url).catch(() => {}); });
  const mainWin = () => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed());

  app.whenReady().then(async () => {
    try {
      if (MODE === 'vpnicon') {
        await until(() => tabWc()); await wait(1500);
        await load(tabWc(), 'http://site.test/'); await wait(1500);
        for (let i = 0; i < 8; i++) { menu = null; const t = tabWc(/^http:\/\/site\.test/); t.emit('context-menu', {}, { linkURL: `http://private${i}.test/`, mediaType: 'none', srcURL: '', editFlags: {}, dictionarySuggestions: [], x: 1, y: 1, selectionText: '' }); menu.find((m) => m.label === 'Open link in private tab').click(); await wait(250); }
        await wait(1500);
      } else if (MODE === 'session') {
        await until(() => tabWc(/^vanta:\/\/error/)); await wait(800);
        const st = tabWc(/^vanta:\/\/error/);
        ok('the tab you were on comes back', !!st && st.getURL().includes(encodeURIComponent(argOf('dead'))), all().map((w) => w.getURL().slice(0, 80)));
        const w = mainWin(); w.on('closed', () => done()); w.close(); await wait(3000);
      } else if (MODE === 'screen') {
        await until(() => mainWin() && mainWin().isVisible());
        const b = mainWin().getBounds();
        const seen = screen.getAllDisplays().some(({ workArea: a }) => Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x) > 100 && Math.min(b.y + b.height, a.y + a.height) - Math.max(b.y, a.y) > 100);
        ok('the window is on a screen', seen, b);
        ok('and keeps its size', b.width === 900 && b.height === 700, b);
      } else if (MODE === 'locked') {
        await until(() => asked.length, 12000); await wait(500);
        ok('Vanta says so', asked.some((a) => /couldn’t start/.test(a.message)), asked.map((a) => a.message));
        app.emit('before-quit', { preventDefault() {} });
        // The password file, the same way.
        const { Vault } = require(path.join(SRC, 'vault.js'));
        const file = path.join(base, 'passwords.vault');
        const v = new Vault(file); v.upsert({ origin: 'https://a.example', username: 'me', password: 'test-password-1' });
        const bytes = fs.readFileSync(file).toString('hex');
        const real = fs.readFileSync; let busy = true;
        fs.readFileSync = function (f, ...a) { if (busy && String(f) === file) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); return real.call(this, f, ...a); };
        const v2 = new Vault(file); let refused = false;
        try { v2.upsert({ origin: 'https://b.example', username: 'me', password: 'test-password-2' }); } catch { refused = true; }
        busy = false;
        ok('saving a password is refused while the file can’t be read', refused);
        ok('and the saved passwords are still there', fs.readFileSync(file).toString('hex') === bytes);
        v2.upsert({ origin: 'https://b.example', username: 'me', password: 'test-password-2' });
        const v3 = new Vault(file); v3.load();
        ok('it works again once the file can be read', v3.entries.length === 2, v3.entries.length);
      } else if (MODE === 'seed') {
        await until(() => tabWc()); await wait(1000);
        const ses = session.fromPartition('persist:vanta');
        await ses.cookies.set({ url: 'https://visited.example/', name: 'id', value: '1', expirationDate: Date.now() / 1000 + 86400 });
        await ses.cookies.flushStore(); await wait(1500);
        ok('the cookie was saved', (await ses.cookies.get({})).some((c) => /visited\.example/.test(c.domain)));
      } else if (MODE === 'unclean' || MODE === 'kept') {
        await until(() => tabWc()); await wait(1500);
        const left = await session.fromPartition('persist:vanta').cookies.get({});
        const cookie = left.some((c) => /visited\.example/.test(c.domain));
        if (MODE === 'kept') ok('cookies stay when you didn’t ask to clear them', cookie, left.length);
        else ok('cookies are cleared at the next start', !cookie, left.length);
        await load(tabWc(), 'vanta://history/'); await wait(600);
        const text = await tabWc(/^vanta:\/\/history/).executeJavaScript('document.body.innerText');
        ok('and history', /visited\.example/.test(text) === (MODE === 'kept'), text.slice(0, 200));
      } else if (MODE === 'quit') {
        await until(() => tabWc()); await wait(1000);
        await uiWc().executeJavaScript(`cmd('newTab'); 1`); await wait(1000);
        answer = { response: 1 };
        app.quit(); await wait(2500);
        ok('Cancel keeps Vanta open', !!mainWin());
        ok('it asked once', asked.length === 1, asked.map((a) => a.message));
      } else if (MODE === 'misc') {
        await until(() => tabWc()); await wait(1500);
        const ui = uiWc(), ov = ovWc(), tab = tabWc();
        // Text typed in one new tab's address bar doesn't follow you to the next.
        await ui.executeJavaScript(`(() => { const u = document.querySelector('#url'); u.focus(); u.value = 'half typed'; u.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`); await wait(400);
        await ui.executeJavaScript(`cmd('newTab'); 1`); await wait(900);
        ok('a new tab starts with an empty address bar', (await ui.executeJavaScript(`document.querySelector('#url').value`)) === '');
        await ui.executeJavaScript(`cmd('closeTab'); 1`); await wait(600);
        // Ctrl + mouse wheel zooms the page.
        const z0 = tab.getZoomFactor(); tab.emit('zoom-changed', {}, 'in'); await wait(200);
        ok('Ctrl + mouse wheel zooms', tab.getZoomFactor() > z0, [z0, tab.getZoomFactor()]);
        tab.emit('zoom-changed', {}, 'out'); await wait(200);
        // A page can't get Vanta to open a file (or another PC's share) through the right-click menu.
        const srv = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end('<title>w</title>x'); }); const p = await listen(srv);
        await load(tab, `http://127.0.0.1:${p}/`); await wait(300);
        const click = (link, label) => { menu = null; tab.emit('context-menu', {}, { linkURL: link, mediaType: 'none', srcURL: '', editFlags: {}, dictionarySuggestions: [], x: 1, y: 1, selectionText: '' }); const it = (menu || []).find((m) => m.label === label); if (it && it.enabled !== false) it.click(); };
        const n0 = all().length;
        click('file://127.0.0.1/share/x', 'Open link in new tab'); click('vanta://settings/', 'Open link in new tab'); await wait(500);
        ok('no file:// or vanta:// tab from a web page’s link', all().length === n0, all().map((w) => w.getURL().slice(0, 60)));
        click(`http://127.0.0.1:${p}/two`, 'Open link in new tab'); await wait(700);
        ok('normal links still open', all().some((w) => w.getURL().endsWith('/two')));
        // The downloads panel's folder button opens the folder you chose.
        await ui.executeJavaScript(`document.querySelector('#b-downloads').click(); 1`); await wait(700);
        await ov.executeJavaScript(`window.vanta.send('ov:dlAction', 'folder'); 1`); await wait(400);
        ok('the downloads folder button opens your folder', opened[0] === os.tmpdir(), opened);
        // Settings.
        await load(tab, 'vanta://settings/'); await wait(1000);
        const act = (n, a) => tab.executeJavaScript(`window.vanta.settings.action(${JSON.stringify(n)}, ${JSON.stringify(a)}).then((r) => r, (e) => ({ threw: e.message }))`);
        const x = await act('extToggle', 'a'.repeat(32));
        ok('an extension that won’t load says why', x && typeof x.error === 'string' && !/turn it on: \. /.test(x.error), x);
        answer = { response: 0 };
        const n = dns.length; await act('resetSettings'); await wait(300);
        ok('resetting settings turns Secure DNS back on right away', dns.length > n && dns[dns.length - 1].secureDnsMode === 'secure', dns);
        // A failing action answers with an error instead of leaving its button dead.
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: path.join(base, 'no-such-folder', 'x.html') });
        const e1 = await act('exportBookmarks');
        ok('a failed export says so', e1 && e1.ok === false && !!e1.error, e1);
        // Nobody answering Windows Hello is a no, not "Windows Hello isn't set up".
        answer = { response: 0, checkboxChecked: true }; asked.length = 0;
        const h = await act('exportAllData');
        ok('an unanswered Windows Hello is a no', hello.length === 1 && h === false && asked.length === 1, { h, asked: asked.map((a) => a.message) });
        srv.close();
      }
    } catch (e) { errs.push(String(e.stack)); }
    done();
  });
}
