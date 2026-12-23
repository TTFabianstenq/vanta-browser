/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
// Vanta's ad blocker lists: which ones there are, where they come from, keeping them fresh, and turning them
// into the two engines Vanta blocks with (one for requests and page elements, one for pop-up windows).
// The matching itself is done by Ghostery's engine. Used by main.js and by scripts/build-engine.js.
const fs = require('fs');
const path = require('path');

const U = ['https://ublockorigin.github.io/uAssets/', 'https://cdn.jsdelivr.net/gh/uBlockOrigin/uAssetsCDN@main/'];
const ubo = (p) => U.map((base) => base + p);
const adguard = (n) => [`https://filters.adtidy.org/extension/ublock/filters/${n}.txt`];
const HOUR = 3600e3;
// group: ads | trackers | annoy | region. need: without it the blocker isn't worth using.
// every: how old a saved copy may get. langs: turned on by itself for people whose Windows uses that language.
const LISTS = [
  { id: 'ubo', name: 'uBlock filters', group: 'ads', urls: ubo('filters/filters.min.txt'), every: 12 * HOUR, need: true },
  { id: 'quick', name: 'uBlock quick fixes', group: 'ads', urls: ubo('filters/quick-fixes.min.txt'), every: 6 * HOUR },
  { id: 'unbreak', name: 'uBlock unbreak', group: 'ads', urls: ubo('filters/unbreak.min.txt'), every: 12 * HOUR },
  { id: 'easylist', name: 'EasyList', group: 'ads', urls: [...ubo('thirdparties/easylist.txt'), 'https://easylist.to/easylist/easylist.txt'], every: 24 * HOUR, need: true },
  { id: 'lowe', name: 'Peter Lowe’s ad servers', group: 'ads', urls: ['https://pgl.yoyo.org/adservers/serverlist.php?hostformat=adblockplus&showintro=1&mimetype=plaintext'], every: 72 * HOUR },
  { id: 'badware', name: 'uBlock badware risks', group: 'ads', urls: ubo('filters/badware.min.txt'), every: 24 * HOUR },
  { id: 'easyprivacy', name: 'EasyPrivacy', group: 'trackers', urls: [...ubo('thirdparties/easyprivacy.txt'), 'https://easylist.to/easylist/easyprivacy.txt'], every: 24 * HOUR },
  { id: 'uprivacy', name: 'uBlock privacy', group: 'trackers', urls: ubo('filters/privacy.min.txt'), every: 24 * HOUR },
  { id: 'agurl', name: 'AdGuard link cleaning', group: 'trackers', urls: adguard(17), every: 72 * HOUR },
  { id: 'cookies', name: 'Cookie banners (EasyList)', group: 'annoy', urls: ubo('thirdparties/easylist-cookies.txt'), every: 48 * HOUR },
  { id: 'ucookies', name: 'Cookie banners (uBlock)', group: 'annoy', urls: ubo('filters/annoyances-cookies.txt'), every: 48 * HOUR },
  { id: 'news', name: 'Newsletter pop-ups', group: 'annoy', urls: ubo('thirdparties/easylist-newsletters.txt'), every: 72 * HOUR },
  { id: 'notif', name: '“Allow notifications” nags', group: 'annoy', urls: ubo('thirdparties/easylist-notifications.txt'), every: 72 * HOUR },
  { id: 'chat', name: 'Chat bubbles', group: 'annoy', urls: ubo('thirdparties/easylist-chat.txt'), every: 72 * HOUR },
  { id: 'annoy', name: 'Other annoyances (EasyList)', group: 'annoy', urls: ubo('thirdparties/easylist-annoyances.txt'), every: 72 * HOUR },
  { id: 'uannoy', name: 'Other annoyances (uBlock)', group: 'annoy', urls: ubo('filters/annoyances-others.txt'), every: 48 * HOUR },
  ...[
    ['ar', 'Arabic', 'https://easylist-downloads.adblockplus.org/Liste_AR.txt', ['ar']],
    ['bg', 'Bulgarian', 'https://stanev.org/abp/adblock_bg.txt', ['bg']],
    ['zh', 'Chinese', adguard(224)[0], ['zh']],
    ['cs', 'Czech and Slovak', 'https://raw.githubusercontent.com/tomasko126/easylistczechandslovak/master/filters.txt', ['cs', 'sk']],
    ['nl', 'Dutch', 'https://easylist-downloads.adblockplus.org/easylistdutch.txt', ['nl']],
    ['fr', 'French', 'https://raw.githubusercontent.com/easylist/listefr/master/liste_fr.txt', ['fr']],
    ['de', 'German', 'https://easylist.to/easylistgermany/easylistgermany.txt', ['de']],
    ['el', 'Greek', 'https://www.void.gr/kargig/void-gr-filters.txt', ['el']],
    ['he', 'Hebrew', 'https://raw.githubusercontent.com/easylist/EasyListHebrew/master/EasyListHebrew.txt', ['he']],
    ['hu', 'Hungarian', 'https://cdn.jsdelivr.net/gh/hufilter/hufilter@gh-pages/hufilter-ublock.txt', ['hu']],
    ['in', 'Indian languages', 'https://easylist-downloads.adblockplus.org/indianlist.txt', ['hi', 'bn', 'ta', 'te', 'mr', 'gu', 'kn', 'ml', 'pa']],
    ['it', 'Italian', 'https://easylist-downloads.adblockplus.org/easylistitaly.txt', ['it']],
    ['ja', 'Japanese', adguard(7)[0], ['ja']],
    ['no', 'Nordic languages', 'https://raw.githubusercontent.com/DandelionSprout/adfilt/master/NorwegianList.txt', ['nb', 'nn', 'no', 'da', 'is', 'sv', 'fi']],
    ['pl', 'Polish', 'https://raw.githubusercontent.com/MajkiIT/polish-ads-filter/master/polish-adblock-filters/adblock.txt', ['pl']],
    ['es', 'Spanish and Portuguese', adguard(9)[0], ['es', 'pt']],
    ['ru', 'Russian and Ukrainian', adguard(1)[0], ['ru', 'uk', 'be']],
    ['tr', 'Turkish', adguard(13)[0], ['tr']],
    ['vi', 'Vietnamese', 'https://raw.githubusercontent.com/abpvn/abpvn/master/filter/abpvn_ublock.txt', ['vi']],
  ].map(([id, name, url, langs]) => ({ id: `r-${id}`, name, group: 'region', urls: [url], every: 72 * HOUR, langs })),
];
// The small scripts and stand-in files the rules refer to (YouTube's fixes need them).
const RESOURCES = { id: 'resources', name: 'uBlock scripts', every: 24 * HOUR, need: true, json: true, urls: [
  'https://raw.githubusercontent.com/ghostery/adblocker/master/packages/adblocker/assets/ublock-origin/resources.json',
  'https://cdn.jsdelivr.net/gh/ghostery/adblocker@master/packages/adblocker/assets/ublock-origin/resources.json'] };

