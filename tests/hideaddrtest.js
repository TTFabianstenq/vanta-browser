'use strict';
// Hide address: right-clicking the address bar offers "Hide address"; with it on, a web page's address isn't
// shown, not even when you click into the box, while Vanta's own pages still show theirs. The menu also
// has cut/copy/paste and "Paste and go".
// Run: node_modules\electron\dist\electron.exe tests\hideaddrtest.js <out.json>
const { app, webContents, Menu, clipboard } = require('electron');
const path = require('path'); const fs = require('fs'); const os = require('os'); const http = require('http');
const OUT = process.argv[process.argv.length - 1];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vanta-hideaddr-'));
app.setPath('userData', tmp);
fs.writeFileSync(path.join(tmp, 'vanta.json'), JSON.stringify({ settings: { restoreSession: false, autoUpdate: false, httpsOnly: false, breachAlerts: false, safeBrowsing: false } }));
fs.writeFileSync(path.join(tmp, 'default-browser-asked'), '1');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
const errs = []; process.on('uncaughtException', (e) => errs.push(String(e.stack)));
const out = { checks: {} };
const ok = (n, c, d) => { out.checks[n] = c ? 'PASS' : `FAIL ${d === undefined ? '' : JSON.stringify(d)}`; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Menus are recorded instead of shown.
let lastMenu = null;
const realBuild = Menu.buildFromTemplate.bind(Menu);
Menu.buildFromTemplate = (t) => { lastMenu = t; const m = realBuild(t); m.popup = () => {}; return m; };

require(path.join(__dirname, '..', 'src', 'main.js'));

const server = http.createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end(`<title>Page ${req.url}</title><p>hi</p>`); });

app.whenReady().then(async () => {
  try {
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    await wait(3000);
    const ui = webContents.getAllWebContents().find((w) => /ui[\\/]index\.html$/.test(w.getURL()));
    const tab = () => webContents.getAllWebContents().find((w) => w !== ui && /^(vanta:\/\/newtab|http:\/\/127)/.test(w.getURL()));
    const js = (s) => ui.executeJavaScript(s);
    const box = () => js('({ value: document.querySelector("#url").value, ph: document.querySelector("#url").placeholder })');
    const go = async (u) => { const t = tab(); await new Promise((r) => { const to = setTimeout(r, 8000); t.once('did-finish-load', () => { clearTimeout(to); r(); }); t.loadURL(u); }); await wait(600); };
    const rightClick = async (select) => {
      lastMenu = null;
      await js(`(() => { const u = document.querySelector('#url'); ${select ? 'u.focus(); u.select();' : ''} u.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); })()`);
      await wait(400);
      return lastMenu || [];
    };
    const item = (m, label) => m.find((x) => x.label === label || x.role === label);

    await go(`${base}/secret-page`);
    let b = await box();
    ok('address shows normally', b.value.includes('127.0.0.1') && b.value.includes('secret-page'), b);

    let m = await rightClick(false);
    ok('right-click opens a menu', m.length > 0);
    const hide = item(m, 'Hide address');
    ok('it has Hide address, unticked', !!hide && hide.type === 'checkbox' && hide.checked === false, m.map((x) => x.label || x.role));
    ok('and cut, copy, paste, select all', ['cut', 'copy', 'paste', 'selectAll'].every((r) => item(m, r)));
    ok('cut and copy are off with nothing selected', item(m, 'cut').enabled === false && item(m, 'copy').enabled === false);

    hide.click(); await wait(500);
    b = await box();
    ok('address is hidden', b.value === '' && b.ph === 'Address hidden', b);
    await js('document.querySelector("#url").focus()'); await wait(200);
    b = await box();
    ok('clicking into the box still hides it', b.value === '', b);
    await js('document.querySelector("#url").blur()'); await wait(200);

    await go(`${base}/another`);
    b = await box();
    ok('stays hidden on the next page', b.value === '' && b.ph === 'Address hidden', b);
    const saved = JSON.parse(fs.readFileSync(path.join(tmp, 'vanta.json'), 'utf8') || '{}');
    await wait(1500);
    const saved2 = JSON.parse(fs.readFileSync(path.join(tmp, 'vanta.json'), 'utf8'));
    ok('remembered', !!(saved2.settings && saved2.settings.hideAddress) || !!(saved.settings && saved.settings.hideAddress));

    await go('vanta://newtab/');
    b = await box();
    ok('Vanta\u2019s own pages are not hidden', b.ph === 'Search or enter address', b);
    await go(`${base}/back`);

    m = await rightClick(false);
    ok('menu shows it ticked', item(m, 'Hide address').checked === true);
    item(m, 'Hide address').click(); await wait(500);
    b = await box();
    ok('turning it off shows the address again', b.value.includes('back') && b.ph === 'Search or enter address', b);

    m = await rightClick(true);
    ok('with text selected, copy is on', item(m, 'copy').enabled === true);
    clipboard.writeText(`${base}/pasted`);
    m = await rightClick(false);
    const pg = item(m, 'Paste and go');
    ok('Paste and go for a copied address', !!pg && pg.enabled !== false, m.map((x) => x.label || x.role));
    const t = tab();
    await new Promise((r) => { const to = setTimeout(r, 8000); t.once('did-finish-load', () => { clearTimeout(to); r(); }); pg.click(); });
    await wait(500);
    ok('Paste and go opens it', t.getURL().endsWith('/pasted'), t.getURL());
    clipboard.writeText('cute cats');
    m = await rightClick(false);
    ok('Paste and search for copied words', !!item(m, 'Paste and search'));
    clipboard.writeText('');
  } catch (e) { errs.push(String(e.stack)); }
  out.errs = errs;
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
  server.close();
  app.exit(0);
});
