/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
// 1. Dangerous-site lists: public lists of known malware and phishing sites, downloaded and checked
//    on this PC. Vanta never sends the sites you visit anywhere.
// 2. Antivirus checks for downloads: Windows Defender scans each finished download when it's your
//    antivirus; with another antivirus, Vanta says which one protects you and notices removed files.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { getDomain } = require('tldts');

const SOURCES = [
  // URLhaus (abuse.ch) malware sites, with popular sites like GitHub removed so they're never blocked by mistake.
  { id: 'urlhaus', kind: 'malware', name: 'URLhaus (malware-filter)', urls: ['https://malware-filter.gitlab.io/malware-filter/urlhaus-filter-hosts.txt', 'https://curbengh.github.io/malware-filter/urlhaus-filter-hosts.txt'] },
  { id: 'phishing-army', kind: 'phishing', name: 'Phishing Army', urls: ['https://phishing.army/download/phishing_army_blocklist.txt'] },
];
const MAX_AGE = 12 * 3600 * 1000;
const HOST_RE = /^(?=.{3,253}$)[a-z0-9_]([a-z0-9_-]{0,62}[a-z0-9_])?(\.[a-z0-9_]([a-z0-9_-]{0,62}[a-z0-9_])?)+$/;

// Lines like "evil.example", "0.0.0.0 evil.example" or "127.0.0.1 evil.example # note".
function parseList(text) {
  const out = [];
  for (let line of String(text).split(/\r?\n/)) {
    const hash = line.indexOf('#');
    if (hash >= 0) line = line.slice(0, hash);
    const parts = line.trim().toLowerCase().split(/\s+/);
    const host = parts[parts.length - 1];
    if (!host || host === 'localhost' || !HOST_RE.test(host)) continue;
    out.push(host.replace(/\.$/, ''));
  }
  return out;
}

class ThreatLists {
  constructor(dir, fetcher) {
    this.dir = dir; this.fetch = fetcher;
    this.hosts = new Map(); // host → 'malware' | 'phishing'
    this.updatedAt = 0; this.updating = null; this.error = '';
  }
  file(id) { return path.join(this.dir, `${id}.txt`); }
  rebuild(lists) {
    const m = new Map();
    for (const { kind, hosts } of lists) for (const h of hosts) if (!m.has(h) || kind === 'malware') m.set(h, kind);
    this.hosts = m;
  }
  async load() {
    const lists = []; let oldest = Infinity;
    for (const s of SOURCES) {
      try {
        const st = await fs.promises.stat(this.file(s.id));
        lists.push({ kind: s.kind, hosts: parseList(await fs.promises.readFile(this.file(s.id), 'utf8')) });
        oldest = Math.min(oldest, st.mtimeMs);
      } catch { oldest = 0; }
    }
    this.rebuild(lists);
    this.updatedAt = Number.isFinite(oldest) ? oldest : 0;
    return this;
  }
  stale() { return !this.updatedAt || Date.now() - this.updatedAt > MAX_AGE; }
  update() {
    if (this.updating) return this.updating;
    this.updating = (async () => {
      await fs.promises.mkdir(this.dir, { recursive: true });
      const errors = [];
      for (const s of SOURCES) {
        try {
          let text = ''; let last = null;
          for (const url of s.urls) {
            try {
              const res = await this.fetch(url);
              if (!res.ok) throw new Error(`HTTP ${res.status}`);
              text = await res.text();
              if (parseList(text).length < 100) throw new Error('the list looks empty');
              last = null; break;
            } catch (e) { last = e; text = ''; }
          }
          if (last) throw last;
          const tmp = `${this.file(s.id)}.part`;
          await fs.promises.writeFile(tmp, text);
          await fs.promises.rename(tmp, this.file(s.id));
        } catch (e) { errors.push(`${s.name}: ${e.message}`); }
      }
      this.error = errors.join('; ');
      await this.load();
      return this;
    })().finally(() => { this.updating = null; });
    return this.updating;
  }
  // The site and every parent domain down to the registrable one (never a bare "co.uk" or "github.io").
  lookup(host) {
    if (!host || !this.hosts.size) return null;
    let h = String(host).toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
    const reg = getDomain(h, { allowPrivateDomains: true }) || h;
    for (;;) {
      const kind = this.hosts.get(h);
      if (kind) return kind;
      if (h === reg || !h.includes('.')) return null;
      h = h.slice(h.indexOf('.') + 1);
    }
  }
  get size() { return this.hosts.size; }
}

// ── antivirus ──
const run = (file, args, timeout) => new Promise((resolve) => {
  execFile(file, args, { windowsHide: true, timeout, maxBuffer: 1 << 20 }, (err, stdout, stderr) => {
    resolve({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, out: `${stdout || ''}\n${stderr || ''}` });
  });
});
// The antivirus products Windows Security knows about, and whether each is on.
async function antivirusProducts() {
  const ps = 'Get-CimInstance -Namespace root/SecurityCenter2 -ClassName AntiVirusProduct | ForEach-Object { "$($_.displayName)|$($_.productState)" }';
  const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], 20000);
  return r.out.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.includes('|')).map((l) => {
    const [name, state] = l.split('|');
    const n = Number(state) || 0;
    return { name: name.trim().slice(0, 60), on: ((n >> 12) & 0xf) === 1 };
  });
}
function findMpCmdRun() {
  const plat = 'C:\\ProgramData\\Microsoft\\Windows Defender\\Platform';
  try {
    const dirs = fs.readdirSync(plat).filter((d) => /^\d/.test(d)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const d of dirs) { const f = path.join(plat, d, 'MpCmdRun.exe'); if (fs.existsSync(f)) return f; }
  } catch { /* none */ }
  const f = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Windows Defender', 'MpCmdRun.exe');
  return fs.existsSync(f) ? f : '';
}
// MpCmdRun exits with 2 both for "threat found" and for some failures, so read what it says too.
function parseDefender(code, out) {
  const text = String(out || '');
  if (/\[Failed\]|hr = 0x|Product\/Feature disabled/i.test(text)) return { result: 'unavailable' };
  const threat = /Threat\s*:\s*(.+)/i.exec(text);
  if (threat || /found\s+[1-9]\d*\s+threat/i.test(text)) return { result: 'threat', name: threat ? threat[1].trim().slice(0, 80) : '' };
  if (code === 0 && /found no threats/i.test(text)) return { result: 'clean' };
  if (code === 0) return { result: 'clean' };
  return { result: 'unavailable' };
}
async function defenderScan(exe, file) {
  const r = await run(exe, ['-Scan', '-ScanType', '3', '-File', file, '-DisableRemediation'], 5 * 60000);
  return parseDefender(r.code, r.out);
}

module.exports = { SOURCES, parseList, ThreatLists, antivirusProducts, findMpCmdRun, parseDefender, defenderScan };