/** The lists that are on. choice: {id: true|false} set by hand; langs: ['de', …] from Windows. */
function chosen({ annoyances = true, choice = {}, langs = [], custom = [] } = {}) {
  const on = (l) => {
    if (typeof choice[l.id] === 'boolean') return choice[l.id];
    if (l.group === 'annoy') return !!annoyances;
    if (l.group === 'region') return l.langs.some((x) => langs.includes(x));
    return true;
  };
  return [...LISTS.filter((l) => (l.group === 'annoy' ? annoyances && on(l) : on(l))),
    ...custom.map((c) => ({ id: c.id, name: c.name, group: 'custom', urls: [c.url], every: 24 * HOUR }))];
}

const isList = (text, json) => {
  if (typeof text !== 'string' || text.trim().length < 20 || /^\s*<(!doctype|html|\?xml)/i.test(text)) return false;
  if (json) { try { return !!JSON.parse(text); } catch { return false; } }
  return !text.includes('\0');
};

/** Saved copies of every list, so one site being down never costs you the others. */
class ListStore {
  constructor(dir, fetchImpl) { this.dir = dir; this.fetch = fetchImpl; this.metaFile = path.join(dir, 'lists.json'); this.meta = {}; try { this.meta = JSON.parse(fs.readFileSync(this.metaFile, 'utf8')) || {}; } catch { /* first time */ } }
  file(l) { return path.join(this.dir, `${l.id.replace(/[^\w-]/g, '')}.txt`); }
  read(l) { try { const t = fs.readFileSync(this.file(l), 'utf8'); return isList(t, l.json) ? t : null; } catch { return null; } }
  async get(l, force) {
    const old = this.read(l); const m = this.meta[l.id] || {};
    const same = m.from && l.urls.includes(m.from);
    if (old && same && !force && Date.now() - (m.at || 0) < l.every && Date.now() >= (m.at || 0)) return { text: old, changed: false };
    let why = '';
    for (const url of l.urls) {
      try {
        const headers = old && m.from === url && m.etag ? { 'If-None-Match': m.etag } : {};
        const got = await Promise.race([
          (async () => { const res = await this.fetch(url, { cache: 'no-store', headers }); return { res, text: res.status === 304 ? '' : await res.text() }; })(),
          new Promise((_, no) => { const t = setTimeout(() => no(new Error('timed out')), 30000); if (t.unref) t.unref(); }),
        ]);
        if (got.res.status === 304 && old) { this.meta[l.id] = { ...m, at: Date.now() }; return { text: old, changed: false }; }
        if (!got.res.ok) throw new Error(`HTTP ${got.res.status}`);
        if (!isList(got.text, l.json)) throw new Error('not a filter list');
        // A list that suddenly lost most of its rules is a broken download, not an update.
        if (old && same && got.text.length < old.length * 0.4 && l.group !== 'custom') throw new Error('incomplete');
        const file = this.file(l); const tmp = `${file}.${process.pid}.tmp`;
        fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(tmp, got.text); fs.renameSync(tmp, file);
        this.meta[l.id] = { at: Date.now(), from: url, etag: got.res.headers.get('etag') || '' };
        return { text: got.text, changed: got.text !== old };
      } catch (e) { why = e.message; }
    }
    if (old && same) return { text: old, changed: false, error: `${l.name}: ${why}` };
    return { text: null, changed: false, error: `${l.name}: ${why}` };
  }
  /** Gets everything that's needed. Throws only when a list Vanta can't do without is missing. */
  async collect(lists, force) {
    const all = [RESOURCES, ...lists];
    const got = await Promise.all(all.map((l) => this.get(l, force)));
    try { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(this.metaFile, JSON.stringify(this.meta)); } catch { /* only costs a download next time */ }
    const errors = got.filter((g) => g.error).map((g) => g.error);
    const missing = all.findIndex((l, i) => l.need && got[i].text === null);
    if (missing >= 0) throw new Error(got[missing].error);
    return { resources: got[0].text, texts: got.slice(1).map((g) => g.text).filter((t) => t !== null), changed: got.some((g) => g.changed), errors };
  }
}

