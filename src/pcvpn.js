'use strict';
/*
 * Finds VPNs and proxy apps already running on this PC, for the VPN panel and Settings › VPN.
 *
 * - VPN apps (Malwarebytes, NordVPN, Proton VPN, WireGuard…) add a network adapter while they're
 *   connected, and route the whole PC through it, Vanta included. They're spotted by the adapter's
 *   name in Node's own list of network adapters: no Windows tools are run, nothing is sent.
 * - Proxy apps (Tor Browser, Clash, v2rayN…) listen on a fixed port on this PC. Those ports are
 *   checked on 127.0.0.1 only, with a short hello that proves it's really a proxy. Nothing leaves the PC.
 */
const os = require('os');
const net = require('net');
const fs = require('fs');
const path = require('path');

// Adapter name → the VPN app that makes it. First match wins; the last one is a catch-all.
const ADAPTERS = [
  [/^mbvpn\b/i, 'Malwarebytes Privacy VPN'],
  [/nordlynx|nordvpn/i, 'NordVPN'],
  [/proton/i, 'Proton VPN'],
  [/mullvad/i, 'Mullvad VPN'],
  [/expressvpn/i, 'ExpressVPN'],
  [/surfshark/i, 'Surfshark'],
  [/windscribe/i, 'Windscribe'],
  [/cyberghost/i, 'CyberGhost'],
  [/private internet access|^wgpia|\bpia\b/i, 'Private Internet Access'],
  [/ipvanish/i, 'IPVanish'],
  [/hide\.?me/i, 'hide.me'],
  [/tunnelbear/i, 'TunnelBear'],
  [/avast|avg secure/i, 'Avast SecureLine'],
  [/norton/i, 'Norton VPN'],
  [/cloudflare ?warp/i, 'Cloudflare WARP'],
  [/openvpn|tap-windows|^tap\d*$/i, 'OpenVPN'],
  [/wireguard|^wg\d*$|^wg[-_ ]/i, 'WireGuard'],
  [/\bvpn\b/i, 'A VPN app'],
];
// Not VPNs that hide your address: virtual machines, WSL, and private-network tools.
const IGNORE = /vethernet|hyper-v|virtualbox|vmware|vbox|wsl|docker|tailscale|zerotier|hamachi|loopback|bluetooth/i;

/** VPN apps whose adapter is connected now. `ifaces` is os.networkInterfaces() (passed in for tests). */
function pcVpns(ifaces = os.networkInterfaces()) {
  const found = new Map();
  for (const [name, addrs] of Object.entries(ifaces || {})) {
    if (!name || IGNORE.test(name) || !Array.isArray(addrs)) continue;
    // Connected adapters have a real address; a link-local one (169.254.x / fe80::) alone means it's not set up.
    const live = addrs.some((a) => a && !a.internal && a.address && !/^169\.254\.|^fe80:/i.test(a.address));
    if (!live) continue;
    const hit = ADAPTERS.find(([re]) => re.test(name));
    if (hit && !found.has(hit[1])) found.set(hit[1], { app: hit[1], adapter: name.slice(0, 60) });
  }
  // A named app wins over the catch-all for the same connection.
  const list = [...found.values()];
  return list.length > 1 ? list.filter((v) => v.app !== 'A VPN app') : list;
}

// Proxy apps and the port each listens on by default. `type` is what Vanta's VPN would use.
const PROXY_PORTS = [
  { port: 9150, app: 'Tor Browser', type: 'socks5' },
  { port: 9050, app: 'Tor', type: 'socks5' },
  { port: 7890, app: 'Clash', type: 'socks5' },
  { port: 7897, app: 'Clash Verge', type: 'socks5' },
  { port: 10808, app: 'v2rayN', type: 'socks5' },
  { port: 2080, app: 'NekoRay', type: 'socks5' },
  { port: 1080, app: 'A SOCKS5 proxy', type: 'socks5' },
  { port: 8118, app: 'Privoxy', type: 'http' },
];

/** True if a SOCKS5 or HTTP proxy answers on 127.0.0.1:port. Only a hello is sent; no site is contacted. */
function isProxy(port, type, timeoutMs = 700) {
  return new Promise((resolve) => {
    let buf = Buffer.alloc(0);
    const s = net.connect({ host: '127.0.0.1', port });
    const done = (ok) => { clearTimeout(t); s.destroy(); resolve(ok); };
    const t = setTimeout(() => done(false), timeoutMs);
    s.once('error', () => done(false));
    s.once('close', () => done(false));
    s.once('connect', () => {
      // SOCKS5: "version 5, one method: no login". A SOCKS5 proxy that works without a login answers 05 00.
      // HTTP: an OPTIONS request a proxy answers itself (any HTTP status line), without connecting anywhere.
      s.write(type === 'socks5' ? Buffer.from([5, 1, 0]) : 'OPTIONS * HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n');
    });
    s.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      if (type === 'socks5') { if (buf.length >= 2) done(buf[0] === 5 && buf[1] === 0); }
      else if (buf.includes(10)) done(/^HTTP\/1\.[01] \d{3}/.test(buf.toString('latin1')));
    });
  });
}

