/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
/*
 * Reads bookmarks and history from other browsers installed on this PC.
 * Only ever runs when the user asks for an import. Nothing leaves the machine.
 *
 * Chromium browsers (Chrome, Edge, Brave, Opera, Vivaldi…): "Bookmarks" JSON + "History" SQLite.
 * Firefox: places.sqlite (bookmarks and history in one database).
 * Any browser: an exported bookmarks .html file (Netscape format).
 *
 * The other browser's files are never modified: databases are copied to a temp file and opened read-only.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const LOCAL = process.env.LOCALAPPDATA || '';
const ROAMING = process.env.APPDATA || '';

const CHROMIUM = [
  { browser: 'Google Chrome', root: [LOCAL, 'Google', 'Chrome', 'User Data'] },
  { browser: 'Microsoft Edge', root: [LOCAL, 'Microsoft', 'Edge', 'User Data'] },
  { browser: 'Brave', root: [LOCAL, 'BraveSoftware', 'Brave-Browser', 'User Data'] },
  { browser: 'Vivaldi', root: [LOCAL, 'Vivaldi', 'User Data'] },
  { browser: 'Chromium', root: [LOCAL, 'Chromium', 'User Data'] },
  { browser: 'Opera', root: [ROAMING, 'Opera Software', 'Opera Stable'], single: true },
  { browser: 'Opera GX', root: [ROAMING, 'Opera Software', 'Opera GX Stable'], single: true },
];

const exists = (p) => { try { fs.accessSync(p); return true; } catch { return false; } };
const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^﻿/, '')); } catch { return null; } };
const cleanTitle = (t, url) => String(t == null || t === '' ? url : t).replace(/[\u0000-\u001f]/g, ' ').slice(0, 300);
const isWebUrl = (u) => typeof u === 'string' && u.length < 4096 && /^https?:\/\//i.test(u);
const isBookmarkUrl = (u) => typeof u === 'string' && u.length < 4096 && /^(https?|file):/i.test(u);

/** Every browser profile found on this PC that has something to import. */
function detectSources() {
  const out = [];
  for (const c of CHROMIUM) {
    if (!c.root[0]) continue;
    const root = path.join(...c.root);
    if (!exists(root)) continue;
    const dirs = c.single ? [''] : fs.readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && (d.name === 'Default' || /^Profile \d+$/.test(d.name))).map((d) => d.name);
    const names = ((readJson(path.join(root, 'Local State')) || {}).profile || {}).info_cache || {};
    for (const d of dirs) {
      const dir = path.join(root, d);
      const has = { bookmarks: exists(path.join(dir, 'Bookmarks')), history: exists(path.join(dir, 'History')) };
      if (!has.bookmarks && !has.history) continue;
      const info = names[d] || {};
      const profile = c.single ? '' : (info.gaia_name && info.name && info.gaia_name !== info.name ? `${info.name} (${info.gaia_name})` : info.name || info.gaia_name || d);
      out.push({ id: `chromium|${dir}`, browser: c.browser, profile, kind: 'chromium', dir, has });
    }
  }
  // Firefox: profiles.ini lists the profiles.
  const ffRoot = path.join(ROAMING, 'Mozilla', 'Firefox');
  const ini = exists(path.join(ffRoot, 'profiles.ini')) ? fs.readFileSync(path.join(ffRoot, 'profiles.ini'), 'utf8') : '';
  for (const block of ini.split(/\r?\n(?=\[)/)) {
    if (!/^\[Profile/i.test(block)) continue;
    const get = (k) => { const m = block.match(new RegExp(`^${k}=(.*)$`, 'mi')); return m ? m[1].trim() : ''; };
    const rel = get('IsRelative') !== '0';
    const dir = rel ? path.join(ffRoot, ...get('Path').split('/')) : get('Path');
    if (!dir || !exists(path.join(dir, 'places.sqlite'))) continue;
    out.push({ id: `firefox|${dir}`, browser: 'Firefox', profile: get('Name') || path.basename(dir), kind: 'firefox', dir, has: { bookmarks: true, history: true } });
  }
  return out;
}

/** Copy a (possibly in-use) SQLite database and open the copy read-only. */
function openCopy(file) {
  const { DatabaseSync } = require('node:sqlite');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vanta-import-'));
  const target = path.join(tmp, path.basename(file));
  try {
    fs.copyFileSync(file, target);
    for (const ext of ['-wal', '-journal']) if (exists(file + ext)) { try { fs.copyFileSync(file + ext, target + ext); } catch { /* optional */ } }
  } catch (e) {
    fs.rmSync(tmp, { recursive: true, force: true });
    const err = new Error('in-use');
    err.code = e.code;
    throw err;
  }
  const db = new DatabaseSync(target, { readOnly: true });
  return { db, done: () => { try { db.close(); } catch { /* ignore */ } fs.rmSync(tmp, { recursive: true, force: true }); } };
}

// ── Chromium ──
function chromiumBookmarks(dir) {
  const json = readJson(path.join(dir, 'Bookmarks'));
  if (!json || !json.roots) return null;
  let skipped = 0;
  const conv = (nodes = []) => nodes.map((n) => {
    if (n.type === 'folder') return { folder: true, title: cleanTitle(n.name || 'Folder'), children: conv(n.children) };
    if (n.type === 'url' && isBookmarkUrl(n.url)) return { url: n.url, title: cleanTitle(n.name, n.url) };
    skipped++;
    return null;
  }).filter(Boolean);
  const r = json.roots;
  return { bar: conv(r.bookmark_bar && r.bookmark_bar.children), other: conv([...((r.other && r.other.children) || []), ...((r.synced && r.synced.children) || [])]), skipped };
}
function chromiumHistory(dir, limit) {
  const { db, done } = openCopy(path.join(dir, 'History'));
  try {
    // Chromium stores time as microseconds since 1601-01-01.
    return db.prepare(`SELECT url, title, visit_count AS visits, CAST(last_visit_time / 1000 - 11644473600000 AS REAL) AS t FROM urls
      WHERE hidden = 0 AND visit_count > 0 ORDER BY last_visit_time DESC LIMIT ?`).all(limit)
      .filter((r) => isWebUrl(r.url))
      .map((r) => ({ url: r.url, title: cleanTitle(r.title, r.url), visits: Number(r.visits) || 1, lastVisit: Math.max(0, Math.round(Number(r.t))) }));
  } finally { done(); }
}

// ── Firefox ──
function firefoxData(dir, { bookmarks, history, limit }) {
  const { db, done } = openCopy(path.join(dir, 'places.sqlite'));
  try {
    const result = {};
    if (bookmarks) {
      const rows = db.prepare(`SELECT b.id, b.type, b.parent, b.title, b.position, b.guid, p.url FROM moz_bookmarks b
        LEFT JOIN moz_places p ON p.id = b.fk ORDER BY b.parent, b.position`).all();
      const kids = new Map();
      for (const r of rows) { if (!kids.has(r.parent)) kids.set(r.parent, []); kids.get(r.parent).push(r); }
      let skipped = 0;
      const build = (id) => (kids.get(id) || []).map((r) => {
        if (r.type === 2) return { folder: true, title: cleanTitle(r.title || 'Folder'), children: build(r.id) };
        if (r.type === 1 && isBookmarkUrl(r.url) && !/^place:/.test(r.url)) return { url: r.url, title: cleanTitle(r.title, r.url) };
        if (r.type === 1) skipped++;
        return null;
      }).filter(Boolean);
      const byGuid = (g) => { const r = rows.find((x) => x.guid === g); return r ? build(r.id) : []; };
      result.bookmarks = { bar: byGuid('toolbar_____'), other: [...byGuid('menu________'), ...byGuid('unfiled_____'), ...byGuid('mobile______')], skipped };
    }
    if (history) {
      // Firefox stores time as microseconds since 1970.
      result.history = db.prepare(`SELECT url, title, visit_count AS visits, CAST(last_visit_date / 1000 AS REAL) AS t FROM moz_places
        WHERE hidden = 0 AND visit_count > 0 AND last_visit_date IS NOT NULL ORDER BY last_visit_date DESC LIMIT ?`).all(limit)
        .filter((r) => isWebUrl(r.url))
        .map((r) => ({ url: r.url, title: cleanTitle(r.title, r.url), visits: Number(r.visits) || 1, lastVisit: Math.max(0, Math.round(Number(r.t))) }));
    }
    return result;
  } finally { done(); }
}

// ── Bookmarks HTML file (exported from any browser) ──
const decodeEntities = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|#39|apos);/gi, (m, e) => {
  const k = e.toLowerCase();
  if (k[0] === '#') { const n = k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10); return Number.isFinite(n) && n < 0x110000 ? String.fromCodePoint(n) : ''; }
  return { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'" }[k];
});
const stripTags = (s) => decodeEntities(s.replace(/<[^>]*>/g, '')).trim();
function parseBookmarksHtml(text) {
  const root = { children: [] };
  const stack = [root];
  let pendingFolder = null, bar = null, skipped = 0;
  const re = /<DT>\s*<H3([^>]*)>([\s\S]*?)<\/H3>|<DT>\s*<A\s([^>]*)>([\s\S]*?)<\/A>|<DL[^>]*>|<\/DL>/gi;
  let m;
  while ((m = re.exec(text))) {
    const top = stack[stack.length - 1];
    if (m[2] !== undefined) {
      pendingFolder = { folder: true, title: cleanTitle(stripTags(m[2]) || 'Folder'), children: [] };
      if (/PERSONAL_TOOLBAR_FOLDER\s*=\s*"true"/i.test(m[1]) && !bar) bar = pendingFolder;
      top.children.push(pendingFolder);
    } else if (m[3] !== undefined) {
      const href = (m[3].match(/HREF\s*=\s*"([^"]*)"/i) || [])[1];
      const url = href && decodeEntities(href);
      pendingFolder = null;
      if (isBookmarkUrl(url)) top.children.push({ url, title: cleanTitle(stripTags(m[4]), url) }); else skipped++;
    } else if (/^<DL/i.test(m[0])) {
      // A <DL> right after a folder heading holds that folder's contents; any other <DL> keeps the current level.
      stack.push(pendingFolder || top);
      pendingFolder = null;
    } else if (stack.length > 1) stack.pop();
  }
  if (bar) {
    const rest = root.children.filter((n) => n !== bar);
    return { bar: bar.children, other: rest, skipped };
  }
  return { bar: [], other: root.children, skipped };
}

