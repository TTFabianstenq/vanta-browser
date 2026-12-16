/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
/*
 * Disguised trackers ("CNAME cloaking"): a site points one of its own addresses, such as
 * metrics.example.com, at a tracking company (example.sc.omtrdc.net). To the browser it looks like part of
 * the site, so ordinary blocking misses it. Vanta looks up where a site's own subdomains really point and
 * blocks the ones that lead to known trackers, like uBlock Origin in Firefox and Brave do.
 *
 * Lookups go to the same secure DNS server Vanta already uses (or your network's DNS when that's off),
 * results are kept in memory only, and a page never waits for one: the first request to a new address
 * goes ahead while it's looked up, and later ones are checked.
 */
const dns = require('dns');
const { getDomain } = require('tldts');

// Hosting and CDN companies: an address pointing at them says nothing about tracking.
const INFRA = /(^|\.)(cloudfront\.net|akamai(edge|hd|technologies|zed)?\.net|akamai\.com|edgekey\.net|edgesuite\.net|fastly(lb)?\.net|cloudflare\.(net|com)|azureedge\.net|azurefd\.net|trafficmanager\.net|azurewebsites\.net|windows\.net|googlehosted\.com|googleusercontent\.com|ghs\.google\.com|amazonaws\.com|awsglobalaccelerator\.com|elb\.amazonaws\.com|herokudns\.com|herokuapp\.com|vercel-dns\.com|vercel\.app|netlify\.(app|com)|github\.io|githubusercontent\.com|shopify\.com|myshopify\.com|wpengine\.com|b-cdn\.net|cdn77\.(org|net)|llnwd\.net|edgecastcdn\.net|stackpathdns\.com|incapdns\.net|impervadns\.net|sucuri\.net|squarespace\.com|wixdns\.net|zendesk\.com|hubspot\.net|pantheonsite\.io|kxcdn\.com|gcdn\.co|bunny\.net)$/i;

// ── a tiny DNS-over-HTTPS client (RFC 8484, GET with a binary query) ──
// Asks for the address (type A): the answer carries the whole CNAME chain that leads to it.
function query(name, type = 1 /* A */) {
  const labels = name.replace(/\.$/, '').split('.');
  const parts = [Buffer.from([0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0])]; // id 0, recursion desired, 1 question
  for (const l of labels) { const b = Buffer.from(l, 'ascii'); parts.push(Buffer.from([b.length]), b); }
  parts.push(Buffer.from([0, 0, type, 0, 1])); // root, type, class IN
  return Buffer.concat(parts);
}
function readName(buf, off) {
  const out = [];
  let jumped = false, next = off, guard = 0;
  while (guard++ < 128) {
    const len = buf[off];
    if (len === undefined) throw new Error('bad name');
    if (len === 0) { off += 1; break; }
    if ((len & 0xc0) === 0xc0) { if (!jumped) next = off + 2; off = ((len & 0x3f) << 8) | buf[off + 1]; jumped = true; continue; }
    out.push(buf.toString('ascii', off + 1, off + 1 + len));
    off += 1 + len;
  }
  return { name: out.join('.').toLowerCase(), end: jumped ? next : off };
}
/** The CNAME chain in a DNS answer, in order. */
function parseCnames(buf) {
  if (buf.length < 12) return [];
  const qd = buf.readUInt16BE(4), an = buf.readUInt16BE(6);
  let off = 12;
  for (let i = 0; i < qd; i++) off = readName(buf, off).end + 4;
  const out = [];
  for (let i = 0; i < an; i++) {
    off = readName(buf, off).end;
    const type = buf.readUInt16BE(off); const len = buf.readUInt16BE(off + 8);
    if (type === 5) out.push(readName(buf, off + 10).name);
    off += 10 + len;
  }
  return out;
}

class Uncloaker {
  /** fetcher(url, opts) → Response (the tab session's fetch, so it goes through the VPN); dohUrl() → '' for system DNS. */
  constructor({ fetcher, dohUrl, allowSystem, ttl = 3600e3, max = 4000 }) {
    this.fetcher = fetcher; this.dohUrl = dohUrl; this.allowSystem = allowSystem || (() => true);
    this.ttl = ttl; this.max = max;
    this.cache = new Map(); // host → { to: final name or '', at }
    this.pending = new Map();
    this.fake = null; // tests: { host: target }
  }
  /** Where this host really points, if we know already (no waiting). '' = nowhere else / unknown. */
  known(host) {
    const c = this.cache.get(host);
    if (c && Date.now() - c.at < this.ttl) return c.to;
    if (!this.pending.has(host)) this.lookup(host).catch(() => {});
    return null;
  }
  async lookup(host) {
    if (this.pending.has(host)) return this.pending.get(host);
    const p = (async () => {
      let chain = [];
      if (this.fake) chain = this.fake[host] ? [this.fake[host]] : [];
      else {
        const doh = this.dohUrl();
        if (doh) {
          const q = query(host).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
          const res = await this.fetcher(`${doh}?dns=${q}`, { headers: { accept: 'application/dns-message' }, cache: 'no-store', credentials: 'omit' });
          if (!res.ok) throw new Error(`DNS ${res.status}`);
          chain = parseCnames(Buffer.from(await res.arrayBuffer()));
        } else if (this.allowSystem()) {
          chain = await dns.promises.resolveCname(host).catch(() => []);
        }
      }
      // The first name in the chain that leaves this site and isn't plain hosting (a tracker often sits
      // in the middle: metrics.shop.com → shop.sc.omtrdc.net → …akamaiedge.net).
      const own = getDomain(host);
      const to = chain.find((n) => getDomain(n) && getDomain(n) !== own && !INFRA.test(n)) || '';
      if (this.cache.size >= this.max) this.cache.delete(this.cache.keys().next().value);
      this.cache.set(host, { to, at: Date.now() });
      return to;
    })().finally(() => this.pending.delete(host));
    this.pending.set(host, p);
    return p;
  }
  clear() { this.cache.clear(); }
}

module.exports = { Uncloaker, parseCnames, query, INFRA };
