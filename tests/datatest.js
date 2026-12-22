'use strict';
// "Export my data" and "Delete all my data", end to end, each step in a real Vanta process:
//   request  - export (without passwords, with passwords, cancelled) and asking to delete (cancel, refused while
//              another profile is open, then "Delete all profiles"), which writes the note and restarts Vanta
//   finish   - the restarted Vanta deletes everything, before opening anything
//   profile  - deleting only the first profile keeps the other profile, the profile list and its picture
//   other    - deleting only a second profile keeps the first one's data
//   busy     - with another profile window open, nothing is deleted yet and it says so
//   waitpid  - while the Vanta that asked is still running, nothing is deleted yet
// Run: node_modules\electron\dist\electron.exe tests\datatest.js <out.json>
const { app, dialog, shell, webContents } = require('electron');
const path = require('path'); const fs = require('fs'); const os = require('os'); const http = require('http'); const net = require('net');
const { spawn } = require('child_process');
const OUT = process.argv[process.argv.length - 1];
const argOf = (k) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : ''; };
const MODE = argOf('mode');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const out = { checks: {}, info: {} };
const ok = (n, c, d) => { out.checks[n] = c ? 'PASS' : `FAIL ${d === undefined ? '' : JSON.stringify(d).slice(0, 600)}`; };
const errs = []; process.on('uncaughtException', (e) => errs.push(String(e.stack)));
const finish = (code = 0) => { out.errs = errs; out.failed = Object.values(out.checks).filter((v) => v !== 'PASS').length; fs.writeFileSync(OUT, JSON.stringify(out, null, 1)); app.exit(code); };
const exists = (...p) => fs.existsSync(path.join(...p));
const read = (...p) => { try { return fs.readFileSync(path.join(...p), 'utf8'); } catch { return ''; } };
// Every file under dir whose bytes contain the text.
function filesWith(dir, text) {
  const hits = []; const needle = Buffer.from(text);
  const walk = (d) => { let names = []; try { names = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const n of names) { const f = path.join(d, n.name); if (n.isDirectory()) walk(f); else { try { if (fs.readFileSync(f).includes(needle)) hits.push(path.relative(dir, f)); } catch { /* locked */ } } } };
  walk(dir); return hits;
}
const PROFILES = { list: [{ id: 'default', name: 'Personal', color: '#8b6cff' }, { id: 'abcdef12', name: 'Work', color: '#2ed3f0', pic: 1 }], last: 'default' };
const SETTINGS = { restoreSession: false, autoUpdate: false, breachAlerts: false, safeBrowsing: false, searchEngine: 'brave' };
// A data folder with two profiles, as the parent prepares it.
function makeBase(prefix) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  fs.writeFileSync(path.join(base, 'profiles.json'), JSON.stringify(PROFILES));
  fs.writeFileSync(path.join(base, 'vanta.json'), JSON.stringify({
    settings: SETTINGS,
    bookmarks: [{ id: 'b1', url: 'https://bookmarked.example/', title: 'Bookmarked site' }],
    history: [{ url: 'https://visited.example/page', title: 'Visited page', lastVisit: Date.now(), visits: 3 }],
    jsBlocked: ['nojs.example'],
  }));
  fs.mkdirSync(path.join(base, 'Wallpaper')); fs.writeFileSync(path.join(base, 'Wallpaper', 'wall.jpg'), 'wallpaper-bytes');
  fs.mkdirSync(path.join(base, 'Avatars')); fs.writeFileSync(path.join(base, 'Avatars', 'default.png'), 'me'); fs.writeFileSync(path.join(base, 'Avatars', 'abcdef12.png'), 'work-pic');
  fs.writeFileSync(path.join(base, 'default-browser-asked'), '1');
  const work = path.join(base, 'Profiles', 'abcdef12'); fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, 'vanta.json'), JSON.stringify({ settings: SETTINGS, bookmarks: [{ id: 'w1', url: 'https://work.example/', title: 'Work site' }] }));
  return base;
}
let lastExit = '';
const runChild = (mode, base, extra = []) => new Promise((resolve) => {
  const res = path.join(os.tmpdir(), `vanta-data-res-${mode}-${process.pid}.json`);
  const p = spawn(process.execPath, [__filename, `--mode=${mode}`, `--base=${base}`, ...extra, res], { stdio: 'ignore' });
  const t = setTimeout(() => { try { p.kill(); } catch { /* gone */ } }, 100000);
  p.on('exit', (code) => { lastExit = `exit code ${code}${fs.existsSync(`${res}.closed`) ? ', its window was closed by something outside the test' : ''}`; try { fs.rmSync(`${res}.closed`, { force: true }); } catch { /* none */ } clearTimeout(t); let r = null; try { r = JSON.parse(fs.readFileSync(res, 'utf8')); fs.rmSync(res, { force: true }); } catch { /* none */ } resolve({ r, pid: p.pid }); });
});
const merge = (mode, r) => {
  if (!r) { ok(`${mode}: child ran`, false, `no result: ${lastExit}`); return; }
  for (const [k, v] of Object.entries(r.checks)) out.checks[`${mode}: ${k}`] = v;
  if (r.errs && r.errs.length) errs.push(...r.errs.map((e) => `${mode}: ${e}`));
  if (r.info) out.info[mode] = r.info;
};