// ── pop-ups ──
// The engine has no idea of pop-up windows and throws those rules away. They get an engine of their own here,
// with "popup" taken out of the rule: anything that matches in there is a window that shouldn't open.
const TYPES = /^~?(popup|popunder|script|image|css|stylesheet|xhr|xmlhttprequest|frame|subdocument|sub_frame|font|media|object|other|ping|beacon|websocket|doc|document|all|inline-script|inline-font)$/;
function popupRules(text) {
  const out = [];
  for (const line of text.split('\n')) {
    if (!/\$[^$]*\b(popup|popunder|all)\b/.test(line) || line[0] === '!' || /#[@?$]*#/.test(line)) continue;
    const at = line.lastIndexOf('$'); const options = line.slice(at + 1).trim().split(',');
    if (!options.some((o) => o === 'popup' || o === 'popunder' || o === 'all')) continue;
    const rest = options.filter((o) => !TYPES.test(o));
    const pattern = line.slice(0, at);
    if (!pattern.replace(/^@@/, '').replace(/[|*^]/g, '') && !rest.some((o) => /^(domain|from)=/.test(o))) continue; // would match every address
    out.push(rest.length ? `${pattern}$${rest.join(',')}` : pattern);
  }
  return out.join('\n');
}

// Rules with options the engine doesn't know. It takes some of them for one long pattern that fits nearly every
// address (YouTube's videos too), so they have to go before it sees them.
const UNKNOWN = /[$,](?:header|responseheader|requestheader|ipaddress|method|permissions|urlskip|uritransform|urltransform|reason|top|strict1p|strict3p|cookie|jsonprune|xmlprune|hls|network|app|extension|stealth|referrerpolicy|removeheader)(?:=|,|$)/;
// Scripts that press "Accept" on YouTube's cookie box; Vanta presses "Reject" there itself, and both at once made
// the page load twice.
const ACCEPTS = /youtube.*#\+js\(trusted-click-element.*consent-bump/;
const usable = (text) => text.split('\n').filter((l) => !ACCEPTS.test(l) && !(l && l[0] !== '!' && l[0] !== '[' && l.includes('$') && !/#[@?$%]*#|#@?\$\??#/.test(l) && UNKNOWN.test(l.trim())))
  // The engine decodes %-codes in a script's settings, so a plain % has to be written as one or the script crashes.
  .map((l) => { const k = l.indexOf('#+js('); return k < 0 || !l.includes('%', k) ? l : l.slice(0, k) + l.slice(k).replace(/%/g, '%25'); }).join('\n');
// Everyday addresses that must never be blocked. A new set of lists that touches one of them is refused.
const EVERYDAY = [
  ['https://rr2---sn-cn3tc-q0cl.googlevideo.com/videoplayback?expire=1897976288&ei=x&sabr=1&rn=1', 'xhr', 'https://www.youtube.com/watch?v=x'],
  ['https://rr2---sn-cn3tc-q0cl.googlevideo.com/videoplayback?expire=1897976288&ei=x', 'media', 'https://www.youtube.com/watch?v=x'],
  ['https://www.youtube.com/youtubei/v1/player?prettyPrint=false', 'xhr', 'https://www.youtube.com/watch?v=x'],
  ['https://www.youtube.com/youtubei/v1/next?prettyPrint=false', 'xhr', 'https://www.youtube.com/watch?v=x'],
  ['https://www.youtube.com/s/desktop/10f48ce7/jsbin/network.vflset/network.js', 'script', 'https://www.youtube.com/watch?v=x'],
  ['https://www.youtube.com/s/player/ab12cd34/player_ias.vflset/en_US/base.js', 'script', 'https://www.youtube.com/watch?v=x'],
  ['https://www.youtube.com/embed/x', 'sub_frame', 'https://example.com/'],
  ['https://i.ytimg.com/vi/x/hqdefault.jpg', 'image', 'https://www.youtube.com/'],
  ['https://code.jquery.com/jquery-3.7.1.min.js', 'script', 'https://example.com/'],
  ['https://cdnjs.cloudflare.com/ajax/libs/react/18.2.0/umd/react.production.min.js', 'script', 'https://example.com/'],
  ['https://cdn.jsdelivr.net/npm/bootstrap@5.3.0/dist/js/bootstrap.bundle.min.js', 'script', 'https://example.com/'],
  ['https://fonts.googleapis.com/css2?family=Inter', 'stylesheet', 'https://example.com/'],
  ['https://fonts.gstatic.com/s/inter/v13/a.woff2', 'font', 'https://example.com/'],
  ['https://js.stripe.com/v3/', 'script', 'https://example.com/checkout'],
  ['https://accounts.google.com/gsi/client', 'script', 'https://example.com/'],
  ['https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/en_US/appleid.auth.js', 'script', 'https://example.com/'],
  ['https://player.vimeo.com/video/1', 'sub_frame', 'https://example.com/'],
  ['https://github.githubassets.com/assets/environment-abcdef123456.js', 'script', 'https://github.com/'],
  ['https://static.twitchcdn.net/assets/core-0123456789abcdef.js', 'script', 'https://www.twitch.tv/'],
  ['https://discord.com/assets/web.0123456789abcdef.js', 'script', 'https://discord.com/app'],
  ['https://www.redditstatic.com/shreddit/en-US/app.js', 'script', 'https://www.reddit.com/'],
  ['https://m.media-amazon.com/images/I/a.jpg', 'image', 'https://www.amazon.com/'],
  ['https://upload.wikimedia.org/wikipedia/commons/a.png', 'image', 'https://en.wikipedia.org/'],
  ['https://example.com/app.js', 'script', 'https://example.com/'],
];
function overblocks(engine) {
  const { Request } = require('@ghostery/adblocker');
  const bad = EVERYDAY.find(([url, type, sourceUrl]) => engine.match(Request.fromRawDetails({ url, type, sourceUrl })).match);
  return bad ? new URL(bad[0]).hostname : '';
}

/** Lists in, engines out (as bytes). Takes about half a second, so main.js runs it in a worker. */
function build({ texts, resources, mine = '' }) {
  const { FiltersEngine } = require('@ghostery/adblocker');
  const all = usable([...texts, mine].join('\n'));
  const engine = FiltersEngine.parse(all, { loadExtendedSelectors: true, loadPreprocessors: true });
  engine.updateResources(resources, String(resources.length));
  const popups = FiltersEngine.parse(popupRules(all), { loadCosmeticFilters: false });
  const f = engine.getFilters();
  // Your own rules may block whatever you like, YouTube included; the lists may not.
  const own = !!mine.trim() && !!overblocks(engine) && !overblocks(FiltersEngine.parse(usable(texts.join('\n')), { loadCosmeticFilters: false }));
  return { own, engine: engine.serialize(), popups: popups.serialize(), rules: f.networkFilters.length + f.cosmeticFilters.length };
}

// ── "Are you human?" checks ──
// Blocking these (some lists do) or taking their cookies away doesn't protect you: the site just decides
// you're a robot, and there's no button left to prove otherwise.
const CHECK_HOST = /(^|\.)(challenges\.cloudflare\.com|hcaptcha\.com|recaptcha\.net|captcha-delivery\.com|js\.datadome\.co|api-js\.datadome\.co|arkoselabs\.com|funcaptcha\.com|geetest\.com|geevisit\.com|px-cloud\.net|px-cdn\.net|px-client\.net|perimeterx\.net|friendlycaptcha\.com|frcapi\.com|awswaf\.com|mtcaptcha\.com)$/i;
function humanCheck(url) {
  try {
    const u = new URL(url);
    if (CHECK_HOST.test(u.hostname)) return 'check';
    if (/^\/cdn-cgi\/challenge-platform\//.test(u.pathname)) return 'check';
    if (/^www\.(google|gstatic)\.(com|cn)$/i.test(u.hostname) && /^\/recaptcha\//.test(u.pathname)) return 'google';
  } catch { /* not an address */ }
  return '';
}

module.exports = { overblocks, usable, LISTS, RESOURCES, ListStore, chosen, build, popupRules, humanCheck };

// Started as a worker by main.js.
const wt = require('worker_threads');
if (!wt.isMainThread && wt.workerData && wt.workerData.shieldsBuild) {
  try { wt.parentPort.postMessage({ ok: true, ...build(wt.workerData.shieldsBuild) }); } catch (e) { wt.parentPort.postMessage({ ok: false, error: e.message }); }
}
