/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
/*
 * Vanta VPN helpers.
 *
 * Vanta's VPN sends browsing through a proxy server from your VPN provider (HTTPS, HTTP or SOCKS5).
 * Chromium can log in to HTTP(S) proxies itself, but not to SOCKS5 servers that need a username and
 * password. For those, Vanta runs a small SOCKS5 bridge on 127.0.0.1: Chromium connects to it without
 * a login, and the bridge forwards every connection to the provider's server and logs in there.
 * Host names are passed on unresolved, so DNS lookups happen at the VPN server, not on this PC.
 */
const net = require('net');

const TYPES = ['https', 'http', 'socks5'];
const HOST_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$|^\d{1,3}(?:\.\d{1,3}){3}$|^\[[0-9a-f:]+\]$/i;

/** Checks a server entered in Settings. Returns { server } or { error }. */
function validateServer(s) {
  if (!s || typeof s !== 'object') return { error: 'Fill in the server details.' };
  const name = String(s.name || '').trim().slice(0, 40);
  const type = String(s.type || '').toLowerCase();
  let host = String(s.host || '').trim().toLowerCase().replace(/^[a-z0-9]+:\/\//, '').replace(/\/.*$/, '');
  let port = Number(s.port);
  const m = host.match(/^(.*?):(\d{1,5})$/);
  if (m && !host.startsWith('[')) { host = m[1]; if (!s.port) port = Number(m[2]); }
  if (!TYPES.includes(type)) return { error: 'Pick the server type: HTTPS, HTTP or SOCKS5.' };
  if (host.startsWith('[') && !host.endsWith(']')) return { error: 'Enter the server address, like nl1.myvpn.com' };
  if (!host || host.length > 253 || !HOST_RE.test(host)) return { error: 'Enter the server address, like nl1.myvpn.com' };
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { error: 'Enter the port number your VPN provider gives (1–65535).' };
  const user = String(s.user || '').slice(0, 255);
  const pass = String(s.pass || '').slice(0, 255);
  if (type === 'socks5' && (/[Ā-￿]/.test(user) || /[Ā-￿]/.test(pass))) return { error: 'SOCKS5 logins can’t contain special characters like that.' };
  return { server: { name: name || host, type, host, port, user, pass } };
}

/** Starts the local SOCKS5 bridge. getUpstream() returns { host, port, user, pass } at connect time. */
function startSocksBridge(getUpstream, onError = () => {}) {
  const sockets = new Set();
  const server = net.createServer((client) => {
    sockets.add(client);
    client.on('close', () => sockets.delete(client));
    // The browser closing a connection early (you closed the tab) isn't a problem with the VPN server.
    handle(client, getUpstream()).catch((e) => { if (!client.destroyed || client.serverFailed) onError(e); client.destroy(); });
  });
  server.on('error', onError);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve({
        port: server.address().port,
        close: () => { for (const s of sockets) s.destroy(); server.close(); },
      });
    });
  });
}

function reader(sock) {
  let buf = Buffer.alloc(0);
  let waiting = null;
  const pump = () => {
    if (waiting && buf.length >= waiting.n) {
      const out = buf.subarray(0, waiting.n);
      buf = buf.subarray(waiting.n);
      const w = waiting; waiting = null; w.resolve(out);
    }
  };
  const onData = (d) => { buf = Buffer.concat([buf, d]); if (buf.length > 4096 && !waiting) sock.destroy(); pump(); };
  const onEnd = () => { if (waiting) { const w = waiting; waiting = null; w.reject(new Error('connection closed')); } };
  sock.on('data', onData); sock.on('end', onEnd); sock.on('close', onEnd); sock.on('error', onEnd);
  return {
    read: (n) => new Promise((resolve, reject) => { waiting = { n, resolve, reject }; pump(); }),
    // Stop reading here; returns anything already received so it can be forwarded.
    detach: () => {
      sock.pause();
      sock.off('data', onData); sock.off('end', onEnd); sock.off('close', onEnd); sock.off('error', onEnd);
      const rest = buf; buf = Buffer.alloc(0); return rest;
    },
  };
}

async function readAddress(r) {
  const head = await r.read(4); // VER CMD RSV ATYP
  let addr;
  if (head[3] === 1) addr = await r.read(4);
  else if (head[3] === 3) { const len = await r.read(1); addr = Buffer.concat([len, await r.read(len[0])]); }
  else if (head[3] === 4) addr = await r.read(16);
  else throw new Error('bad address type');
  const port = await r.read(2);
  return { head, raw: Buffer.concat([head, addr, port]) };
}