/** Proxy apps answering on this PC now, ready to use without a login: [{ app, type, host, port }]. */
async function scanLocalProxies(ports = PROXY_PORTS, skipPorts = []) {
  const found = await Promise.all(ports.filter((p) => !skipPorts.includes(p.port))
    .map(async (p) => ((await isProxy(p.port, p.type)) ? { app: p.app, type: p.type, host: '127.0.0.1', port: p.port } : null)));
  return found.filter(Boolean);
}

// VPN apps Vanta can open, and switch on or off where the app has its own command line for that.
// Paths are under Program Files (pf) or Program Files (x86) (pf86). `name` matches ADAPTERS, so the
// app shows as on when its adapter is connected. Only fixed arguments are ever passed.
const APPS = [
  { id: 'malwarebytes', name: 'Malwarebytes Privacy VPN', open: ['pf', 'Malwarebytes', 'Anti-Malware', 'Malwarebytes.exe'] },
  { id: 'mullvad', name: 'Mullvad VPN', open: ['pf', 'Mullvad VPN', 'Mullvad VPN.exe'], cli: ['pf', 'Mullvad VPN', 'resources', 'mullvad.exe'], on: ['connect'], off: ['disconnect'] },
  { id: 'nordvpn', name: 'NordVPN', open: ['pf', 'NordVPN', 'NordVPN.exe'], cli: ['pf', 'NordVPN', 'NordVPN.exe'], on: ['-c'], off: ['-d'] },
  { id: 'warp', name: 'Cloudflare WARP', open: ['pf', 'Cloudflare', 'Cloudflare WARP', 'Cloudflare WARP.exe'], cli: ['pf', 'Cloudflare', 'Cloudflare WARP', 'warp-cli.exe'], on: ['connect'], off: ['disconnect'] },
  { id: 'proton', name: 'Proton VPN', open: ['pf', 'Proton', 'VPN', 'ProtonVPN.Launcher.exe'], alt: ['pf', 'Proton', 'VPN', 'ProtonVPN.exe'] },
  { id: 'expressvpn', name: 'ExpressVPN', open: ['pf86', 'ExpressVPN', 'expressvpn-ui', 'ExpressVPN.exe'], alt: ['pf', 'ExpressVPN', 'expressvpn-ui', 'ExpressVPN.exe'] },
  { id: 'surfshark', name: 'Surfshark', open: ['pf', 'Surfshark', 'Surfshark.exe'] },
  { id: 'windscribe', name: 'Windscribe', open: ['pf', 'Windscribe', 'Windscribe.exe'] },
  { id: 'wireguard', name: 'WireGuard', open: ['pf', 'WireGuard', 'wireguard.exe'] },
];
function appPath(parts, env = process.env) {
  if (!parts) return '';
  const base = parts[0] === 'pf86' ? env['ProgramFiles(x86)'] : env.ProgramFiles;
  return base ? path.join(base, ...parts.slice(1)) : '';
}
/** VPN apps installed on this PC: [{ id, name, canToggle }]. Only checks whether their files exist. */
function installedApps(exists = fs.existsSync, env = process.env) {
  const out = [];
  for (const a of APPS) {
    const open = [a.open, a.alt].map((p) => appPath(p, env)).find((p) => p && exists(p));
    if (!open) continue;
    const cli = a.cli ? appPath(a.cli, env) : '';
    out.push({ id: a.id, name: a.name, canToggle: !!(cli && exists(cli)) });
  }
  return out;
}
/** What to run to open an app, or to switch its VPN on/off: { file, args } or null. */
function appCommand(id, action, exists = fs.existsSync, env = process.env) {
  const a = APPS.find((x) => x.id === id);
  if (!a) return null;
  if (action === 'open') {
    const file = [a.open, a.alt].map((p) => appPath(p, env)).find((p) => p && exists(p));
    return file ? { file, args: [] } : null;
  }
  if ((action !== 'on' && action !== 'off') || !a.cli) return null;
  const file = appPath(a.cli, env);
  return file && exists(file) ? { file, args: a[action].slice() } : null;
}

module.exports = { pcVpns, scanLocalProxies, isProxy, installedApps, appCommand, PROXY_PORTS, ADAPTERS, APPS };
