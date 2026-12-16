'use strict';
// VPN after Mullvad removal: old Mullvad servers are dropped on upgrade, the VPN turns off if one was in use,
// your own servers stay, and no Mullvad UI is left in Settings or the VPN panel.
// Run: node_modules\electron\dist\electron.exe tests\vpntest.js <out.json>   (SCENARIO=inuse|own)
const { app, webContents, dialog } = require('electron');
dialog.showMessageBox = async () => ({ response: 0 }); // answer "Remove" to confirmations
const path = require('path'); const fs = require('fs'); const os = require('os');
const OUT = process.argv[process.argv.length - 1];
const scenario = process.env.SCENARIO || 'inuse';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vanta-vpn-'));
app.setPath('userData', tmp);
const servers = [
  { id: 'mull01', name: 'Mullvad · Amsterdam', type: 'socks5', host: 'nl-ams-wg-socks5-004.relays.mullvad.net', port: 1080, pass: '', provider: 'mullvad', city: 'Amsterdam', country: 'Netherlands', cc: 'nl' },
  { id: 'mull02', name: 'Mullvad · auto', type: 'socks5', host: '10.64.0.1', port: 1080, pass: '', provider: 'mullvad', auto: true, city: 'Same location as the Mullvad app' },
  { id: 'own001', name: 'My server', type: 'http', host: '127.0.0.1', port: 9, pass: '' },
];
const vpn = scenario === 'inuse' ? { on: true, current: 'mull01', servers } : { on: false, current: 'own001', servers };
fs.writeFileSync(path.join(tmp, 'vanta.json'), JSON.stringify({ settings: { restoreSession: false, autoUpdate: false }, vpn }));
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
const errs = []; process.on('uncaughtException', (e) => errs.push(String(e.stack)));
require(path.join(__dirname, '..', 'src', 'main.js'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const all = () => webContents.getAllWebContents().filter((w) => !w.isDestroyed());
const js = (wc, c) => Promise.race([wc.executeJavaScript(c), wait(10000).then(() => 'JS-TIMEOUT')]);
const out = { checks: {} };
const ok = (n, c, d) => { out.checks[n] = c ? 'PASS' : `FAIL ${d === undefined ? '' : JSON.stringify(d)}`; };
const consoleErrs = [];
app.on('web-contents-created', (_e, wc) => wc.on('console-message', (e) => { const l = e.level; if (l === 'error' || l === 3) consoleErrs.push(`${wc.getURL().slice(0, 40)}: ${String(e.message).slice(0, 200)}`); }));
app.whenReady().then(async () => {
  try {
    await wait(4000);
    const ui = all().find((w) => /ui[\\/]index\.html$/.test(w.getURL()));
    const ov = all().find((w) => /ui[\\/]overlay\.html$/.test(w.getURL()));
    const tab = all().find((w) => /^vanta:\/\/newtab/.test(w.getURL()));
    await new Promise((r) => { tab.once('did-finish-load', r); tab.loadURL('vanta://settings/#vpn'); }); await wait(1200);
    const text = await js(tab, 'document.body.innerText');
    ok('settings: no Mullvad VPN text', !/mullvad app|mullvad servers|Add Mullvad/i.test(text), text.match(/.{0,40}mullvad.{0,40}/i));
    ok('settings: own server kept', /My server/.test(text));
    ok('settings: Mullvad servers gone', !/Mullvad · /.test(text));
    if (scenario === 'inuse') ok('VPN turned off (Mullvad server was in use)', /Off\. Sites see your own address/.test(text), text.match(/.{0,80}(On:|Off\.|Not working).{0,60}/));
    else ok('VPN stays off, own server still selected', /Off\. Sites see your own address/.test(text));
    // VPN panel
    await js(ui, `document.querySelector('#b-vpn').click(); 1`); await wait(900);
    const ptxt = await js(ov, `(document.querySelector('.vpp') || {}).innerText || ''`);
    ok('panel opens and lists own server', /My server/.test(ptxt), ptxt.slice(0, 200));
    ok('panel: no Mullvad text', !/mullvad/i.test(ptxt), ptxt.slice(0, 300));
    ok('panel: no Add Mullvad button', await js(ov, `!document.querySelector('[data-add-mullvad]')`));
    await js(ov, `document.querySelector('.backdrop') && document.querySelector('.backdrop').dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); 1`); await wait(300);
    // Removing the last server leaves the empty-state panel without a Mullvad button.
    await js(tab, `window.vanta.settings.action('vpnRemove', 'own001')`); await wait(800);
    await js(ui, `document.querySelector('#b-vpn').click(); 1`); await wait(900);
    const etxt = await js(ov, `(document.querySelector('.vpp') || {}).innerText || ''`);
    ok('empty panel: set-up prompt, no Mullvad', /Set up your VPN/.test(etxt) && !/mullvad/i.test(etxt), etxt.slice(0, 200));
    // Saved data no longer has the Mullvad servers.
    await wait(1500);
    const saved = JSON.parse(fs.readFileSync(path.join(tmp, 'vanta.json'), 'utf8'));
    ok('saved file: no Mullvad servers', !JSON.stringify(saved.vpn || {}).includes('mullvad'), saved.vpn);
  } catch (e) { errs.push(String(e.stack)); }
  out.consoleErrors = consoleErrs;
  out.errs = errs;
  out.failed = Object.values(out.checks).filter((v) => v !== 'PASS').length;
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
  app.exit(0);
});