if (!MODE) {
  // ── The parent: prepares data folders, runs each step in its own Vanta process, and gathers the results. ──
  app.whenReady().then(async () => {
    try {
      const base = makeBase('vanta-data-a-');
      fs.writeFileSync(path.join(base, 'Profiles', 'abcdef12', 'running.pid'), String(process.pid)); // "Work" looks open
      const a = await runChild('request', base);
      merge('request', a.r);
      out.info.beforeDelete = { bookmark: filesWith(base, 'bookmarked.example').length, cookie: filesWith(base, 'cookie-marker-value').length, localStorage: filesWith(base, 'ls-marker-value').length };
      merge('finish', (await runChild('finish', base)).r);

      const b2 = makeBase('vanta-data-p-');
      fs.writeFileSync(path.join(b2, 'delete-data-pending.json'), JSON.stringify({ scope: 'profile', id: 'default', pid: 0, at: Date.now() }));
      merge('profile', (await runChild('profile', b2)).r);

      const b3 = makeBase('vanta-data-o-');
      fs.writeFileSync(path.join(b3, 'delete-data-pending.json'), JSON.stringify({ scope: 'profile', id: 'abcdef12', pid: 0, at: Date.now() }));
      merge('other', (await runChild('other', b3, ['--profile=abcdef12'])).r);

      const b4 = makeBase('vanta-data-b-');
      fs.writeFileSync(path.join(b4, 'delete-data-pending.json'), JSON.stringify({ scope: 'all', id: 'default', pid: 0, at: Date.now() }));
      fs.writeFileSync(path.join(b4, 'Profiles', 'abcdef12', 'running.pid'), String(process.pid));
      merge('busy', (await runChild('busy', b4)).r);

      const b5 = makeBase('vanta-data-w-');
      fs.writeFileSync(path.join(b5, 'delete-data-pending.json'), JSON.stringify({ scope: 'all', id: 'default', pid: process.pid, at: Date.now() }));
      const t0 = Date.now();
      merge('waitpid', (await runChild('waitpid', b5)).r);
      ok('waitpid: waited for the Vanta that asked (about 15 s)', Date.now() - t0 > 14000, Date.now() - t0);

      const b6 = makeBase('vanta-data-s-');
      fs.writeFileSync(path.join(b6, 'delete-data-pending.json'), JSON.stringify({ scope: 'all', id: 'default', pid: 0, at: Date.now() - 3600e3 }));
      merge('stale', (await runChild('stale', b6)).r);

      const b7 = fs.mkdtempSync(path.join(os.tmpdir(), 'vanta-data-u-')); // not a Vanta folder: someone's own files
      fs.writeFileSync(path.join(b7, 'precious.txt'), 'keep me');
      fs.writeFileSync(path.join(b7, 'delete-data-pending.json'), JSON.stringify({ scope: 'all', id: 'default', pid: 0, at: Date.now() }));
      merge('unsafe', (await runChild('unsafe', b7)).r);
    } catch (e) { errs.push(String(e.stack)); }
    finish();
  });
} else {
  // ── A child: one real Vanta process on the given data folder. ──
  const base = argOf('base');
  app.setPath('userData', base);
  app.on('browser-window-created', (_e, w) => w.on('close', () => { try { fs.writeFileSync(`${OUT}.closed`, '1'); } catch { /* gone */ } }));
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
  process.env.VANTA_TEST_HELLO = 'Verified'; // stands in for Windows Hello
  const asked = []; const answers = [];
  dialog.showMessageBox = async (w, o) => { const opts = o || w; asked.push(opts); return answers.shift() || { response: (opts.buttons || ['OK']).length - 1, checkboxChecked: false }; };
  shell.openPath = async () => ''; // don't open Explorer windows
  const exportTo = MODE === 'request' ? fs.mkdtempSync(path.join(os.tmpdir(), 'vanta-data-export-')) : '';
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [exportTo] });
  const realExit = app.exit.bind(app);
  require(path.join(__dirname, '..', 'src', 'main.js'));
  const all = () => webContents.getAllWebContents().filter((w) => !w.isDestroyed());
  const js = (wc, c) => Promise.race([wc.executeJavaScript(c), wait(15000).then(() => 'JS-TIMEOUT')]);
  const load = (wc, url) => new Promise((r) => { const t = setTimeout(r, 8000); wc.once('did-finish-load', () => { clearTimeout(t); r(); }); wc.loadURL(url); });
  const lastMessage = () => (asked.length ? `${asked[asked.length - 1].message} | ${asked[asked.length - 1].detail || ''}` : '');
  app.whenReady().then(async () => {
    try {
      if (MODE === 'request') await request();
      else { await wait(4500); await after(); }
    } catch (e) { errs.push(String(e.stack)); }
    out.errs = errs; out.failed = Object.values(out.checks).filter((v) => v !== 'PASS').length;
    fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
    realExit(0);
  });

  async function request() {
    await wait(4000);
    const tab = all().find((w) => /^vanta:\/\/newtab/.test(w.getURL()));
    const srv = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'sid=cookie-marker-value; Max-Age=86400; Path=/' }); r.end('<!doctype html><title>Site</title>site'); }).listen(0, '127.0.0.1');
    await new Promise((r) => srv.once('listening', r));
    await load(tab, `http://127.0.0.1:${srv.address().port}/`);
    await js(tab, `localStorage.setItem('k', 'ls-marker-value'); 1`);
    // A saved password and a VPN server with a password.
    await load(tab, 'vanta://passwords/');
    const saved = await js(tab, `window.vanta.passwords('save', { origin: 'https://login.example', username: 'me@example.com', password: 'Sup3r-Secret-PW!' })`);
    ok('test setup: password saved', saved && saved.ok, saved);
    const tcp = net.createServer((s) => s.destroy()).listen(0, '127.0.0.1'); await new Promise((r) => tcp.once('listening', r));
    await load(tab, 'vanta://settings/#data'); await wait(1200);
    const vpn = await js(tab, `window.vanta.settings.action('vpnAdd', { name: 'Home VPN', type: 'http', host: '127.0.0.1', port: ${tcp.address().port}, user: 'vpnuser', pass: 'Vpn-Secret-99' })`);
    ok('test setup: VPN server added', vpn && vpn.ok, vpn);
    await js(tab, `window.vanta.settings.action('vpnToggle')`); // turn it back off
    await load(tab, 'vanta://settings/#data'); await wait(1200);
    const text = await js(tab, 'document.body.innerText');
    ok('settings shows Export my data', /Export my data/.test(text));
    ok('settings shows Delete all my data', /Delete all my data/.test(text));
    ok('settings links the privacy policy', /Privacy policy/.test(text) && (await js(tab, `!!document.querySelector('[data-action="openPrivacy"]')`)));

    // 1. Export without passwords.
    answers.push({ response: 0, checkboxChecked: false });
    const e1 = await js(tab, `window.vanta.settings.action('exportAllData')`);
    ok('export works', e1 && e1.ok && !e1.passwords, e1);
    const day = new Date().toISOString().slice(0, 10);
    const d1 = path.join(exportTo, `Vanta data ${day}`);
    ok('export folder is named with the date', e1 && e1.folder === d1, e1 && e1.folder);
    let j = null; try { j = JSON.parse(read(d1, 'vanta-data.json')); } catch (e) { j = null; }
    ok('vanta-data.json is valid JSON', !!j);
    if (j) {
      ok('has bookmarks', JSON.stringify(j.bookmarks).includes('bookmarked.example'), j.bookmarks);
      ok('has history', JSON.stringify(j.history).includes('visited.example') && JSON.stringify(j.history).includes('127.0.0.1'), j.history);
      ok('has settings', j.settings && j.settings.searchEngine === 'brave', j.settings);
      ok('has site exceptions', Array.isArray(j.jsBlocked) && j.jsBlocked.includes('nojs.example'));
      ok('has profile name', j.profile && j.profile.name === 'Personal', j.profile);
      const s = j.vpn && j.vpn.servers && j.vpn.servers[0];
      ok('has VPN server, without its password', s && s.name === 'Home VPN' && s.user === 'vpnuser' && !('pass' in s) && !/Vpn-Secret/.test(JSON.stringify(j)), s);
      ok('says passwords are not included', /Not included/.test(j.savedPasswords), j.savedPasswords);
      ok('window position left out', !('window' in j));
    }
    ok('no passwords.csv', !exists(d1, 'passwords.csv'));
    ok('no password anywhere in the export', filesWith(d1, 'Sup3r-Secret-PW').length === 0 && filesWith(d1, 'Vpn-Secret-99').length === 0);
    ok('bookmarks.html for other browsers', /NETSCAPE-Bookmark-file-1/.test(read(d1, 'bookmarks.html')) && /bookmarked\.example/.test(read(d1, 'bookmarks.html')));
    ok('README explains the files', /vanta-data\.json/.test(read(d1, 'README.txt')) && /Not included: cookies/.test(read(d1, 'README.txt')));
    ok('own wallpaper and profile picture copied', read(d1, 'files', 'Wallpaper', 'wall.jpg') === 'wallpaper-bytes' && read(d1, 'files', 'profile-picture.png') === 'me');
    ok('asked first, with a passwords tick box', asked.some((o) => /Export your Vanta data/.test(o.message) && /passwords/.test(o.checkboxLabel || '')));

    // 2. Export with passwords (after Windows Hello).
    answers.push({ response: 0, checkboxChecked: true });
    const e2 = await js(tab, `window.vanta.settings.action('exportAllData')`);
    const d2 = path.join(exportTo, `Vanta data ${day} (2)`);
    ok('second export gets its own folder', e2 && e2.ok && e2.folder === d2 && e2.passwords === true, e2);
    ok('passwords.csv has the saved password', /login\.example/.test(read(d2, 'passwords.csv')) && /Sup3r-Secret-PW!/.test(read(d2, 'passwords.csv')));
    let j2 = null; try { j2 = JSON.parse(read(d2, 'vanta-data.json')); } catch { /* checked below */ }
    ok('VPN password included when asked', j2 && j2.vpn.servers[0].password === 'Vpn-Secret-99', j2 && j2.vpn);
    ok('first export left unchanged', !exists(d1, 'passwords.csv'));

    // 3. Cancelled export writes nothing.
    answers.push({ response: 1 });
    const e3 = await js(tab, `window.vanta.settings.action('exportAllData')`);
    ok('cancelled export does nothing', e3 === false && fs.readdirSync(exportTo).length === 2, { e3, dirs: fs.readdirSync(exportTo) });

    // 4. Delete: cancel.
    answers.push({ response: 2 });
    const x1 = await js(tab, `window.vanta.settings.action('deleteAllData')`);
    const q = asked[asked.length - 1];
    ok('delete asks first, with profile choices', q && /Delete all your Vanta data/.test(q.message) && JSON.stringify(q.buttons) === JSON.stringify(['Delete “Personal” only', 'Delete all profiles', 'Cancel']) && q.cancelId === 2 && q.defaultId === 2, q && q.buttons);
    ok('delete warning lists what goes and what stays', q && /saved passwords/.test(q.detail) && /Files you downloaded stay/.test(q.detail) && /can’t be undone/.test(q.detail));
    ok('cancel deletes nothing', x1 === false && !exists(base, 'delete-data-pending.json'));
    // 5. "Delete all profiles" while the Work profile is open: refused.
    answers.push({ response: 1 });
    const x2 = await js(tab, `window.vanta.settings.action('deleteAllData')`);
    ok('refused while another profile is open', x2 && x2.ok === false && /Close the other Vanta window/.test(x2.error) && /Work/.test(x2.error) && !exists(base, 'delete-data-pending.json'), x2);
    fs.rmSync(path.join(base, 'Profiles', 'abcdef12', 'running.pid'), { force: true });
    // 6. "Delete all profiles": writes the note and restarts Vanta.
    const relaunched = []; let exited = false;
    app.relaunch = (o) => relaunched.push(o); app.exit = () => { exited = true; };
    answers.push({ response: 1 });
    const x3 = await js(tab, `window.vanta.settings.action('deleteAllData')`);
    await wait(900);
    ok('delete accepted', x3 && x3.ok && x3.scope === 'all', x3);
    let note = null; try { note = JSON.parse(read(base, 'delete-data-pending.json')); } catch { /* none */ }
    ok('writes the note for the next start', note && note.scope === 'all' && note.pid === process.pid, note);
    ok('restarts Vanta', relaunched.length === 1 && exited && relaunched[0].args.includes('--profile=default'), relaunched);
    out.info.exportFolder = exportTo;
    srv.close(); tcp.close();
  }

  async function after() {
    const note = exists(base, 'delete-data-pending.json');
    const msg = lastMessage();
    if (MODE === 'finish') {
      ok('note removed', !note);
      ok('says it was deleted', /Your Vanta data was deleted/.test(msg) && /fresh install/.test(msg), msg);
      ok('passwords gone', !exists(base, 'passwords.vault'));
      ok('other profiles gone', !exists(base, 'Profiles'));
      ok('profile pictures and wallpaper gone', !exists(base, 'Avatars') && !exists(base, 'Wallpaper'));
      ok('first-start questions asked again', !exists(base, 'default-browser-asked'));
      ok('bookmarks, history and VPN gone', !filesWith(base, 'bookmarked.example').length && !filesWith(base, 'visited.example').length && !filesWith(base, 'Home VPN').length, filesWith(base, 'bookmarked.example'));
      ok('cookies and site storage gone', !filesWith(base, 'cookie-marker-value').length && !filesWith(base, 'ls-marker-value').length, [filesWith(base, 'cookie-marker-value'), filesWith(base, 'ls-marker-value')]);
      const tab = all().find((w) => /^vanta:\/\/newtab/.test(w.getURL()));
      ok('Vanta starts normally afterwards', !!tab);
      out.info.left = fs.readdirSync(base);
    } else if (MODE === 'profile') {
      ok('note removed', !note);
      ok('says this profile is empty', /This profile is now empty/.test(msg), msg);
      ok('first profile’s data gone', !filesWith(base, 'bookmarked.example').length && !exists(base, 'Wallpaper') && !exists(base, 'Avatars', 'default.png'));
      ok('other profile kept', /work\.example/.test(read(base, 'Profiles', 'abcdef12', 'vanta.json')) && read(base, 'Avatars', 'abcdef12.png') === 'work-pic');
      const p = JSON.parse(read(base, 'profiles.json') || '{}');
      ok('profile list kept', p.list && p.list.some((x) => x.id === 'abcdef12' && x.pic) && p.list.some((x) => x.id === 'default'), p);
      ok('first-start answers kept', exists(base, 'default-browser-asked'));
    } else if (MODE === 'other') {
      ok('note removed', !note);
      ok('says this profile is empty', /This profile is now empty/.test(msg), msg);
      ok('second profile’s data gone', !filesWith(path.join(base, 'Profiles', 'abcdef12'), 'work.example').length && !exists(base, 'Avatars', 'abcdef12.png'));
      const p = JSON.parse(read(base, 'profiles.json') || '{}');
      ok('its picture setting cleared', p.list && p.list.some((x) => x.id === 'abcdef12' && !x.pic), p);
      ok('first profile kept', /bookmarked\.example/.test(read(base, 'vanta.json')) && read(base, 'Avatars', 'default.png') === 'me' && exists(base, 'Wallpaper', 'wall.jpg'));
    } else if (MODE === 'stale') {
      const q = asked.find((o) => /Finish deleting your Vanta data/.test(o.message));
      ok('an old request is not carried out silently: it asks', !!q && JSON.stringify(q.buttons) === JSON.stringify(['Delete my data', 'Keep my data']) && q.cancelId === 1, asked.map((o) => o.message));
      ok('Keep my data keeps everything', /bookmarked\.example/.test(read(base, 'vanta.json')) && /work\.example/.test(read(base, 'Profiles', 'abcdef12', 'vanta.json')) && exists(base, 'Wallpaper', 'wall.jpg'));
      ok('and forgets the request', !note);
    } else if (MODE === 'unsafe') {
      ok('a folder that is not Vanta’s is never emptied', read(base, 'precious.txt') === 'keep me');
      ok('says it could not delete', /couldn’t be deleted/.test(msg), msg);
      ok('note removed', !note);
    } else if (MODE === 'busy' || MODE === 'waitpid') {
      ok('nothing deleted yet', /bookmarked\.example/.test(read(base, 'vanta.json')) && /work\.example/.test(read(base, 'Profiles', 'abcdef12', 'vanta.json')) && exists(base, 'Wallpaper', 'wall.jpg'));
      ok('note kept, to finish next time', note);
      ok('says it isn’t deleted yet', /isn’t deleted yet/.test(msg), msg);
    }
  }
}