const countUrls = (nodes = []) => nodes.reduce((n, x) => n + (x.folder ? countUrls(x.children) : 1), 0);

/** What a source holds, without importing anything. */
function preview(source) {
  const out = { bookmarks: null, history: null, error: null };
  try {
    if (source.kind === 'chromium') {
      const b = source.has.bookmarks ? chromiumBookmarks(source.dir) : null; out.bookmarks = b ? countUrls(b.bar) + countUrls(b.other) : 0;
      if (source.has.history) {
        try {
          const { db, done } = openCopy(path.join(source.dir, 'History'));
          try { out.history = Number(db.prepare('SELECT COUNT(*) AS n FROM urls WHERE hidden = 0 AND visit_count > 0').get().n); } finally { done(); }
        } catch (e) { out.history = null; out.error = e.message === 'in-use' ? 'in-use' : e.message; }
      }
    } else if (source.kind === 'firefox') {
      const { db, done } = openCopy(path.join(source.dir, 'places.sqlite'));
      try {
        out.bookmarks = Number(db.prepare("SELECT COUNT(*) AS n FROM moz_bookmarks b JOIN moz_places p ON p.id = b.fk WHERE b.type = 1 AND p.url NOT LIKE 'place:%'").get().n);
        out.history = Number(db.prepare('SELECT COUNT(*) AS n FROM moz_places WHERE hidden = 0 AND visit_count > 0').get().n);
      } finally { done(); }
    }
  } catch (e) { out.error = e.message === 'in-use' ? 'in-use' : e.message; }
  return out;
}

/** Read the chosen data. Returns { bookmarks: {bar, other, skipped} | null, history: [] | null, errors: [] }. */
function read(source, { bookmarks = true, history = true, limit = 5000 } = {}) {
  const out = { bookmarks: null, history: null, errors: [] };
  if (source.kind === 'chromium') {
    if (bookmarks && source.has.bookmarks) out.bookmarks = chromiumBookmarks(source.dir);
    if (history && source.has.history) {
      try { out.history = chromiumHistory(source.dir, limit); } catch (e) { out.errors.push(e.message === 'in-use' ? 'history-in-use' : e.message); }
    }
  } else if (source.kind === 'firefox') {
    try { Object.assign(out, firefoxData(source.dir, { bookmarks, history, limit })); } catch (e) { out.errors.push(e.message === 'in-use' ? 'firefox-in-use' : e.message); }
  }
  return out;
}

module.exports = { detectSources, preview, read, parseBookmarksHtml, countUrls };