async function handle(client, up) {
  client.setTimeout(30000, () => client.destroy());
  const cr = reader(client);
  // 1. Chromium greets us: we ask for no login.
  const greet = await cr.read(2);
  if (greet[0] !== 5) throw new Error('not SOCKS5');
  await cr.read(greet[1]);
  client.write(Buffer.from([5, 0]));
  // 2. Chromium's request. Only CONNECT is supported (like most VPN SOCKS servers).
  const req = await readAddress(cr);
  if (req.head[1] !== 1) { client.end(Buffer.from([5, 7, 0, 1, 0, 0, 0, 0, 0, 0])); return; }
  if (!up || !up.host) { client.end(Buffer.from([5, 1, 0, 1, 0, 0, 0, 0, 0, 0])); return; }

  // 3. Connect and log in to the VPN provider's server.
  const upstream = net.connect({ host: up.host.replace(/^\[|\]$/g, ''), port: up.port });
  const serverGone = () => { if (!client.destroyed) client.serverFailed = true; client.destroy(); };
  client.removeAllListeners('timeout'); client.setTimeout(30000, serverGone); // from here on, silence is the server's
  upstream.setTimeout(30000, () => upstream.destroy());
  client.on('close', () => upstream.destroy());
  upstream.on('close', serverGone);
  await new Promise((resolve, reject) => { upstream.once('connect', resolve); upstream.once('error', reject); upstream.once('close', () => reject(new Error('the VPN server didn’t answer'))); });
  const ur = reader(upstream);
  const login = !!(up.user || up.pass);
  upstream.write(Buffer.from(login ? [5, 2, 0, 2] : [5, 1, 0]));
  const method = await ur.read(2);
  if (method[0] !== 5 || method[1] === 0xff) throw new Error('the VPN server refused the connection');
  if (method[1] === 2) {
    const u = Buffer.from(up.user || '', 'latin1'); const p = Buffer.from(up.pass || '', 'latin1');
    upstream.write(Buffer.concat([Buffer.from([1, u.length]), u, Buffer.from([p.length]), p]));
    const ok = await ur.read(2);
    if (ok[1] !== 0) { client.end(Buffer.from([5, 2, 0, 1, 0, 0, 0, 0, 0, 0])); upstream.destroy(); throw new Error('the VPN server rejected the username or password'); }
  } else if (method[1] !== 0) throw new Error('the VPN server asked for an unsupported login method');

  // 4. Pass Chromium's request on unchanged, and the server's answer back.
  upstream.write(req.raw);
  const reply = await readAddress(ur);
  client.write(reply.raw);
  if (reply.head[1] !== 0) { client.end(); upstream.destroy(); return; }

  // 5. From here on, just relay bytes both ways.
  client.setTimeout(0); upstream.setTimeout(0);
  const restC = cr.detach(); const restU = ur.detach();
  if (restC.length) upstream.write(restC);
  if (restU.length) client.write(restU);
  client.pipe(upstream); upstream.pipe(client);
  client.on('error', () => upstream.destroy());
  upstream.on('error', () => client.destroy());
}

/** Checks that the server answers at all (a plain connection, nothing is sent). */
function reachable(host, port, timeoutMs = 6000) {
  return new Promise((resolve) => {
    const s = net.connect({ host: host.replace(/^\[|\]$/g, ''), port });
    const done = (ok, error) => { s.destroy(); resolve({ ok, error }); };
    s.setTimeout(timeoutMs, () => done(false, 'The server didn’t answer.'));
    s.once('connect', () => done(true));
    s.once('error', (e) => done(false, e.code === 'ENOTFOUND' ? 'That server address doesn’t exist.' : e.code === 'ECONNREFUSED' ? 'The server refused the connection. Check the port.' : 'Couldn’t reach the server.'));
  });
}

/**
 * Latency to a server: how long a connection takes to open, in ms (the address is looked up first,
 * so the lookup isn't counted). Nothing is sent. null if it can't be reached.
 */
function latency(host, port, timeoutMs = 2500) {
  const dns = require('dns');
  return new Promise((resolve) => {
    dns.lookup(host.replace(/^\[|\]$/g, ''), (err, address) => {
      if (err) { resolve(null); return; }
      const t0 = process.hrtime.bigint();
      const s = net.connect({ host: address, port });
      const done = (ms) => { s.destroy(); resolve(ms); };
      s.setTimeout(timeoutMs, () => done(null));
      s.once('connect', () => done(Math.max(1, Math.round(Number(process.hrtime.bigint() - t0) / 1e6))));
      s.once('error', () => done(null));
    });
  });
}

/** Runs tasks with at most `limit` at a time. */
async function pool(items, limit, fn) {
  let i = 0;
  const run = async () => { while (i < items.length) { const k = i++; await fn(items[k], k); } };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
}


module.exports = { TYPES, validateServer, startSocksBridge, reachable, latency, pool };
