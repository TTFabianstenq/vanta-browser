'use strict';
// VPNs and proxy apps on this PC: a connected VPN app (its network adapter) is named in the VPN panel and
// Settings, proxy apps answering on 127.0.0.1 can be added with one click, and nothing else is mistaken for one.
// Run: node_modules\electron\dist\electron.exe tests\pcvpntest.js <out.json>   (SCENARIO=found|none)
const { app, webContents } = require('electron');
const path = require('path'); const fs = require('fs'); const os = require('os'); const net = require('net');
const OUT = process.argv[process.argv.length - 1];
const scenario = process.env.SCENARIO || 'found';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vanta-pcvpn-'));
app.setPath('userData', tmp);
fs.writeFileSync(path.join(tmp, 'vanta.json'), JSON.stringify({ settings: { restoreSession: false, autoUpdate: false }, vpn: { on: false, current: null, servers: [] } }));
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
const errs = []; process.on('uncaughtException', (e) => errs.push(String(e.stack)));
const pc = require(path.join(__dirname, '..', 'src', 'pcvpn.js'));
const out = { checks: {} };
const ok = (n, c, d) => { out.checks[n] = c ? 'PASS' : `FAIL ${d === undefined ? '' : JSON.stringify(d)}`; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const A = (address, extra = {}) => ({ address, family: address.includes(':') ? 'IPv6' : 'IPv4', internal: false, ...extra });

// Fake servers on this PC: a SOCKS5 proxy, an HTTP proxy, and something that isn't a proxy.
const socks = (port) => new Promise((r) => { const s = net.createServer((c) => c.once('data', () => c.write(Buffer.from([5, 0])))); s.listen(port, '127.0.0.1', () => r(s)); s.on('error', () => r(null)); });
const httpProxy = (port) => new Promise((r) => { const s = net.createServer((c) => c.once('data', () => c.end('HTTP/1.1 400 Bad Request\r\n\r\n'))); s.listen(port, '127.0.0.1', () => r(s)); s.on('error', () => r(null)); });
const junk = (port) => new Promise((r) => { const s = net.createServer((c) => c.end('SSH-2.0-OpenSSH\r\n')); s.listen(port, '127.0.0.1', () => r(s)); s.on('error', () => r(null)); });
const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });

async function unit() {
  // Adapters
  const mb = pc.pcVpns({ 'Wi-Fi 2': [A('192.168.1.20')], 'mbvpn 1': [A('10.64.12.3')], 'Loopback Pseudo-Interface 1': [A('127.0.0.1', { internal: true })] });
  ok('unit: Malwarebytes adapter found', mb.length === 1 && mb[0].app === 'Malwarebytes Privacy VPN', mb);
  ok('unit: plain Wi-Fi is not a VPN', pc.pcVpns({ 'Wi-Fi': [A('192.168.1.20')], Ethernet: [A('10.0.0.5')] }).length === 0);
  ok('unit: link-local only (not connected) ignored', pc.pcVpns({ 'mbvpn 1': [A('169.254.10.2'), A('fe80::1')] }).length === 0);
  ok('unit: Hyper-V, WSL and Tailscale ignored', pc.pcVpns({ 'vEthernet (WSL)': [A('172.20.0.1')], Tailscale: [A('100.64.0.2')], 'VirtualBox Host-Only Network': [A('192.168.56.1')] }).length === 0);
  const two = pc.pcVpns({ NordLynx: [A('10.5.0.2')], 'My VPN': [A('10.8.0.2')] });
  ok('unit: named app wins over the catch-all', two.length === 1 && two[0].app === 'NordVPN', two);
  ok('unit: unknown "vpn" adapter is still noticed', (pc.pcVpns({ 'Work VPN': [A('10.8.0.2')] })[0] || {}).app === 'A VPN app');
  ok('unit: Proton and WireGuard', pc.pcVpns({ ProtonVPN: [A('10.2.0.2')] })[0].app === 'Proton VPN' && pc.pcVpns({ wg0: [A('10.9.0.2')] })[0].app === 'WireGuard');
  ok('unit: no adapter list does not throw', pc.pcVpns(null).length === 0);
  // Proxies
  const [p1, p2, p3, p4] = [await freePort(), await freePort(), await freePort(), await freePort()];
  const servers = [await socks(p1), await httpProxy(p2), await junk(p3)];
  ok('unit: SOCKS5 proxy answers', await pc.isProxy(p1, 'socks5'));
  ok('unit: HTTP proxy answers', await pc.isProxy(p2, 'http'));
  ok('unit: non-proxy is not a SOCKS5 proxy', !(await pc.isProxy(p3, 'socks5')));
  ok('unit: non-proxy is not an HTTP proxy', !(await pc.isProxy(p3, 'http')));
  ok('unit: closed port is nothing', !(await pc.isProxy(p4, 'socks5')));
  ok('unit: HTTP proxy is not SOCKS5', !(await pc.isProxy(p2, 'socks5')));
  const found = await pc.scanLocalProxies([{ port: p1, app: 'X', type: 'socks5' }, { port: p2, app: 'Y', type: 'http' }, { port: p3, app: 'Z', type: 'socks5' }, { port: p4, app: 'W', type: 'socks5' }], [p2]);
  ok('unit: scan finds only real proxies, skips given ports', found.length === 1 && found[0].app === 'X' && found[0].host === '127.0.0.1', found);
  const t0 = Date.now(); await pc.scanLocalProxies(); ok('unit: full scan is quick', Date.now() - t0 < 2000, Date.now() - t0);
  for (const s of servers) if (s) s.close();
}

