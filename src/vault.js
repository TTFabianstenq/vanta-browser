/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
/*
 * Vanta password vault.
 * - Stored in its own file (passwords.vault), never inside vanta.json.
 * - Encrypted with Electron safeStorage (Windows DPAPI: only your Windows account can decrypt it).
 * - Passwords never go to web pages except when you pick an account to fill on that exact site.
 */
const fs = require('fs');
const crypto = require('crypto');
const { getDomain, getHostname } = require('tldts');

let safeStorage = null;
try { ({ safeStorage } = require('electron')); } catch { /* tests run without electron */ }

function originOf(url) {
  try {
    const u = new URL(String(url).trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.origin;
  } catch { return null; }
}
const hostOf = (origin) => { try { return new URL(origin).hostname; } catch { return ''; } };
const siteOf = (origin) => { const h = hostOf(origin); return getDomain(h) || h; };

// ── CSV (RFC 4180) ──
function parseCsv(text) {
  const rows = [];
  let row = [], field = '', q = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}
const csvCell = (v) => { const s = String(v == null ? '' : v); return /[",\r\n]/.test(s) || /^[=+\-@\t]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

const COLS = {
  url: ['url', 'login_uri', 'website', 'web site', 'origin', 'login url', 'uri'],
  username: ['username', 'login_username', 'user name', 'login', 'email', 'user'],
  password: ['password', 'login_password'],
  name: ['name', 'title'],
  note: ['note', 'notes', 'extra', 'comments'],
};
/** Recognises Chrome / Edge / Brave / Opera / Firefox / Bitwarden / 1Password / Safari CSV exports. */
function parsePasswordCsv(text) {
  const rows = parseCsv(text);
  if (!rows.length) return { entries: [], skipped: 0, error: 'The file is empty.' };
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const idx = {};
  for (const [k, names] of Object.entries(COLS)) idx[k] = head.findIndex((h) => names.includes(h));
  if (idx.url < 0 || idx.password < 0) return { entries: [], skipped: 0, error: 'This doesn’t look like a passwords export (no "url" and "password" columns).' };
  const entries = [];
  let skipped = 0;
  for (const r of rows.slice(1)) {
    const origin = originOf(r[idx.url]);
    const password = r[idx.password] || '';
    if (!origin || !password) { skipped++; continue; } // android:// apps, notes-only rows, blank passwords
    entries.push({
      origin,
      username: idx.username >= 0 ? (r[idx.username] || '') : '',
      password,
      note: idx.note >= 0 ? (r[idx.note] || '').slice(0, 2000) : '',
    });
  }
  return { entries, skipped, error: null };
}

// ── strength helpers (all local) ──
function isWeak(pw) {
  if (pw.length < 8) return true;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z0-9]/].filter((r) => r.test(pw)).length;
  if (pw.length < 12 && kinds < 3) return true;
  return /^(password|qwerty|letmein|welcome|admin|iloveyou|123456)/i.test(pw);
}
function generatePassword(len = 20) {
  const sets = ['abcdefghijkmnopqrstuvwxyz', 'ABCDEFGHJKLMNPQRSTUVWXYZ', '23456789', '-_.!@#$%*'];
  const all = sets.join('');
  const pick = (s) => s[crypto.randomInt(s.length)];
  const chars = sets.map(pick); // at least one of each kind
  while (chars.length < len) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
  return chars.join('');
}

const LOCKED = 'Your saved passwords can’t be opened right now. Try again in a moment.';

class Vault {
  constructor(file) {
    this.file = file;
    this.entries = [];
    this.never = [];
    this.loaded = false;
    this.error = null;
  }
  available() { return !!(safeStorage && safeStorage.isEncryptionAvailable()); }
  load() {
    if (this.loaded) return;
    this.loaded = true;
    let buf;
    try { buf = fs.readFileSync(this.file); } catch (e) {
      if (e.code === 'ENOENT') { this.error = null; return; } // no vault yet
      // There is one, but Windows won't let Vanta read it right now (an antivirus scan, say). Try again
      // later; until then nothing may be saved, or the empty list would replace your passwords.
      this.loaded = false; this.error = LOCKED; return;
    }
    // Windows' encryption not ready (yet): try again later instead of declaring the vault unreadable.
    if (!this.available()) { this.loaded = false; this.error = LOCKED; return; }
    this.error = null;
    try {
      const data = JSON.parse(safeStorage.decryptString(buf));
      this.entries = Array.isArray(data.entries) ? data.entries : [];
      this.never = Array.isArray(data.never) ? data.never : [];
      this.breachCheckedAt = Number(data.breachCheckedAt) || 0;
    } catch (e) {
      // Never overwrite a vault we can't read (e.g. copied from another PC/account).
      this.error = `Your saved passwords couldn't be decrypted (${e.message}).`;
      try { fs.renameSync(this.file, `${this.file}.unreadable-${Date.now()}`); } catch { /* ignore */ }
    }
  }
  save() {
    if (!this.loaded) throw new Error(this.error || LOCKED);
    if (!this.available()) throw new Error('Encryption is not available on this system');
    const enc = safeStorage.encryptString(JSON.stringify({ v: 1, entries: this.entries, never: this.never, breachCheckedAt: this.breachCheckedAt || 0 }));
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, enc);
    fs.renameSync(tmp, this.file);
  }
  get(id) { this.load(); return this.entries.find((e) => e.id === id) || null; }

  /** Accounts usable on this page. Exact-site matches first; same-domain ones (login.example.com ↔ example.com) after. */
  matchesFor(url) {
    this.load();
    const origin = originOf(url);
    if (!origin) return [];
    const secure = origin.startsWith('https:') || /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(origin);
    const site = siteOf(origin);
    const https = origin.startsWith('https:');
    // Exports from other browsers often hold old http:// addresses. Those may be offered on the
    // https:// version of the same site (more secure), never the other way round.
    const upgraded = (e) => (https && e.origin.startsWith('http:') ? e.origin.replace(/^http:/, 'https:').replace(/:80$/, '') : e.origin);
    return this.entries
      .filter((e) => e.origin === origin || upgraded(e) === origin || (secure && upgraded(e).startsWith('https:') && siteOf(e.origin) === site))
      .map((e) => ({ e, exact: e.origin === origin || upgraded(e) === origin }))
      .sort((a, b) => (b.exact - a.exact) || ((b.e.lastUsed || 0) - (a.e.lastUsed || 0)))
      .map(({ e, exact }) => ({ e, exact }));
  }

  upsert({ id, origin, username = '', password, note }) {
    this.load();
    origin = originOf(origin);
    if (!origin) throw new Error('Enter a website address starting with https://');
    if (!password) throw new Error('The password can’t be empty');
    const now = Date.now();
    let e = id ? this.get(id) : this.entries.find((x) => x.origin === origin && x.username === username);
    if (e) {
      Object.assign(e, { origin, username: String(username), password: String(password), updated: now });
      if (note !== undefined) e.note = String(note).slice(0, 2000);
    } else {
      e = { id: crypto.randomUUID(), origin, username: String(username), password: String(password), note: String(note || '').slice(0, 2000), created: now, updated: now, lastUsed: 0, timesUsed: 0 };
      this.entries.push(e);
    }
    this.save();
    return e;
  }
  remove(id) { this.load(); this.entries = this.entries.filter((e) => e.id !== id); this.save(); }
  removeAll() { this.load(); this.entries = []; this.save(); }
  markUsed(id) { const e = this.get(id); if (e) { e.lastUsed = Date.now(); e.timesUsed = (e.timesUsed || 0) + 1; this.save(); } }
  isNever(origin) { this.load(); return this.never.includes(originOf(origin)); }
  addNever(origin) { this.load(); const o = originOf(origin); if (o && !this.never.includes(o)) { this.never.push(o); this.save(); } }
  removeNever(origin) { this.load(); this.never = this.never.filter((o) => o !== origin); this.save(); }

  /** Import parsed rows. Existing logins are kept; conflicts (same site+user, different password) are reported. */
  importEntries(rows) {
    this.load();
    let added = 0, same = 0, conflicts = 0;
    const now = Date.now();
    for (const r of rows) {
      const cur = this.entries.find((x) => x.origin === r.origin && x.username === r.username);
      if (cur) { if (cur.password === r.password) same++; else conflicts++; continue; }
      this.entries.push({ id: crypto.randomUUID(), origin: r.origin, username: r.username, password: r.password, note: r.note || '', created: now, updated: now, lastUsed: 0, timesUsed: 0 });
      added++;
    }
    if (added) this.save();
    return { added, same, conflicts };
  }
  /** Chrome's CSV format, which every major browser and password manager can import. */
  toCsv() {
    this.load();
    const lines = ['name,url,username,password,note'];
    for (const e of this.entries) lines.push([hostOf(e.origin), e.origin + '/', e.username, e.password, e.note].map(csvCell).join(','));
    return lines.join('\r\n') + '\r\n';
  }
  /** List for the Passwords page — passwords themselves are NOT included. */
  summary() {
    this.load();
    const counts = new Map();
    for (const e of this.entries) counts.set(e.password, (counts.get(e.password) || 0) + 1);
    return this.entries
      .map((e) => ({ id: e.id, origin: e.origin, host: hostOf(e.origin), site: siteOf(e.origin), username: e.username, note: e.note, updated: e.updated, lastUsed: e.lastUsed,
        weak: isWeak(e.password), reused: counts.get(e.password) > 1, length: e.password.length, breached: this.breachCount(e) }))
      .sort((a, b) => a.site.localeCompare(b.site) || a.username.localeCompare(b.username));
  }

  // ── data breach check (Have I Been Pwned, k-anonymity) ──
  // Only the first 5 characters of each password's SHA-1 hash are sent; the full hash and the password
  // never leave this PC. Results are kept here, in the encrypted vault, and ignored once a password changes.
  /** Unique password hashes to look up: { sha1 (uppercase hex), ids }. */
  breachTargets() {
    this.load();
    const by = new Map();
    for (const e of this.entries) {
      const h = sha1(e.password);
      if (!by.has(h)) by.set(h, []);
      by.get(h).push(e.id);
    }
    return [...by].map(([hash, ids]) => ({ hash, ids }));
  }
  /** Store results: Map of sha1 → times seen in breaches (0 = not found). */
  setBreachResults(results, at = Date.now()) {
    this.load();
    for (const e of this.entries) {
      const h = sha1(e.password);
      if (results.has(h)) e.pwned = { h: h.slice(0, 12), n: results.get(h) };
    }
    this.breachCheckedAt = at;
    this.save();
  }
  breachCount(e) { return e.pwned && e.pwned.h === sha1(e.password).slice(0, 12) ? e.pwned.n : 0; }
  breachUnchecked() { this.load(); return this.entries.filter((e) => !e.pwned || e.pwned.h !== sha1(e.password).slice(0, 12)).length; }
}
const sha1 = (s) => crypto.createHash('sha1').update(String(s), 'utf8').digest('hex').toUpperCase();

module.exports = { Vault, parsePasswordCsv, parseCsv, generatePassword, isWeak, originOf, siteOf, hostOf, getHostname, sha1 };