// The "found" scenario pretends Malwarebytes' VPN is connected and Tor Browser is open.
let fakeTorReady = Promise.resolve(null);
const fakeAdapters = {};
const opened = [];
const realIfaces = os.networkInterfaces;
os.networkInterfaces = () => ({ ...realIfaces(), ...fakeAdapters });
if (scenario === 'found') {
  fakeAdapters['mbvpn 1'] = [A('10.64.12.3')];
  fakeTorReady = socks(9150);
  // Installed: Malwarebytes (open only), Mullvad (real switch), WARP (its command fails).
  pc.installedApps = () => [{ id: 'malwarebytes', name: 'Malwarebytes Privacy VPN', canToggle: false }, { id: 'mullvad', name: 'Mullvad VPN', canToggle: true }, { id: 'warp', name: 'Cloudflare WARP', canToggle: true }];
  pc.appCommand = (id, action) => {
    if (action === 'open') return { file: 'C:\\fake\\' + id + '.exe', args: [] };
    if (id === 'mullvad') { setTimeout(() => { if (action === 'on') fakeAdapters.Mullvad = [A('10.66.0.2')]; else delete fakeAdapters.Mullvad; }, 1500); return { file: process.env.ComSpec, args: ['/c', 'exit 0'] }; }
    return { file: process.env.ComSpec, args: ['/c', 'echo Not registered 1>&2 & exit 3'] };
  };
  require('electron').shell.openPath = async (p) => { opened.push(p); return ''; };
} else {
  pc.installedApps = () => [];
}
require(path.join(__dirname, '..', 'src', 'main.js'));
let fakeTor = null;
app.whenReady().then(async () => {
  try {
    fakeTor = await fakeTorReady;
    if (scenario === 'found' && !fakeTor) throw new Error('port 9150 is busy (Tor Browser open?)');
    await unit();
    await wait(3000);
    const all = () => webContents.getAllWebContents().filter((w) => !w.isDestroyed());
    const js = (wc, c) => Promise.race([wc.executeJavaScript(c), wait(10000).then(() => 'JS-TIMEOUT')]);
    const ui = all().find((w) => /ui[\\/]index\.html$/.test(w.getURL()));
    const ov = all().find((w) => /ui[\\/]overlay\.html$/.test(w.getURL()));
    const tab = all().find((w) => /^vanta:\/\/newtab/.test(w.getURL()));
    await js(ui, `document.querySelector('#b-vpn').click(); 1`); await wait(1800);
    const ptxt = await js(ov, `(document.querySelector('.vpp') || {}).innerText || ''`);
    if (scenario === 'found') {
      if (process.env.SHOT) fs.writeFileSync(process.env.SHOT, (await ov.capturePage()).toPNG());
      ok('panel: says Malwarebytes VPN is on', /Malwarebytes Privacy VPN is on/.test(ptxt), ptxt.slice(0, 400));
      ok('panel: offers Tor Browser on 127.0.0.1:9150', /Tor Browser/.test(ptxt) && /127\.0\.0\.1:9150/.test(ptxt), ptxt.slice(0, 400));
      ok('panel: shows the IP sites see', /Your IP \(as sites see it\)/.test(ptxt), ptxt.slice(0, 400));
      ok('panel: lists the VPN apps', /VPN apps/i.test(ptxt) && /Mullvad VPN/.test(ptxt) && /Cloudflare WARP/.test(ptxt), ptxt.slice(0, 600));
      ok('panel: Malwarebytes gets an Open button (no switch)', await js(ov, `!!document.querySelector('button.vp-btn[data-app-id="malwarebytes"][data-app-act="open"]') && !document.querySelector('.vp-switch[data-app-id="malwarebytes"]')`));
      ok('panel: Mullvad gets a real switch, off', await js(ov, `(() => { const s = document.querySelector('.vp-switch[data-app-id="mullvad"]'); return !!s && !s.classList.contains('on') && s.dataset.appAct === 'on'; })()`));
      // Turn Mullvad on: shows Connecting…, then On once its adapter appears.
      await js(ov, `document.querySelector('.vp-switch[data-app-id="mullvad"]').click(); 1`); await wait(600);
      const pm = await js(ov, `document.querySelector('.vpp').innerText`);
      ok('switch: shows Connecting…', /Connecting…/.test(pm), pm.slice(0, 600));
      await wait(4500);
      const pm2 = await js(ov, `document.querySelector('.vpp').innerText`);
      ok('switch: Mullvad shows On when its adapter connects', /Mullvad VPN is on/.test(pm2) && await js(ov, `document.querySelector('.vp-switch[data-app-id="mullvad"]').classList.contains('on')`), pm2.slice(0, 600));
      await js(ov, `document.querySelector('.vp-switch[data-app-id="mullvad"]').click(); 1`); await wait(5000);
      const pm3 = await js(ov, `document.querySelector('.vpp').innerText`);
      ok('switch: Mullvad turns off again', !/Mullvad VPN is on/.test(pm3) && await js(ov, `!document.querySelector('.vp-switch[data-app-id="mullvad"]').classList.contains('on')`), pm3.slice(0, 600));
      // A failing app command: the switch comes back and the error is shown.
      const toasts = []; ui.on('ipc-message', () => {});
      const origSend = ui.send.bind(ui); ui.send = (ch, ...a) => { if (ch === 'ui:toast') toasts.push(a[0]); return origSend(ch, ...a); };
      await js(ov, `document.querySelector('.vp-switch[data-app-id="warp"]').click(); 1`); await wait(2500);
      ok('switch: failing app shows its error', toasts.some((m) => /Cloudflare WARP couldn’t turn on: Not registered/.test(m)), toasts);
      ok('switch: failing app is not left Connecting', await js(ov, `(() => { const s = document.querySelector('.vp-switch[data-app-id="warp"]'); return !!s && !s.disabled && !s.classList.contains('on'); })()`));
      // Open Malwarebytes: opens its app and closes the panel.
      await js(ov, `document.querySelector('[data-app-id="malwarebytes"]').click(); 1`); await wait(800);
      ok('Open: opens the Malwarebytes app', opened.length === 1 && /malwarebytes\.exe$/.test(opened[0]), opened);
      await js(ui, `document.querySelector('#b-vpn').click(); 1`); await wait(1500);
      await js(ov, `document.querySelector('[data-add-local="9150"]').click(); 1`); await wait(2000);
      await wait(1500); // the save is batched
      const v = JSON.parse(fs.readFileSync(path.join(tmp, 'vanta.json'), 'utf8')).vpn || { servers: [] };
      ok('Use: Tor added as a SOCKS5 server and turned on', v.on && v.servers.length === 1 && v.servers[0].host === '127.0.0.1' && v.servers[0].port === 9150 && v.servers[0].type === 'socks5' && v.servers[0].name === 'Tor Browser', v);
      const p2 = await js(ov, `(document.querySelector('.vpp') || {}).innerText || ''`);
      ok('panel: added proxy no longer offered', !/Found on this PC/.test(p2) && /Tor Browser/.test(p2), p2.slice(0, 400));
      ok('panel: warns about the second hop', /second hop/.test(p2), p2.slice(0, 400));
      await js(ov, `document.querySelector('.backdrop').dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); 1`); await wait(300);
      await new Promise((r) => { tab.once('did-finish-load', r); tab.loadURL('vanta://settings/#vpn'); }); await wait(2000);
      const text = await js(tab, 'document.body.innerText');
      ok('settings: On this PC names Malwarebytes', /Malwarebytes Privacy VPN is on/.test(text), text.match(/.{0,80}On this PC.{0,200}/s));
      ok('settings: Scan again button', await js(tab, `!!document.querySelector('[data-action="vpnScan"]')`));
      ok('settings: Mullvad switch and Malwarebytes Turn on button', await js(tab, `!!document.querySelector('.switch[data-action="vpnApp"]') && [...document.querySelectorAll('button[data-action="vpnApp"]')].some((b) => /Turn on|Open app/.test(b.textContent))`));
    } else {
      ok('panel (nothing on PC): explains VPN apps', /No VPN app found on this PC/.test(ptxt), ptxt.slice(0, 400));
      ok('panel (nothing on PC): still offers to add a server', /Set up your VPN/.test(ptxt));
      ok('panel (nothing on PC): no IP box', /Your real IP|as sites see it/.test(ptxt) === false, ptxt.slice(0, 300));
      await js(ov, `document.querySelector('.backdrop').dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); 1`); await wait(300);
      await new Promise((r) => { tab.once('did-finish-load', r); tab.loadURL('vanta://settings/#vpn'); }); await wait(2500);
      const text = await js(tab, 'document.body.innerText');
      ok('settings (nothing on PC): scan ran and says so', /No VPN app found on this PC/.test(text), text.match(/.{0,80}On this PC.{0,200}/s));
      await js(tab, `document.querySelector('[data-action="vpnScan"]').click(); 1`); await wait(1800);
      ok('settings: Scan again works', /No VPN app found on this PC/.test(await js(tab, 'document.body.innerText')));
    }
  } catch (e) { errs.push(String(e.stack)); }
  if (fakeTor) fakeTor.close();
  out.errs = errs;
  out.failed = Object.values(out.checks).filter((v) => v !== 'PASS').length + errs.length;
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
  app.exit(0);
});
