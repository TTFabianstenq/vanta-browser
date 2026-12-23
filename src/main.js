/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
/*
 * Vanta — a fast, private browser.
 * Main process: windows, tabs, the privacy pipeline (shields) and persistence.
 */
const {
  app, BrowserWindow, WebContentsView, session, ipcMain, Menu, clipboard,
  shell, dialog, net, protocol, webContents, safeStorage, nativeImage,
  screen, Notification,
} = require('electron');
const { nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { getDomain, getHostname } = require('tldts');
const { LISTS, ListStore, chosen: chosenLists, build: buildShields, humanCheck, overblocks } = require('./shields');
const { pickerCode } = require('./picker');
const { FONTS: BOOST_FONTS, NONE: NO_BOOST, cleanBoost, isPlain: plainBoost, boostCss, boostHost } = require('./boosts');
const { Segments, KINDS: SKIP_KINDS } = require('./segments');
const { Widgets, clean: cleanWidgets } = require('./widgets');
const { SEASON, SEASON_KEYS, inSeason, seasonYear, until: seasonUntil, isSeasonal } = require('./season');
const { ElectronBlocker, fromElectronDetails, Request: AdRequest } = require('@ghostery/adblocker-electron');
const importer = require('./importer');
const { Vault, parsePasswordCsv, generatePassword, originOf, siteOf } = require('./vault');
const { execFile } = require('child_process');
const vpnLib = require('./vpn');
const pcVpnLib = require('./pcvpn');
const { ElectronChromeExtensions } = require('electron-chrome-extensions');
const webStore = require('electron-chrome-web-store');

// Never let a closed stdout/stderr pipe (EPIPE) crash the browser.
for (const s of [process.stdout, process.stderr]) if (s && s.on) s.on('error', () => {});
const debug = (...a) => { if (process.env.VANTA_DEBUG) { try { console.log(...a); } catch { /* ignore */ } } };

const NEWTAB = 'vanta://newtab/';
const PAGES = path.join(__dirname, 'pages');
const PAGE_PRELOAD = path.join(__dirname, 'preload-page.js');
const UI_PRELOAD = path.join(__dirname, 'preload-ui.js');

protocol.registerSchemesAsPrivileged([
  { scheme: 'vanta', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  { scheme: 'crx', privileges: { bypassCSP: true } }, // extension toolbar icons (also registered by electron-chrome-extensions)
]);

// Strip the "Electron/x" and app tokens so sites see a normal Chrome UA (Google sign-in etc).
// Every Chromium browser sends only its main version here (Chrome/156.0.0.0); the full number stands out.
const cleanUA = (ua) => ua.replace(/\s?Electron\/\S+/i, '').replace(/\s?vanta\/\S+/i, '').replace(/Chrome\/(\d+)[\d.]*/, 'Chrome/$1.0.0.0');
const TRUE_UA = app.userAgentFallback; // with Vanta's and Electron's own names in it
app.userAgentFallback = cleanUA(TRUE_UA);
// Google's sign-in refuses a browser that says it is another one ("This browser or app may not be secure").
// Until 0.11.0 Vanta said it was Firefox there. On its sign-in pages only, Vanta now says what it really is.
// Everywhere else it looks like a normal Chromium browser.
const GOOGLE_SIGNIN_HOST = /^accounts\.(google\.[a-z]{2,3}(\.[a-z]{2})?|youtube\.com)$/i;
const isGoogleSignin = (url) => { try { return GOOGLE_SIGNIN_HOST.test(new URL(url).hostname); } catch { return false; } };
const CHROMIUM_UA = () => cleanUA(app.userAgentFallback);
// The identity is set natively on the tab (a script override is detectable and gets rejected). A new
// user agent applies from the next page load, so if a Google sign-in page committed with the wrong
// one it is loaded once more; leaving Google switches the tab back.
function googleSigninIdentity(wc) {
  let reloaded = '';
  wc.on('did-start-navigation', (d) => {
    if (!d.isMainFrame || d.isSameDocument) return;
    const google = isGoogleSignin(d.url);
    const ua = wc.getUserAgent();
    if (google && ua !== TRUE_UA) wc.setUserAgent(TRUE_UA);
    else if (!google && ua === TRUE_UA) wc.setUserAgent(CHROMIUM_UA());
  });
  wc.on('did-navigate', (_e, url) => {
    if (!isGoogleSignin(url)) { reloaded = ''; return; }
    wc.executeJavaScript('navigator.userAgent', false).then((ua) => {
      if (ua !== TRUE_UA && reloaded !== url && !wc.isDestroyed()) { reloaded = url; wc.reload(); }
    }).catch(() => {});
  });
}

// ───────────────────────────── profiles ─────────────────────────────
// Each profile is its own data folder (bookmarks, history, cookies, passwords, extensions, settings).
// The first profile keeps Vanta's original folder; others live in <base>/Profiles/<id>. Every profile
// runs as its own window/process, like Chrome. Chosen before anything reads the data folder.
// The same app ID the installer gives its Start menu and desktop shortcuts, so the running window groups with
// them on the taskbar (and pins the same way) and Windows notifications are shown as coming from Vanta.
const APP_USER_MODEL_ID = 'app.vanta.browser';
if (process.platform === 'win32') app.setAppUserModelId(APP_USER_MODEL_ID);

// --user-data-dir=<folder> runs Vanta on a separate data folder (portable use, testing).
const userDataArg = process.argv.find((a) => a.startsWith('--user-data-dir='));
if (userDataArg && userDataArg.length > 16) {
  const dir = path.resolve(userDataArg.slice(16).replace(/^"|"$/g, ''));
  fs.mkdirSync(dir, { recursive: true });
  app.setPath('userData', dir);
}
const PROFILE_BASE = app.getPath('userData');
const PROFILES_FILE = path.join(PROFILE_BASE, 'profiles.json');
const PROFILE_ID_RE = /^[a-z0-9]{6,16}$/;
const PROFILE_COLORS = ['#8b6cff', '#2ed3f0', '#10b981', '#f97316', '#ec4899', '#eab308', '#3b82f6', '#ef4444'];
const sleepSync = (ms) => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* ignore */ } };
// Reads a file that may be held for a moment by another program (an antivirus scan, a backup). null: there is
// no such file. Any other problem is thrown, so "can't be read" is never mistaken for "nothing there yet".
function readFilePatiently(file, ms) {
  for (const until = Date.now() + ms; ;) {
    try { return fs.readFileSync(file, 'utf8'); } catch (e) {
      if (e.code === 'ENOENT') return null;
      if (Date.now() >= until) throw e;
      sleepSync(100);
    }
  }
}
// To a temp file first, then renamed, so a crash halfway can't leave a half-written file.
function writeFileAtomic(file, text) {
  fs.writeFileSync(`${file}.tmp`, text);
  fs.renameSync(`${file}.tmp`, file);
}
function readProfiles() {
  let p = null;
  try { const text = readFilePatiently(PROFILES_FILE, 1000); if (text != null) p = JSON.parse(text.replace(/^\uFEFF/, '')); } catch {
    // The list is damaged: rebuild it from the profile folders, so no profile disappears.
    let ids = [];
    try { ids = fs.readdirSync(path.join(PROFILE_BASE, 'Profiles')).filter((n) => PROFILE_ID_RE.test(n)); } catch { /* only the first profile */ }
    p = { list: ids.map((id, i) => ({ id, name: `Profile ${i + 2}`, color: PROFILE_COLORS[(i + 1) % PROFILE_COLORS.length] })) };
  }
  const list = (p && Array.isArray(p.list) ? p.list : []).filter((x) => x && (x.id === 'default' || PROFILE_ID_RE.test(x.id)));
  if (!list.some((x) => x.id === 'default')) list.unshift({ id: 'default', name: 'Personal', color: PROFILE_COLORS[0] });
  for (const x of list) { x.name = String(x.name || 'Profile').slice(0, 30); if (!/^#[0-9a-f]{6}$/i.test(x.color || '')) x.color = PROFILE_COLORS[0]; }
  return { list, last: p && list.some((x) => x.id === p.last) ? p.last : 'default' };
}
function writeProfiles(p) {
  try { writeFileAtomic(PROFILES_FILE, JSON.stringify(p, null, 2)); } catch (e) { console.error('profiles:', e.message); }
}
const profileDir = (id) => (id === 'default' ? PROFILE_BASE : path.join(PROFILE_BASE, 'Profiles', id));
const PROFILE_ID = (() => {
  const p = readProfiles();
  const arg = (process.argv.find((a) => a.startsWith('--profile=')) || '').slice(10);
  const id = p.list.some((x) => x.id === arg) ? arg : p.last;
  if (id !== 'default') {
    fs.mkdirSync(profileDir(id), { recursive: true });
    app.setPath('userData', profileDir(id));
  }
  if (p.last !== id) { p.last = id; writeProfiles(p); }
  return id;
})();
const currentProfile = () => readProfiles().list.find((x) => x.id === PROFILE_ID) || { id: PROFILE_ID, name: 'Personal', color: PROFILE_COLORS[0] };
// While a profile is open, its folder holds running.pid; used to refuse deleting an open profile.
const RUN_FILE = (id) => path.join(profileDir(id), 'running.pid');
function profileRunning(id) {
  let pid = 0;
  try { pid = Number(fs.readFileSync(RUN_FILE(id), 'utf8')); } catch { return false; }
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}
// ── "Delete all my data", finished at the next start ──
// Vanta can't delete its own data while it runs (Chromium keeps its databases open), so the Settings
// button writes this note and restarts Vanta; the new process deletes the data right here, before
// anything opens the data folders.
const WIPE_FILE = path.join(PROFILE_BASE, 'delete-data-pending.json');
function pidAlive(pid) {
  if (!pid || pid === process.pid) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}
// Only ever empty a folder that is clearly Vanta's own, whatever --user-data-dir points at: never a drive,
// a standard Windows folder or any folder that contains one (like the user's home), and only if it holds
// Vanta's data files.
function safeDataFolder(dir) {
  const norm = (p) => path.resolve(p).toLowerCase().replace(/[\\/]+$/, '');
  const d = norm(dir);
  if (d === norm(path.parse(path.resolve(dir)).root)) return false;
  const standard = ['home', 'desktop', 'documents', 'downloads', 'music', 'pictures', 'videos', 'appData', 'temp']
    .map((k) => { try { return norm(app.getPath(k)); } catch { return ''; } })
    .concat([process.env.LOCALAPPDATA, process.env.USERPROFILE, process.env.APPDATA, process.env.ProgramFiles, process.env.SystemRoot].filter(Boolean).map(norm))
    .filter(Boolean);
  if (standard.some((s) => s === d || s.startsWith(d + path.sep))) return false;
  return ['vanta.json', 'profiles.json', 'Local State'].some((f) => fs.existsSync(path.join(dir, f)));
}
// Deletes everything in dir except the names in keep; returns the names that couldn't be deleted.
function emptyFolder(dir, keep) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch (e) { return e.code === 'ENOENT' ? [] : [path.basename(dir)]; }
  const failed = [];
  for (const n of names) {
    if (keep.includes(n)) continue;
    try { fs.rmSync(path.join(dir, n), { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); } catch { failed.push(n); }
  }
  return failed;
}
let wipeOutcome = null; // what a deletion at this start did, shown once the window is up
const WIPE_FRESH_MS = 10 * 60 * 1000;
// Called only once this process holds the single-instance lock, so no other Vanta has this profile open.
function finishPendingWipe() {
  let w = null;
  try { w = JSON.parse(fs.readFileSync(WIPE_FILE, 'utf8')); } catch { return; }
  const scope = w && w.scope === 'all' ? 'all' : 'profile';
  const id = w && (w.id === 'default' || PROFILE_ID_RE.test(String(w.id))) ? w.id : null;
  const dropNote = () => { try { fs.rmSync(WIPE_FILE, { force: true }); } catch { /* ignore */ } };
  if (scope === 'profile' && !id) { dropNote(); return; }
  if (!safeDataFolder(PROFILE_BASE)) { dropNote(); wipeOutcome = { scope, failed: [PROFILE_BASE] }; return; }
  // A note from more than 10 minutes ago (deleting was put off) is never acted on silently: Vanta asks first.
  if (scope === 'profile' && id !== PROFILE_ID) return; // for another profile: done when that profile starts
  // Deleting everything runs in the first profile's process (it restarts as that one); anywhere else, ask first.
  if (!(Number(w.at) > Date.now() - WIPE_FRESH_MS) || (scope === 'all' && PROFILE_ID !== 'default')) { wipeOutcome = { scope, stale: true, at: Number(w.at) || 0 }; return; }
  // Give the Vanta that asked (and its helper processes) up to 15 seconds to close and let go of the files.
  for (let i = 0; i < 150 && pidAlive(Number(w.pid)); i++) sleepSync(100);
  const affected = scope === 'all' ? readProfiles().list.map((p) => p.id) : [id];
  const busy = pidAlive(Number(w.pid)) || affected.some((p) => profileRunning(p));
  if (busy) { wipeOutcome = { scope, postponed: true }; return; } // the note stays: tried again at the next start
  const note = path.basename(WIPE_FILE);
  const attempt = () => {
    // lockfile: this process's own single-instance lock (an empty file).
    if (scope === 'all') return emptyFolder(PROFILE_BASE, [note, 'lockfile']);
    if (id === 'default') return emptyFolder(PROFILE_BASE, [note, 'lockfile', 'Profiles', 'profiles.json', 'Avatars', 'default-browser-asked', 'taskbar-pin-asked']);
    return emptyFolder(profileDir(id), ['lockfile']);
  };
  let failed = attempt();
  for (let i = 0; i < 10 && failed.length; i++) { sleepSync(500); failed = attempt(); }
  if (scope === 'profile') {
    try { fs.rmSync(path.join(PROFILE_BASE, 'Avatars', `${id}.png`), { force: true }); } catch { /* ignore */ }
    const p = readProfiles(); const me = p.list.find((x) => x.id === id);
    if (me && me.pic) { delete me.pic; writeProfiles(p); }
  } else if (app.isPackaged && process.env.LOCALAPPDATA) {
    try { fs.rmSync(path.join(process.env.LOCALAPPDATA, 'vanta-updater'), { recursive: true, force: true, maxRetries: 3 }); } catch { /* ignore */ }
  }
  dropNote();
  wipeOutcome = { scope, failed };
}

function launchProfile(id) {
  // Start (or focus, if it's already open) that profile's window in its own Vanta process.
  const args = process.argv.slice(1).filter((a) => !a.startsWith('--profile=') && !/^https?:/i.test(a) && !a.startsWith('--inspect'));
  const child = require('child_process').spawn(process.execPath, [...args, `--profile=${id}`], { detached: true, stdio: 'ignore' });
  child.unref();
}

// ───────────────────────────── persistence ─────────────────────────────
const DATA_FILE = () => path.join(app.getPath('userData'), 'vanta.json');
const DEFAULT_SETTINGS = {
  searchEngine: 'duckduckgo',
  adblock: true,
  httpsOnly: true,
  block3pCookies: true,
  stripParams: true,
  gpc: true,
  fingerprint: false,
  blockPopups: true,
  bookmarksBar: true,
  hideAddress: false,
  verticalTabs: false,
  tabSleepMinutes: 20,
  restoreSession: true,
  youtubeShield: true,
  annoyances: true,
  forceDark: false,
  autofillPasswords: true,
  autoUpdate: true,
  offerSavePasswords: true,
  confirmClose: false,
  accent: 'aurora',
  uiFont: 'system',
  // ── customization ──
  themeBase: 'midnight',
  themeSync: false,        // follow Windows' light/dark mode
  themeDay: 'daylight',
  themeNight: 'midnight',
  tabPreviews: true,       // a small preview when you point at a tab
  peek: true,              // Shift+click a link: look at it without leaving the page
  accentA: '#8b6cff',
  accentB: '#2ed3f0',
  density: 'normal',
  corners: 'normal',
  tabStyle: 'soft',
  uiScale: 100,
  tbReload: true,
  tbForward: true,
  tbShields: true,
  tbStar: true,
  tbExtensions: true,
  tbSplit: true,
  tbPalette: true,
  tbVpn: true,
  tbSound: true,
  tbBoost: true,
  ntpWeather: true, ntpTodo: true, ntpFocus: true, ntpNotes: true, // new tab page widgets
  // YouTube tools. Skipping asks SponsorBlock, another service, so it's off until you turn it on.
  ytTools: true, ytSkipSponsor: false, ytSkipSelfpromo: false, ytSkipInteraction: false, ytSkipIntro: false, ytSkipOutro: false,
  ytHideShorts: false, ytHideRecs: false, ytSpeed: 1,
  tbOverview: true,
  ntpWallpaper: 'aurora',
  ntpWallColors: {},   // wallpaper → { a, b, sat, light, speed }, only for the ones you changed
  ntpDim: 0,
  ntpName: '',
  ntpClock24: false,
  ntpGreeting: true,
  ntpSearch: true,
  customCss: '',
  devtoolsTheme: 'dark',
  appRail: true,
  dnd: false,
  secureDns: 'quad9',
  ntpClock: true,
  ntpTopSites: true,
  ntpStats: true,
  ntpTips: true,
  ntpAurora: true,         // move the wallpaper
  pageFrame: 'floating',   // floating | edge: round corners and a small margin around the page
  siteTint: true,          // the toolbar takes on the site's own color
  motion: true,            // animations in Vanta's interface
  sounds: false,           // small sounds when tabs open, downloads finish and so on
  soundVolume: 'normal',
  blockAutoplay: true,
  spellcheck: true,
  clearOnExit: false,
  safeBrowsing: true,
  scanDownloads: true,
  forgetMode: 'off', // off | chosen | all
  readerTheme: 'dark',
  readerFont: 'sans',
  readerSize: 19,
  clearHistoryOnExit: false,
  downloadDir: '',
  askWhereToSave: false,
  // ── security ──
  breachAlerts: true,    // check saved passwords against known data breaches (k-anonymity)
  pwReuseWarn: true,     // warn when a saved password is typed on a different site
  lookalikeWarn: true,   // warn about sites that imitate well-known ones (paypa1.com)
  lockPrivate: false,    // lock private tabs with Windows Hello while Vanta is in the background
  uncloakTrackers: true, // block trackers hidden behind a site's own subdomain (CNAME cloaking)
};
const ACCENTS = {
  aurora: { name: 'Aurora', a: '#8b6cff', b: '#2ed3f0' },
  ocean: { name: 'Ocean', a: '#3b82f6', b: '#22d3ee' },
  emerald: { name: 'Emerald', a: '#10b981', b: '#a3e635' },
  sunset: { name: 'Sunset', a: '#f97316', b: '#f43f5e' },
  rose: { name: 'Rose', a: '#ec4899', b: '#a78bfa' },
  mono: { name: 'Graphite', a: '#a1a1aa', b: '#e4e4e7' },
  gold: { name: 'Gold', a: '#f59e0b', b: '#fde68a' },
  mint: { name: 'Mint', a: '#2dd4bf', b: '#86efac' },
  crimson: { name: 'Crimson', a: '#ef4444', b: '#fb923c' },
  custom: { name: 'Custom', a: '', b: '' }, // colors come from accentA / accentB
};
// Base themes: the surfaces behind everything. Vanta's interface, menus and its own pages use them.
const THEMES = {
  midnight: { name: 'Midnight', bg: '#0c0c11', bg2: '#15151d', bg3: '#1d1d27', bg4: '#262632', line: '#262633', line2: '#33333f', text: '#e8e9ef', muted: '#8d8fa0', dim: '#5d5f6e' },
  oled: { name: 'OLED black', bg: '#000000', bg2: '#0a0a0c', bg3: '#101013', bg4: '#1a1a1f', line: '#1c1c22', line2: '#2a2a31', text: '#ececf1', muted: '#8a8b96', dim: '#55565f' },
  slate: { name: 'Slate', bg: '#0f141b', bg2: '#151c25', bg3: '#1b2430', bg4: '#243040', line: '#243040', line2: '#2f3d50', text: '#e6edf5', muted: '#8a9bb0', dim: '#5a6a7e' },
  nord: { name: 'Nord', bg: '#1f232b', bg2: '#262b35', bg3: '#2e3440', bg4: '#3b4252', line: '#3b4252', line2: '#434c5e', text: '#eceff4', muted: '#a3acbd', dim: '#6f7a8f' },
  mocha: { name: 'Mocha', bg: '#151110', bg2: '#1d1715', bg3: '#26201c', bg4: '#312924', line: '#342b26', line2: '#433831', text: '#f1e9e4', muted: '#a8978c', dim: '#706259' },
  forest: { name: 'Forest', bg: '#0b120e', bg2: '#111a15', bg3: '#17231c', bg4: '#1f2e25', line: '#1f2e25', line2: '#2a3d31', text: '#e5f0e9', muted: '#8aa597', dim: '#587063' },
  plum: { name: 'Plum', bg: '#120c17', bg2: '#19111f', bg3: '#21172a', bg4: '#2b1f37', line: '#2c2038', line2: '#3a2b49', text: '#efe8f5', muted: '#a594b5', dim: '#6e5f7d' },
  ember: { name: 'Ember', bg: '#140b0b', bg2: '#1c1010', bg3: '#251515', bg4: '#311c1c', line: '#331d1d', line2: '#442727', text: '#f5e9e9', muted: '#b39191', dim: '#7a5c5c' },
  daylight: { light: true, name: 'Daylight', bg: '#eceef4', bg2: '#fbfbfe', bg3: '#ffffff', bg4: '#e2e4ed', line: '#dadde8', line2: '#c9ccdb', text: '#1b1d29', muted: '#5d6075', dim: '#8488a0' },
  paper: { light: true, name: 'Paper', bg: '#f1ebdf', bg2: '#fbf7ee', bg3: '#fffdf8', bg4: '#e8dfce', line: '#e0d6c3', line2: '#d0c4ac', text: '#2e261b', muted: '#6f624e', dim: '#978a74' },
  blossom: { light: true, name: 'Blossom', bg: '#f7e9ef', bg2: '#fef6f9', bg3: '#ffffff', bg4: '#f0dbe4', line: '#ecd5df', line2: '#dfc1ce', text: '#301b25', muted: '#7b5a69', dim: '#a5859a' },
  sky: { light: true, name: 'Sky', bg: '#e2edf8', bg2: '#f4f9fe', bg3: '#ffffff', bg4: '#d3e2f2', line: '#cbdbec', line2: '#b4c9df', text: '#14233a', muted: '#4d637e', dim: '#7c91ab' },
};
Object.assign(ACCENTS, SEASON.accents); Object.assign(THEMES, SEASON.themes);
// ── looks for a season (season.js) ──
const seasonDate = () => (!app.isPackaged && process.env.VANTA_DATE ? new Date(process.env.VANTA_DATE) : new Date()); // tests pick a day
const seasonOn = () => inSeason(seasonDate());
/** What may be picked now: the season's own only while it lasts. */
const offered = (key, all) => Object.entries(all).filter(([id]) => !isSeasonal(key, id) || seasonOn());
function seasonInfo() {
  if (!seasonOn()) return null;
  const on = SEASON_KEYS.some((k) => isSeasonal(k, data.settings[k]));
  return { name: SEASON.name, until: seasonUntil(), on, hint: !on && data.seasonSeen !== seasonYear(seasonDate()) };
}
/** Keeps what you had before you picked one of the season's looks. */
function rememberLook(prev) {
  for (const k of SEASON_KEYS) if (isSeasonal(k, data.settings[k]) && !isSeasonal(k, prev[k])) data.seasonBefore[k] = prev[k];
}
/** Back to the look from before; what can't come back (a deleted photo) gets Vanta's own. */
function dropSeason() {
  let changed = false;
  for (const k of SEASON_KEYS) {
    if (!isSeasonal(k, data.settings[k])) continue;
    const old = data.seasonBefore[k];
    data.settings[k] = !isSeasonal(k, old) && validSetting(k, old) ? old : DEFAULT_SETTINGS[k];
    changed = true;
  }
  if (changed) data.seasonBefore = {};
  return changed;
}
function lookChanged() { themeChanged(); saveSoon(); pushStateSoon(); broadcastSettings(); ytChanged(); }
function seasonAction(what) {
  data.seasonSeen = seasonYear(seasonDate());
  if (what === 'on' && seasonOn()) {
    const s = SEASON.set; const prev = { ...data.settings };
    for (const k of ['ntpWallpaper', 'accent', 'themeDay', 'themeNight']) if (data.settings.themeSync || !k.startsWith('theme')) data.settings[k] = s[k];
    if (!data.settings.themeSync) { const day = look().light; data.settings.themeBase = day ? s.themeDay : s.themeNight; data.settings[day ? 'themeDay' : 'themeNight'] = data.settings.themeBase; }
    rememberLook(prev);
  } else if (what === 'back') dropSeason();
  lookChanged();
  return true;
}
let seasonWas = null;
function seasonCheck() { // Vanta may stay open over the first or the last day
  const now = seasonOn(); const was = seasonWas; seasonWas = now;
  if (was === null || was === now) return;
  if (!now) dropSeason();
  lookChanged();
}
// The theme in use: the one you picked, or the day/night pair when it follows Windows.
const lookId = () => {
  const s = data.settings;
  const id = s.themeSync ? (nativeTheme.shouldUseDarkColors ? s.themeNight : s.themeDay) : s.themeBase;
  return THEMES[id] ? id : 'midnight';
};
const look = () => THEMES[lookId()];
const titleBarColors = () => ({ color: look().bg, symbolColor: look().light ? '#4a4d5e' : '#c9ccd6' });
const themeVars = (t) => `:root { ${t.light ? 'color-scheme: light !important; ' : ''}--bg: ${t.bg} !important; --bg2: ${t.bg2} !important; --bg3: ${t.bg3} !important; --bg4: ${t.bg4} !important; --panel: ${t.bg2} !important; --panel2: ${t.bg3} !important;
      --line: ${t.line} !important; --line2: ${t.line2} !important; --text: ${t.text} !important; --muted: ${t.muted} !important; --dim: ${t.dim} !important; }
      body { background-color: var(--bg); }\n`;
// Accent colors made for dark surfaces are too pale to read on light ones: same color, deeper.
function deepen(hex, least) {
  let c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const lum = () => c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  for (let i = 0; i < 30 && 1.05 / (lum() + 0.05) < least; i++) c = c.map((v) => v * 0.95);
  return `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
}
const LOOK_CHOICES = {
  density: ['compact', 'normal', 'comfy'],
  corners: ['sharp', 'normal', 'round'],
  tabStyle: ['soft', 'pill', 'line'],
  uiScale: [90, 100, 110, 125],
  ntpWallpaper: ['aurora', 'nebula', 'galaxy', 'retro', 'peaks', 'clouds', 'dusk', 'ocean', 'fireflies', 'snow', 'rain', 'lava', 'silk', 'topo', 'mesh', 'solid', 'image', ...SEASON.walls],
  pageFrame: ['floating', 'edge'],
  soundVolume: ['quiet', 'normal', 'loud'],
  ntpDim: [0, 20, 40, 60],
  ytSpeed: [1, 1.25, 1.5, 1.75, 2],
  devtoolsTheme: ['dark', 'light', 'system'],
};
const LOOK_KEYS = new Set(['themeBase', 'themeSync', 'tbOverview', 'accent', 'accentA', 'accentB', 'density', 'corners', 'tabStyle', 'tbReload', 'tbForward', 'tbShields', 'tbStar', 'tbExtensions', 'tbSplit', 'tbPalette', 'tbVpn', 'tbSound', 'tbBoost', 'customCss', 'motion', 'pageFrame']);
const HEX_RE = /^#[0-9a-f]{6}$/i;
const SLEEP_CHOICES = [0, 5, 20, 60, 120];
// Fonts for Vanta's own interface (tabs, toolbar, menus, new tab, settings). All ship with Windows.
const FONTS = {
  system: { name: 'Segoe UI', note: 'Default', stack: '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif' },
  bahnschrift: { name: 'Bahnschrift', stack: 'Bahnschrift, "Segoe UI", sans-serif' },
  calibri: { name: 'Calibri', stack: 'Calibri, "Segoe UI", sans-serif' },
  candara: { name: 'Candara', stack: 'Candara, "Segoe UI", sans-serif' },
  corbel: { name: 'Corbel', stack: 'Corbel, "Segoe UI", sans-serif' },
  trebuchet: { name: 'Trebuchet MS', stack: '"Trebuchet MS", "Segoe UI", sans-serif' },
  verdana: { name: 'Verdana', stack: 'Verdana, "Segoe UI", sans-serif' },
  tahoma: { name: 'Tahoma', stack: 'Tahoma, "Segoe UI", sans-serif' },
  arial: { name: 'Arial', stack: 'Arial, "Segoe UI", sans-serif' },
  georgia: { name: 'Georgia', stack: 'Georgia, Cambria, serif' },
  cambria: { name: 'Cambria', stack: 'Cambria, Georgia, serif' },
  constantia: { name: 'Constantia', stack: 'Constantia, Georgia, serif' },
  sitka: { name: 'Sitka', stack: '"Sitka Text", Georgia, serif' },
  palatino: { name: 'Palatino', stack: '"Palatino Linotype", Palatino, Georgia, serif' },
  times: { name: 'Times New Roman', stack: '"Times New Roman", Georgia, serif' },
  consolas: { name: 'Consolas', note: 'Monospace', stack: 'Consolas, "Courier New", monospace' },
  courier: { name: 'Courier New', note: 'Monospace', stack: '"Courier New", Consolas, monospace' },
  comic: { name: 'Comic Sans MS', stack: '"Comic Sans MS", "Segoe Print", cursive' },
  inkfree: { name: 'Ink Free', note: 'Handwriting', stack: '"Ink Free", "Segoe Print", cursive' },
  segoeprint: { name: 'Segoe Print', note: 'Handwriting', stack: '"Segoe Print", "Ink Free", cursive' },
  gabriola: { name: 'Gabriola', note: 'Fancy', stack: 'Gabriola, Georgia, serif' },
};
// Secure DNS (DNS-over-HTTPS): site lookups are encrypted instead of going to the ISP in plain text.
// 'secure' mode never falls back to the ISP's DNS, so a blocked provider shows an error instead of leaking.
const DNS_PROVIDERS = {
  off: { name: 'Off (use my network’s DNS)', url: '' },
  quad9: { name: 'Quad9 — non-profit, blocks malware sites', url: 'https://dns.quad9.net/dns-query' },
  cloudflare: { name: 'Cloudflare — fastest', url: 'https://cloudflare-dns.com/dns-query' },
  mullvad: { name: 'Mullvad — no logs, blocks ads & trackers', url: 'https://adblock.dns.mullvad.net/dns-query' },
};
function applySecureDns() {
  const p = DNS_PROVIDERS[settings().secureDns] || DNS_PROVIDERS.off;
  try {
    app.configureHostResolver(p.url
      ? { secureDnsMode: 'secure', secureDnsServers: [p.url] }
      : { secureDnsMode: 'automatic', secureDnsServers: [] });
  } catch (e) { console.error('Secure DNS:', e.message); }
}
const FONT_DIR = () => path.join(app.getPath('userData'), 'Fonts');
const FONT_MAX_BYTES = 8 * 1024 * 1024;
const FONT_FORMATS = { '.ttf': 'truetype', '.otf': 'opentype', '.woff': 'woff', '.woff2': 'woff2' };
const customFontById = (id) => (Array.isArray(data.customFonts) ? data.customFonts : []).find((f) => `custom:${f.id}` === id) || null;
const theme = () => {
  const s = data.settings;
  const t = s.accent === 'custom' ? { name: 'Custom', a: HEX_RE.test(s.accentA) ? s.accentA : ACCENTS.aurora.a, b: HEX_RE.test(s.accentB) ? s.accentB : ACCENTS.aurora.b }
    : ACCENTS[s.accent] || ACCENTS.aurora;
  return look().light ? { ...t, a: deepen(t.a, 4.4), b: deepen(t.b, 3.2) } : t;
};
// Colors for one of Vanta's own wallpapers, checked; null when there's nothing usable (or it's your photo).
function cleanWallColors(id, c) {
  if (id === 'image' || !LOOK_CHOICES.ntpWallpaper.includes(id) || !c || typeof c !== 'object' || !HEX_RE.test(c.a) || !HEX_RE.test(c.b)) return null;
  const num = (v, min, max) => (Number.isFinite(v) ? Math.round(Math.min(max, Math.max(min, v))) : 100);
  return { a: c.a.toLowerCase(), b: c.b.toLowerCase(), sat: num(c.sat, 0, 200), light: num(c.light, 40, 140), speed: num(c.speed, 0, 300) };
}
function setWallColors(arg) {
  const id = String((arg && arg.id) || '');
  const next = { ...settings().ntpWallColors };
  if (arg && arg.colors) { const c = cleanWallColors(id, arg.colors); if (!c) return false; next[id] = c; } else delete next[id];
  data.settings.ntpWallColors = next;
  saveSoon(); broadcastSettings();
  return true;
}
// Every value the settings page sends is checked: right key, right type, allowed value.
function validSetting(key, value) {
  if (!(key in DEFAULT_SETTINGS) || typeof value !== typeof DEFAULT_SETTINGS[key]) return false;
  if (isSeasonal(key, value) && !seasonOn()) return false;
  if (key === 'searchEngine') return Object.prototype.hasOwnProperty.call(ENGINES, value);
  if (key === 'accent') return Object.prototype.hasOwnProperty.call(ACCENTS, value);
  if (key === 'tabSleepMinutes') return SLEEP_CHOICES.includes(value);
  if (key === 'secureDns') return Object.prototype.hasOwnProperty.call(DNS_PROVIDERS, value);
  if (key === 'themeBase') return Object.prototype.hasOwnProperty.call(THEMES, value);
  if (key === 'themeDay' || key === 'themeNight') return Object.prototype.hasOwnProperty.call(THEMES, value) && !!THEMES[value].light === (key === 'themeDay');
  if (key === 'accentA' || key === 'accentB') return HEX_RE.test(value);
  if (key === 'ntpWallpaper' && value === 'image') return !!wallpaperFile();
  if (LOOK_CHOICES[key]) return LOOK_CHOICES[key].includes(value);
  if (key === 'ntpName') return value.length <= 30 && !/[<>]/.test(value);
  if (key === 'customCss') return value.length <= 20000;
  if (key === 'ntpWallColors') return false; // through setWallColors
  if (key === 'uiFont') return Object.prototype.hasOwnProperty.call(FONTS, value) || !!customFontById(value);
  if (key === 'downloadDir') return false; // only settable through the folder picker
  if (key === 'forgetMode') return ['off', 'chosen', 'all'].includes(value);
  if (key === 'readerTheme') return ['dark', 'light', 'sepia'].includes(value);
  if (key === 'readerFont') return ['sans', 'serif'].includes(value);
  if (key === 'readerSize') return Number.isInteger(value) && value >= 14 && value <= 28;
  return true;
}
let data = {
  settings: { ...DEFAULT_SETTINGS },
  history: [],           // {url,title,lastVisit,visits}
  bookmarks: [],         // {url,title}
  shieldsDown: [],       // hostnames with shields disabled
  hiddenParts: {},       // host → selectors hidden with "Block an element"
  filters: { choice: {}, custom: [], mine: '' }, // ad blocker lists switched by hand, added lists, own rules
  seasonBefore: {},           // the look you had before picking a Christmas one
  seasonSeen: 0,              // the year you saw the note about them
  boosts: {},                 // host → your own look for that site (see boosts.js)
  widgets: {},                // new tab page widgets: to-do list, notes, city, focus timer (see widgets.js)
  hiddenTopSites: [],
  shortcuts: [],              // new tab page tiles the user added: { id, title, url }
  customFonts: [],            // uploaded fonts: { id, name, file }
  stats: { blocked: 0, upgraded: 0, paramsStripped: 0, cookiesBlocked: 0 },
  session: [],
  groups: [],                 // tab groups in the saved session: { id, name, color, collapsed }
  apps: [],                   // sidebar web apps: { id, name, url, color, icon, separate, notify, badge, keepAlive }
  workspaces: [],             // { id, name, icon, color }
  activeWorkspace: null,
  window: null,
  pwReuseOk: [],              // sites where typing a password saved for another site is fine (you said so)
  lookalikeOk: [],            // sites you opened despite the lookalike warning
  jsBlocked: [],              // hostnames where JavaScript is off
};
const historyMap = new Map();

let dataLoaded = false; // until then nothing is saved: it would replace your real data with an empty one
function loadData() {
  let text;
  try { text = readFilePatiently(DATA_FILE(), 2000); } catch (e) {
    throw new Error(`Windows won’t let Vanta read its data file right now (${e.code || e.message}). Nothing was changed. Wait a moment, then start Vanta again.`);
  }
  if (text != null) {
    try {
      const raw = JSON.parse(text.replace(/^﻿/, '')); // tolerate a UTF-8 byte-order mark
      data = { ...data, ...raw, settings: { ...DEFAULT_SETTINGS, ...(raw.settings || {}) }, stats: { ...data.stats, ...(raw.stats || {}) } };
    } catch (e) {
      // Never silently overwrite an unreadable profile: set it aside so nothing is lost.
      const keep = `${DATA_FILE()}.unreadable-${Date.now()}`;
      try { fs.renameSync(DATA_FILE(), keep); } catch { /* ignore */ }
      console.error(`Vanta profile could not be read (${e.message}); kept a copy at ${keep}`);
    }
  }
  for (const k of ['history', 'bookmarks', 'shieldsDown', 'hiddenTopSites', 'session', 'shortcuts', 'customFonts']) if (!Array.isArray(data[k])) data[k] = [];
  for (const k of ['jsBlocked', 'lookalikeOk', 'pwReuseOk']) if (!Array.isArray(data[k])) data[k] = [];
  data.history = data.history.filter((h) => h && typeof h.url === 'string');
  if (!Array.isArray(data.apps)) data.apps = [];
  data.apps = data.apps.filter((a) => a && typeof a.id === 'string' && typeof a.url === 'string' && /^https?:/.test(a.url));
  if (!Array.isArray(data.workspaces) || !data.workspaces.length) data.workspaces = [{ id: 'w1', name: 'Personal', icon: '🏠', color: '#8b6cff' }];
  if (!data.workspaces.some((w) => w.id === data.activeWorkspace)) data.activeWorkspace = data.workspaces[0].id;
  sanitizeShields();
  if (!data.seasonBefore || typeof data.seasonBefore !== 'object' || Array.isArray(data.seasonBefore)) data.seasonBefore = {};
  if (!seasonOn()) dropSeason();
  seasonWas = seasonOn();
  {
    const saved = data.settings.ntpWallColors; const ok = {};
    if (saved && typeof saved === 'object') for (const id of LOOK_CHOICES.ntpWallpaper) { const c = Object.prototype.hasOwnProperty.call(saved, id) ? cleanWallColors(id, saved[id]) : null; if (c) ok[id] = c; }
    data.settings.ntpWallColors = ok;
  }
  sanitizeVpn();
  loadSitePerms();
  const siteList = (v) => (Array.isArray(v) ? v : []).filter((s) => typeof s === 'string' && /^[a-z0-9.-]{1,253}$/.test(s)).slice(0, 2000);
  data.forgetSites = siteList(data.forgetSites); data.keepSites = siteList(data.keepSites);
  if (!data.siteOrigins || typeof data.siteOrigins !== 'object' || Array.isArray(data.siteOrigins)) data.siteOrigins = {};
  try { fs.rmSync(PENDING_DIR(), { recursive: true, force: true }); } catch { /* none */ } // downloads never answered last time
  for (const h of data.history) historyMap.set(h.url, h);
  ensureBmIds(data.bookmarks);
  dataLoaded = true;
}

// ───────────────────────────── bookmarks (tree: {id,url,title,favicon} | {id,folder,title,children}) ─────────────────────────────
// Everything about the ad blocker that comes from the data file, checked before use.
function sanitizeShields() {
  const parts = {};
  for (const [h, list] of Object.entries(data.hiddenParts && typeof data.hiddenParts === 'object' ? data.hiddenParts : {})) {
    const ok = Array.isArray(list) ? list.filter(okSelector).slice(0, 300) : [];
    if (/^[a-z0-9.-]{1,253}$/.test(h) && ok.length) parts[h] = ok;
  }
  data.hiddenParts = parts;
  const looks = {};
  for (const [h, b] of Object.entries(data.boosts && typeof data.boosts === 'object' ? data.boosts : {})) {
    const c = cleanBoost(b);
    if (/^[a-z0-9.:[\]-]{1,253}$/.test(h) && !plainBoost(c)) looks[h] = c;
  }
  data.boosts = looks;
  data.widgets = cleanWidgets(data.widgets);
  const f = data.filters && typeof data.filters === 'object' ? data.filters : {};
  const choice = {};
  for (const [k, v] of Object.entries(f.choice && typeof f.choice === 'object' ? f.choice : {})) if (typeof v === 'boolean' && LISTS.some((l) => l.id === k)) choice[k] = v;
  const custom = (Array.isArray(f.custom) ? f.custom : []).filter((c) => c && /^c[a-z0-9]{4,20}$/.test(c.id) && /^https:\/\//i.test(c.url || '')).slice(0, 20).map((c) => ({ id: c.id, url: String(c.url), name: String(c.name || c.url).slice(0, 80) }));
  data.filters = { choice, custom, mine: typeof f.mine === 'string' ? f.mine.slice(0, 100000) : '' };
  // Made-up fingerprints got people flagged as bots, so they were turned off once, for everybody. Turning them
  // on again afterwards sticks.
  if (!data.quietPrints) { data.quietPrints = true; data.settings.fingerprint = false; }
}

let bmSeq = 0;
const newBmId = () => `b${Date.now().toString(36)}${(bmSeq++).toString(36)}`;
function ensureBmIds(nodes) {
  for (let i = nodes.length - 1; i >= 0; i--) if (!nodes[i] || typeof nodes[i] !== 'object') nodes.splice(i, 1);
  for (const n of nodes) { if (!n.id) n.id = newBmId(); if (n.folder) { n.children = Array.isArray(n.children) ? n.children : []; ensureBmIds(n.children); } }
}
function* walkBm(nodes = data.bookmarks) {
  for (const node of nodes) { yield { node, list: nodes }; if (node.folder) yield* walkBm(node.children); }
}
const allBookmarks = () => [...walkBm()].map((x) => x.node).filter((n) => n.url);
const findBm = (id) => [...walkBm()].find((x) => x.node.id === id) || null;
const isBookmarked = (url) => !!url && allBookmarks().some((b) => b.url === url);
const isSafeBookmarkUrl = (u) => /^(https?|file):/i.test(u || '');
function removeBookmarkUrl(url) {
  for (const { node, list } of [...walkBm()]) if (node.url === url) list.splice(list.indexOf(node), 1);
}
function containsNode(folder, id) {
  return !!folder.folder && folder.children.some((c) => c.id === id || containsNode(c, id));
}
function moveBookmark(id, toIndex, intoFolderId) {
  const src = findBm(id);
  if (!src) return;
  let dest = data.bookmarks;
  if (intoFolderId) {
    const f = findBm(intoFolderId);
    if (!f || !f.node.folder || f.node.id === id || containsNode(src.node, intoFolderId)) return;
    dest = f.node.children;
  }
  src.list.splice(src.list.indexOf(src.node), 1);
  const at = toIndex == null ? dest.length : Math.max(0, Math.min(toIndex, dest.length));
  dest.splice(at, 0, src.node);
  saveSoon(); pushStateSoon();
}

function openBookmark(id, how = 'current') {
  const f = findBm(id);
  if (!f || !f.node.url || !isSafeBookmarkUrl(f.node.url)) return;
  const url = f.node.url;
  const t = activeTab();
  if (how === 'current' && t && !t.private) return navigateActive(url);
  if (how === 'private') return createTab(url, { afterActive: true, private: true });
  if (how === 'split') { const n = createTab(url, { afterActive: true, background: true }); return splitWith(n.id); }
  createTab(url, { afterActive: true, background: how === 'background' });
}

function bookmarkMenuItems(nodes) {
  if (!nodes.length) return [{ label: '(empty)', enabled: false }];
  return nodes.map((n) => (n.folder
    ? { label: n.title || 'Folder', submenu: [...bookmarkMenuItems(n.children), { type: 'separator' }, { label: 'Open all in new tabs', enabled: n.children.some((c) => c.url), click: () => openAllIn(n) }] }
    : { label: (n.title || n.url).slice(0, 60), click: () => openBookmark(n.id, 'current') }));
}
function openAllIn(folder) {
  const urls = folder.children.filter((c) => c.url && isSafeBookmarkUrl(c.url));
  urls.forEach((c, i) => createTab(c.url, { background: i !== 0 }));
}
function folderMenu(id, pos) {
  const f = findBm(id);
  if (!f || !f.node.folder) return;
  const items = [...bookmarkMenuItems(f.node.children)];
  if (f.node.children.some((c) => c.url)) items.push({ type: 'separator' }, { label: 'Open all in new tabs', click: () => openAllIn(f.node) });
  Menu.buildFromTemplate(items).popup({ window: win, x: Math.round(pos.x), y: Math.round(pos.y + pos.height + 2) });
}
function overflowMenu(fromIndex, pos) {
  const nodes = data.bookmarks.slice(fromIndex);
  Menu.buildFromTemplate(bookmarkMenuItems(nodes)).popup({ window: win, x: Math.round(pos.x), y: Math.round(pos.y + pos.height + 2) });
}
async function renameBookmark(id) {
  const f = findBm(id);
  if (!f) return;
  const name = await promptUser(f.node.folder ? 'Rename folder' : 'Edit bookmark name', f.node.title || '', 'Name');
  if (name == null) return;
  f.node.title = name.trim() || f.node.title;
  if (!f.node.folder) {
    const url = await promptUser('Edit bookmark address', f.node.url, 'https://…');
    if (url != null) {
      const resolved = resolveInput(url);
      if (resolved && isSafeBookmarkUrl(resolved)) f.node.url = resolved;
      else ui.send('ui:toast', 'Only http(s) and file addresses can be bookmarked');
    }
  }
  saveSoon(); pushStateSoon();
}
async function newFolder(intoList = data.bookmarks) {
  const name = await promptUser('New bookmark folder', '', 'Folder name');
  if (name == null || !name.trim()) return;
  intoList.push({ id: newBmId(), folder: true, title: name.trim(), children: [] });
  saveSoon(); pushStateSoon();
}
function bookmarkContextMenu(id) {
  const f = findBm(id);
  if (!f) return;
  const n = f.node;
  const folders = [...walkBm()].map((x) => x.node).filter((x) => x.folder && x.id !== n.id && !containsNode(n, x.id));
  const moveTo = [
    ...(f.list !== data.bookmarks ? [{ label: 'Bookmarks bar', click: () => moveBookmark(n.id, null, null) }] : []),
    ...folders.map((fd) => ({ label: fd.title, click: () => moveBookmark(n.id, null, fd.id) })),
  ];
  const sep = { type: 'separator' };
  const T = n.folder ? [
    { label: 'Open all in new tabs', enabled: n.children.some((c) => c.url), click: () => openAllIn(n) },
    sep,
    { label: 'Rename…', click: () => renameBookmark(n.id) },
    { label: 'New folder inside…', click: () => newFolder(n.children) },
  ] : [
    { label: 'Open', click: () => openBookmark(n.id, 'current') },
    { label: 'Open in new tab', click: () => openBookmark(n.id, 'new') },
    { label: 'Open in split view', click: () => openBookmark(n.id, 'split') },
    { label: 'Open in private tab', click: () => openBookmark(n.id, 'private') },
    sep,
    { label: 'Edit…', click: () => renameBookmark(n.id) },
    { label: 'Copy link', click: () => clipboard.writeText(n.url) },
  ];
  T.push(
    { label: 'Move to', enabled: moveTo.length > 0, submenu: moveTo.length ? moveTo : [{ label: '(no folders)', enabled: false }] },
    sep,
    { label: n.folder ? `Delete folder (${allIn(n)} bookmarks)` : 'Delete', click: () => confirmDeleteBookmark(f) },
    sep,
    { label: 'New folder…', click: () => newFolder() },
    { label: 'Hide bookmarks bar', click: () => setSetting('bookmarksBar', false) },
  );
  Menu.buildFromTemplate(T).popup({ window: win });
}
const allIn = (folder) => folder.children.reduce((a, c) => a + (c.folder ? allIn(c) : 1), 0);
async function confirmDeleteBookmark(f) {
  if (f.node.folder && allIn(f.node) > 0) {
    const r = await dialog.showMessageBox(win, {
      type: 'warning', buttons: ['Delete folder', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true,
      message: `Delete "${f.node.title}" and the ${allIn(f.node)} bookmarks inside it?`,
    });
    if (r.response !== 0) return;
  }
  f.list.splice(f.list.indexOf(f.node), 1);
  saveSoon(); pushStateSoon();
}
// Right-click on an empty part of the apps sidebar.
function railContextMenu() {
  const s = settings();
  Menu.buildFromTemplate([
    { label: 'Add an app…', click: () => openAddApp() },
    { label: 'Do not disturb', type: 'checkbox', checked: !!s.dnd, click: () => runCommand('dnd') },
    { type: 'separator' },
    { label: 'Hide apps sidebar', accelerator: 'CmdOrCtrl+Shift+E', click: () => runCommand('appRail') },
  ]).popup({ window: win });
}
// Right-click in the address bar.
async function urlContextMenu({ selection, empty } = {}) {
  const hidden = !!settings().hideAddress;
  let text = '';
  try { text = String((await clipboard.readText()) || '').trim(); } catch { /* no text on the clipboard */ }
  if (!win || win.isDestroyed()) return;
  Menu.buildFromTemplate([
    { role: 'cut', enabled: !!selection },
    { role: 'copy', enabled: !!selection },
    { role: 'paste', enabled: !!text },
    { label: /^\S+\.\S+$|^https?:/i.test(text) && !/\s/.test(text) ? 'Paste and go' : 'Paste and search', enabled: !!text && text.length < 4000,
      click: () => { ui.send('ui:blurOmnibox'); navigateActive(resolveInput(text)); } },
    { role: 'selectAll', enabled: !empty },
    { type: 'separator' },
    { label: 'Hide address', type: 'checkbox', checked: hidden, click: () => setSetting('hideAddress', !hidden) },
  ]).popup({ window: win });
}
function barContextMenu() {
  Menu.buildFromTemplate([
    { label: 'Bookmark this page', accelerator: 'CmdOrCtrl+D', click: () => runCommand('bookmark') },
    { label: 'New folder…', click: () => newFolder() },
    { label: 'Import from another browser…', click: () => openSettings('import') },
    { type: 'separator' },
    { label: 'Hide bookmarks bar', accelerator: 'CmdOrCtrl+Shift+B', click: () => setSetting('bookmarksBar', false) },
  ]).popup({ window: win });
}

// Import from other browsers (only on explicit user action, all local). See importer.js.
const sourceLabel = (s) => (s.profile ? `${s.browser} — ${s.profile}` : s.browser);
function importBookmarksPicker() { openSettings('import'); }

/** Merge imported bookmarks + history into Vanta. Bookmarks already in Vanta are not duplicated. */
function mergeImport(name, result) {
  const have = new Set(allBookmarks().map((b) => b.url));
  let bmCount = 0, histCount = 0;
  const adopt = (nodes = []) => nodes.map((n) => {
    if (n.folder) { const children = adopt(n.children); return children.length ? { id: newBmId(), folder: true, title: n.title, children } : null; }
    if (have.has(n.url)) return null;
    have.add(n.url); bmCount++;
    return { id: newBmId(), url: n.url, title: n.title };
  }).filter(Boolean);
  if (result.bookmarks) {
    const bar = adopt(result.bookmarks.bar);
    const other = adopt(result.bookmarks.other);
    if (!data.bookmarks.length) data.bookmarks.push(...bar);
    else if (bar.length) data.bookmarks.push({ id: newBmId(), folder: true, title: `From ${name}`, children: bar });
    if (other.length) data.bookmarks.push({ id: newBmId(), folder: true, title: `Other bookmarks (${name})`, children: other });
    if (bmCount && !settings().bookmarksBar) setSetting('bookmarksBar', true);
  }
  if (result.history) {
    // Oldest first so the newest end up most recent in Vanta's ordered history.
    for (const h of [...result.history].sort((a, b) => a.lastVisit - b.lastVisit)) {
      const cur = historyMap.get(h.url);
      if (cur) {
        cur.visits = Math.max(cur.visits || 0, h.visits);
        if (h.lastVisit > (cur.lastVisit || 0)) cur.lastVisit = h.lastVisit;
        if (!cur.title || cur.title === cur.url) cur.title = h.title;
      } else { historyMap.set(h.url, { url: h.url, title: h.title, visits: h.visits, lastVisit: h.lastVisit }); histCount++; }
    }
  }
  saveNow(); pushStateSoon();
  return { bmCount, histCount };
}

async function runImport({ sourceId, htmlFile, bookmarks = true, history = true }) {
  let name, result;
  if (htmlFile) {
    let text;
    try { text = fs.readFileSync(htmlFile, 'utf8'); } catch (e) { return { ok: false, message: `Couldn't read that file: ${e.message}` }; }
    if (!/<DL/i.test(text)) return { ok: false, message: 'That file isn’t a bookmarks export (.html).' };
    name = path.basename(htmlFile, path.extname(htmlFile));
    result = { bookmarks: importer.parseBookmarksHtml(text), history: null, errors: [] };
  } else {
    const src = importer.detectSources().find((s) => s.id === sourceId);
    if (!src) return { ok: false, message: 'That browser profile could not be found anymore.' };
    name = src.browser;
    result = importer.read(src, { bookmarks, history, limit: 5000 });
  }
  const { bmCount, histCount } = mergeImport(name, result);
  const skipped = result.bookmarks ? result.bookmarks.skipped : 0;
  const inUse = result.errors.some((e) => e.endsWith('in-use'));
  const parts = [];
  if (bookmarks) parts.push(`${bmCount} bookmark${bmCount === 1 ? '' : 's'}`);
  if (history && !htmlFile) parts.push(`${histCount} history page${histCount === 1 ? '' : 's'}`);
  let message = `Imported ${parts.join(' and ')} from ${name}`;
  if (skipped) message += ` · skipped ${skipped} bookmarklet${skipped === 1 ? '' : 's'}`;
  if (inUse) message += ` · history skipped: close ${name} and try again`;
  else if (result.errors.length) message += ` · ${result.errors[0]}`;
  return { ok: true, bookmarks: bmCount, history: histCount, skipped, inUse, message };
}

// ───────────────────────────── in-app text prompt (overlay) ─────────────────────────────
let promptResolve = null;
function promptUser(title, value = '', placeholder = '') {
  return new Promise((resolve) => {
    if (promptResolve) promptResolve(null);
    promptResolve = resolve;
    openOverlay('prompt', { title, value, placeholder });
  });
}
let saveTimer = null;
let saveBy = 0; // changes that keep coming (a busy page) may not put saving off longer than this
function saveSoon() {
  const now = Date.now();
  if (!saveBy) saveBy = now + 15000;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, Math.max(0, Math.min(2000, saveBy - now)));
}
// Open tabs and the window's place, kept current while you browse (not only on a normal close), so a
// crash, power cut or Windows restart still brings your tabs back.
let sessionFrozen = false;
// The address to come back to: an error page or reader view only exists while Vanta runs, so keep the page behind it.
function sessionUrl(url) {
  if (!/^vanta:\/\/(error|reader)/.test(url || '')) return url || '';
  const real = displayUrl(url);
  return /^(https?|file):/i.test(real) ? real : '';
}
function snapshotSession() {
  if (sessionFrozen || !win || win.isDestroyed()) return false;
  const before = JSON.stringify([data.session || null, data.groups || null]);
  try { data.window = { ...win.getNormalBounds(), maximized: win.isMaximized() }; } catch { /* window going away */ }
  data.session = tabs.filter((t) => !t.private && !t.app && !t.peek && sessionUrl(t.url)).map((t) => ({ url: sessionUrl(t.url), title: t.url.startsWith('vanta://error') ? '' : String(t.title || '').slice(0, 300), pinned: t.pinned, ws: t.ws, ...(t.id === activeId ? { active: true } : {}), ...(t.partition ? { partition: t.partition } : {}), ...(t.group ? { group: t.group } : {}) }));
  data.groups = groups.filter((g) => data.session.some((x) => x.group === g.id)); // a group of only private tabs is never written down
  return JSON.stringify([data.session, data.groups]) !== before;
}
setInterval(() => { if (snapshotSession()) saveSoon(); }, 30000).unref();
function saveNow() {
  clearTimeout(saveTimer); saveBy = 0;
  if (!dataLoaded) return;
  snapshotSession();
  data.history = [...historyMap.values()].sort((a, b) => b.lastVisit - a.lastVisit).slice(0, 5000);
  if (historyMap.size > 5500) { const keep = new Set(data.history); for (const [u, h] of historyMap) if (!keep.has(h)) historyMap.delete(u); }
  try { writeFileAtomic(DATA_FILE(), JSON.stringify(data)); } catch (e) { console.error('save failed', e); }
}
const settings = () => data.settings;

// ───────────────────────────── search ─────────────────────────────
const ENGINES = {
  duckduckgo: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=%s' },
  brave: { name: 'Brave Search', url: 'https://search.brave.com/search?q=%s' },
  startpage: { name: 'Startpage', url: 'https://www.startpage.com/do/search?q=%s' },
  google: { name: 'Google', url: 'https://www.google.com/search?q=%s' },
  bing: { name: 'Bing', url: 'https://www.bing.com/search?q=%s' },
  kagi: { name: 'Kagi', url: 'https://kagi.com/search?q=%s' },
};
const BANGS = {
  g: 'https://www.google.com/search?q=%s', d: 'https://duckduckgo.com/?q=%s', b: 'https://search.brave.com/search?q=%s',
  w: 'https://en.wikipedia.org/w/index.php?search=%s', yt: 'https://www.youtube.com/results?search_query=%s',
  gh: 'https://github.com/search?q=%s', r: 'https://www.reddit.com/search/?q=%s', a: 'https://www.amazon.com/s?k=%s',
  m: 'https://www.openstreetmap.org/search?query=%s', so: 'https://stackoverflow.com/search?q=%s',
  npm: 'https://www.npmjs.com/search?q=%s', mdn: 'https://developer.mozilla.org/search?q=%s',
};
const searchUrl = (q) => (ENGINES[settings().searchEngine] || ENGINES.duckduckgo).url.replace('%s', encodeURIComponent(q));

function resolveInput(raw) {
  const text = (raw || '').trim();
  if (!text) return null;
  const bang = text.match(/^!(\w+)\s+(.+)$/) || text.match(/^(.+)\s+!(\w+)$/);
  if (bang) {
    const [key, q] = text.startsWith('!') ? [bang[1], bang[2]] : [bang[2], bang[1]];
    if (BANGS[key.toLowerCase()]) return BANGS[key.toLowerCase()].replace('%s', encodeURIComponent(q));
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) || /^(about|vanta|data|file|view-source):/i.test(text)) return text;
  if (/^(localhost|\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:]+\])(:\d+)?(\/.*)?$/i.test(text)) return 'http://' + text;
  if (!/\s/.test(text) && /^[^\s/]+\.[a-z][a-z0-9-]{1,}(:\d+)?([/?#].*)?$/i.test(text)) return 'https://' + text;
  return searchUrl(text);
}

// ───────────────────────────── shields ─────────────────────────────
let blocker = null;
let popups = null; // the same kind of engine, only for pop-up windows
const hardened = new Set();
const httpExceptions = new Set();
const permDecisions = new Map();
const TRACKING_PARAMS = new Set([
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id', 'utm_name', 'utm_brand',
  'utm_social', 'utm_social-type', 'fbclid', 'gclid', 'dclid', 'gbraid', 'wbraid', 'gclsrc', 'msclkid',
  'mc_eid', 'mc_cid', 'igshid', 'yclid', '_hsenc', '_hsmi', 'mkt_tok', 'oly_anon_id', 'oly_enc_id',
  'vero_id', 'vero_conv', 'twclid', 'ttclid', 'epik', 'rb_clickid', 's_cid', 'ml_subscriber',
  'ml_subscriber_hash', '__s', 'ref_src', 'ref_url', 'srsltid', 'li_fat_id', 'wickedid', 'irclickid',
]);

// Fingerprint seeds: a fresh secret every launch, mixed with the site (eTLD+1), so each
// site sees a stable-but-unique device this session and nothing links across sites/restarts.
const FP_SECRET = require('crypto').randomBytes(32);
const fpSeedFor = (url) => {
  const site = getDomain(url || '') || getHostname(url || '') || 'none';
  return require('crypto').createHmac('sha256', FP_SECRET).update(site).digest().readUInt32LE(0);
};

// Hosts where plain HTTP is normal (no HTTPS upgrade): loopback, private IPv4 ranges, local names.
const isLocalHost = (h) => /^(localhost|\[?::1\]?|127(\.\d{1,3}){3}|10(\.\d{1,3}){3}|192\.168(\.\d{1,3}){2}|172\.(1[6-9]|2\d|3[01])(\.\d{1,3}){2})$/i.test(h || '')
  || /\.(local|localhost|test|internal|lan|home\.arpa)$/i.test(h || '');
const shieldsUpFor = (url) => {
  if (!settings().adblock && !settings().block3pCookies) return false;
  const host = getHostname(url || '');
  return !host || !data.shieldsDown.includes(host);
};
const isThirdParty = (a, b) => {
  const da = getDomain(a || ''), db = getDomain(b || '');
  return !!(da && db && da !== db);
};
function topUrlFor(details) {
  const tab = tabByWc.get(details.webContentsId);
  if (tab) return tab.url;
  try { return details.webContents ? details.webContents.getURL() : details.referrer; } catch { return details.referrer || ''; }
}

function stripTracking(url) {
  try {
    const u = new URL(url);
    let changed = false;
    for (const k of [...u.searchParams.keys()]) {
      if (TRACKING_PARAMS.has(k.toLowerCase()) || /^utm_/i.test(k)) { u.searchParams.delete(k); changed = true; }
    }
    return changed ? u.toString() : null;
  } catch { return null; }
}

// ── Disguised trackers (CNAME cloaking), see cname.js ──
const { Uncloaker } = require('./cname');
let uncloaker = null;
function getUncloaker() {
  if (uncloaker || !tabSes) return uncloaker;
  uncloaker = new Uncloaker({
    fetcher: (u, o) => tabSes.fetch(u, o), // the tab session: through the VPN when it's on
    dohUrl: () => (DNS_PROVIDERS[settings().secureDns] || {}).url || '',
    allowSystem: () => !(data.vpn && data.vpn.on), // with the VPN on, never ask your network's DNS
  });
  if (!app.isPackaged && process.env.VANTA_TEST_CNAME) { try { uncloaker.fake = JSON.parse(process.env.VANTA_TEST_CNAME); } catch { /* ignore */ } }
  return uncloaker;
}
/** For a request to one of the page's own subdomains: the tracker it really leads to, or ''. */
function cloakedTracker(details, url, top) {
  if (!settings().uncloakTrackers || details.resourceType === 'mainFrame') return '';
  const host = getHostname(url), topHost = getHostname(top || '');
  if (!host || !topHost || host === topHost || isLocalHost(host)) return '';
  const site = getDomain(host);
  if (!site || site !== getDomain(topHost)) return ''; // only addresses that pass as part of the site itself
  const u = getUncloaker();
  const to = u ? u.known(host) : null;
  if (!to) return '';
  try {
    const alt = new URL(url); alt.hostname = to;
    const r = blocker.match(AdRequest.fromRawDetails({ url: alt.toString(), sourceUrl: top, type: details.resourceType || 'other', tabId: details.webContentsId, requestId: `${details.id}` }));
    return r.match ? to : '';
  } catch { return ''; }
}
function onBeforeRequest(details, cb) {
  const url = details.url;
  if (!/^https?:/i.test(url) && !/^wss?:/i.test(url)) return cb({});
  const tab = tabByWc.get(details.webContentsId);

  if (details.resourceType === 'mainFrame' || details.resourceType === 'subFrame') {
    const danger = threatFor(url);
    if (danger) {
      data.stats.dangerBlocked = (data.stats.dangerBlocked || 0) + 1; saveSoon();
      if (tab && details.resourceType === 'mainFrame') setImmediate(() => showDangerPage(tab, url, danger));
      return cb({ cancel: true });
    }
  }
  if (details.resourceType === 'mainFrame' && tab) {
    const imitates = lookalikeFor(url);
    if (imitates) {
      data.stats.dangerBlocked = (data.stats.dangerBlocked || 0) + 1; saveSoon();
      setImmediate(() => showDangerPage(tab, url, 'lookalike', imitates));
      return cb({ cancel: true });
    }
  }
  if (details.resourceType === 'mainFrame') {
    try {
      const u = new URL(url);
      if (settings().httpsOnly && u.protocol === 'http:' && !isLocalHost(u.hostname) && !httpExceptions.has(u.hostname)) {
        u.protocol = 'https:';
        if (tab) tab.upgradedFrom = { host: u.hostname, url };
        data.stats.upgraded++; saveSoon();
        return cb({ redirectURL: u.toString() });
      }
    } catch { /* ignore */ }
    if (settings().stripParams && shieldsUpFor(url)) {
      const clean = stripTracking(url);
      if (clean && details.method === 'GET') { data.stats.paramsStripped++; saveSoon(); return cb({ redirectURL: clean }); }
      // Rules for single sites from the filter lists.
      if (blocker && settings().adblock && details.method === 'GET' && url.includes('?')) {
        try {
          const r = blocker.match(AdRequest.fromRawDetails({ url, sourceUrl: url, type: 'main_frame' })).rewrite;
          if (r && r.url && r.url !== url && getHostname(r.url) === getHostname(url)) { data.stats.paramsStripped++; saveSoon(); return cb({ redirectURL: r.url }); }
        } catch { /* leave the link alone */ }
      }
    }
    return cb({});
  }

  const top = topUrlFor(details);
  if (!blocker || !settings().adblock || !shieldsUpFor(top) || humanCheck(url)) return cb({});
  let result;
  try { result = blocker.match(fromElectronDetails(details)); } catch { return cb({}); }
  let cloaked = '';
  if (!result.match && !result.redirect) cloaked = cloakedTracker(details, url, top);
  if (result.match || result.redirect || cloaked) {
    data.stats.blocked++; saveSoon();
    if (cloaked) data.stats.cloakedBlocked = (data.stats.cloakedBlocked || 0) + 1;
    if (tab) {
      tab.blocked++;
      const host = cloaked ? `${getHostname(url)} → ${cloaked}` : getHostname(url) || url;
      tab.blockedDomains[host] = (tab.blockedDomains[host] || 0) + 1;
      pushStateSoon();
      if (overlayMode === 'shields') refreshShieldsPanel();
    }
    return cb(result.redirect ? { redirectURL: result.redirect.dataUrl } : { cancel: true });
  }
  cb({});
}

// Chromium browsers introduce themselves with "client hint" headers on every secure request. Electron leaves
// them out, and a browser that says Chromium without them looks like a bot to many sites. These are the very
// same values a page can already read from navigator.userAgentData, so nothing here is made up.
let hints = null; // { base: {…}, more: {…}, lang }
let hintsReady = null;
const hintsFor = new Map(); // origin → names of the extra hints it asked for (Accept-CH)
function learnHints(wc) {
  if (hintsReady) return;
  hintsReady = Promise.race([
    wc.executeJavaScript(`(async () => { const u = navigator.userAgentData; const m = await u.getHighEntropyValues(['architecture', 'bitness', 'formFactors', 'fullVersionList', 'model', 'platformVersion', 'uaFullVersion', 'wow64']); return { brands: u.brands, mobile: u.mobile, platform: u.platform, m, langs: [...navigator.languages] }; })()`).then((u) => {
      const q = (v) => `"${String(v == null ? '' : v).replace(/["\\]/g, '')}"`;
      const list = (b) => (b || []).map((x) => `${q(x.brand)};v=${q(x.version)}`).join(', ');
      const m = u.m || {};
      hints = {
        base: { 'sec-ch-ua': list(u.brands), 'sec-ch-ua-mobile': u.mobile ? '?1' : '?0', 'sec-ch-ua-platform': q(u.platform) },
        more: {
          'sec-ch-ua-arch': q(m.architecture), 'sec-ch-ua-bitness': q(m.bitness), 'sec-ch-ua-full-version-list': list(m.fullVersionList),
          'sec-ch-ua-full-version': q(m.uaFullVersion), 'sec-ch-ua-model': q(m.model), 'sec-ch-ua-platform-version': q(m.platformVersion), 'sec-ch-ua-wow64': m.wow64 ? '?1' : '?0',
          'sec-ch-ua-form-factors': (m.formFactors || ['Desktop']).map(q).join(', '),
        },
        first: String(u.langs[0] || ''),
        lang: u.langs.map((l, i) => (i ? `${l};q=${Math.max(0.1, 1 - i / 10).toFixed(1)}` : l)).join(','),
      };
    }),
    new Promise((r) => setTimeout(r, 4000)),
  ]).catch((e) => debug('hints', e.message)).then(() => { hintsReady = Promise.resolve(); });
}
const secureSite = (u) => u.protocol === 'https:' || (u.protocol === 'http:' && /^(localhost$|127\.|\[::1\]$)/.test(u.hostname));
function introduce(details, h) {
  if (!hints) return h;
  let u; try { u = new URL(details.url); } catch { return h; }
  const lang = Object.keys(h).find((k) => /^accept-language$/i.test(k));
  if (lang && hints.lang && h[lang] === hints.first) h[lang] = hints.lang; // the same languages a page sees
  if (!secureSite(u) || isGoogleSignin(details.url)) return h;
  if (Object.keys(h).some((k) => /^sec-ch-ua$/i.test(k))) return h;
  const asked = hintsFor.get(u.origin);
  const extra = {}; if (asked) for (const n of asked) extra[n] = hints.more[n];
  return { ...hints.base, ...extra, ...h };
}
function noteHints(details, headers) {
  if (details.resourceType !== 'mainFrame' || !hints) return;
  const k = Object.keys(headers).find((x) => x.toLowerCase() === 'accept-ch');
  if (!k) return;
  const names = [].concat(headers[k]).join(',').toLowerCase().split(',').map((x) => x.trim()).filter((x) => Object.prototype.hasOwnProperty.call(hints.more, x));
  if (hintsFor.size > 2000) hintsFor.clear();
  try { const u = new URL(details.url); if (secureSite(u)) hintsFor.set(u.origin, names); } catch { /* ignore */ }
}

function onBeforeSendHeaders(details, cb) {
  if (!hints && hintsReady) { hintsReady.then(() => sendHeaders(details, cb)); return; }
  sendHeaders(details, cb);
}
function sendHeaders(details, cb) {
  let h = details.requestHeaders;
  if (isGoogleSignin(details.url) || (details.resourceType !== 'mainFrame' && isGoogleSignin(topUrlFor(details)))) {
    for (const k of Object.keys(h)) if (/^user-agent$/i.test(k)) delete h[k];
    h['User-Agent'] = TRUE_UA;
  } else if (h['User-Agent'] === TRUE_UA) {
    h['User-Agent'] = CHROMIUM_UA(); // a tab that just left Google sign-in
  }
  h = introduce(details, h);
  if (settings().gpc) h['Sec-GPC'] = '1'; // not the old DNT header: hardly any browser sends it anymore
  if (settings().block3pCookies && details.resourceType !== 'mainFrame') {
    const top = topUrlFor(details);
    const check = humanCheck(details.url);
    if (isThirdParty(details.url, top) && shieldsUpFor(top) && (h.Cookie || h.cookie) && check !== 'check') {
      // Google's robot check gets its own cookie back, not the ones that say who you are.
      const own = check === 'google' ? /(?:^|;\s*)(_GRECAPTCHA=[^;]*)/.exec(h.Cookie || h.cookie) : null;
      delete h.Cookie; delete h.cookie;
      if (own) h.Cookie = own[1];
      data.stats.cookiesBlocked++;
    }
  }
  cb({ requestHeaders: h });
}

const jsBlockedFor = (url) => { const h = getHostname(url || ''); return !!h && data.jsBlocked.includes(h); };
function onHeadersReceived(details, cb) {
  let headers = details.responseHeaders || {};
  let modified = false;
  const top = details.resourceType === 'mainFrame' ? details.url : topUrlFor(details);
  if (blocker && settings().adblock && shieldsUpFor(top)) {
    try {
      blocker.onHeadersReceived(details, (r) => { if (r && r.responseHeaders) { headers = r.responseHeaders; modified = true; } });
    } catch { /* ignore */ }
  }
  noteHints(details, headers);
  if (settings().block3pCookies && details.resourceType !== 'mainFrame' && isThirdParty(details.url, top) && shieldsUpFor(top) && !humanCheck(details.url)) {
    for (const k of Object.keys(headers)) if (k.toLowerCase() === 'set-cookie') { delete headers[k]; modified = true; }
  }
  // JavaScript turned off for this site (lock icon › JavaScript › Block): an extra Content-Security-Policy
  // that allows no scripts. Browsers enforce every policy a page has, so this one always wins.
  if ((details.resourceType === 'mainFrame' || details.resourceType === 'subFrame') && data.jsBlocked.length
    && (jsBlockedFor(details.url) || jsBlockedFor(top))) {
    const k = Object.keys(headers).find((x) => x.toLowerCase() === 'content-security-policy') || 'Content-Security-Policy';
    headers[k] = [...(Array.isArray(headers[k]) ? headers[k] : headers[k] ? [headers[k]] : []), "script-src 'none'; worker-src 'none'"];
    modified = true;
  }
  cb(modified ? { responseHeaders: headers } : {});
}

// The library puts every frame's hiding styles and scripts into the tab's top page. Pages with many
// frames (YouTube Shorts) then got the same scripts again and again, which broke them. Send each
// frame's rules to that frame only.
// Each injection script ("scriptlet") runs in its own block: several of them declare the same
// top-level class (JSONPath), and without a block every one after the first crashed.
const scopeScript = (code) => `{\n${code}\n}`;
// Frames whose scriptlets were already run at document start by the page preload (see adScriptsFor).
const adScriptsPreloaded = new Set();
function cosmeticTarget(event, firstRun) {
  let frame = null;
  try { frame = event.senderFrame; } catch { /* frame gone */ }
  const main = !frame || frame === event.sender.mainFrame;
  const skipScripts = firstRun && adScriptsPreloaded.delete(`${event.processId}:${event.frameId}`);
  const runInFrame = (code) => { try { if (!frame.isDestroyed || !frame.isDestroyed()) return frame.executeJavaScript(code).catch(() => {}); } catch { /* frame gone */ } return Promise.resolve(); };
  const run = main ? (code) => event.sender.executeJavaScript(code, true).catch(() => {}) : runInFrame;
  return {
    frameId: event.frameId,
    processId: event.processId,
    senderFrame: frame,
    sender: {
      executeJavaScript: (code) => (skipScripts ? Promise.resolve() : run(scopeScript(code))),
      insertCSS: main ? (css, opts) => event.sender.insertCSS(css, opts).catch(() => {}) // the tab may be closing
        // A constructed style sheet: no <style> element for the page to see or for its CSP to block.
        : (css) => runInFrame(`(() => { try { const s = new CSSStyleSheet(); s.replaceSync(${JSON.stringify(String(css))}); document.adoptedStyleSheets = [...document.adoptedStyleSheets, s]; } catch (e) {} })()`),
    },
  };
}
// Scriptlets for a frame, handed to the page preload so they run before any of the page's own code,
// like uBlock Origin and Brave do. (Run later, sites such as YouTube notice them and stall the player.)
function adScriptsFor(e, frameUrl, top) {
  if (!blocker || !settings().adblock || !/^https?:/i.test(frameUrl) || !shieldsUpFor(top)) return [];
  try {
    const { active, scripts } = blocker.getCosmeticsFilters({
      url: frameUrl, hostname: getHostname(frameUrl) || '', domain: getDomain(frameUrl) || '',
      getBaseRules: false, getInjectionRules: true, getExtendedRules: false, getRulesFromHostname: true, getRulesFromDOM: false,
      callerContext: { frameId: e.frameId, processId: e.processId },
    });
    if (active === false || !scripts.length) return [];
    if (e.senderFrame === e.sender.mainFrame) adScriptsPreloaded.add(`${e.processId}:${e.frameId}`); // the library only runs in the top page
    return scripts.map(scopeScript);
  } catch (err) { debug('scriptlets', err.message); return []; }
}
// Hiding rules for a frame's own site, ready before the page draws: plain styles, the lists' advanced rules, and
// whatever you hid yourself with "Block an element".
function hidingFor(frameUrl, top) {
  if (!settings().adblock || !/^https?:/i.test(frameUrl) || !shieldsUpFor(top)) return null;
  const host = getHostname(frameUrl) || '';
  const mine = Object.prototype.hasOwnProperty.call(data.hiddenParts, host) ? data.hiddenParts[host] : [];
  let css = mine.map((s) => `${s} { display: none !important; }`).join('\n');
  let rules = [];
  if (blocker) {
    try {
      const r = blocker.getCosmeticsFilters({ url: frameUrl, hostname: host, domain: getDomain(frameUrl) || '', getBaseRules: false, getInjectionRules: false, getExtendedRules: true, getRulesFromHostname: true, getRulesFromDOM: false });
      if (r.active !== false) { css += `\n${r.styles || ''}`; rules = r.extended || []; }
    } catch (err) { debug('hiding', err.message); }
  }
  return css.trim() || rules.length ? { css, rules } : null;
}
// ── pop-up ads ──
function popupAd(url, page, tab) {
  if (!popups || !settings().adblock || !settings().blockPopups || !/^https?:/i.test(url) || !/^https?:/i.test(page || '') || !shieldsUpFor(page) || humanCheck(url)) return false;
  let hit = false;
  try { hit = popups.match(AdRequest.fromRawDetails({ url, sourceUrl: page, type: 'sub_frame' })).match; } catch { /* no */ }
  if (!hit) return false;
  data.stats.popups = (data.stats.popups || 0) + 1; data.stats.blocked++; saveSoon();
  if (tab) { tab.blocked++; tab.popups = (tab.popups || 0) + 1; const h = getHostname(url) || url; tab.blockedDomains[h] = (tab.blockedDomains[h] || 0) + 1; }
  pushStateSoon(); refreshShieldsPanel();
  return true;
}
// ── "Block an element" ──
const okSelector = (s) => typeof s === 'string' && s.length > 0 && s.length <= 600 && !/[{}<;]|\/\*|@/.test(s);
async function blockElement(tab, x = -1, y = -1) {
  if (!tab || !tab.view || !/^https?:/i.test(tab.url)) return;
  const wc = tab.view.webContents; const host = getHostname(tab.url);
  if (!settings().adblock || !shieldsUpFor(tab.url)) { ui.send('ui:toast', 'Turn shields on for this site first'); return; }
  wc.focus();
  let sel = '';
  const z = wc.getZoomFactor() || 1;
  try { sel = await wc.executeJavaScriptInIsolatedWorld(1190, [{ code: pickerCode(x < 0 ? -1 : x / z, y < 0 ? -1 : y / z, { a: theme().a, b: theme().b }) }]); } catch { return; } // the page went away
  if (!sel || !okSelector(sel) || getHostname(tab.url) !== host) return;
  const list = Object.prototype.hasOwnProperty.call(data.hiddenParts, host) ? data.hiddenParts[host] : (data.hiddenParts[host] = []);
  if (!list.includes(sel)) list.push(sel);
  saveSoon();
  wc.insertCSS(`${sel} { display: none !important; }`, { cssOrigin: 'user' }).catch(() => {});
  ui.send('ui:toast', 'Hidden. It stays gone on this site. Undo it from the shield.');
  refreshShieldsPanel(); broadcastSettings();
}
function unhideParts(host, sel) {
  if (!Object.prototype.hasOwnProperty.call(data.hiddenParts, host)) return;
  if (sel) data.hiddenParts[host] = data.hiddenParts[host].filter((s) => s !== sel);
  if (!sel || !data.hiddenParts[host].length) delete data.hiddenParts[host];
  saveSoon(); broadcastSettings();
  for (const t of tabs) if (t.view && getHostname(t.url) === host) t.view.webContents.reload();
  refreshShieldsPanel();
}
const COSMETIC = '@ghostery/adblocker/inject-cosmetic-filters';
const MUTATION = '@ghostery/adblocker/is-mutation-observer-enabled';
function attachBlocker(ses) {
  // Ghostery registers global ipc handlers per session; clear them first so each session can enable.
  ipcMain.removeHandler(COSMETIC); ipcMain.removeHandler(MUTATION);
  blocker.enableBlockingInSession(ses);
  ipcMain.removeHandler(COSMETIC); ipcMain.removeHandler(MUTATION);
  ipcMain.handle(COSMETIC, (event, url, msg) => {
    let top = url;
    try { top = event.sender.getURL(); } catch { /* ignore */ }
    if (!blocker || !settings().adblock || !shieldsUpFor(top)) return undefined;
    // One bad rule must never break hiding on every other page.
    try { return blocker.onInjectCosmeticFilters(cosmeticTarget(event, msg === undefined), url, msg); } catch (err) { debug('cosmetics', err.message); return undefined; }
  });
  ipcMain.handle(MUTATION, (e) => { try { return blocker ? blocker.onIsMutationObserverEnabled(e) : false; } catch { return false; } });
  installRequestPipeline(ses); // re-claim the webRequest slots after Ghostery took them
}

function installRequestPipeline(ses) {
  const all = { urls: ['<all_urls>'] };
  ses.webRequest.onBeforeRequest(all, onBeforeRequest);
  ses.webRequest.onBeforeSendHeaders(all, onBeforeSendHeaders);
  ses.webRequest.onHeadersReceived(all, onHeadersReceived);
}

// ── New tab wallpaper (your own image) ──
// Served only at a secret per-run address that Vanta hands to its own new tab page, so websites can't probe for it.
const WALL_DIR = () => path.join(app.getPath('userData'), 'Wallpaper');
const WALL_TOKEN = crypto.randomBytes(12).toString('hex');
const WALL_MAX = 25 * 1024 * 1024;
function wallpaperFile() {
  try {
    const f = fs.readdirSync(WALL_DIR()).find((n) => /^wallpaper\.(jpg|png|webp|gif)$/i.test(n));
    return f ? path.join(WALL_DIR(), f) : null;
  } catch { return null; }
}
function wallpaperUrl() {
  const f = wallpaperFile();
  if (!f) return '';
  let v = 0;
  try { v = Math.round(fs.statSync(f).mtimeMs); } catch { /* ignore */ }
  return `vanta://newtab/wallpaper-${WALL_TOKEN}?v=${v}`;
}
function imageSignatureOk(buf, ext) {
  if (ext === '.jpg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (ext === '.png') return buf.readUInt32BE(0) === 0x89504e47;
  if (ext === '.gif') return buf.subarray(0, 4).toString('latin1') === 'GIF8';
  if (ext === '.webp') return buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP';
  return false;
}
async function uploadWallpaper() {
  const r = await dialog.showOpenDialog(win, { title: 'Choose a new tab wallpaper', properties: ['openFile'], filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif'] }] });
  if (r.canceled || !r.filePaths[0]) return false;
  const src = r.filePaths[0];
  let ext = path.extname(src).toLowerCase();
  if (ext === '.jpeg') ext = '.jpg';
  try {
    const st = await fs.promises.stat(src);
    if (st.size > WALL_MAX) return { ok: false, error: 'That image is over 25 MB. Pick a smaller one.' };
    const buf = await fs.promises.readFile(src);
    if (!imageSignatureOk(buf, ext)) return { ok: false, error: 'That file isn’t an image Vanta can use (JPG, PNG, WebP or GIF).' };
    await fs.promises.mkdir(WALL_DIR(), { recursive: true });
    for (const n of await fs.promises.readdir(WALL_DIR())) if (/^wallpaper\./i.test(n)) await fs.promises.unlink(path.join(WALL_DIR(), n)).catch(() => {});
    await fs.promises.writeFile(path.join(WALL_DIR(), `wallpaper${ext}`), buf);
  } catch (e) { return { ok: false, error: `Couldn’t use that image: ${e.message}` }; }
  setSetting('ntpWallpaper', 'image', { trusted: true });
  broadcastSettings();
  return { ok: true };
}
async function removeWallpaper() {
  try { for (const n of await fs.promises.readdir(WALL_DIR())) if (/^wallpaper\./i.test(n)) await fs.promises.unlink(path.join(WALL_DIR(), n)); } catch { /* none */ }
  if (settings().ntpWallpaper === 'image') setSetting('ntpWallpaper', 'aurora', { trusted: true });
  broadcastSettings();
  return true;
}

async function vantaProtocol(req) {
  const u = new URL(req.url);
  const p = decodeURIComponent(u.pathname);
  if (u.hostname === 'newtab' && p === `/wallpaper-${WALL_TOKEN}`) {
    const f = wallpaperFile();
    if (!f) return new Response('Not found', { status: 404 });
    const res = await net.fetch(pathToFileURL(f).toString());
    return new Response(res.body, { status: res.status, headers: { 'Content-Type': res.headers.get('Content-Type') || 'image/*', 'Cache-Control': 'no-store' } });
  }
  const file = p === '/' || p === '' ? `${u.hostname}.html` : p.slice(1);
  const full = path.normalize(path.join(PAGES, file));
  if (!full.startsWith(PAGES + path.sep) || !fs.existsSync(full)) return new Response('Not found', { status: 404 });
  const res = await net.fetch(pathToFileURL(full).toString());
  const headers = new Headers(res.headers);
  let body = res.body;
  if (full.endsWith('.html') && look() !== THEMES.midnight) {
    body = (await res.text()).replace('</head>', () => `<style id="vanta-theme">${themeVars(look())}</style></head>`);
    headers.delete('content-length');
  }
  // Internal pages may never be embedded by websites (clickjacking / data theft).
  headers.set('Content-Security-Policy', "frame-ancestors 'none'");
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Referrer-Policy', 'no-referrer');
  return new Response(body, { status: res.status, headers });
}
const isVantaUrl = (u) => /^vanta:/i.test(u || '');

// Navigation guard for every web contents: websites may never open/redirect/frame vanta:// pages,
// and external-protocol links (mailto:, tel:) need the user's OK.
function guardNavigation(wc) {
  const check = (e) => {
    const url = e.url || '';
    if (isVantaUrl(url)) {
      let cur = '';
      try { cur = wc.getURL(); } catch { /* ignore */ }
      if (!e.isMainFrame || !isVantaUrl(cur)) e.preventDefault();
      return;
    }
    if (/^(mailto|tel|sms):/i.test(url)) { e.preventDefault(); askOpenExternal(url); return; }
    if (!/^(https?|wss?|data|blob|about|file|vanta|view-source|chrome-extension):/i.test(url)) e.preventDefault();
  };
  wc.on('will-frame-navigate', check);
  wc.on('will-redirect', check);
}
// Where a link in a page may lead. A website must not get Vanta to open a file on this PC (or on another one:
// just opening \\server\share sends that server your Windows sign-in), nor Vanta's own pages.
function linkAllowed(url, from) {
  if (/^(https?|data|blob|about):/i.test(url)) return true;
  const scheme = (/^(file|vanta|chrome-extension):/i.exec(url) || [''])[0].toLowerCase();
  return !!scheme && String(from || '').toLowerCase().startsWith(scheme);
}
let externalAsking = false; // one question at a time, however many links a page fires
async function askOpenExternal(url) {
  if (externalAsking) return;
  externalAsking = true;
  const scheme = url.split(':')[0].toLowerCase();
  const r = await dialog.showMessageBox(win, {
    type: 'question', buttons: ['Open', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true,
    message: `Open this ${scheme}: link in another app?`, detail: url.slice(0, 300),
  }).finally(() => { externalAsking = false; });
  if (r.response === 0) shell.openExternal(url).catch(() => {});
}

const downloadDir = () => {
  const d = settings().downloadDir;
  try { if (d && fs.statSync(d).isDirectory()) return d; } catch { /* folder gone */ }
  return app.getPath('downloads');
};
const DANGEROUS_EXT =new Set(['.exe', '.msi', '.msix', '.appx', '.bat', '.cmd', '.com', '.scr', '.pif', '.ps1', '.psm1', '.vbs', '.vbe', '.js', '.jse', '.wsf', '.wsh', '.hta', '.jar', '.lnk', '.reg', '.dll', '.cpl', '.msc', '.iso', '.img', '.vhd', '.vhdx', '.application', '.appref-ms', '.url', '.library-ms', '.settingcontent-ms', '.chm', '.ade', '.adp', '.ins', '.isp', '.sct', '.shb', '.ws']);

const PERM_TEXT = {
  media: 'use your camera and/or microphone', geolocation: 'know your location', notifications: 'show notifications',
  'clipboard-read': 'read your clipboard', midi: 'use MIDI devices', midiSysex: 'use MIDI devices', hid: 'use HID devices',
  serial: 'use serial ports', usb: 'use USB devices', 'idle-detection': 'know when you are idle', 'window-management': 'manage windows on your screens',
};

const PERM_LABELS = { camera: 'Camera', microphone: 'Microphone', downloads: 'Downloads', geolocation: 'Location', notifications: 'Notifications', 'clipboard-read': 'Clipboard', midi: 'MIDI', midiSysex: 'MIDI', hid: 'HID devices', serial: 'Serial ports', usb: 'USB devices', 'idle-detection': 'Idle detection', 'window-management': 'Window management' };
// What the "Allow / Block" card says, and its icon.
const PERM_ASK = {
  camera: ['camera', 'Use your camera'], microphone: ['mic', 'Use your microphone'], 'camera+microphone': ['camera', 'Use your camera and microphone'],
  geolocation: ['location', 'Know your location'], notifications: ['bell', 'Show notifications'], 'clipboard-read': ['copy', 'See what you copy (read your clipboard)'],
  midi: ['sliders', 'Use your MIDI devices'], midiSysex: ['sliders', 'Use your MIDI devices'], hid: ['plug', 'Use your HID devices'], serial: ['plug', 'Use your serial ports'],
  usb: ['plug', 'Use your USB devices'], 'idle-detection': ['clock', 'Know when you’re away from your PC'], 'window-management': ['tab', 'Place windows on your screens'],
};
const mediaKinds = (types) => {
  const t = Array.isArray(types) ? types : [];
  const out = [];
  if (!t.length || t.includes('video')) out.push('camera');
  if (!t.length || t.includes('audio')) out.push('microphone');
  return out;
};
const AUTO_GRANT = ['fullscreen', 'clipboard-sanitized-write', 'pointerLock', 'keyboardLock', 'speaker-selection'];
const sessionKeys = new WeakMap();
const PENDING_DIR = () => path.join(app.getPath('userData'), 'Downloads-waiting');
const userDownloads = new Map(); // url → until when: downloads you started from Vanta itself (no need to ask)
const dlBlockedToast = new Map();
function freeName(dir, base, ext, taken = '') {
  let target = path.join(dir, base + ext);
  for (let i = 1; fs.existsSync(target) || target === taken; i++) target = path.join(dir, `${base} (${i})${ext}`);
  return target;
}
async function moveFile(from, to) {
  try { fs.renameSync(from, to); } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    await fs.promises.copyFile(from, to); await fs.promises.unlink(from); // another drive
  }
}
// Shows a download in the list. With a stage folder, the file is moved to its real place when it's done.
function trackDownload(item, target, stage) {
  const d = { id: ++dlSeq, name: path.basename(target), path: target, received: item.getReceivedBytes(), total: item.getTotalBytes(), state: 'progressing' };
  downloads.unshift(d);
  const finish = async (state) => {
    dlItems.delete(d.id);
    d.received = item.getReceivedBytes();
    if (stage) {
      if (state === 'completed') {
        try {
          const dir = path.dirname(target); const ext = path.extname(target);
          const dest = fs.existsSync(target) ? freeName(dir, path.basename(target, ext), ext) : target;
          await moveFile(item.getSavePath(), dest);
          d.path = dest; d.name = path.basename(dest);
        } catch (e) { state = 'interrupted'; debug('download move', e.message); }
      }
      fs.promises.rm(stage, { recursive: true, force: true }).catch(() => {});
    } else {
      const p = item.getSavePath();
      if (p) { d.path = p; d.name = path.basename(p); }
    }
    d.state = state; d.paused = false; d.speed = 0; d.doneAt = Date.now();
    pushStateSoon();
    if (state === 'completed') scanDownload(d).catch((e) => debug('scan', e.message));
  };
  const st = item.getState();
  if (st !== 'progressing') { finish(st); return d; }
  dlItems.set(d.id, item);
  let lastAt = Date.now(), lastBytes = d.received;
  item.on('updated', (_ev, state) => {
    d.received = item.getReceivedBytes(); d.total = item.getTotalBytes();
    d.state = state === 'interrupted' ? 'interrupted' : 'progressing';
    d.paused = item.isPaused();
    const now = Date.now();
    if (d.paused) { d.speed = 0; lastAt = now; lastBytes = d.received; }
    else if (now - lastAt >= 500) { // bytes per second, smoothed
      const v = ((d.received - lastBytes) * 1000) / (now - lastAt);
      d.speed = d.speed ? d.speed * 0.6 + v * 0.4 : v;
      lastAt = now; lastBytes = d.received;
    }
    pushStateSoon();
  });
  item.once('done', (_ev, state) => finish(state));
  pushStateSoon();
  return d;
}

// ── "Allow / Block" card ──
// Sites must ask before they use your camera, microphone, location, notifications and similar, and
// before they download a file. The question shows as a small card under the toolbar, only while
// the tab that asked is in front. Answers you choose to remember are kept per site (normal tabs only).
const askQueue = [];
let askSeq = 0;
let askShown = null;
function rememberPerm(key, allowed) {
  permDecisions.set(key, !!allowed);
  if (key.startsWith('main|')) { data.sitePerms[key.slice(5)] = !!allowed; saveSoon(); }
}
function forgetPerm(key) {
  permDecisions.delete(key);
  if (key.startsWith('main|') && data.sitePerms[key.slice(5)] !== undefined) { delete data.sitePerms[key.slice(5)]; saveSoon(); }
}
function loadSitePerms() {
  const sp = data.sitePerms && typeof data.sitePerms === 'object' && !Array.isArray(data.sitePerms) ? data.sitePerms : {};
  data.sitePerms = {};
  for (const [k, v] of Object.entries(sp)) {
    const m = /^(https?:\/\/[^|\s/]+)\|([A-Za-z+-]+)$/.exec(k);
    if (!m || typeof v !== 'boolean' || !PERM_LABELS[m[2]]) continue;
    data.sitePerms[k] = v; permDecisions.set(`main|${k}`, v);
  }
}
function askSite(req) {
  return new Promise((resolve) => {
    const wcId = req.wc && !req.wc.isDestroyed() ? req.wc.id : null;
    const tab = wcId != null ? tabByWc.get(wcId) : null;
    if (wcId == null) return resolve({ ok: false });
    const same = req.kind === 'perm' && askQueue.find((q) => q.kind === 'perm' && q.wcId === wcId && q.keys.join() === req.keys.join());
    if (same) { same.resolvers.push(resolve); return; }
    if (askQueue.filter((q) => q.wcId === wcId).length >= 20) return resolve({ ok: false }); // a site flooding you with questions
    askQueue.push({ ...req, wc: undefined, id: ++askSeq, wcId, tabId: tab ? tab.id : null, host: new URL(req.origin).host, resolvers: [resolve] });
    askPump();
  });
}
function askFinish(q, ok, remember) {
  const i = askQueue.indexOf(q);
  if (i === -1) return;
  askQueue.splice(i, 1);
  if (remember) for (const k of q.keys) rememberPerm(k, ok);
  for (const r of q.resolvers) r({ ok });
  // Other questions now answered by what you chose to remember (dangerous files always ask).
  for (const o of [...askQueue]) {
    if (o.danger && ok) continue;
    if (o.keys.some((k) => permDecisions.get(k) === false)) askFinish(o, false, false);
    else if (o.keys.every((k) => permDecisions.get(k) === true) && !o.danger) askFinish(o, true, false);
  }
}
function askDrop(test) { for (const q of [...askQueue]) if (test(q)) askFinish(q, false, false); askPump(); }
function askBounds() {
  const q = askShown;
  const height = !q ? 166 : q.kind === 'download' ? (q.danger ? 226 : 172) : 166;
  return { x: Math.round(contentRect.x + 10), y: Math.round(contentRect.y + 8), width: 380, height };
}
function askPump() {
  if (!win || win.isDestroyed() || !overlay) return;
  const visible = (q) => q.tabId == null || q.tabId === activeId || (split && split.includes(q.tabId)) || (peek && q.tabId === peek.tab.id);
  if (overlayMode === 'tabcard') closeOverlay(false);
  if (overlayMode === 'perm') {
    if (askShown && askQueue.includes(askShown) && visible(askShown)) return;
    closeOverlay(false);
  }
  if (overlayMode) return; // another panel is open: ask once it closes
  const login = signins.find(visible);
  if (login) { signinShown = login; openOverlay('signin', { host: login.host, realm: login.realm, secure: login.secure, again: login.again }); return; }
  const q = askQueue.find(visible);
  if (!q) { // "Save password?" comes back if something else took its place before you answered
    if (pwSaveState && Date.now() - pwSaveState.at > 3 * 60000) pwSaveState = null;
    if (pwSaveState && visible(pwSaveState)) showPwSave();
    return;
  }
  askShown = q;
  q.shownAt = Date.now();
  const [icon, text] = q.kind === 'download' ? ['download', ''] : PERM_ASK[q.what] || ['shield', PERM_LABELS[q.what] || q.what];
  openOverlay('perm', {
    id: q.id, kind: q.kind, host: q.host, icon, text, file: q.file || '', size: q.size || 0, danger: !!q.danger,
    canRemember: !q.danger, privateTab: q.sesKey !== 'main', more: askQueue.filter((o) => o !== q && visible(o)).length,
  }, askBounds());
}
function askAnswer(id, answer, remember) {
  const q = askShown;
  if (!q || q.id !== id || overlayMode !== 'perm') return;
  if (answer === 'allow' && Date.now() - q.shownAt < 600) return; // a click meant for the page, not for this card
  closeOverlay(false);
  askFinish(q, answer === 'allow', !!remember && answer !== 'dismiss' && !q.danger);
  askPump();
}

function hardenSession(ses, sesKey = 'main') {
  if (hardened.has(ses)) return ses;
  hardened.add(ses);
  sessionKeys.set(ses, sesKey);
  // Permission *checks* (e.g. device labels, permissions.query) must not report "granted"
  // for anything the user hasn't actually allowed. Electron's default approves every check.
  ses.setPermissionCheckHandler((_wc, permission, requestingOrigin, details) => {
    if (AUTO_GRANT.includes(permission)) return true;
    if (permission === 'notifications') { const n = notifyAllowed(_wc); if (n !== null) return n; }
    if (permission === 'media') {
      const m = details && details.mediaType;
      return mediaKinds(m === 'video' || m === 'audio' ? [m] : []).some((k) => permDecisions.get(`${sesKey}|${requestingOrigin}|${k}`) === true);
    }
    return permDecisions.get(`${sesKey}|${requestingOrigin}|${permission}`) === true;
  });
  ses.setUserAgent(cleanUA(ses.getUserAgent()));
  ses.setProxy(proxyConfig).catch(() => {}); // the VPN, if it's on
  ses.setSpellCheckerEnabled(settings().spellcheck);
  ses.protocol.handle('vanta', vantaProtocol);
  ses.registerPreloadScript({ type: 'frame', filePath: path.join(__dirname, 'preload-procedural.js') });
  ses.registerPreloadScript({ type: 'frame', filePath: PAGE_PRELOAD });
  ses.registerPreloadScript({ type: 'frame', filePath: path.join(__dirname, 'preload-youtube.js') });
  if (blocker) attachBlocker(ses); else installRequestPipeline(ses);

  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    if (AUTO_GRANT.includes(permission)) return callback(true);
    if (permission === 'notifications') { const n = notifyAllowed(wc); if (n !== null) return callback(n); }
    if (!PERM_TEXT[permission]) return callback(false);
    let origin = '';
    try { origin = new URL(details.requestingUrl).origin; } catch { return callback(false); }
    if (!/^https?:/.test(origin)) return callback(false);
    const kinds = permission === 'media' ? mediaKinds(details.mediaTypes) : [permission];
    const keys = kinds.map((k) => `${sesKey}|${origin}|${k}`); // private tabs never share decisions with normal tabs
    if (keys.some((k) => permDecisions.get(k) === false)) return callback(false);
    if (keys.every((k) => permDecisions.get(k) === true)) return callback(true);
    askSite({ wc, origin, kind: 'perm', keys, what: kinds.join('+'), sesKey }).then((r) => callback(r.ok));
  });

  ses.on('will-download', (_e, item, wc) => {
    const name = item.getFilename();
    const ext = path.extname(name).toLowerCase();
    const base = path.basename(name, path.extname(name)) || 'download';
    const dangerous = DANGEROUS_EXT.has(ext);
    let page = '';
    try { page = wc && !wc.isDestroyed() ? wc.getURL() : ''; } catch { /* gone */ }
    let origin = '';
    try { origin = new URL(/^https?:/i.test(page) ? page : item.getURL()).origin; } catch { /* none */ }
    const bad = item.getURLChain().concat(page).map((u) => threatFor(u)).find(Boolean);
    if (bad) {
      item.cancel();
      if (ui && !ui.isDestroyed()) ui.send('ui:toast', `Blocked ${name}: it comes from a site known for ${bad === 'phishing' ? 'scams' : 'malware'}.`);
      return;
    }
    const byUser = item.getURLChain().concat(item.getURL()).some((u) => (userDownloads.get(u) || 0) > Date.now()); // "Save image…" and the like
    for (const u of item.getURLChain().concat(item.getURL())) userDownloads.delete(u);
    const site = /^https?:/.test(origin) && !/^vanta:/i.test(page) && !byUser;
    const key = `${sesKey}|${origin}|downloads`;
    if (site && permDecisions.get(key) === false) {
      item.cancel();
      if (Date.now() - (dlBlockedToast.get(origin) || 0) > 10000) { dlBlockedToast.set(origin, Date.now()); if (ui && !ui.isDestroyed()) ui.send('ui:toast', `Blocked a download from ${new URL(origin).host}`); }
      return;
    }
    if (!site || (!dangerous && permDecisions.get(key) === true)) {
      // Started by you in Vanta, or from a site you always allow.
      const target = freeName(downloadDir(), base, ext);
      if (dangerous) item.setSaveDialogOptions({ title: `⚠ "${base}${ext}" can run code on your PC — save only if you trust it`, defaultPath: target });
      else if (settings().askWhereToSave) item.setSaveDialogOptions({ title: 'Save download', defaultPath: target });
      else item.setSavePath(target);
      trackDownload(item, target, null);
      return;
    }
    // Ask first. Until you answer, the download waits, paused, in a folder of Vanta's own.
    const stage = path.join(PENDING_DIR(), crypto.randomBytes(8).toString('hex'));
    try { fs.mkdirSync(stage, { recursive: true }); } catch { item.cancel(); return; }
    item.setSavePath(path.join(stage, base + ext));
    item.pause();
    const dropStage = () => fs.promises.rm(stage, { recursive: true, force: true }).catch(() => {});
    item.once('done', (_ev, state) => { if (state !== 'completed') setTimeout(dropStage, 500); });
    askSite({ wc, origin, kind: 'download', keys: [key], file: base + ext, size: item.getTotalBytes(), danger: dangerous, sesKey }).then(async (r) => {
      const st = item.getState();
      if (!r.ok) { if (st === 'progressing') item.cancel(); else dropStage(); return; }
      if (st === 'cancelled' || st === 'interrupted') { dropStage(); return; }
      let target = freeName(downloadDir(), base, ext);
      if (settings().askWhereToSave) {
        const s = await dialog.showSaveDialog(win, { title: 'Save download', defaultPath: target }).catch(() => ({ canceled: true }));
        if (s.canceled || !s.filePath) { if (item.getState() === 'progressing') item.cancel(); else dropStage(); return; }
        target = s.filePath;
      }
      trackDownload(item, target, stage);
      if (item.getState() === 'progressing') item.resume();
    });
  });
  return ses;
}

// ───────────────────────────── dangerous sites ─────────────────────────────
// Public lists of known malware and scam (phishing) sites, refreshed twice a day and checked on this PC.
const safety = require('./safety');
const mixerPage = require('./mixer');
let threats = null;
const dangerExceptions = new Set(); // sites you chose to open anyway, until Vanta restarts
function threatFor(url) {
  if (!threats || !settings().safeBrowsing || !url) return null;
  let host = '';
  try { const u = new URL(url); if (!/^(https?|wss?):$/.test(u.protocol)) return null; host = u.hostname; } catch { return null; }
  if (!host || isLocalHost(host) || dangerExceptions.has(host)) return null;
  return threats.lookup(host);
}
async function initThreats() {
  threats = new safety.ThreatLists(path.join(app.getPath('userData'), 'SafeBrowsing'), (u) => net.fetch(u, { cache: 'no-store' }));
  await threats.load();
  const tick = () => { if (settings().safeBrowsing && threats.stale()) threats.update().then(() => broadcastSettings()).catch(() => {}); };
  setTimeout(tick, 8000);
  setInterval(tick, 3 * 3600 * 1000);
}
function showDangerPage(tab, url, kind, target = '') {
  if (!tab.view || tab.view.webContents.isDestroyed()) return;
  tab.view.webContents.loadURL(`vanta://error/?code=danger&danger=${kind}&url=${encodeURIComponent(url)}${target ? `&target=${encodeURIComponent(target)}` : ''}`);
}

// ── Lookalike sites (paypa1.com, аpple.com, paypal.com.secure-login.info) ──
const { Lookalikes } = require('./lookalike');
const lookalikes = new Lookalikes();
let lookalikeOwnAt = 0;
function refreshLookalikeOwn() {
  lookalikeOwnAt = Date.now();
  const own = new Map();
  for (const h of historyMap.values()) {
    const d = getDomain(h.url || '');
    if (d) own.set(d, (own.get(d) || 0) + (h.visits || 1));
  }
  const list = [...own].filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]).slice(0, 400).map(([d]) => d);
  try { const pv = getVault(); if (!pv.error) for (const e of pv.entries) { const d = getDomain(e.origin); if (d) list.push(d); } } catch { /* no vault */ }
  lookalikes.setOwn(list);
}
function lookalikeFor(url) {
  if (!settings().lookalikeWarn) return null;
  let host = '';
  try { const u = new URL(url); if (!/^https?:$/.test(u.protocol)) return null; host = u.hostname; } catch { return null; }
  if (!host || isLocalHost(host)) return null;
  const site = getDomain(host) || host;
  if ((data.lookalikeOk || []).includes(site) || dangerExceptions.has(host)) return null;
  if (Date.now() - lookalikeOwnAt > 10 * 60000) refreshLookalikeOwn();
  try { return lookalikes.check(url); } catch { return null; }
}

// ───────────────────────────── antivirus check for downloads ─────────────────────────────
// Windows Defender scans each finished download when it's your antivirus. With another antivirus
// (it checks files itself as they're saved), Vanta says which one protects you and notices removed files.
let avInfo = { checked: false, defender: false, other: '', exe: '' };
let avReady = null;
// Which antivirus is on is asked of Windows (through PowerShell) only when it's first needed: a download
// to check, Safety check or Settings, not at every start.
const ensureAntivirus = () => avReady || initAntivirus();
function initAntivirus() {
  avReady = safety.antivirusProducts().catch(() => []).then((list) => {
    const on = list.filter((p) => p.on);
    const def = on.some((p) => /defender/i.test(p.name));
    avInfo = { checked: true, defender: def, other: (on.find((p) => !/defender/i.test(p.name)) || {}).name || '', exe: def ? safety.findMpCmdRun() : '' };
    broadcastSettings();
  });
  return avReady;
}
async function scanDownload(d) {
  if (!settings().scanDownloads || !d.path) return;
  await ensureAntivirus();
  const toast = (m) => { if (ui && !ui.isDestroyed()) ui.send('ui:toast', m); };
  if (!fs.existsSync(d.path)) { d.scan = 'removed'; pushStateSoon(); toast(`${d.name} was removed by ${avInfo.other || 'your antivirus'}.`); return; }
  if (avInfo.defender && avInfo.exe) {
    d.scan = 'scanning'; pushStateSoon();
    const r = await safety.defenderScan(avInfo.exe, d.path);
    if (r.result === 'threat') {
      try { fs.unlinkSync(d.path); } catch { /* Defender may have taken it already */ }
      d.scan = 'threat';
      toast(`Windows Defender found a threat${r.name ? ` (${r.name})` : ''} in ${d.name}, so Vanta deleted it.`);
    } else if (r.result === 'clean') {
      d.scan = 'clean';
      toast(`Downloaded ${d.name} · Windows Defender: no threats found`);
    } else d.scan = '';
  } else d.scan = '';
  pushStateSoon();
  // A real-time antivirus can remove a file a moment after it's written.
  setTimeout(() => {
    if (d.scan === 'threat' || fs.existsSync(d.path)) return;
    d.scan = 'removed'; pushStateSoon();
    toast(`${d.name} was removed by ${avInfo.defender ? 'Windows Defender' : avInfo.other || 'your antivirus'}.`);
  }, 4000);
}

// ───────────────────────────── forget sites when you close them ─────────────────────────────
// Cookies and site data of a site are deleted ~15 s after its last tab closes, so you're signed out
// and it can't recognize you next time. Off, only sites you choose, or all sites except ones you keep.
const FORGET_DELAY = Number(process.env.VANTA_FORGET_DELAY_MS) || 15000;
const forgetTimers = new Map();
let lastOpenSites = new Set();
function siteKeyOf(url) {
  try { const u = new URL(url); if (!/^https?:$/.test(u.protocol)) return ''; return getDomain(u.hostname) || u.hostname; } catch { return ''; }
}
function shouldForget(site) {
  const m = settings().forgetMode;
  if (!site) return false;
  if (m === 'chosen') return data.forgetSites.includes(site);
  if (m === 'all') return !data.keepSites.includes(site);
  return false;
}
function openSites() {
  const s = new Set();
  for (const tb of tabs) if (!tb.private && !tb.partition) { const k = siteKeyOf(readerSourceOf(tb.url)); if (k) s.add(k); }
  return s;
}
function noteSiteOrigin(url) {
  const site = siteKeyOf(url);
  if (!site) return;
  let origin = '';
  try { origin = new URL(url).origin; } catch { return; }
  const list = data.siteOrigins[site] || (data.siteOrigins[site] = []);
  if (list.includes(origin)) return;
  list.push(origin); if (list.length > 12) list.shift();
  const keys = Object.keys(data.siteOrigins);
  if (keys.length > 3000) delete data.siteOrigins[keys[0]];
  saveSoon();
}
function forgetCheck() {
  const now = openSites();
  for (const site of lastOpenSites) {
    if (now.has(site) || !shouldForget(site) || forgetTimers.has(site)) continue;
    forgetTimers.set(site, setTimeout(() => {
      forgetTimers.delete(site);
      if (!openSites().has(site) && shouldForget(site)) clearSiteData(site).catch(() => {});
    }, FORGET_DELAY));
  }
  for (const site of now) { const tm = forgetTimers.get(site); if (tm) { clearTimeout(tm); forgetTimers.delete(site); } }
  lastOpenSites = now;
}
async function clearSiteData(site) {
  if (!tabSes || !site) return 0;
  let n = 0;
  const cookies = await tabSes.cookies.get({}).catch(() => []);
  for (const c of cookies) {
    const d = String(c.domain || '').replace(/^\./, '');
    if ((getDomain(d) || d) !== site) continue;
    await tabSes.cookies.remove(`${c.secure ? 'https' : 'http'}://${d}${c.path || '/'}`, c.name).catch(() => {});
    n++;
  }
  const origins = new Set([`https://${site}`, `http://${site}`, `https://www.${site}`, `http://www.${site}`, ...(data.siteOrigins[site] || [])]);
  const storages = ['localstorage', 'indexdb', 'serviceworkers', 'cachestorage', 'filesystem', 'websql', 'shadercache'];
  for (const origin of origins) await tabSes.clearStorageData({ origin, storages }).catch(() => {});
  debug(`forgot ${site}: ${n} cookies`);
  return n;
}
// At start: sites that should have been forgotten (after a crash, or a change of setting).
async function forgetSweep() {
  if (!tabSes || settings().forgetMode === 'off') return;
  const open = openSites();
  const sites = new Set();
  for (const c of await tabSes.cookies.get({}).catch(() => [])) { const d = String(c.domain || '').replace(/^\./, ''); sites.add(getDomain(d) || d); }
  for (const site of sites) if (site && !open.has(site) && shouldForget(site)) await clearSiteData(site);
  lastOpenSites = open;
}

// ───────────────────────────── feedback ─────────────────────────────
// Sent only when you press Send: what you typed, your email if you gave one, and (if you leave the box
// ticked) Vanta's and Windows' version numbers. Nothing about your browsing.
// Donations go through Ko-fi. Opening the page sends nothing else; it's just a normal tab.
const SUPPORT_URL = 'https://ko-fi.com/vantabrowser';
function openSupport() { createTab(SUPPORT_URL); }
const FEEDBACK_URL = process.env.VANTA_FEEDBACK_URL || 'https://vanta-browser-iota.vercel.app/api/feedback'; // the override is for tests
let feedbackSentAt = 0;
const feedbackInfo = () => ({ version: app.getVersion(), os: `Windows ${process.getSystemVersion()}`, arch: process.arch });
function openFeedback() { openOverlay('feedback', { info: feedbackInfo() }); }
async function sendFeedback(p) {
  const reply = (r) => { if (overlayMode === 'feedback') overlay.webContents.send('ov:feedbackResult', r); };
  const kind = ['bug', 'idea', 'other'].includes(p && p.kind) ? p.kind : 'other';
  const message = typeof (p && p.message) === 'string' ? p.message.trim().slice(0, 5000) : '';
  const email = typeof (p && p.email) === 'string' ? p.email.trim().slice(0, 200) : '';
  if (message.length < 3) return reply({ ok: false, error: 'Write a few words first.' });
  if (email && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) return reply({ ok: false, error: 'That email address doesn’t look right. Fix it or leave it empty.' });
  if (Date.now() - feedbackSentAt < 20000) return reply({ ok: false, error: 'You just sent feedback. Try again in a few seconds.' });
  try {
    const body = JSON.stringify({ kind, message, email, info: p.includeInfo ? feedbackInfo() : null });
    const req = (tabSes || session.defaultSession).fetch(FEEDBACK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, cache: 'no-store', credentials: 'omit' });
    const res = await Promise.race([req, new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 15000))]);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    feedbackSentAt = Date.now();
    reply({ ok: true });
  } catch (e) {
    debug('feedback', e.message);
    reply({ ok: false, error: vpnCurrent() && vpnStatus.state === 'error' ? 'Couldn’t send it: your VPN isn’t working right now.' : 'Couldn’t send it. Check your connection and try again; your text is still here.' });
  }
}

// ───────────────────────────── site controls (the lock icon) ─────────────────────────────
const SITE_PERMS = ['camera', 'microphone', 'geolocation', 'notifications', 'clipboard-read', 'downloads'];
function siteInfoData() {
  const tb = activeTab();
  if (!tb) return null;
  const url = readerSourceOf(tb.url);
  const web = /^https?:/.test(url);
  let origin = '';
  try { origin = new URL(url).origin; } catch { /* none */ }
  const sesKey = tb.partition || 'main';
  const site = siteKeyOf(url);
  const kinds = [...SITE_PERMS];
  for (const k of permDecisions.keys()) {
    const [sk, o, perm] = k.split('|');
    if (sk === sesKey && o === origin && !kinds.includes(perm) && PERM_LABELS[perm]) kinds.push(perm);
  }
  const host = getHostname(url) || '';
  return {
    web, host, origin, site, secure: url.startsWith('https:'), private: !!tb.private, app: !!tb.partition && !tb.private,
    danger: web && threats && settings().safeBrowsing && dangerExceptions.has(host) ? threats.lookup(host) : null,
    perms: [...kinds.map((id) => {
      const v = permDecisions.get(`${sesKey}|${origin}|${id}`);
      return { id, label: PERM_LABELS[id] || id, icon: (PERM_ASK[id] || ['download'])[0], value: v === true ? 'allow' : v === false ? 'block' : 'ask' };
    }), { id: 'javascript', label: 'JavaScript', icon: 'code', value: data.jsBlocked.includes(host) ? 'block' : 'allow', noAsk: true }],
    forget: { mode: settings().forgetMode, on: shouldForget(site), available: !tb.private && !tb.partition },
    changed: !!sitePanelChanged,
  };
}
let sitePanelChanged = false;
function openSitePanel(rect) {
  const d = siteInfoData();
  if (!d || !d.web) return;
  sitePanelChanged = false;
  openOverlay('site', { anchor: rect, data: d });
}
const refreshSitePanel = () => { if (overlayMode === 'site') overlay.webContents.send('ov:update', siteInfoData()); };
async function sitePanelAction(kind, a, b) {
  const d = siteInfoData();
  if (overlayMode !== 'site' || !d || !d.web) return;
  const tb = activeTab();
  const sesKey = tb.partition || 'main';
  if (kind === 'perm' && a === 'javascript') {
    if (!['allow', 'block'].includes(b) || !d.host) return;
    data.jsBlocked = data.jsBlocked.filter((h) => h !== d.host);
    if (b === 'block') data.jsBlocked.push(d.host);
    saveSoon(); broadcastSettings();
    sitePanelChanged = true;
  } else if (kind === 'perm') {
    if (!d.perms.some((p) => p.id === a) || !['ask', 'allow', 'block'].includes(b)) return;
    const key = `${sesKey}|${d.origin}|${a}`;
    if (b === 'ask') forgetPerm(key); else rememberPerm(key, b === 'allow');
    sitePanelChanged = true;
  } else if (kind === 'forget') {
    if (!d.forget.available || !d.site) return;
    const on = a;
    if (settings().forgetMode === 'all') {
      data.keepSites = data.keepSites.filter((x) => x !== d.site);
      if (!on) data.keepSites.push(d.site);
    } else {
      data.forgetSites = data.forgetSites.filter((x) => x !== d.site);
      if (on) { data.forgetSites.push(d.site); if (settings().forgetMode === 'off') setSetting('forgetMode', 'chosen', { trusted: true }); }
    }
    saveSoon(); broadcastSettings();
  } else if (kind === 'clear') {
    if (!d.forget.available || !d.site) return;
    const n = await clearSiteData(d.site);
    if (ui && !ui.isDestroyed()) ui.send('ui:toast', `Cleared cookies and site data for ${d.site}${n ? ` (${n} cookie${n === 1 ? '' : 's'})` : ''}`);
    sitePanelChanged = true;
  }
  refreshSitePanel();
}

// ───────────────────────────── reader view ─────────────────────────────
// Mozilla's Readability (the engine behind Firefox's Reader View) runs in a separate, private world of
// the page, so the page can't see or change it. The article is shown on Vanta's own reader page.
const READER_SRC = (() => {
  try {
    const dir = path.dirname(require.resolve('@mozilla/readability/package.json'));
    return { full: fs.readFileSync(path.join(dir, 'Readability.js'), 'utf8'), check: fs.readFileSync(path.join(dir, 'Readability-readerable.js'), 'utf8') };
  } catch { return null; }
})();
const READER_WORLD = 1009;
const readerStore = new Map(); // id → { url, article }
function readerSourceOf(url) {
  if (!String(url || '').startsWith('vanta://reader/')) return url;
  try { const r = readerStore.get(new URL(url).searchParams.get('id')); return r ? r.url : url; } catch { return url; }
}
async function checkReaderable(tab) {
  const wc = tab.view && tab.view.webContents && !tab.view.webContents.isDestroyed() ? tab.view.webContents : null;
  if (!wc || !READER_SRC) return;
  const url = wc.getURL();
  let ok = false;
  if (/^https?:/.test(url)) {
    try { ok = !!(await wc.executeJavaScriptInIsolatedWorld(READER_WORLD, [{ code: `${READER_SRC.check}\n;isProbablyReaderable(document, { minContentLength: 180, minScore: 20 })` }])); } catch { ok = false; }
  }
  if (tab.readerable !== ok) { tab.readerable = ok; pushStateSoon(); }
}
async function toggleReader(tab = activeTab()) {
  if (!tab || !tab.view) return;
  const wc = tab.view.webContents;
  if (tab.url.startsWith('vanta://reader/')) {
    const src = readerSourceOf(tab.url);
    if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack(); else if (/^https?:/.test(src)) wc.loadURL(src);
    return;
  }
  if (!/^https?:/.test(tab.url) || !READER_SRC) return;
  let a = null;
  try {
    a = await wc.executeJavaScriptInIsolatedWorld(READER_WORLD, [{ code: `(() => { ${READER_SRC.full}\n; const a = new Readability(document.cloneNode(true), { charThreshold: 250 }).parse();
      return a && { title: String(a.title || document.title || ''), byline: String(a.byline || ''), siteName: String(a.siteName || ''), content: String(a.content || ''), length: Number(a.length) || 0, lang: String(document.documentElement.lang || ''), dir: String(a.dir || '') }; })()` }]);
  } catch { a = null; }
  if (!a || !a.content || a.content.length > 4e6) { if (ui && !ui.isDestroyed()) ui.send('ui:toast', 'Reader view isn’t available for this page'); return; }
  const id = crypto.randomBytes(9).toString('hex');
  readerStore.set(id, { url: tab.url, article: a });
  while (readerStore.size > 30) readerStore.delete(readerStore.keys().next().value);
  wc.loadURL(`vanta://reader/?id=${id}`);
}

// ───────────────────────────── VPN ─────────────────────────────
// Sends all browsing (every tab, private tabs and apps) through a server from the user's VPN provider.
// If that server can't be used, pages fail to load instead of quietly going direct: nothing leaks.
// Passwords are stored encrypted (Windows DPAPI), like saved site passwords.
const KILL_PROXY = { mode: 'fixed_servers', proxyRules: 'http://127.0.0.1:9' }; // nothing listens there
const VPN_FAIL_CODES = new Set([-115, -120, -127, -130, -136]); // proxy refused, unreachable, auth or certificate errors
let proxyConfig = { mode: 'system' };
let vpnBridge = null; // local SOCKS5 bridge, for SOCKS5 servers that need a login
const vpnStatus = { state: 'off', error: '' }; // off | on | error
const vpnPlace = (s) => {
  const str = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, '').trim().slice(0, n) : '');
  const cc = str(s.cc, 2).toLowerCase();
  return { country: str(s.country, 40), city: str(s.city, 40), cc: /^[a-z]{2}$/.test(cc) ? cc : '' };
};
function sanitizeVpn() {
  const v = data.vpn && typeof data.vpn === 'object' ? data.vpn : {};
  // Servers added by the old built-in Mullvad option (removed in 0.9.5) are dropped.
  const servers = (Array.isArray(v.servers) ? v.servers : []).filter((s) => s && typeof s.id === 'string' && /^[a-z0-9]{4,20}$/.test(s.id) && !s.provider)
    .map((s) => { const r = vpnLib.validateServer({ ...s, pass: '' }).server; return r ? { ...r, id: s.id, pass: typeof s.pass === 'string' ? s.pass : '', ...vpnPlace(s) } : null; })
    .filter(Boolean);
  const kept = servers.some((s) => s.id === v.current);
  const current = kept ? v.current : (servers[0] ? servers[0].id : null);
  // If the server in use was dropped, turn the VPN off rather than quietly switching to another server.
  data.vpn = { on: !!v.on && kept, current, servers };
  if (Array.isArray(v.servers) && v.servers.length !== servers.length) setTimeout(() => saveSoon(), 0); // write the cleaned list back
}
const vpnCurrent = () => (data.vpn && data.vpn.on ? data.vpn.servers.find((s) => s.id === data.vpn.current) || null : null);
const vpnNeedsBridge = (s) => !!s && s.type === 'socks5' && !!(s.user || s.pass);
function vpnSecret(s) {
  if (!s || !s.pass) return '';
  try { return safeStorage.decryptString(Buffer.from(s.pass, 'base64')); } catch { return ''; }
}
function vpnPublic() {
  const v = data.vpn; const s = vpnCurrent();
  return {
    on: v.on, current: v.current, state: vpnStatus.state, error: vpnStatus.error, server: s ? s.name : '', pc: pcScanPublic(),
    servers: v.servers.map((x) => ({ id: x.id, name: x.name, type: x.type, host: x.host, port: x.port, user: x.user, hasPass: !!x.pass, country: x.country || '' })),
  };
}
async function vpnApply() {
  const s = vpnCurrent();
  let cfg = { mode: 'system' };
  vpnStatus.error = '';
  if (vpnNeedsBridge(s)) {
    if (!vpnBridge) {
      try {
        vpnBridge = await vpnLib.startSocksBridge(() => {
          const c = vpnCurrent();
          return c ? { host: c.host, port: c.port, user: c.user, pass: vpnSecret(c) } : null;
        }, (e) => vpnFailed(`The VPN server: ${e.message}`));
      } catch (e) { vpnBridge = null; vpnStatus.error = `Couldn’t start the VPN connection (${e.message}).`; }
    }
    cfg = vpnBridge ? { mode: 'fixed_servers', proxyRules: `socks5://127.0.0.1:${vpnBridge.port}` } : KILL_PROXY;
  } else if (s) {
    const host = s.host.includes(':') && !s.host.startsWith('[') ? `[${s.host}]` : s.host;
    cfg = { mode: 'fixed_servers', proxyRules: `${s.type}://${host}:${s.port}` };
  }
  if (!vpnNeedsBridge(s) && vpnBridge) { vpnBridge.close(); vpnBridge = null; }
  proxyConfig = cfg;
  vpnStatus.state = s ? (vpnStatus.error ? 'error' : 'on') : 'off';
  // The default session draws Vanta's own window, which loads site icons: those go through the VPN too.
  await Promise.all([...hardened, session.defaultSession].map((ses) => ses.setProxy(cfg).then(() => Promise.all([ses.closeAllConnections(), ses.clearAuthCache()])).catch(() => {})));
  for (const wc of webContents.getAllWebContents()) applyWebRtcPolicy(wc);
  vpnChanged();
}
function vpnChanged() {
  pushStateSoon(); broadcastSettings();
  if (overlayMode === 'vpn') setTimeout(() => vpnCheckIp(), 400);
  refreshVpnPanel();
}
let vpnToastAt = 0;
function vpnFailed(message) {
  if (!vpnCurrent()) return;
  const was = vpnStatus.state;
  vpnStatus.state = 'error'; vpnStatus.error = message;
  if (was !== 'error' || Date.now() - vpnToastAt > 60000) {
    vpnToastAt = Date.now();
    if (ui && !ui.isDestroyed()) ui.send('ui:toast', `VPN problem: ${message} Pages won’t load until it works again or you turn the VPN off.`);
  }
  vpnChanged();
}
function vpnLoaded() { if (vpnCurrent() && vpnStatus.state === 'error') { vpnStatus.state = 'on'; vpnStatus.error = ''; vpnChanged(); } }
// With the VPN on, WebRTC (video calls) may only use the VPN too, so it can't reveal your real address.
function applyWebRtcPolicy(wc) {
  try {
    if (wc.isDestroyed() || !hardened.has(wc.session)) return;
    wc.setWebRTCIPHandlingPolicy(vpnCurrent() ? 'disable_non_proxied_udp' : 'default');
  } catch { /* not a page */ }
}
async function vpnSet({ on, current } = {}) {
  const v = data.vpn;
  if (current !== undefined) { if (!v.servers.some((s) => s.id === current)) return false; v.current = current; }
  if (on !== undefined) v.on = !!on && !!v.current;
  saveSoon();
  await vpnApply();
  if (ui && !ui.isDestroyed()) ui.send('ui:toast', vpnCurrent() ? `VPN on: browsing through ${vpnCurrent().name}` : 'VPN off');
  return true;
}
async function vpnAddServer(arg) {
  const r = vpnLib.validateServer(arg);
  if (r.error) return { ok: false, error: r.error };
  const s = r.server;
  if (s.pass && !safeStorage.isEncryptionAvailable()) return { ok: false, error: 'Windows can’t protect the password right now, so it wasn’t saved.' };
  const test = await vpnLib.reachable(s.host, s.port);
  if (!test.ok) return { ok: false, error: test.error };
  const entry = { ...s, id: crypto.randomBytes(6).toString('hex'), pass: s.pass ? safeStorage.encryptString(s.pass).toString('base64') : '' };
  data.vpn.servers.push(entry);
  if (!data.vpn.current) data.vpn.current = entry.id;
  saveSoon();
  if (arg.use) await vpnSet({ on: true, current: entry.id }); else vpnChanged();
  return { ok: true };
}
async function vpnRemoveServer(id) {
  const v = data.vpn;
  const s = v.servers.find((x) => x.id === id);
  if (!s) return false;
  v.servers = v.servers.filter((x) => x.id !== id);
  const wasCurrent = v.current === id;
  if (wasCurrent) { v.current = v.servers[0] ? v.servers[0].id : null; if (v.on) v.on = false; }
  saveSoon();
  if (wasCurrent) await vpnApply(); else vpnChanged();
  return true;
}
// ── latency, measured while the VPN panel is open ──
const vpnLatency = new Map(); // server id → { ms, at }
let vpnMeasuring = null;
let vpnPanelTimer = 0;
const refreshVpnPanel = () => {
  if (overlayMode !== 'vpn' || vpnPanelTimer) return;
  vpnPanelTimer = setTimeout(() => { vpnPanelTimer = 0; if (overlayMode === 'vpn') overlay.webContents.send('ov:update', vpnPanelData()); }, 120);
};
function vpnMeasure(force = false) {
  if (vpnMeasuring) return vpnMeasuring;
  const stale = data.vpn.servers.filter((s) => force || !vpnLatency.has(s.id) || Date.now() - vpnLatency.get(s.id).at > 60000);
  if (!stale.length) return Promise.resolve();
  for (const s of stale) vpnLatency.delete(s.id);
  refreshVpnPanel();
  vpnMeasuring = vpnLib.pool(stale, 16, async (s) => {
    const ms = await vpnLib.latency(s.host, s.port, 1500);
    vpnLatency.set(s.id, { ms, at: Date.now() });
    refreshVpnPanel();
  }).finally(() => { vpnMeasuring = null; refreshVpnPanel(); });
  return vpnMeasuring;
}
// ── the IP address and location websites see ──
// Asked from Mullvad's public IP-check service (am.i.mullvad.net), through the VPN
// like any page, and only while the VPN panel is open. Works with any VPN.
const IP_CHECK_URL = 'https://am.i.mullvad.net/json';
let vpnIp = { key: '', at: 0, loading: false, ip: '', place: '', error: '' };
function vpnCheckIp(force = false) {
  if (!tabSes) return;
  const key = vpnCurrent() ? `${vpnCurrent().id}|${vpnStatus.state}` : 'off';
  if (!force && vpnIp.key === key && (vpnIp.loading || Date.now() - vpnIp.at < 120000)) return;
  const mine = { key, at: Date.now(), loading: true, ip: '', place: '', error: '' };
  vpnIp = mine;
  refreshVpnPanel();
  const timeout = new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 9000));
  Promise.race([tabSes.fetch(IP_CHECK_URL, { cache: 'no-store', credentials: 'omit' }).then((r) => r.json()), timeout])
    .then((j) => {
      const ip = typeof j.ip === 'string' && /^[0-9a-f.:]{3,45}$/i.test(j.ip) ? j.ip : '';
      const place = [j.city, j.country].filter((x) => typeof x === 'string' && x).map((x) => x.slice(0, 40)).join(', ');
      Object.assign(mine, { ip, place, error: ip ? '' : 'Couldn’t read the answer.' });
    })
    .catch(() => { mine.error = vpnCurrent() ? 'Couldn’t check through the VPN.' : 'Couldn’t check right now.'; })
    .finally(() => { mine.loading = false; mine.at = Date.now(); refreshVpnPanel(); });
}
// ── VPNs and proxy apps already on this PC (see pcvpn.js) ──
let pcScan = { at: 0, loading: false, vpns: [], proxies: [], apps: [] };
const pcBusy = new Map(); // app id → { want: 'on' | 'off', until } while a switch is in progress
function pcReadVpns() { try { return pcVpnLib.pcVpns(); } catch { return []; } }
function pcReadApps() { try { return pcVpnLib.installedApps(); } catch { return []; } }
function pcScanRun(force = false) {
  if (pcScan.loading || (!force && Date.now() - pcScan.at < 15000)) return pcScan.promise || Promise.resolve();
  const vpns = pcReadVpns(); const apps = pcReadApps();
  pcScan = { ...pcScan, loading: true, vpns, apps };
  const skip = vpnBridge && vpnBridge.port ? [vpnBridge.port] : [];
  pcScan.promise = pcVpnLib.scanLocalProxies(undefined, skip)
    .catch(() => [])
    .then((proxies) => {
      const was = JSON.stringify([pcScan.at > 0, pcScan.vpns, pcScan.proxies, pcScan.apps]);
      pcScan = { at: Date.now(), loading: false, vpns, proxies, apps };
      refreshVpnPanel();
      if (JSON.stringify([true, vpns, proxies, apps]) !== was) broadcastSettings(); // Settings redraws only if something changed
    });
  return pcScan.promise;
}
// While the VPN panel or a switch is waiting, re-read the network adapters every 2 seconds (cheap, no
// tools run), so turning a VPN app on or off shows up right away.
let pcWatchTimer = 0;
function pcWatch() {
  if (pcWatchTimer) return;
  pcWatchTimer = setInterval(() => {
    for (const [id, b] of pcBusy) if (Date.now() > b.until) pcBusy.delete(id);
    if (overlayMode !== 'vpn' && !pcBusy.size) { clearInterval(pcWatchTimer); pcWatchTimer = 0; return; }
    const vpns = pcReadVpns();
    if (JSON.stringify(vpns) === JSON.stringify(pcScan.vpns)) return;
    pcScan = { ...pcScan, vpns };
    for (const [id, b] of pcBusy) {
      const a = pcScan.apps.find((x) => x.id === id);
      if (a && vpns.some((v) => v.app === a.name) === (b.want === 'on')) pcBusy.delete(id);
    }
    refreshVpnPanel(); broadcastSettings();
    setTimeout(() => vpnCheckIp(true), 1500); // the address sites see has changed
  }, 2000);
}
// What the panel and Settings show: VPN apps that are on, installed VPN apps, and proxy apps not added yet.
function pcScanPublic() {
  const added = (p) => data.vpn.servers.some((s) => s.port === p.port && /^(127\.0\.0\.1|localhost)$/.test(s.host));
  const apps = pcScan.apps.map((a) => ({ ...a, on: pcScan.vpns.some((v) => v.app === a.name), busy: pcBusy.has(a.id) ? pcBusy.get(a.id).want : '' }));
  return { loading: pcScan.loading, scanned: pcScan.at > 0, vpns: pcScan.vpns, apps, proxies: pcScan.proxies.filter((p) => !added(p)) };
}
async function pcAddProxy(port) {
  const p = pcScan.proxies.find((x) => x.port === Number(port));
  if (!p) return { ok: false, error: 'That app isn’t running anymore. Scan again.' };
  return vpnAddServer({ name: p.app, type: p.type, host: p.host, port: p.port, use: true });
}
// Opens a VPN app, or switches its VPN on/off with the app's own command line. Only on a click.
async function pcAppAction(id, action) {
  const app0 = pcScan.apps.find((a) => a.id === String(id));
  if (!app0 || !['open', 'on', 'off'].includes(action)) return { ok: false, error: 'That VPN app wasn’t found. Scan again.' };
  const cmd = pcVpnLib.appCommand(app0.id, action);
  if (!cmd) return { ok: false, error: `Couldn’t find ${app0.name} on this PC anymore.` };
  if (action === 'open') {
    const err = await shell.openPath(cmd.file);
    return err ? { ok: false, error: `Couldn’t open ${app0.name}.` } : { ok: true };
  }
  pcBusy.set(app0.id, { want: action, until: Date.now() + 30000 });
  pcWatch(); refreshVpnPanel(); broadcastSettings();
  return new Promise((resolve) => execFile(cmd.file, cmd.args, { windowsHide: true, timeout: 25000 }, (e, stdout, stderr) => {
    if (!e || e.killed) return resolve({ ok: true }); // a slow app keeps connecting; the adapter watch shows when it's done
    pcBusy.delete(app0.id); refreshVpnPanel(); broadcastSettings();
    const said = String(stderr || stdout || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean);
    resolve({ ok: false, error: typeof e.code === 'string' ? `Couldn’t start ${app0.name}.` : `${app0.name} couldn’t turn ${action}${said ? `: ${said.slice(0, 120)}` : '. Open the app to check.'}` });
  }));
}function vpnPanelData() {
  const v = data.vpn; const cur = vpnCurrent();
  return {
    pc: pcScanPublic(),
    on: v.on, state: vpnStatus.state, error: vpnStatus.error, current: v.current, measuring: !!vpnMeasuring,
    ip: { loading: vpnIp.loading, ip: vpnIp.ip, place: vpnIp.place, error: vpnIp.error },
    server: cur ? { name: cur.name, city: cur.city, country: cur.country } : null,
    servers: v.servers.map((s) => {
      const l = vpnLatency.get(s.id);
      return { id: s.id, name: s.name, city: s.city || '', country: s.country || '', cc: s.cc || '', type: s.type, latency: l ? l.ms : undefined };
    }),
  };
}
function openVpnPanel(rect) {
  if (overlayMode === 'vpn') { closeOverlay(true); return; }
  openOverlay('vpn', { anchor: rect, data: vpnPanelData() });
  vpnMeasure();
  vpnCheckIp();
  pcScanRun();
  pcWatch();
}// Logs in to HTTP(S) VPN servers. A rejected login is not retried (that would loop).
app.on('login', (e, _wc, details, authInfo, callback) => {
  if (!authInfo || !authInfo.isProxy) return;
  const s = vpnCurrent();
  if (!s || vpnNeedsBridge(s)) return;
  e.preventDefault();
  const same = String(authInfo.host || '').replace(/^\[|\]$/g, '').toLowerCase() === s.host.replace(/^\[|\]$/g, '');
  if (!same) return callback();
  if (details && details.firstAuthAttempt === false) { vpnFailed('The VPN server rejected the username or password.'); return callback(); }
  if (!s.user && !s.pass) { vpnFailed('The VPN server wants a username and password.'); return callback(); }
  callback(s.user, vpnSecret(s));
});
// ── Filter lists ──
// "Full" adds uBlock Origin's annoyance lists + cookie-banner lists on top of ads & trackers.
const ENGINE_CACHE = () => path.join(app.getPath('userData'), 'shields-engine.bin');
const POPUP_CACHE = () => path.join(app.getPath('userData'), 'shields-popups.bin');
const INFO_CACHE = () => path.join(app.getPath('userData'), 'shields-engine.json');
let listsInfo = {}; // about the engine in use: { key, at, rules, version }
// A copy of the default (Full) lists built into Vanta (npm run engine), so blocking works from the very
// first page: on a first run without internet, or when the saved copy is damaged.
const BUILTIN_ENGINE = path.join(__dirname, 'assets', 'adblock-engine.bin');
const BUILTIN_POPUPS = path.join(__dirname, 'assets', 'adblock-popups.bin');
// YouTube changes its ad tricks constantly, so Vanta looks for new rules every few hours. Each list has its own
// pace (see shields.js) and unchanged ones aren't downloaded again.
const LISTS_CHECK = 3 * 3600e3;
const listsUpdatedAt = () => (blockerSource && blockerSource !== 'built-in' ? listsInfo.at || null : null);
const windowsLangs = () => { try { return [...new Set(app.getPreferredSystemLanguages().map((l) => l.toLowerCase().split('-')[0]))]; } catch { return []; } };
const listsOn = () => chosenLists({ annoyances: !!settings().annoyances, choice: data.filters.choice, custom: data.filters.custom, langs: windowsLangs() });
const listsKey = () => crypto.createHash('sha1').update(JSON.stringify([listsOn().map((l) => l.id), data.filters.mine, app.getVersion()])).digest('hex');
let store = null;
const listStore = () => store || (store = new ListStore(path.join(app.getPath('userData'), 'Filters'), (u, o) => net.fetch(u, o)));
let blockerSource = null; // 'saved' | 'built-in' | 'fresh'
let listsError = null;    // why the last download failed, for Settings

// A quick check that an engine really blocks: a well-known ad script, a normal script left alone, and
// YouTube's ad-removal scripts present (they need uBlock's resources file).
function engineProblem(e, own) { // own: your own rules block something big on purpose
  try {
    const blocked = (url, type) => e.match(AdRequest.fromRawDetails({ url, type, sourceUrl: 'https://example.com/' })).match;
    if (!blocked('https://securepubads.g.doubleclick.net/tag/js/gpt.js', 'script')) return 'the lists don’t block ads';
    const wrong = own ? '' : overblocks(e);
    if (wrong) return `the lists block normal pages (${wrong})`;
    const yt = e.getCosmeticsFilters({ url: 'https://www.youtube.com/watch?v=x', hostname: 'www.youtube.com', domain: 'youtube.com', getBaseRules: false, getInjectionRules: true, getExtendedRules: false, getRulesFromHostname: true, getRulesFromDOM: false });
    if (!yt.scripts.length) return 'the YouTube fixes are missing';
    return null;
  } catch (err) { return err.message; }
}
function readEngine(file, own) {
  try {
    const e = ElectronBlocker.deserialize(fs.readFileSync(file));
    const bad = engineProblem(e, own);
    if (bad) throw new Error(bad);
    return e;
  } catch (err) { debug('[shields] unusable lists', path.basename(file), err.message); return null; }
}
// Write to a temp file and swap it in, so a crash or full disk never leaves half a file behind.
function writeFileAtomic(file, buf) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, file);
}
function useEngine(next, source, pops) {
  const old = blocker;
  if (old && old !== next) for (const ses of hardened) { try { old.disableBlockingInSession(ses); } catch { /* not enabled */ } }
  // Which of the lists' "only for this browser" parts count for Vanta.
  const env = new Map([['env_chromium', true], ['ext_ublock', true], ['cap_user_stylesheet', true]]);
  for (const e of [next, pops]) if (e) { try { e.updateEnv(env); } catch (err) { debug('[shields] env', err.message); } }
  blocker = next; blockerSource = source; popups = pops || null;
  for (const ses of hardened) attachBlocker(ses);
  pushStateSoon();
}
const readPopups = (file) => { try { return ElectronBlocker.deserialize(fs.readFileSync(file)); } catch { return null; } };
// Runs before the first tab is made, so no page ever loads before blocking is on. Local files only:
// it never waits for the network. Fresh lists are fetched in the background afterwards.
function loadBlockerNow() {
  const cache = ENGINE_CACHE();
  if (fs.existsSync(cache)) {
    try { listsInfo = JSON.parse(fs.readFileSync(INFO_CACHE(), 'utf8')) || {}; } catch { listsInfo = {}; }
    const e = readEngine(cache, listsInfo.own);
    if (e) {
      return useEngine(e, 'saved', readPopups(POPUP_CACHE()) || readPopups(BUILTIN_POPUPS));
    }
    listsInfo = {};
    try { fs.rmSync(cache, { force: true }); } catch { /* ignore */ } // damaged or from an older Vanta
  }
  const e = readEngine(BUILTIN_ENGINE);
  if (e) useEngine(e, 'built-in', readPopups(BUILTIN_POPUPS));
  else console.error('Ad blocker: no usable lists yet, downloading.');
}

// Putting 140,000 rules together takes a moment, so it happens next to Vanta instead of freezing it.
function buildEngines(input) {
  return new Promise((resolve, reject) => {
    const inline = () => { try { resolve(buildShields(input)); } catch (e) { reject(e); } };
    let w; let done = false;
    try { w = new (require('worker_threads').Worker)(path.join(__dirname, 'shields.js'), { workerData: { shieldsBuild: input } }); } catch { inline(); return; }
    w.once('message', (m) => { done = true; w.terminate(); if (m.ok) resolve(m); else reject(new Error(m.error)); });
    w.once('error', (e) => { if (!done) { done = true; debug('[shields] worker', e.message); inline(); } });
    w.once('exit', () => { if (!done) { done = true; inline(); } });
  });
}
let listsUpdating = null;
let listsAgain = false; // something was switched while an update was running
function updateFilterLists(force) {
  if (!listsUpdating) {
    listsUpdating = doUpdateFilterLists(force).finally(() => {
      listsUpdating = null; broadcastSettings();
      if (listsAgain) { listsAgain = false; listsChanged(); }
    });
    broadcastSettings();
  }
  return listsUpdating;
}
async function doUpdateFilterLists(force) {
  const key = listsKey();
  try {
    const got = await listStore().collect(listsOn(), force);
    if (got.changed || key !== listsInfo.key || !blocker || blockerSource === 'built-in') {
      const made = await buildEngines({ texts: got.texts, resources: got.resources, mine: data.filters.mine });
      const fresh = ElectronBlocker.deserialize(made.engine), pops = ElectronBlocker.deserialize(made.popups);
      const bad = engineProblem(fresh, made.own);
      if (bad) throw new Error(bad);
      if (key !== listsKey()) { listsAgain = true; return; } // switched something meanwhile
      listsInfo = { key, at: Date.now(), rules: made.rules, own: made.own };
      writeFileAtomic(ENGINE_CACHE(), made.engine); writeFileAtomic(POPUP_CACHE(), made.popups);
      useEngine(fresh, 'fresh', pops);
      // What Vanta saved before it had its own list system.
      for (const f of ['adblock-engine-full.bin', 'adblock-engine.bin']) { try { fs.rmSync(path.join(app.getPath('userData'), f), { force: true }); } catch { /* later */ } }
    } else listsInfo.at = Date.now();
    writeFileAtomic(INFO_CACHE(), JSON.stringify(listsInfo));
    listsError = got.errors.length ? got.errors.slice(0, 3).join(', ') : null;
  } catch (e) {
    listsError = e.message; pushStateSoon();
    throw new Error(`${e.message}. Vanta keeps using the lists it has.`);
  }
}
// Something about the lists was switched: soon after (several clicks count as one) make the new set.
let changedTimer = null;
function listsChanged() {
  clearTimeout(changedTimer);
  changedTimer = setTimeout(() => {
    if (listsUpdating) { listsAgain = true; return; }
    updateFilterLists().catch((err) => { ui.send('ui:toast', `Couldn’t get the new filter lists yet: ${err.message}`); scheduleListsUpdate(60e3); });
  }, 900);
}
// Background refresh every few hours, sooner when Vanta is on its built-in copy, and after a failure it tries
// again in 1, 5, 15 and 60 minutes.
let listsTimer = null;
let listsFailures = 0;
function scheduleListsUpdate(delay) {
  clearTimeout(listsTimer);
  listsTimer = setTimeout(async () => {
    try {
      await updateFilterLists();
      listsFailures = 0;
      scheduleListsUpdate(LISTS_CHECK);
    } catch (e) {
      debug('[shields] list update failed', e.message);
      scheduleListsUpdate([60e3, 5 * 60e3, 15 * 60e3, 60 * 60e3][listsFailures++] || LISTS_CHECK);
    }
  }, delay);
  if (listsTimer.unref) listsTimer.unref();
}

// ───────────────────────────── window & tabs ─────────────────────────────
let win = null;
let ui = null;              // win.webContents (chrome UI)
let overlay = null;         // WebContentsView for palette/panels
let overlayReady = null;
let overlayMode = null;
let overlayOpenedAt = 0;
let tabSes = null;
const tabs = [];
const tabByWc = new Map();
const attached = new Set();
let activeId = null;
let split = null;           // [leftId, rightId]
let focusMode = false;
let fullscreenTab = null;
let contentRect = { x: 0, y: 82, width: 1200, height: 700 };
let nextId = 1;
const closedStack = [];
const downloads = [];
const dlItems = new Map();
let dlSeq = 0;
let suggestState = { items: [], selected: -1 };

const getTab = (id) => tabs.find((t) => t.id === id);
const activeTab = () => getTab(activeId);
const displayUrl = (url = '') => {
  if (url.startsWith(NEWTAB) || url === 'vanta://newtab') return '';
  if (url.startsWith('vanta://error')) { try { return new URL(url).searchParams.get('url') || url; } catch { return url; } }
  if (url.startsWith('vanta://reader/')) return readerSourceOf(url);
  return url;
};

// Where the window was last time, unless that's no longer on any screen (a monitor was unplugged).
function savedWindowPlace(b) {
  const size = { width: b.width || 1360, height: b.height || 860 };
  if (![b.x, b.y].every(Number.isFinite)) return size;
  const a = screen.getDisplayMatching({ x: b.x, y: b.y, ...size }).workArea;
  const w = Math.min(b.x + size.width, a.x + a.width) - Math.max(b.x, a.x);
  const topSeen = b.y >= a.y - 20 && b.y < a.y + a.height - 40; // the title bar, to drag it by
  return w > 150 && topSeen ? { ...size, x: b.x, y: b.y } : size;
}
let closeConfirmed = false;
let closeAsking = false;
const mustConfirmClose = () => settings().confirmClose && !closeConfirmed && !installingUpdate && !!win && !win.isDestroyed() && tabs.filter((t) => !t.app && !t.peek).length > 1;
function confirmClose(then) {
  if (closeAsking) return;
  closeAsking = true;
  dialog.showMessageBox(win, {
    type: 'question', buttons: ['Close Vanta', 'Cancel'], defaultId: 0, cancelId: 1, noLink: true,
    message: `Close ${tabs.filter((t) => !t.app && !t.peek).length} tabs?`, checkboxLabel: 'Don’t ask again',
  }).then((r) => {
    if (r.response !== 0) return;
    if (r.checkboxChecked) setSetting('confirmClose', false);
    closeConfirmed = true;
    then();
  }).finally(() => { closeAsking = false; });
}
// Vanta's own interface stopped (out of memory, a graphics fault): load it again instead of leaving a dead window.
let uiReloads = [];
function reviveInterface(wc, reason) {
  uiReloads = uiReloads.filter((t) => Date.now() - t < 60000);
  if (reason === 'clean-exit' || uiReloads.length >= 5) return;
  uiReloads.push(Date.now());
  setTimeout(() => { if (win && !win.isDestroyed() && !wc.isDestroyed()) wc.reload(); }, 300);
}

function createWindow() {
  const b = data.window || {};
  win = new BrowserWindow({
    ...savedWindowPlace(b),
    minWidth: 520, minHeight: 360,
    backgroundColor: look().bg,
    titleBarStyle: 'hidden',
    titleBarOverlay: { ...titleBarColors(), height: titleBarHeight() },
    title: readProfiles().list.length > 1 ? `Vanta — ${currentProfile().name}` : 'Vanta',
    show: false,
    // Vanta's own sounds may play without a click first (websites still can't).
    webPreferences: { preload: UI_PRELOAD, contextIsolation: true, sandbox: true, nodeIntegration: false, autoplayPolicy: 'no-user-gesture-required' },
  });
  ui = win.webContents;
  ui.on('render-process-gone', (_e, d) => { if (!windowShown) windowCantDraw(`the window’s page stopped (${d.reason})`); else reviveInterface(ui, d.reason); });
  ui.loadFile(path.join(__dirname, 'ui', 'index.html'));
  learnHints(ui);
  ui.on('before-input-event', (e, input) => { if (handleShortcut(input)) e.preventDefault(); });
  // Shown when it has drawn; if that never happens (graphics problems), shown anyway after 6 seconds so
  // Vanta is never left running invisibly.
  // A window that was maximized last time is maximized here, at the moment it's shown: on Windows,
  // maximizing a hidden window shows it at once, before it has drawn and without Vanta noticing.
  const markShown = () => { if (windowShown) return; windowShown = true; startStep('window shown'); try { fs.rmSync(STARTUP_REPORT, { force: true }); } catch { /* ignore */ } };
  const showNow = () => {
    if (!win || win.isDestroyed()) return;
    if (!win.isVisible()) { if (b.maximized) win.maximize(); else win.show(); }
    if (win.isVisible()) markShown();
  };
  win.once('show', markShown);
  if (process.env.VANTA_TEST_STARTUP !== 'nopaint') win.once('ready-to-show', showNow);
  setTimeout(() => { if (!windowShown) { startStep('not drawn after 6 s: shown anyway'); showNow(); } }, 6000);
  win.on('resize', () => layout());
  win.on('enter-full-screen', () => layout());
  win.on('leave-full-screen', () => layout());
  win.on('close', (e) => {
    if (mustConfirmClose()) { e.preventDefault(); confirmClose(() => win && !win.isDestroyed() && win.close()); return; }
    snapshotSession();
    sessionFrozen = true; // tabs are torn down from here on; keep this list, not an empty one
    saveNow();
  });
  // Windows shutting down, restarting (updates) or signing out: there's no normal close, so save now.
  win.on('session-end', () => { snapshotSession(); sessionFrozen = true; saveNow(); });
  win.on('closed', () => { win = null; });
  privateLockWatch();

  overlay = new WebContentsView({ webPreferences: { preload: UI_PRELOAD, contextIsolation: true, sandbox: true, nodeIntegration: false } });
  overlay.setBackgroundColor('#00000000');
  overlayReady = new Promise((r) => overlay.webContents.once('did-finish-load', () => { sendTheme(); r(); }));
  overlay.webContents.loadFile(path.join(__dirname, 'ui', 'overlay.html'));
  overlay.webContents.on('render-process-gone', (_e, d) => { if (overlayMode) closeOverlay(false); overlay.webContents.once('did-finish-load', () => sendTheme()); reviveInterface(overlay.webContents, d.reason); });
  overlay.webContents.on('before-input-event', (e, input) => { if (handleShortcut(input)) e.preventDefault(); });
  // Keep the window title as Vanta (— profile name), not the UI page's <title>.
  win.on('page-title-updated', (e) => e.preventDefault());
  // Back from Windows' Default apps page: see whether Vanta is now the default (only in that window of time).
  win.on('focus', () => { win.flashFrame(false); if (Date.now() < defaultCheckUntil) refreshDefaultBrowser(true); });
}

function createTab(url = NEWTAB, opts = {}) {
  const tab = {
    id: nextId++, url, title: url === NEWTAB ? 'New Tab' : (typeof opts.title === 'string' && opts.title.trim() ? opts.title.slice(0, 300) : '') || (historyMap.get(url) || {}).title || displayUrl(url), favicon: null, loading: true,
    private: !!opts.private, partition: opts.partition || (opts.app ? appPartition(appById(opts.app)) : null), pinned: !!opts.pinned,
    app: opts.app || null, ws: opts.app ? null : (wsById(opts.ws) ? opts.ws : data.activeWorkspace), badge: 0,
    audible: false, muted: false, blocked: 0, blockedDomains: {}, sleeping: false, lastActive: Date.now(),
    view: null, canGoBack: false, canGoForward: false, zoom: 1, upgradedFrom: null, navEntries: null,
    group: groupById(opts.group) ? opts.group : null, peek: !!opts.peek,
  };
  // A link opened from a tab in a group stays in that group.
  const opener = opts.afterActive && activeTab();
  if (opener && opener.group && !tab.app && !tab.pinned && !tab.peek && opener.ws === tab.ws && /^https?:/.test(url)) tab.group = opener.group;
  if (tab.private && !tab.partition) tab.partition = `vanta-private-${tab.id}-${Date.now()}`;
  let idx = tabs.length;
  if (opts.index != null) idx = opts.index;
  else if (opts.afterActive && activeId) idx = tabs.indexOf(activeTab()) + 1;
  tabs.splice(Math.max(0, Math.min(idx, tabs.length)), 0, tab);
  if (opts.lazy) { tab.sleeping = true; tab.loading = false; }
  else wakeTab(tab);
  if (opts.background) pushStateSoon(); else activate(tab.id);
  return tab;
}

function wakeTab(tab) {
  const ses = tab.partition ? hardenSession(session.fromPartition(tab.partition), tab.partition) : tabSes;
  const view = new WebContentsView({
    webPreferences: {
      session: ses, contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false,
      nodeIntegrationInSubFrames: true, // despite its name: also run the (sandboxed) page scripts inside frames, so embedded players are covered
      spellcheck: settings().spellcheck, safeDialogs: true, safeDialogsMessage: 'Stop this page from showing more dialogs',
      autoplayPolicy: settings().blockAutoplay ? 'document-user-activation-required' : 'no-user-gesture-required',
    },
  });
  view.setBackgroundColor(look().bg); // the theme's color until something loads, so new tabs don't flash white
  tab.view = view;
  tab.sleeping = false;
  wireTab(tab);
  const wc = view.webContents;
  // Websites that don't set a background expect white underneath (like in every other browser); on the dark
  // base they showed black text on near-black. Vanta's own pages keep the dark base.
  wc.on('did-navigate', (_e, url) => { try { view.setBackgroundColor(/^vanta:/.test(url) ? look().bg : '#ffffff'); } catch { /* closed */ } });
  if (extensions && !tab.partition) { try { extensions.addTab(wc, win); } catch { /* ignore */ } }
  if (tab.muted || mixer.muteAll) wc.setAudioMuted(true);
  const entries = tab.navEntries;
  tab.navEntries = null;
  if (entries && entries.entries.length && wc.navigationHistory.restore) {
    wc.navigationHistory.restore(entries).catch(() => wc.loadURL(tab.url));
  } else {
    wc.loadURL(tab.url).catch(() => {});
  }
}


function sleepTab(tab) {
  if (!tab.view || tab.private || tab.peek || tab.devtools || tab.id === activeId || (split && split.includes(tab.id)) || tab.audible) return;
  if (tab.app && (appById(tab.app) || {}).keepAlive) return; // apps keep running for notifications
  try {
    const nh = tab.view.webContents.navigationHistory;
    tab.navEntries = { entries: nh.getAllEntries(), index: nh.getActiveIndex() };
  } catch { tab.navEntries = null; }
  detachView(tab);
  const v = tab.view;
  tab.view = null; tab.sleeping = true; tab.loading = false;
  v.webContents.close();
  pushStateSoon();
}

// Nearly black, white or gray wouldn't show as light behind the toolbar: then Vanta's own color stays.
function tintFor(color) {
  const m = /^#([0-9a-f]{6})/i.exec(color || '');
  if (!m) return '';
  const n = parseInt(m[1], 16); const c = [n >> 16 & 255, n >> 8 & 255, n & 255];
  const max = Math.max(...c); const min = Math.min(...c);
  return max < 60 || max - min < 40 ? '' : `#${m[1].toLowerCase()}`;
}
// ── boosts: your own look for a website (see boosts.js) ──
const privateBoosts = {}; // made in a private tab: forgotten when Vanta closes
const ownKey = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
function boostHostOf(tab) { return tab && /^https?:/i.test(tab.url) && !isGoogleSignin(tab.url) ? boostHost(getHostname(tab.url)) : ''; }
function boostOf(tab) {
  const h = boostHostOf(tab);
  if (!h) return null;
  if (tab.private && ownKey(privateBoosts, h)) return privateBoosts[h];
  return ownKey(data.boosts, h) ? data.boosts[h] : null;
}
// Moving a slider changes the look many times a second: only the newest one is drawn, and the old look goes away
// after the new one is there, so nothing flickers.
async function paintBoost(tab) {
  if (tab.boostBusy) return;
  tab.boostBusy = true;
  try {
    for (;;) {
      if (!tab.view || tab.view.webContents.isDestroyed()) break;
      const wc = tab.view.webContents; const doc = tab.boostDoc; const css = boostCss(boostOf(tab));
      if (css === (tab.boostCss || '')) break;
      const old = tab.boostKey;
      let key = null;
      try { if (css) key = await wc.insertCSS(css, { cssOrigin: 'user' }); } catch (e) { if (doc === tab.boostDoc) throw e; }
      if (doc !== tab.boostDoc) continue; // another page meanwhile
      tab.boostKey = key; tab.boostCss = css;
      if (old) await wc.removeInsertedCSS(old);
    }
  } catch { /* the tab is closing */ } finally { tab.boostBusy = false; }
}
function openBoost(rect) {
  const t = activeTab(); const host = boostHostOf(t);
  if (!host || !t.view) { ui.send('ui:toast', 'Open a website first, then boost it'); return; }
  const r = rect && Number.isFinite(rect.x) && rect.width > 0 ? rect : (() => { const [w] = win.getContentSize(); return { x: w - 200, y: 44, width: 28, height: 28 }; })();
  openOverlay('boost', { anchor: r, data: { host, boost: boostOf(t) || { ...NO_BOOST }, fonts: Object.entries(BOOST_FONTS).map(([id, f]) => ({ id, name: f.name, css: f.css })), private: t.private } });
}
function boostAction(action, b) {
  const t = activeTab(); const h = boostHostOf(t);
  if (!h) return;
  if (action === 'block') { closeOverlay(false); const v = t.view && t.view.getBounds(); if (v) blockElement(t, Math.round(v.width / 2), Math.round(v.height / 2)); return; }
  if (action !== 'set') return;
  const c = cleanBoost(b);
  if (t.private) privateBoosts[h] = c;
  else { if (plainBoost(c)) delete data.boosts[h]; else data.boosts[h] = c; saveSoon(); }
  for (const x of tabs) if (boostHostOf(x) === h) paintBoost(x);
  pushStateSoon();
}

// ── sites that ask for a name and password in a window of the browser (routers, test sites) ──
const signins = []; let signinShown = null;
function endSignin(q, user, pass) {
  const i = signins.indexOf(q); if (i === -1) return;
  signins.splice(i, 1);
  try { if (user == null) q.callback(); else q.callback(user, pass); } catch { /* the page is gone */ }
}
function answerSignin(user, pass) { const q = signinShown; signinShown = null; if (q) endSignin(q, user, pass); closeOverlay(true); }
function dropSignins(tab) {
  const mine = signins.filter((q) => q.tabId === tab.id);
  const shown = mine.includes(signinShown);
  for (const q of mine) endSignin(q, null);
  if (shown) { signinShown = null; if (overlayMode === 'signin') closeOverlay(false); }
}
app.on('login', (e, wc, details, authInfo, callback) => {
  if (!authInfo || authInfo.isProxy || !wc) return;
  const tab = tabByWc.get(wc.id);
  const host = String(authInfo.host || '').toLowerCase();
  // Only the site you're opening may ask, not a picture or ad from somewhere else on it.
  if (!tab || ![tab.goingTo, tab.url].some((u) => String(getHostname(u || '') || '').toLowerCase().replace(/^\[|\]$/g, '') === host.replace(/^\[|\]$/g, ''))) return;
  e.preventDefault();
  signins.push({ tabId: tab.id, host: authInfo.port && ![80, 443].includes(authInfo.port) ? `${host}:${authInfo.port}` : host, realm: String(authInfo.realm || '').slice(0, 100), secure: /^https:/i.test((details && details.url) || ''), again: !!details && details.firstAuthAttempt === false, callback });
  askPump();
});

// ── YouTube tools (preload-youtube.js) ──
let segments = null;
const YT_KEYS = { sponsor: 'ytSkipSponsor', selfpromo: 'ytSkipSelfpromo', interaction: 'ytSkipInteraction', intro: 'ytSkipIntro', outro: 'ytSkipOutro' };
const isYoutube = (u) => /^https:\/\/(www|m)\.youtube\.com\//i.test(u || '');
function ytConfig() {
  const s = settings(); const th = theme();
  return { on: s.ytTools, skip: Object.fromEntries(Object.keys(SKIP_KINDS).map((k) => [k, s.ytTools && s[YT_KEYS[k]]])), hideShorts: s.ytTools && s.ytHideShorts, hideRecs: s.ytTools && s.ytHideRecs, speed: s.ytSpeed, a: th.a, b: th.b };
}
function ytChanged() { for (const t of tabs) if (t.view && isYoutube(t.url)) t.view.webContents.send('yt:changed', ytConfig()); }
function fromYoutube(e) { try { return tabByWc.has(e.sender.id) && e.senderFrame === e.sender.mainFrame && isYoutube(e.senderFrame.url); } catch { return false; } }

function zoomPage(tab, wc, by) {
  tab.zoom = Math.max(0.25, Math.min(5, +(wc.getZoomFactor() + by).toFixed(2)));
  wc.setZoomFactor(tab.zoom);
  pushStateSoon();
}
function wireTab(tab) {
  const wc = tab.view.webContents;
  tabByWc.set(wc.id, tab);
  const wcId = wc.id;
  const sync = () => {
    try {
      tab.canGoBack = wc.navigationHistory.canGoBack();
      tab.canGoForward = wc.navigationHistory.canGoForward();
    } catch { /* destroyed */ }
  };
  wc.on('destroyed', () => { tabByWc.delete(wcId); askDrop((q) => q.wcId === wcId); setTimeout(forgetCheck, 0); });
  wc.on('did-finish-load', () => setTimeout(() => checkReaderable(tab), 400));
  wc.on('page-title-updated', (_e, title) => {
    tab.title = title;
    if (tab.app) appTitleChanged(tab, title);
    const h = historyMap.get(tab.url);
    if (h && !tab.private) h.title = title;
    pushStateSoon();
  });
  wc.on('page-favicon-updated', (_e, favs) => {
    tab.favicon = favs && favs[0];
    if (!tab.private && tab.favicon && /^https?:/.test(tab.favicon)) {
      for (const b of allBookmarks()) if (b.url === tab.url && b.favicon !== tab.favicon) { b.favicon = tab.favicon; saveSoon(); }
    }
    const a = tab.app && appById(tab.app);
    if (a && tab.favicon && /^https:/.test(tab.favicon) && a.icon !== tab.favicon) { a.icon = tab.favicon; saveSoon(); }
    pushStateSoon();
  });
  wc.on('did-start-loading', () => { tab.loading = true; pushStateSoon(); });
  // The color a site picks for the browser around it (its theme-color). Not kept anywhere.
  wc.on('did-change-theme-color', (_e, color) => { tab.tint = tintFor(color); pushStateSoon(); });
  wc.on('did-stop-loading', () => {
    // The address typed led nowhere (it was a download, or was stopped): show the page that's really there.
    const cur = wc.getURL();
    if (cur && cur !== tab.url && !wc.isLoading()) tab.url = cur;
    tab.loading = false; tab.zoom = wc.getZoomFactor(); sync(); pushStateSoon();
    debug(`[tab ${tab.id}] loaded ${tab.url} blocked=${tab.blocked} title=${JSON.stringify(tab.title)}`);
  });
  wc.on('did-start-navigation', (e) => {
    if (e.isMainFrame && !e.isSameDocument) { tab.blocked = 0; tab.blockedDomains = {}; tab.favicon = null; }
  });
  wc.on('did-navigate', (_e, url) => {
    tab.url = url; sync();
    tab.readerable = false;
    if (!tab.private && !tab.partition) { noteSiteOrigin(url); forgetCheck(); }
    { let o = ''; try { o = new URL(url).origin; } catch { /* */ } if (askQueue.some((q) => q.wcId === wcId && q.kind === 'perm' && q.origin !== o)) askDrop((q) => q.wcId === wcId && q.kind === 'perm' && q.origin !== o); }
    if (tab.upgradedFrom && getHostname(url) !== tab.upgradedFrom.host) tab.upgradedFrom = null;
    addHistory(tab);
    pushStateSoon();
  });
  wc.on('did-navigate-in-page', (_e, url, isMainFrame) => {
    if (!isMainFrame) return;
    tab.url = url; sync(); addHistory(tab); pushStateSoon();
  });
  wc.on('did-fail-load', (_e, code, desc, validatedURL, isMainFrame) => {
    if (!isMainFrame || code === -3 || validatedURL.startsWith('vanta:')) return;
    if (code === -20 && (threatFor(validatedURL) || lookalikeFor(validatedURL))) return; // blocked as dangerous or a lookalike: the warning page is on its way
    const vpn = !!vpnCurrent() && VPN_FAIL_CODES.has(code);
    const up = tab.upgradedFrom;
    if (up && !vpn && getHostname(validatedURL) === up.host) {
      // HTTPS-Only: site has no working HTTPS. Plain HTTP is only allowed after the user
      // clicks "Continue" on the warning page (page:allowHttp), never automatically.
      tab.upgradedFrom = null;
      wc.loadURL(`vanta://error/?code=${code}&https=1&desc=${encodeURIComponent(desc)}&url=${encodeURIComponent(up.url)}`);
      return;
    }
    if (vpn) vpnFailed('Couldn’t connect through the VPN server.');
    wc.loadURL(`vanta://error/?code=${code}${vpn ? '&vpn=1' : ''}&desc=${encodeURIComponent(desc)}&url=${encodeURIComponent(validatedURL)}`);
  });
  wc.on('did-navigate', (_e, url, httpCode) => {
    if (!/^https?:/.test(url)) return;
    if (httpCode === 407 && vpnCurrent()) {
      // The VPN server refused the login: show Vanta's VPN error, not the server's own reply.
      vpnFailed('The VPN server rejected the username or password.');
      wc.loadURL(`vanta://error/?code=-115&vpn=1&desc=ERR_PROXY_AUTH_REJECTED&url=${encodeURIComponent(url)}`);
    } else if (httpCode > 0) vpnLoaded();
  });
  wc.on('render-process-gone', (_e, d) => {
    if (d.reason === 'clean-exit') return;
    wc.loadURL(`vanta://error/?code=crash&desc=${encodeURIComponent(d.reason)}&url=${encodeURIComponent(tab.url)}`);
  });
  wc.on('audio-state-changed', (e) => { tab.audible = e.audible; tab.soundAt = Date.now(); pushStateSoon(); refreshMixer(); });
  // A tab you turned down stays turned down on every page and in every player it opens.
  wc.on('did-start-navigation', (e) => { if (e.isMainFrame && !e.isSameDocument) { dropSignins(tab); tab.goingTo = e.url; } });
  wc.on('did-redirect-navigation', (e) => { if (e.isMainFrame) tab.goingTo = e.url; });
  wc.once('destroyed', () => dropSignins(tab));
  wc.on('did-navigate', (_e, url) => { tab.url = url; tab.boostKey = null; tab.boostCss = ''; tab.boostDoc = (tab.boostDoc || 0) + 1; paintBoost(tab); if (overlayMode === 'boost' && tab.id === activeId) closeOverlay(false); });
  const quiet = () => { if (volumeOf(tab) !== 1) mixerPage.setVolume(wc, volumeOf(tab)).catch(() => {}); };
  wc.on('dom-ready', quiet);
  wc.on('did-frame-finish-load', quiet);
  wc.on('media-started-playing', () => { quiet(); refreshMixer(); });
  wc.on('media-paused', () => refreshMixer());
  wc.on('did-navigate', () => pwNavigated(tab));
  wc.on('zoom-changed', (_e, dir) => zoomPage(tab, wc, dir === 'in' ? 0.1 : -0.1)); // Ctrl + mouse wheel
  wc.on('focus', () => {
    if (split && split.includes(tab.id) && activeId !== tab.id) { activeId = tab.id; layout(); pushStateSoon(); }
    // Clicking into the page dismisses panels — but not the focus bounce that follows a native
    // menu closing right as a prompt/panel opens.
    if (overlayMode && overlayMode !== 'find' && overlayMode !== 'pwsave' && overlayMode !== 'pwreuse' && overlayMode !== 'pwfill' && overlayMode !== 'perm' && Date.now() - overlayOpenedAt > 400) closeOverlay(false);
  });
  wc.on('enter-html-full-screen', () => { fullscreenTab = tab.id; win.setFullScreen(true); layout(); });
  wc.on('leave-html-full-screen', () => { fullscreenTab = null; win.setFullScreen(false); layout(); });
  wc.on('found-in-page', (_e, r) => {
    if (overlayMode === 'find') overlay.webContents.send('ov:findResult', { active: r.activeMatchOrdinal, total: r.matches });
  });
  wc.on('before-input-event', (e, input) => {
    if (tab.peek && input.type === 'keyDown' && input.key === 'Escape' && !overlayMode && fullscreenTab !== tab.id) { e.preventDefault(); closePeek(); return; }
    if (handleShortcut(input)) e.preventDefault();
  });
  wc.on('did-stop-loading', () => setTimeout(() => takeThumb(tab), 700));
  wc.setWindowOpenHandler(({ url, disposition, features, postBody }) => {
    if (/^(vanta|file):/i.test(url) && !linkAllowed(url, wc.getURL())) return { action: 'deny' };
    if (/^(mailto|tel|sms):/i.test(url)) { askOpenExternal(url); return { action: 'deny' }; }
    if (!/^(https?|about|data|blob|file|vanta|chrome-extension):/i.test(url)) return { action: 'deny' };
    if (popupAd(url, wc.getURL(), tab)) return { action: 'deny' };
    if (disposition === 'new-window' && features) {
      return { action: 'allow', overrideBrowserWindowOptions: { width: 560, height: 720, autoHideMenuBar: true, backgroundColor: '#ffffff' } };
    }
    // Shift+click: look at the link without leaving the page.
    if (disposition === 'new-window' && !postBody && settings().peek && /^https?:/i.test(url) && openPeek(url, tab)) return { action: 'deny' };
    if (tab.app) {
      // Links out of an app open as normal tabs; the app's own pages (same site) keep its sign-in.
      const a = appById(tab.app);
      const same = a && getHostname(url) && getHostname(url) === getHostname(a.url);
      createTab(url, { afterActive: true, background: disposition === 'background-tab', partition: same ? tab.partition : null });
      return { action: 'deny' };
    }
    createTab(url, { afterActive: true, background: disposition === 'background-tab', private: tab.private, partition: tab.partition });
    return { action: 'deny' };
  });
  wc.on('did-create-window', (child) => {
    popupWindowRules(child, { private: tab.private, partition: tab.partition, tab });
    const id = child.webContents.id; // "Save password?" for a sign-in window is asked on the tab that opened it
    pwPopups.set(id, tab.id);
    child.once('closed', () => pwPopups.delete(id));
  });
  wc.on('context-menu', (_e, p) => pageContextMenu(tab, wc, p));
}
// A popup window a site opened (e.g. "Sign in with Google"). It stays linked to the page that opened it,
// so it can hand the result back. Anything it opens in turn becomes a normal tab.
function popupWindowRules(child, { private: priv, partition, tab }) {
  const wc = child.webContents;
  // Ad pop-ups like to open empty first and only then go to the ad.
  if (tab) {
    const page = tab.url;
    const check = (d) => { if (d.isMainFrame !== false && !child.isDestroyed() && popupAd(d.url, page, tab)) child.destroy(); };
    wc.on('did-start-navigation', check); wc.on('will-redirect', check);
  }
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) createTab(url, { afterActive: true, private: !!priv, partition: partition || null });
    return { action: 'deny' };
  });
}

function addHistory(tab) {
  if (tab.private || !/^https?:/.test(tab.url)) return;
  const h = historyMap.get(tab.url) || { url: tab.url, title: tab.title, visits: 0, lastVisit: 0 };
  h.visits++; h.lastVisit = Date.now();
  if (tab.title && tab.title !== displayUrl(tab.url)) h.title = tab.title;
  historyMap.delete(tab.url); historyMap.set(tab.url, h);
  saveSoon();
}

function detachView(tab) {
  if (tab.view && attached.has(tab.id)) {
    try { win.contentView.removeChildView(tab.view); } catch { /* ignore */ }
    attached.delete(tab.id);
  }
  if (tab.devtools && tab.devtools.attached) {
    try { win.contentView.removeChildView(tab.devtools.view); } catch { /* ignore */ }
    tab.devtools.attached = false;
  }
}

// ── DevTools, docked inside the window next to the page (instead of a separate window) ──
const DT_GAP = 6;
function devtoolsWidth(paneWidth) {
  const want = Number(data.devtoolsWidth) || Math.round(paneWidth * 0.42);
  return Math.max(300, Math.min(want, paneWidth - 260));
}
function openDevtools(tab) {
  if (!tab || !tab.view || tab.devtools) return tab && tab.devtools;
  const wc = tab.view.webContents;
  if (wc.isDevToolsOpened()) wc.closeDevTools(); // e.g. opened undocked by something else
  const view = new WebContentsView();
  view.setBackgroundColor(settings().devtoolsTheme === 'light' ? '#ffffff' : '#282828');
  view.setBorderRadius(10);
  const dt = { view, attached: false };
  tab.devtools = dt;
  wc.setDevToolsWebContents(view.webContents);
  wc.openDevTools({ mode: 'detach', activate: true });
  view.webContents.on('did-finish-load', () => applyDevtoolsTheme(view));
  view.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') { e.preventDefault(); closeDevtools(tab); }
  });
  wc.once('devtools-closed', () => { if (tab.devtools === dt) closeDevtools(tab); });
  layout();
  setTimeout(() => { if (tab.devtools === dt && !view.webContents.isDestroyed()) view.webContents.focus(); }, 50);
  return dt;
}
// DevTools keeps its theme in its own 'ui-theme' setting; set it live from Vanta's setting.
const DT_THEME = { dark: 'dark', light: 'default', system: 'systemPreferred' };
function applyDevtoolsTheme(view) {
  const wc = view && view.webContents;
  if (!wc || wc.isDestroyed() || !wc.getURL().startsWith('devtools://')) return;
  const value = DT_THEME[settings().devtoolsTheme] || 'dark';
  view.setBackgroundColor(value === 'default' ? '#ffffff' : '#282828');
  // DevTools creates its settings a moment after the page loads, so keep trying for a few seconds.
  wc.executeJavaScript(`(async () => {
    for (let i = 0; i < 60; i++) {
      try {
        const m = await import('./core/common/common.js');
        const s = m.Settings.Settings.instance().moduleSetting('ui-theme');
        if (s.get() !== ${JSON.stringify(value)}) s.set(${JSON.stringify(value)});
        return true;
      } catch { await new Promise((r) => setTimeout(r, 100)); }
    }
    return false;
  })()`).catch(() => {});
}
function closeDevtools(tab) {
  const dt = tab && tab.devtools;
  if (!dt) return;
  tab.devtools = null;
  if (dt.attached) { try { win.contentView.removeChildView(dt.view); } catch { /* ignore */ } }
  try { if (tab.view && tab.view.webContents.isDevToolsOpened()) tab.view.webContents.closeDevTools(); } catch { /* ignore */ }
  try { if (!dt.view.webContents.isDestroyed()) dt.view.webContents.close(); } catch { /* ignore */ }
  layout();
  focusActive();
}

// ── Lock private tabs (Settings › Privacy › "Lock private tabs") ──
// While Vanta is in the background for a minute, minimized, or Windows is locked, private tabs are
// hidden behind a lock screen until you unlock them with Windows Hello.
let privateLocked = false;
let privateLockTimer = null;
const PRIVATE_LOCK_AFTER = Number(process.env.VANTA_PRIVATE_LOCK_MS) || 60000;
function lockPrivateTabs() {
  clearTimeout(privateLockTimer);
  if (privateLocked || !settings().lockPrivate || !tabs.some((t) => t.private)) return;
  if (peek && peek.tab.private) closePeek(false);
  privateLocked = true;
  pwVerifiedUntil = 0; // unlocking always asks again
  if (overlayMode && overlayMode !== 'perm') closeOverlay(false);
  layout(); pushStateSoon();
}
async function unlockPrivateTabs() {
  if (!privateLocked) return true;
  if (!(await verifyUser('Vanta wants to unlock your private tabs'))) return false;
  privateLocked = false;
  layout(); pushStateSoon(); focusActive();
  return true;
}
function privateLockWatch() {
  win.on('blur', () => { clearTimeout(privateLockTimer); if (settings().lockPrivate) privateLockTimer = setTimeout(lockPrivateTabs, PRIVATE_LOCK_AFTER); });
  win.on('focus', () => clearTimeout(privateLockTimer));
  win.on('minimize', () => lockPrivateTabs());
  try { require('electron').powerMonitor.on('lock-screen', () => lockPrivateTabs()); } catch { /* not available */ }
}
// Round corners for a page, unless it fills the screen or you chose edge to edge.
function roundView(view, framed) {
  const s = settings();
  const r = framed && s.pageFrame !== 'edge' && !focusMode ? Math.round({ sharp: 3, round: 18 }[s.corners] || 12) : 0;
  if (view.vantaRadius === r) return;
  view.vantaRadius = r;
  try { view.setBorderRadius(r); } catch { /* not possible here: square corners */ }
}
function layout() {
  if (!win) return;
  if (privateLocked && !tabs.some((t) => t.private)) privateLocked = false; // last private tab closed
  const panes = [];
  const [ww, wh] = win.getContentSize();
  const ft = fullscreenTab && getTab(fullscreenTab);
  if (ft && ft.view) {
    panes.push({ id: ft.id, rect: { x: 0, y: 0, width: ww, height: wh } });
  } else if (split && split.every((id) => getTab(id))) {
    const r = contentRect, gap = 6, inset = 2;
    const lw = Math.floor((r.width - gap) / 2);
    const rects = [
      { x: r.x + inset, y: r.y + inset, width: lw - inset * 2, height: r.height - inset * 2 },
      { x: r.x + lw + gap + inset, y: r.y + inset, width: r.width - lw - gap - inset * 2, height: r.height - inset * 2 },
    ];
    split.forEach((id, i) => panes.push({ id, rect: rects[i] }));
  } else if (activeTab()) {
    panes.push({ id: activeId, rect: { ...contentRect } });
  }
  // Locked private tabs aren't shown; the interface draws a lock screen where they'd be.
  const locked = [];
  if (privateLocked) {
    for (let i = panes.length - 1; i >= 0; i--) {
      const t = getTab(panes[i].id);
      if (t && t.private) { locked.unshift({ id: t.id, rect: panes[i].rect }); panes.splice(i, 1); }
    }
  }
  // A pane whose tab has DevTools open gives its right side to them.
  const dtRects = [];
  if (!ft) {
    for (const p of panes) {
      const tab = getTab(p.id);
      if (!tab || !tab.devtools) continue;
      const dw = devtoolsWidth(p.rect.width);
      const page = { ...p.rect, width: p.rect.width - dw - DT_GAP };
      dtRects.push({ id: p.id, rect: { x: page.x + page.width + DT_GAP, y: p.rect.y, width: dw, height: p.rect.height }, pane: p.rect });
      p.rect = page;
    }
  }
  const visible = new Set(panes.map((p) => p.id));
  const peeking = !!peek && !ft && activeId === peek.from && !(privateLocked && peek.tab.private);
  if (peeking && peek.shown) visible.add(peek.tab.id);
  for (const tab of tabs) if (!visible.has(tab.id)) detachView(tab);
  let added = false;
  for (const p of panes) {
    const tab = getTab(p.id);
    if (!tab.view) wakeTab(tab);
    if (!attached.has(tab.id)) { win.contentView.addChildView(tab.view); attached.add(tab.id); added = true; }
    tab.view.setBounds({ x: Math.round(p.rect.x), y: Math.round(p.rect.y), width: Math.max(0, Math.round(p.rect.width)), height: Math.max(0, Math.round(p.rect.height)) });
    roundView(tab.view, !ft);
  }
  for (const d of dtRects) {
    const dt = getTab(d.id).devtools;
    if (!dt.attached) { win.contentView.addChildView(dt.view); dt.attached = true; added = true; }
    dt.view.setBounds({ x: Math.round(d.rect.x), y: Math.round(d.rect.y), width: Math.round(d.rect.width), height: Math.max(0, Math.round(d.rect.height)) });
    roundView(dt.view, true);
  }
  if (peek && placePeek(peeking, added)) added = true;
  if (overlayMode && added) win.contentView.addChildView(overlay);
  if (extPopup && extPopup.shown && added) win.contentView.addChildView(extPopup.view); // popups sit above the overlay's card
  if (overlayMode === 'perm') overlay.setBounds(askBounds());
  else if (overlayMode && overlayMode !== 'find' && overlayMode !== 'suggest' && overlayMode !== 'tabcard') overlay.setBounds({ x: 0, y: 0, width: ww, height: wh });
  ui.send('ui:layout', { panes: panes.map((p) => ({ id: p.id, rect: p.rect, active: p.id === activeId })), locked, split: !!split && !ft, devtools: dtRects.map((d) => ({ id: d.id, rect: d.rect, pane: d.pane })), zoom: ui.getZoomFactor() || 1 });
}

function activate(id) {
  const tab = getTab(id);
  if (!tab) return;
  if (peek && id !== peek.from) closePeek(false);
  if (overlayMode === 'tabcard') closeOverlay(false);
  const g = groupById(tab.group);
  if (g && g.collapsed) g.collapsed = false;
  if (split && !split.includes(id)) {
    const i = split.indexOf(activeId);
    split[i === -1 ? 1 : i] = id;
    if (split[0] === split[1]) split = null;
  }
  if (!tab.app && tab.ws !== data.activeWorkspace && wsById(tab.ws)) { data.activeWorkspace = tab.ws; saveSoon(); }
  const switched = activeId !== id;
  activeId = id;
  tab.lastActive = Date.now();
  if (!tab.view) wakeTab(tab);
  if (extensions && !tab.partition) { try { extensions.selectTab(tab.view.webContents); } catch { /* ignore */ } }
  layout();
  if (overlayMode === 'find' || overlayMode === 'suggest' || overlayMode === 'pwfill' || (switched && overlayMode === 'boost') || (switched && overlayMode === 'signin') || (overlayMode === 'pwsave' && pwSaveState && pwSaveState.tabId !== id) || (overlayMode === 'pwreuse' && pwReuseState && pwReuseState.tabId !== id)) closeOverlay(false);
  focusActive(switched);
  askPump();
  pushStateSoon();
}

function focusActive(switched = false) {
  const tab = peek && peek.shown && activeId === peek.from ? peek.tab : activeTab();
  if (!tab || !tab.view) return;
  if (privateLocked && tab.private) { ui.focus(); return; }
  if (tab.url.startsWith(NEWTAB)) { ui.focus(); ui.send('ui:focusOmnibox', switched); }
  else tab.view.webContents.focus();
}

function closeTab(id) {
  if (peek && (peek.tab.id === id || peek.from === id)) closePeek(peek.tab.id === id);
  const i = tabs.findIndex((t) => t.id === id);
  if (i === -1) return;
  const tab = tabs[i];
  thumbs.delete(id);
  if (overlayMode === 'tabcard') closeOverlay(false);
  const vi = visibleTabs().indexOf(tab);
  if (!tab.private && !tab.app && !tab.url.startsWith(NEWTAB)) {
    let navEntries = tab.navEntries;
    try { if (tab.view) { const nh = tab.view.webContents.navigationHistory; navEntries = { entries: nh.getAllEntries(), index: nh.getActiveIndex() }; } } catch { /* ignore */ }
    closedStack.push({ url: tab.url, title: tab.title, index: i, navEntries, pinned: tab.pinned, ws: tab.ws, partition: tab.partition, group: groupById(tab.group) ? { ...groupById(tab.group), collapsed: false } : null });
    if (closedStack.length > 30) closedStack.shift();
  }
  detachView(tab);
  if (tab.view) tab.view.webContents.close();
  tabs.splice(i, 1);
  pwUsernames.delete(id);
  if (pwSaveState && pwSaveState.tabId === id) { pwSaveState = null; if (overlayMode === 'pwsave') closeOverlay(false); }
  if (tab.private && !tabs.some((x) => x.partition === tab.partition)) {
    // Last tab of this private session: wipe its cookies, storage and cache from memory now.
    const ses = session.fromPartition(tab.partition);
    ses.clearStorageData().catch(() => {});
    ses.clearCache().catch(() => {});
    ses.clearAuthCache().catch(() => {});
    for (const k of [...permDecisions.keys()]) if (k.startsWith(`${tab.partition}|`)) permDecisions.delete(k);
  }
  if (split && split.includes(id)) split = null;
  if (fullscreenTab === id) { fullscreenTab = null; win.setFullScreen(false); }
  if (!tabs.length) { win.close(); return; }
  if (activeId === id) {
    activeId = null;
    const vis = visibleTabs();
    if (!vis.length) { createTab(NEWTAB); return; }
    // Closing an app goes back to the tab you were on; closing a tab picks its neighbour.
    // … and not one that's folded away in a group, if there's another.
    const near = tab.app ? vis : [...vis.slice(Math.max(vi, 0)), ...vis.slice(0, Math.max(vi, 0)).reverse()];
    const shown = near.filter((t) => !isFolded(t));
    const mates = tab.group && !tab.app ? shown.filter((t) => t.group === tab.group) : [];
    const next = tab.app ? vis.slice().sort((a, b) => b.lastActive - a.lastActive)[0] : mates[0] || shown[0] || near[0];
    activate(next.id);
  } else { layout(); pushStateSoon(); }
}

function reopenTab() {
  const c = closedStack.pop();
  if (!c) return;
  if (c.group && !groupById(c.group.id)) groups.push(c.group); // its group comes back with it
  const t = createTab(c.url, { index: c.index, pinned: c.pinned, lazy: true, ws: c.ws, partition: c.partition, group: c.group && c.group.id });
  t.navEntries = c.navEntries; t.title = c.title;
  activate(t.id);
}

// toIndex counts in the tab strip (this workspace's tabs), not in the full list.
// group: the group it now belongs to (null: none); left out, that stays as it was.
function moveTab(id, toIndex, group) {
  const t = getTab(id);
  if (!t) return;
  if (group !== undefined) t.group = groupById(group) && !t.pinned ? group : null;
  const vis = visibleTabs().filter((x) => x !== t);
  tabs.splice(tabs.indexOf(t), 1);
  const ref = vis[Math.max(0, toIndex)];
  const at = ref ? tabs.indexOf(ref) : vis.length ? tabs.indexOf(vis[vis.length - 1]) + 1 : tabs.length;
  tabs.splice(at, 0, t);
  pushStateSoon();
}

function togglePin(tab) {
  tab.pinned = !tab.pinned;
  tab.group = null;
  const i = tabs.indexOf(tab);
  tabs.splice(i, 1);
  const lastPinned = tabs.reduce((acc, t, idx) => (t.pinned ? idx : acc), -1);
  tabs.splice(lastPinned + 1, 0, tab);
  pushStateSoon();
}

function toggleSplit() {
  if (split) { split = null; layout(); pushStateSoon(); focusActive(); return; }
  const cur = activeTab();
  if (!cur) return;
  let other = visibleTabs().filter((t) => t.id !== cur.id).sort((a, b) => b.lastActive - a.lastActive)[0];
  if (!other) other = createTab(NEWTAB, { background: true });
  split = [cur.id, other.id];
  if (!other.view) wakeTab(other);
  layout(); pushStateSoon();
}

function splitWith(id) {
  if (id === activeId) return;
  split = [activeId, id];
  layout(); pushStateSoon();
}

// ───────────────────────────── tab groups ─────────────────────────────
// Tabs that belong together get a name and a color, sit next to each other, and fold away with a click.
// A tab only knows its group's id (tab.group); a group without tabs is gone.
let groups = []; // { id, name, color, collapsed }
const groupById = (id) => (id && groups.find((g) => g.id === id)) || null;
const groupTabs = (id) => tabs.filter((t) => t.group === id);
const groupsHere = () => { const here = new Set(visibleTabs().map((t) => t.group)); return groups.filter((g) => here.has(g.id)); };
const isFolded = (t) => !!(groupById(t.group) || {}).collapsed;
const cleanGroups = (list) => (Array.isArray(list) ? list : []).filter((g) => g && /^g[a-z0-9]{4,30}$/.test(g.id)).slice(0, 200)
  .map((g) => ({ id: g.id, name: cleanName(g.name), color: APP_COLORS[g.color] ? g.color : '#8b6cff', collapsed: g.collapsed === true }));
function tidyGroups() {
  for (const t of tabs) if (t.group && (t.pinned || t.app || t.peek || !groupById(t.group))) t.group = null;
  // A group's tabs always sit together, where its first one is.
  const out = []; const done = new Set();
  for (const t of tabs) {
    if (!t.group) out.push(t);
    else if (!done.has(t.group)) { done.add(t.group); out.push(...groupTabs(t.group)); }
  }
  if (out.some((t, i) => tabs[i] !== t)) tabs.splice(0, tabs.length, ...out);
  groups = groups.filter((g) => done.has(g.id));
}
function nextGroupColor() {
  const used = new Set(groupsHere().map((g) => g.color));
  const all = Object.keys(APP_COLORS);
  return all.find((c) => !used.has(c)) || all[groups.length % all.length];
}
function newGroup(ids, { name = '', ask = true } = {}) {
  const mine = ids.map(getTab).filter((t) => t && !t.pinned && !t.app && !t.peek);
  if (!mine.length) return null;
  const g = { id: newId('g'), name: cleanName(name), color: nextGroupColor(), collapsed: false };
  // Where the tab was in a group already, the new one starts right after that group (tidyGroups sees to it).
  groups.push(g);
  for (const t of mine) t.group = g.id;
  pushStateSoon();
  if (ask) setTimeout(() => { ui.focus(); ui.send('ui:nameGroup', g.id); }, 60); // you can type its name right away
  return g;
}
// "Tidy up": every website with two or more loose tabs becomes a group.
function groupBySite() {
  const sites = new Map();
  for (const t of visibleTabs()) {
    if (t.pinned || t.group || t.private || !/^https?:/.test(t.url)) continue;
    const d = getDomain(t.url) || getHostname(t.url);
    if (d) sites.set(d, [...(sites.get(d) || []), t.id]);
  }
  let made = 0;
  for (const [d, ids] of sites) {
    const name = d.split('.')[0].replace(/^./, (c) => c.toUpperCase());
    const old = groupsHere().find((g) => g.name === cleanName(name));
    if (old) { for (const id of ids) getTab(id).group = old.id; made++; } else if (ids.length > 1) { newGroup(ids, { name, ask: false }); made++; }
    if (made) tidyGroups();
  }
  pushStateSoon();
  ui.send('ui:toast', made ? `Tabs sorted into ${made} group${made === 1 ? '' : 's'}` : 'Nothing to group: no website has two loose tabs');
}
function foldGroup(id) {
  const g = groupById(id);
  if (!g) return;
  g.collapsed = !g.collapsed;
  const t = activeTab();
  if (g.collapsed && t && t.group === id) { // the page you're on folds away too: go to the nearest tab outside
    const vis = visibleTabs(); const i = vis.indexOf(t);
    const next = [...vis.slice(i), ...vis.slice(0, i).reverse()].find((x) => !isFolded(x));
    if (next) activate(next.id); else createTab(NEWTAB);
  }
  pushStateSoon();
}
// before: how many of the strip's other tabs come before the group.
function moveGroup(id, before) {
  const mine = groupTabs(id);
  if (!mine.length || !Number.isInteger(before)) return;
  const pins = visibleTabs().filter((t) => t.pinned).length;
  const rest = visibleTabs().filter((t) => t.group !== id);
  const all = tabs.filter((t) => t.group !== id);
  const ref = rest[Math.max(pins, before)];
  const at = ref ? all.indexOf(ref) : rest.length ? all.indexOf(rest[rest.length - 1]) + 1 : all.length;
  all.splice(at, 0, ...mine);
  tabs.splice(0, tabs.length, ...all);
  pushStateSoon();
}
const dotIcon = (hex) => { // a round color swatch for native menus
  const n = 16; const b = Buffer.alloc(n * n * 4); const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const a = Math.max(0, Math.min(1, 5.5 - Math.hypot(x - 7.5, y - 7.5) + 0.5)); const o = (y * n + x) * 4;
    b[o] = c[2] * a; b[o + 1] = c[1] * a; b[o + 2] = c[0] * a; b[o + 3] = 255 * a;
  }
  return nativeImage.createFromBitmap(b, { width: n, height: n });
};
function groupMenu(id) {
  const g = groupById(id);
  if (!g) return;
  const sep = { type: 'separator' };
  const n = groupTabs(id).length;
  Menu.buildFromTemplate([
    { label: 'Rename', click: () => { ui.focus(); ui.send('ui:nameGroup', id); } },
    { label: 'Color', submenu: Object.entries(APP_COLORS).map(([hex, name]) => ({ label: name, icon: dotIcon(hex), type: 'checkbox', checked: g.color === hex, click: () => { g.color = hex; pushStateSoon(); } })) },
    { label: g.collapsed ? 'Unfold' : 'Fold', click: () => foldGroup(id) },
    { label: 'New tab in group', click: () => { const mine = groupTabs(id); const last = mine[mine.length - 1]; if (last) createTab(NEWTAB, { index: tabs.indexOf(last) + 1, group: id }); } },
    ...(data.workspaces.length > 1 ? [{ label: 'Move to workspace', submenu: data.workspaces.filter((w) => w.id !== data.activeWorkspace).map((w) => ({ label: `${w.icon}  ${w.name}`, click: () => {
      const mine = groupTabs(id);
      for (const t of mine) moveTabToWorkspace(t.id, w.id);
      for (const t of mine) t.group = id;
      if (!groupById(id)) groups.push(g);
      pushStateSoon();
    } })) }] : []),
    sep,
    { label: 'Ungroup', click: () => { for (const t of groupTabs(id)) t.group = null; pushStateSoon(); } },
    { label: `Close ${n} tab${n === 1 ? '' : 's'}`, click: () => { for (const t of groupTabs(id)) closeTab(t.id); } },
  ]).popup({ window: win });
}

// ───────────────────────────── small pictures of tabs ─────────────────────────────
// For the preview when you point at a tab and for the overview. Only ever in memory, never of private tabs
// or of Vanta's own pages (saved passwords, settings).
const thumbs = new Map(); // tab id → { url, img }
async function takeThumb(tab) {
  if (!tab || !tab.view || tab.private || tab.app || tab.peek || tab.shooting || !attached.has(tab.id) || !/^https?:/.test(tab.url)) return;
  if (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized() || fullscreenTab) return;
  const url = tab.url;
  tab.shooting = true;
  try {
    const img = await withTimeout(tab.view.webContents.capturePage(), 1500, 'Tab preview');
    if (!img.isEmpty() && getTab(tab.id) && tab.url === url) {
      thumbs.delete(tab.id);
      thumbs.set(tab.id, { url, img: `data:image/jpeg;base64,${img.resize({ width: 480, quality: 'good' }).toJPEG(72).toString('base64')}` });
      if (thumbs.size > 80) thumbs.delete(thumbs.keys().next().value);
    }
  } catch { /* the page went away or has nothing to show */ }
  tab.shooting = false;
}
const thumbOf = (t) => { const x = thumbs.get(t.id); return x && !t.private && x.url === t.url ? x.img : ''; };

let hoverId = null;
function tabCard(id, rect, tall) {
  const t = getTab(Number(id));
  if (!t || !rect || !Number.isFinite(rect.x) || !settings().tabPreviews || extPopup || (overlayMode && overlayMode !== 'tabcard')) return;
  hoverId = t.id;
  takeThumb(activeTab()); // you may be about to leave it
  const f = ui.getZoomFactor() || 1;
  const locked = privateLocked && t.private;
  const img = locked || t.id === activeId ? '' : thumbOf(t);
  const pad = 16; const w = 280 + pad * 2; const h = (img ? 158 : 0) + 66 + 28; // the card plus room for its shadow
  const [ww, wh] = win.getContentSize();
  let x = (tall ? rect.x + rect.width + 1 : rect.x + rect.width / 2 - w / 2) * f;
  let y = (tall ? rect.y - 6 : rect.y + rect.height + 1) * f; // never over the tab itself, or it would take the mouse away from it
  x = Math.max(-pad * f + 6, Math.min(x, ww - (w - pad) * f - 6)); y = Math.max(0, Math.min(y, wh - h * f));
  const mem = t.sleeping ? 'Sleeping' : t.muted ? 'Muted' : t.audible ? 'Playing sound' : '';
  const g = groupById(t.group);
  openOverlay('tabcard', {
    title: locked ? 'Private tab (locked)' : t.title || displayUrl(t.url) || 'New Tab', host: locked || t.url.startsWith('vanta:') ? '' : getHostname(t.url) || displayUrl(t.url),
    img, note: mem, private: t.private, group: g ? { name: g.name, color: g.color } : null, tall,
  }, { x: Math.round(x), y: Math.round(y), width: Math.round(w * f), height: Math.round(h * f) });
}

// ───────────────────────────── overview: every tab at a glance ─────────────────────────────
function overviewData() {
  const seen = new Set();
  let twins = 0;
  const list = tabs.filter((t) => !t.app && !t.peek).map((t) => {
    const locked = privateLocked && t.private;
    const twin = !t.private && /^https?:/.test(t.url) && seen.has(`${t.ws} ${t.url}`);
    seen.add(`${t.ws} ${t.url}`);
    if (twin && !t.pinned) twins++;
    return {
      id: t.id, title: locked ? 'Private tab (locked)' : t.title || displayUrl(t.url) || 'New Tab', url: locked || t.url.startsWith(NEWTAB) ? '' : displayUrl(t.url),
      favicon: t.private ? null : t.favicon, internal: t.url.startsWith('vanta:'), private: t.private, pinned: t.pinned, sleeping: t.sleeping, audible: t.audible && !t.muted,
      group: t.group, ws: t.ws, active: t.id === activeId, img: locked ? '' : thumbOf(t), tint: t.private ? '' : t.tint || '',
    };
  });
  return { tabs: list, twins, groups: groups.map((g) => ({ ...g })), workspaces: data.workspaces.map((w) => ({ id: w.id, name: w.name, icon: w.icon, color: w.color })), ws: data.activeWorkspace };
}
async function openOverview() {
  if (overlayMode === 'overview') { closeOverlay(true); return; }
  if (peek) closePeek(false);
  await Promise.race([takeThumb(activeTab()), new Promise((r) => setTimeout(r, 220))]);
  openOverlay('overview', { data: overviewData() });
}
function refreshOverview() { if (overlayMode === 'overview' && overlay) overlay.webContents.send('ov:overviewData', overviewData()); }
function overviewAction(action, arg) {
  if (overlayMode !== 'overview') return;
  const t = getTab(Number(arg));
  const keep = () => { overlayOpenedAt = Date.now(); setTimeout(() => { if (overlayMode === 'overview') { overlayOpenedAt = Date.now(); overlay.webContents.focus(); } }, 80); }; // closing a tab moves the focus; it comes back here
  if (action === 'go' && t) { closeOverlay(false); activate(t.id); }
  else if (action === 'close' && t) { overlayOpenedAt = Date.now(); closeTab(t.id); keep(); }
  else if (action === 'new') { closeOverlay(false); if (wsById(arg)) data.activeWorkspace = arg; createTab(NEWTAB); }
  else if (action === 'sort') { groupBySite(); keep(); }
  else if (action === 'twins') {
    overlayOpenedAt = Date.now();
    const first = new Map();
    // Of tabs with the same address, the one you're on or used last stays.
    for (const x of tabs.filter((y) => !y.app && !y.peek && !y.private && /^https?:/.test(y.url)).sort((a, b) => (b.id === activeId) - (a.id === activeId) || b.pinned - a.pinned || b.lastActive - a.lastActive)) {
      const k = `${x.ws} ${x.url}`;
      if (!first.has(k)) first.set(k, x); else if (!x.pinned) closeTab(x.id);
    }
    keep();
  }
}

// ───────────────────────────── peek: look at a link without leaving the page ─────────────────────────────
// The page opens in a real tab with all of Vanta's protection, only it floats above the one you're on. Keeping
// it turns it into a normal tab as it is, without loading it again.
let peek = null; // { tab, from: tab id, chrome: view with the frame and buttons, shown }
function openPeek(url, from) {
  if (!win || !/^https?:/i.test(url)) return false;
  if (peek) { peek.tab.view.webContents.loadURL(url).catch(() => {}); return true; }
  if (!from || from.id !== activeId || fullscreenTab) return false;
  if (overlayMode) closeOverlay(false);
  const tab = createTab(url, { background: true, peek: true, private: from.private, partition: from.partition, index: tabs.indexOf(from) + 1 });
  const chrome = new WebContentsView({ webPreferences: { preload: UI_PRELOAD, contextIsolation: true, sandbox: true, nodeIntegration: false } });
  chrome.setBackgroundColor('#00000000');
  peek = { tab, from: from.id, chrome, shown: false, placed: false };
  const mine = peek;
  chrome.webContents.on('before-input-event', (e, input) => { if (input.type === 'keyDown' && input.key === 'Escape') { e.preventDefault(); closePeek(); } else if (handleShortcut(input)) e.preventDefault(); });
  chrome.webContents.loadFile(path.join(__dirname, 'ui', 'peek.html'));
  layout();
  // The frame opens first, then the page appears in it.
  setTimeout(() => { if (peek === mine) { peek.shown = true; layout(); focusActive(); } }, settings().motion === false ? 60 : 260);
  return true;
}
const PEEK_BAR = 48;
function peekRect() {
  const r = contentRect;
  const side = Math.max(16, Math.round(r.width * 0.07));
  const w = Math.min(r.width - side * 2, 1240);
  return { x: Math.round((r.width - w) / 2), y: 14, width: w, height: Math.max(120, r.height - 28) };
}
/** Puts the frame and the page in place. true: something was added on top. */
function placePeek(on, force) {
  if (!on) {
    if (peek.placed) { try { win.contentView.removeChildView(peek.chrome); } catch { /* gone */ } peek.placed = false; }
    return false;
  }
  const c = peekRect(); const r = contentRect; const f = uiScale(); const bar = Math.round(PEEK_BAR * f);
  let added = false;
  if (!peek.placed || force) { win.contentView.addChildView(peek.chrome); peek.placed = true; added = true; }
  peek.chrome.setBounds(r);
  if (settings().pageFrame !== 'edge' && !focusMode) { try { peek.chrome.setBorderRadius({ sharp: 3, round: 18 }[settings().corners] || 12); } catch { /* square */ } }
  if (peek.shown && peek.tab.view) {
    if (added || !attached.has(peek.tab.id)) { win.contentView.addChildView(peek.tab.view); attached.add(peek.tab.id); added = true; }
    peek.tab.view.setBounds({ x: r.x + c.x + 1, y: r.y + c.y + bar, width: c.width - 2, height: Math.max(0, c.height - bar - 1) });
    roundView(peek.tab.view, true);
  }
  const box = JSON.stringify([c, f]);
  if (peek.box !== box) { peek.box = box; refreshPeek(true); }
  return added;
}
function refreshPeek() {
  if (!peek || peek.chrome.webContents.isDestroyed()) return;
  const t = peek.tab; const f = uiScale(); const c = peekRect();
  peek.chrome.webContents.send('ov:peekState', {
    title: t.title || displayUrl(t.url), url: displayUrl(t.url), secure: t.url.startsWith('https:'), loading: t.loading, blocked: t.blocked, favicon: t.private ? null : t.favicon, private: t.private,
    canGoBack: t.canGoBack, theme: theme(), motion: settings().motion !== false, bar: PEEK_BAR, rect: { x: c.x / f, y: c.y / f, width: c.width / f, height: c.height / f },
  });
}
function dropPeekFrame(p) {
  try { win.contentView.removeChildView(p.chrome); } catch { /* not shown */ }
  p.chrome.webContents.close();
}
function closePeek(refocus = true) {
  const p = peek;
  if (!p) return;
  peek = null;
  dropPeekFrame(p);
  if (getTab(p.tab.id)) closeTab(p.tab.id);
  if (refocus) focusActive();
}
function expandPeek(beside = false) {
  const p = peek;
  if (!p) return;
  peek = null;
  dropPeekFrame(p);
  p.tab.peek = false;
  const from = getTab(p.from);
  if (from && from.group && from.ws === p.tab.ws) p.tab.group = from.group;
  if (beside && from) { splitWith(p.tab.id); focusActive(); } else activate(p.tab.id);
}

// ───────────────────────────── state → UI ─────────────────────────────
// ───────────────────────────── apps sidebar & workspaces ─────────────────────────────
// Web apps (mail, chat, music…) sit in the sidebar at the left, each in its own tab that isn't in the
// tab strip. An app can keep its own cookies ("separate account"), so you can be signed in to two
// accounts of the same site at once. Workspaces are named sets of tabs; the strip shows the current one.
const APP_PRESETS = [
  { name: 'Gmail', url: 'https://mail.google.com/', color: '#ea4335' },
  { name: 'Calendar', url: 'https://calendar.google.com/', color: '#4285f4' },
  { name: 'Outlook', url: 'https://outlook.live.com/mail/', color: '#0a64d6' },
  { name: 'Drive', url: 'https://drive.google.com/', color: '#1fa463' },
  { name: 'WhatsApp', url: 'https://web.whatsapp.com/', color: '#25d366' },
  { name: 'Discord', url: 'https://discord.com/app', color: '#5865f2' },
  { name: 'Slack', url: 'https://app.slack.com/client', color: '#611f69' },
  { name: 'Telegram', url: 'https://web.telegram.org/', color: '#2aabee' },
  { name: 'Messenger', url: 'https://www.messenger.com/', color: '#0084ff' },
  { name: 'Notion', url: 'https://www.notion.so/', color: '#55534e' },
  { name: 'Trello', url: 'https://trello.com/', color: '#0079bf' },
  { name: 'GitHub', url: 'https://github.com/', color: '#6e7681' },
  { name: 'Spotify', url: 'https://open.spotify.com/', color: '#1db954' },
  { name: 'YouTube Music', url: 'https://music.youtube.com/', color: '#e62117' },
  { name: 'Reddit', url: 'https://www.reddit.com/', color: '#ff4500' },
  { name: 'X', url: 'https://x.com/', color: '#3a3f44' },
];
const APP_COLORS = { '#8b6cff': 'Violet', '#4c8dff': 'Blue', '#2ed3f0': 'Cyan', '#3ddc84': 'Green', '#ffb02e': 'Amber', '#ff7a45': 'Orange', '#ff5c8a': 'Pink', '#e5484d': 'Red', '#8a94a6': 'Gray' };
const WS_ICONS = ['🏠', '💼', '🎓', '🎮', '🎨', '🛒', '💬', '🎵', '✈️', '🧪', '⭐', '🔥'];
const appById = (id) => data.apps.find((a) => a.id === id);
const tabForApp = (id) => tabs.find((t) => t.app === id);
const wsById = (id) => data.workspaces.find((w) => w.id === id);
const visibleTabs = () => tabs.filter((t) => !t.app && !t.peek && t.ws === data.activeWorkspace);
const appPartition = (a) => (a && a.separate ? `persist:vanta-app-${a.id}` : null);
const newId = (p) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const cleanName = (n) => String(n == null ? '' : n).replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 30);

// Unread count from the page title: "(3) Discord", "Inbox (12) - …", or a "* Slack" style dot (-1).
function titleBadge(title = '') {
  const m = /\((\d{1,5})\+?\)/.exec(title);
  if (m) return Number(m[1]);
  return /^\s*[*•!]\s/.test(title) ? -1 : 0;
}
function appTitleChanged(tab, title) {
  const before = tab.badge;
  tab.badge = titleBadge(title);
  const a = appById(tab.app);
  const grew = tab.badge > 0 ? tab.badge > Math.max(0, before) : tab.badge === -1 && before === 0;
  if (a && a.notify && !settings().dnd && grew && win && !win.isFocused()) win.flashFrame(true);
}
// null = no opinion (normal per-site rules); true/false = decided by apps / Do not disturb.
function notifyAllowed(wc) {
  if (settings().dnd) return false;
  const t = wc && !wc.isDestroyed() ? tabByWc.get(wc.id) : null;
  const a = t && t.app && appById(t.app);
  return a ? !!a.notify : null;
}

function openApp(id) {
  const a = appById(id);
  if (!a) return;
  const t = tabForApp(id) || createTab(a.url, { app: id, background: true });
  activate(t.id);
}
function addApp({ name, url, color, separate } = {}) {
  if (data.apps.length >= 40) return { error: 'You can have up to 40 apps in the sidebar.' };
  const raw = String(url || '').trim();
  let href = null;
  for (const u of [raw, `https://${raw}`]) {
    try { const x = new URL(u); if (/^https?:$/.test(x.protocol) && (x.hostname.includes('.') || x.hostname === 'localhost')) { href = x.href; break; } } catch { /* try next */ }
  }
  if (!raw || !href) return { error: 'Enter a web address, like mail.google.com' };
  let nm = cleanName(name) || new URL(href).hostname.replace(/^www\./, '');
  const base = nm;
  for (let i = 2; data.apps.some((a) => a.name === nm); i++) nm = `${base.slice(0, 26)} ${i}`;
  const a = {
    id: newId('a'), name: nm, url: href, icon: null, separate: !!separate, notify: true, badge: true, keepAlive: true,
    color: HEX_RE.test(color || '') ? color : Object.keys(APP_COLORS)[data.apps.length % 9],
  };
  data.apps.push(a);
  if (!settings().appRail) setSetting('appRail', true);
  saveSoon();
  openApp(a.id);
  return { ok: true, id: a.id };
}
function openAddApp(rect) {
  const r = rect && Number.isFinite(rect.x) ? rect : { x: 8, y: contentRect.y + 40, width: 40, height: 40 };
  const have = new Set(data.apps.map((a) => a.url));
  openOverlay('addapp', { anchor: r, data: { presets: APP_PRESETS.map((p) => ({ ...p, added: have.has(p.url) })) } });
}
function setApp(id, key, value) {
  const a = appById(id);
  if (!a) return;
  if (key === 'separate') {
    // A different cookie jar means a different sign-in: reopen the app in it.
    const t = tabForApp(id);
    const wasActive = t && t.id === activeId;
    if (t) closeTab(t.id);
    a.separate = !!value;
    if (wasActive || (t && a.keepAlive)) { const n = createTab(a.url, { app: id, background: true }); if (wasActive) activate(n.id); }
  } else if (key === 'name') { const n = cleanName(value); if (n) a.name = n; }
  else if (key === 'color') { if (HEX_RE.test(value)) a.color = value; }
  else if (key === 'notify' || key === 'badge' || key === 'keepAlive') a[key] = !!value;
  saveSoon(); pushStateSoon();
}
async function renameApp(id) {
  const a = appById(id);
  if (!a) return;
  const n = await promptUser('Rename app', a.name, 'Name');
  if (n != null) setApp(id, 'name', n);
}
async function removeApp(id) {
  const a = appById(id);
  if (!a) return;
  const r = await dialog.showMessageBox(win, {
    type: 'question', buttons: ['Remove', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true,
    message: `Remove ${a.name} from the sidebar?`,
    detail: a.separate ? 'Its separate sign-in (cookies and site data) is deleted too.' : 'You stay signed in to the site in normal tabs.',
  });
  if (r.response !== 0) return;
  const t = tabForApp(id);
  if (t) closeTab(t.id);
  data.apps = data.apps.filter((x) => x.id !== id);
  if (a.separate) {
    const ses = session.fromPartition(appPartition(a));
    ses.clearStorageData().catch(() => {}); ses.clearCache().catch(() => {});
  }
  saveSoon(); pushStateSoon();
}
async function signOutApp(id) {
  const a = appById(id);
  if (!a || !a.separate) return;
  const r = await dialog.showMessageBox(win, {
    type: 'question', buttons: ['Sign out', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true,
    message: `Sign out of ${a.name}?`, detail: 'Deletes this app’s cookies and site data. Your normal tabs aren’t affected.',
  });
  if (r.response !== 0) return;
  const ses = session.fromPartition(appPartition(a));
  await ses.clearStorageData().catch(() => {});
  await ses.clearCache().catch(() => {});
  const t = tabForApp(id);
  if (t && t.view) t.view.webContents.loadURL(a.url).catch(() => {});
}
function moveApp(id, to) {
  const i = data.apps.findIndex((a) => a.id === id);
  if (i === -1) return;
  const [a] = data.apps.splice(i, 1);
  data.apps.splice(Math.max(0, Math.min(Number(to) || 0, data.apps.length)), 0, a);
  saveSoon(); pushStateSoon();
}
const colorItems = (cur, set) => Object.entries(APP_COLORS).map(([hex, n]) => ({ label: n, swatch: hex, checked: cur === hex, click: () => set(hex) }));
function appMenuData(id) {
  const a = appById(id);
  if (!a) return null;
  const t = tabForApp(id);
  menuClicks = new Map();
  const items = menuTree([
    { label: t ? 'Reload' : 'Open', icon: t ? 'reload' : 'plus', click: () => (t && t.view ? t.view.webContents.reload() : openApp(id)) },
    { label: 'Go to start page', icon: 'arrow', click: () => { openApp(id); const x = tabForApp(id); if (x && x.view) x.view.webContents.loadURL(a.url).catch(() => {}); } },
    { type: 'separator' },
    { label: 'Rename…', icon: 'sliders', click: () => renameApp(id) },
    { label: 'Color', icon: 'palette', submenu: colorItems(a.color, (c) => setApp(id, 'color', c)) },
    { type: 'separator' },
    { label: 'Notifications', type: 'checkbox', checked: a.notify, click: () => setApp(id, 'notify', !a.notify) },
    { label: 'Unread badge', type: 'checkbox', checked: a.badge, click: () => setApp(id, 'badge', !a.badge) },
    { label: 'Keep running in background', type: 'checkbox', checked: a.keepAlive, click: () => setApp(id, 'keepAlive', !a.keepAlive) },
    { label: 'Separate account', type: 'checkbox', checked: a.separate, click: () => setApp(id, 'separate', !a.separate) },
    { type: 'separator' },
    a.separate && { label: 'Sign out of this app…', icon: 'user', click: () => signOutApp(id) },
    t && { label: 'Close app', icon: 'x', click: () => closeTab(t.id) },
    { label: 'Remove from sidebar…', icon: 'trash', danger: true, click: () => removeApp(id) },
  ]);
  return { items, placement: 'rail' };
}

function switchWorkspace(id) {
  if (!wsById(id)) return;
  data.activeWorkspace = id;
  saveSoon();
  if (split && split.some((x) => { const t = getTab(x); return t && !t.app && t.ws !== id; })) split = null;
  const target = visibleTabs().sort((a, b) => b.lastActive - a.lastActive)[0];
  if (target) activate(target.id); else createTab(NEWTAB);
}
async function addWorkspace(withTabId) {
  if (data.workspaces.length >= 20) { ui.send('ui:toast', 'You can have up to 20 workspaces'); return; }
  const name = cleanName(await promptUser('New workspace', '', 'Name, like Work or School'));
  if (!name) return;
  const n = data.workspaces.length;
  const w = { id: newId('w'), name, icon: WS_ICONS[n % WS_ICONS.length], color: Object.keys(APP_COLORS)[n % 9] };
  data.workspaces.push(w);
  saveSoon();
  if (withTabId && getTab(withTabId)) { moveTabToWorkspace(withTabId, w.id); switchWorkspace(w.id); } else switchWorkspace(w.id);
}
async function renameWorkspace(id) {
  const w = wsById(id);
  if (!w) return;
  const name = cleanName(await promptUser('Rename workspace', w.name, 'Name'));
  if (!name) return;
  w.name = name; saveSoon(); pushStateSoon();
}
function setWorkspace(id, key, value) {
  const w = wsById(id);
  if (!w) return;
  if (key === 'icon' && WS_ICONS.includes(value)) w.icon = value;
  if (key === 'color' && HEX_RE.test(value)) w.color = value;
  if (key === 'name') { const n = cleanName(value); if (n) w.name = n; }
  saveSoon(); pushStateSoon();
}
async function deleteWorkspace(id) {
  const w = wsById(id);
  if (!w || data.workspaces.length < 2) return false;
  const to = data.workspaces.find((x) => x.id !== id);
  const n = tabs.filter((t) => !t.app && !t.peek && t.ws === id).length;
  const r = await dialog.showMessageBox(win, {
    type: 'question', buttons: ['Delete', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true,
    message: `Delete the workspace “${w.name}”?`, detail: n ? `Its ${n} tab${n === 1 ? '' : 's'} move to “${to.name}”.` : 'It has no tabs.',
  });
  if (r.response !== 0) return false;
  for (const t of tabs) if (!t.app && t.ws === id) t.ws = to.id;
  data.workspaces = data.workspaces.filter((x) => x.id !== id);
  if (data.activeWorkspace === id) switchWorkspace(to.id);
  saveSoon(); pushStateSoon();
  return true;
}
function moveTabToWorkspace(tabId, wsId) {
  const t = getTab(tabId);
  if (!t || t.app || !wsById(wsId) || t.ws === wsId) return;
  t.ws = wsId;
  t.group = null;
  if (split && split.includes(tabId)) split = null;
  if (activeId === tabId) {
    activeId = null;
    const next = visibleTabs().sort((a, b) => b.lastActive - a.lastActive)[0];
    if (next) activate(next.id); else createTab(NEWTAB);
  } else { layout(); pushStateSoon(); }
  saveSoon();
}
function workspaceMenuData() {
  const cur = wsById(data.activeWorkspace);
  const count = (id) => tabs.filter((t) => !t.app && !t.peek && t.ws === id).length;
  menuClicks = new Map();
  const items = menuTree([
    ...data.workspaces.map((w, i) => ({
      label: `${w.icon}  ${w.name}`, type: 'radio', checked: w.id === data.activeWorkspace,
      accelerator: i < 9 ? `Ctrl+Shift+${i + 1}` : '', click: () => switchWorkspace(w.id),
    })),
    { type: 'separator' },
    { label: 'New workspace…', icon: 'plus', click: () => addWorkspace() },
    { label: `Rename “${cur.name}”…`, icon: 'pencil', click: () => renameWorkspace(cur.id) },
    { label: 'Icon', icon: 'smile', hint: cur.icon, submenu: WS_ICONS.map((e) => ({ label: e, type: 'radio', checked: cur.icon === e, click: () => setWorkspace(cur.id, 'icon', e) })) },
    { label: 'Color', icon: 'palette', submenu: colorItems(cur.color, (c) => setWorkspace(cur.id, 'color', c)) },
    { type: 'separator' },
    { label: `${count(cur.id)} tab${count(cur.id) === 1 ? '' : 's'} here`, enabled: false },
    { label: `Delete “${cur.name}”…`, icon: 'trash', danger: true, enabled: data.workspaces.length > 1, click: () => deleteWorkspace(cur.id) },
  ]);
  return { items, placement: 'rail' };
}

let pushPending = false;
function pushStateSoon() {
  if (pushPending) return;
  pushPending = true;
  setTimeout(() => { pushPending = false; pushState(); refreshDownloadsPanel(); }, 16);
}
function pushState() {
  if (!win || ui.isDestroyed()) return;
  tidyGroups();
  refreshPeek(); refreshOverview();
  const t = activeTab();
  ui.send('ui:state', {
    privateLocked,
    tabs: visibleTabs().map((x) => (privateLocked && x.private ? {
      id: x.id, title: 'Private tab (locked)', url: '', favicon: null, loading: false, private: true, pinned: x.pinned, audible: false, muted: x.muted,
      sleeping: false, blocked: 0, inSplit: !!split && split.includes(x.id), locked: true, group: x.group,
    } : {
      id: x.id, title: x.title || displayUrl(x.url) || 'New Tab', url: x.url, favicon: x.private ? null : x.favicon,
      loading: x.loading, private: x.private, pinned: x.pinned, audible: x.audible, muted: x.muted,
      sleeping: x.sleeping, blocked: x.blocked, inSplit: !!split && split.includes(x.id), group: x.group,
    })),
    groups: groups.map((g) => ({ ...g })),
    activeId,
    active: t && privateLocked && t.private ? {
      url: '', rawUrl: '', canGoBack: false, canGoForward: false, loading: false, private: true, blocked: 0, secure: false, internal: true,
      shieldsUp: false, bookmarked: false, zoom: 1, reader: false, readerable: false, locked: true,
    } : t ? {
      url: displayUrl(t.url), rawUrl: t.url, canGoBack: t.canGoBack, canGoForward: t.canGoForward, loading: t.loading,
      private: t.private, blocked: t.blocked, secure: t.url.startsWith('https:'), internal: t.url.startsWith('vanta:'),
      shieldsUp: shieldsUpFor(t.url) && /^https?:/.test(t.url), bookmarked: isBookmarked(t.url),
      boosted: !!boostCss(boostOf(t)), boostable: !!boostHostOf(t),
      tint: /^https?:/.test(t.url) ? t.tint || '' : '',
      zoom: t.zoom, reader: t.url.startsWith('vanta://reader/'), readerable: !!t.readerable && !!READER_SRC,
    } : null,
    settings: settings(),
    theme: theme(),
    split: !!split,
    focusMode,
    bookmarksBar: settings().bookmarksBar && !focusMode
      ? data.bookmarks.map((n) => (n.folder ? { id: n.id, folder: true, title: n.title, count: n.children.length } : { id: n.id, title: n.title, url: n.url, favicon: n.favicon || null }))
      : null,
    blockerReady: !!blocker,
    pinnedExtensions: data.pinnedExtensions || [],
    profile: (() => { const all = readProfiles().list; const c = currentProfile(); return { name: c.name, color: c.color, count: all.length, pic: profilePic(c) }; })(),
    downloads: downloads.slice(0, 20).map((d) => ({ id: d.id, name: d.name, received: d.received, total: d.total, state: d.state, scan: d.scan || '' })),
    apps: data.apps.map((a) => {
      const x = tabForApp(a.id);
      return { id: a.id, name: a.name, color: a.color, icon: a.icon, separate: a.separate, open: !!x, active: !!x && x.id === activeId, badge: a.badge && x ? x.badge : 0, notify: a.notify, audible: !!x && x.audible };
    }),
    workspace: { ...wsById(data.activeWorkspace), count: data.workspaces.length, index: data.workspaces.findIndex((w) => w.id === data.activeWorkspace) },
    mixer: { playing: !mixer.muteAll && tabs.some((x) => x.audible && !x.muted), muteAll: mixer.muteAll },
    vpn: { state: vpnStatus.state, server: vpnCurrent() ? vpnCurrent().name : '', error: vpnStatus.error, servers: data.vpn.servers.length },
  });
}

// ───────────────────────────── profile management ─────────────────────────────
// Profile pictures: a 256×256 PNG per profile in <base>/Avatars/<id>.png, shared by all profiles' windows.
// The page crops and scales the picture; Vanta decodes it again here and keeps only a clean PNG.
const AVATAR_DIR = path.join(PROFILE_BASE, 'Avatars');
const avatarFile = (id) => path.join(AVATAR_DIR, `${id}.png`);
const avatarCache = new Map(); // `${id}:${pic}` → data URL
function profilePic(x) {
  if (!x || !x.pic) return '';
  const k = `${x.id}:${x.pic}`;
  if (avatarCache.has(k)) return avatarCache.get(k);
  let url = '';
  try { url = `data:image/png;base64,${fs.readFileSync(avatarFile(x.id)).toString('base64')}`; } catch { /* gone */ }
  avatarCache.set(k, url);
  return url;
}
function profilesData() {
  const p = readProfiles();
  return { current: PROFILE_ID, list: p.list.map((x) => ({ ...x, pic: profilePic(x), current: x.id === PROFILE_ID, removable: x.id !== 'default' && x.id !== PROFILE_ID })), colors: PROFILE_COLORS };
}
function profilesChanged() {
  if (win) win.setTitle(readProfiles().list.length > 1 ? `Vanta — ${currentProfile().name}` : 'Vanta');
  pushStateSoon();
  broadcastSettings();
  if (overlayMode === 'profiles') overlay.webContents.send('ov:update', profilesData());
}
async function profileAction(name, arg) {
  const p = readProfiles();
  const find = (id) => p.list.find((x) => x.id === String(id));
  switch (name) {
    case 'profileAdd': {
      const nm = String(arg || '').trim().slice(0, 30);
      if (!nm) return { ok: false, error: 'Give the profile a name.' };
      if (p.list.length >= 12) return { ok: false, error: 'You can have up to 12 profiles.' };
      let id;
      do { id = `p${crypto.randomBytes(5).toString('hex')}`; } while (find(id));
      p.list.push({ id, name: nm, color: PROFILE_COLORS[p.list.length % PROFILE_COLORS.length] });
      writeProfiles({ ...p, last: PROFILE_ID });
      fs.mkdirSync(profileDir(id), { recursive: true });
      // A new profile starts fresh, but on a new tab rather than restoring nothing odd.
      fs.writeFileSync(path.join(profileDir(id), 'vanta.json'), JSON.stringify({ settings: { accent: ((ids) => ids[p.list.length % ids.length])(Object.keys(ACCENTS).filter((id) => !isSeasonal('accent', id))) } }));
      profilesChanged();
      launchProfile(id);
      return { ok: true, id };
    }
    case 'profileOpen': { const x = find(arg); if (!x || x.id === PROFILE_ID) return false; launchProfile(x.id); return true; }
    case 'profileRename': {
      const x = find(arg && arg.id); const nm = String((arg && arg.name) || '').trim().slice(0, 30);
      if (!x || !nm) return false;
      x.name = nm; writeProfiles(p); profilesChanged(); return true;
    }
    case 'profileColor': {
      const x = find(arg && arg.id);
      if (!x || !PROFILE_COLORS.includes(arg.color)) return false;
      x.color = arg.color; writeProfiles(p); profilesChanged(); return true;
    }
    case 'profilePicture': {
      const x = find(arg && arg.id);
      const d = arg && typeof arg.data === 'string' ? arg.data : '';
      if (!x || !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(d) || d.length > 2_000_000) return { ok: false, error: 'That picture couldn’t be used.' };
      let img = nativeImage.createFromDataURL(d);
      if (img.isEmpty()) return { ok: false, error: 'That picture couldn’t be read.' };
      const { width, height } = img.getSize();
      if (width !== height) { const s = Math.min(width, height); img = img.crop({ x: Math.floor((width - s) / 2), y: Math.floor((height - s) / 2), width: s, height: s }); }
      if (img.getSize().width > 256) img = img.resize({ width: 256, height: 256, quality: 'best' });
      try { fs.mkdirSync(AVATAR_DIR, { recursive: true }); fs.writeFileSync(avatarFile(x.id), img.toPNG()); } catch (e) { return { ok: false, error: `Couldn’t save it: ${e.code || e.message}` }; }
      x.pic = Date.now(); writeProfiles(p); profilesChanged();
      return { ok: true };
    }
    case 'profilePictureRemove': {
      const x = find(arg);
      if (!x || !x.pic) return false;
      try { fs.rmSync(avatarFile(x.id), { force: true }); } catch { /* ignore */ }
      delete x.pic; writeProfiles(p); profilesChanged();
      return true;
    }
    case 'profileDelete': {
      const x = find(arg);
      if (!x || x.id === 'default' || x.id === PROFILE_ID) return false;
      const r = await dialog.showMessageBox(win, {
        type: 'warning', buttons: ['Delete profile', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true,
        message: `Delete the profile “${x.name}”?`,
        detail: 'Its bookmarks, history, saved passwords, cookies, extensions and settings are deleted from this PC. This can’t be undone.',
      });
      if (r.response !== 0) return false;
      if (profileRunning(x.id)) return { ok: false, error: `“${x.name}” is open in another window. Close that window first, then delete it.` };
      try { await fs.promises.rm(profileDir(x.id), { recursive: true, force: true, maxRetries: 2 }); } catch (e) {
        return { ok: false, error: `Couldn’t delete it — close that profile’s window first. (${e.code || e.message})` };
      }
      try { fs.rmSync(avatarFile(x.id), { force: true }); } catch { /* ignore */ }
      const now = readProfiles(); // it may have changed while the question was open
      now.list = now.list.filter((y) => y.id !== x.id);
      writeProfiles(now); profilesChanged();
      return { ok: true };
    }
    default: return undefined;
  }
}

// ───────────────────────────── "Bookmark added" bubble ─────────────────────────────
let bubbleFor = null;
function parentFolderOf(id) {
  for (const { node } of walkBm()) if (node.folder && node.children.some((c) => c.id === id)) return node;
  return null;
}
function bookmarkBubbleData(id, added) {
  const f = findBm(id);
  if (!f || !f.node.url) return null;
  const folders = [{ id: '', name: 'Bookmarks bar' }];
  const walk = (nodes, depth) => { for (const n of nodes) if (n.folder) { folders.push({ id: n.id, name: `${'   '.repeat(depth)}${n.title || 'Folder'}` }); walk(n.children, depth + 1); } };
  walk(data.bookmarks, 1);
  const parent = parentFolderOf(id);
  return { id, added, title: f.node.title, url: f.node.url, folder: parent ? parent.id : '', folders };
}

// ───────────────────────────── overlay (palette, panels, suggest, find) ─────────────────────────────
async function openOverlay(mode, payload = {}, bounds = null) {
  await overlayReady;
  if (!win) return;
  if (mode !== 'extpopup' && extPopup) closeExtPopup();
  overlayMode = mode;
  overlayOpenedAt = Date.now();
  win.contentView.addChildView(overlay);
  const [ww, wh] = win.getContentSize();
  overlay.setBounds(bounds || { x: 0, y: 0, width: ww, height: wh });
  overlay.webContents.send('ov:open', { mode, ...payload });
  if (!['suggest', 'pwfill', 'pwsave', 'pwreuse', 'perm', 'tabcard'].includes(mode)) overlay.webContents.focus();
}
function closeOverlay(refocus = true) {
  if (!overlayMode) return;
  const was = overlayMode;
  overlayMode = null;
  try { win.contentView.removeChildView(overlay); } catch { /* ignore */ }
  overlay.webContents.send('ov:closed');
  if (was === 'find') { const t = activeTab(); if (t && t.view) t.view.webContents.stopFindInPage('clearSelection'); }
  if (was === 'suggest') { suggestState = { items: [], selected: -1 }; }
  if (was === 'pwfill') pwFillState = null;
  if (was === 'pwreuse') pwReuseState = null;
  if (was === 'perm') askShown = null; else setTimeout(askPump, 60); // a waiting question shows once the panel is gone
  if (was === 'extpopup' && extPopup) closeExtPopup();
  if (was === 'prompt' && promptResolve) { const r = promptResolve; promptResolve = null; r(null); }
  if (refocus && !['suggest', 'pwfill', 'pwsave', 'pwreuse', 'perm', 'tabcard'].includes(was)) focusActive();
}

function commandList() {
  const t = activeTab();
  const s = settings();
  const on = (b) => (b ? 'off' : 'on');
  const list = [
    { id: 'settings', label: 'Open settings', hint: 'Ctrl+,', icon: 'sliders', keywords: 'preferences options config' },
    { id: 'passwords', label: 'Passwords', icon: 'key', keywords: 'password manager logins accounts autofill vault' },
    { id: 'extensions', label: 'Extensions', icon: 'puzzle', keywords: 'addons plugins chrome web store ublock' },
    { id: 'webStore', label: 'Get extensions from the Chrome Web Store', icon: 'puzzle', keywords: 'addons plugins install' },
    ...(boostHostOf(t) ? [{ id: 'boost', label: 'Boost this site: your own colors, font and size', hint: 'Alt+B', icon: 'wand', keywords: 'theme restyle color dark font tint customize website arc' }] : []),
    { id: 'pip', label: 'Picture in picture', hint: 'Alt+P', icon: 'pip', keywords: 'video pop out float mini player' },
    { id: 'screenshot', label: 'Take screenshot', hint: 'Ctrl+Shift+X', icon: 'camera', keywords: 'capture snapshot image' },
    { id: 'newTab', label: 'New tab', hint: 'Ctrl+T', icon: 'plus' },
    { id: 'newPrivateTab', label: 'New private tab', hint: 'Ctrl+Shift+N', icon: 'mask', keywords: 'incognito' },
    { id: 'support', label: 'Support Vanta (donate)', icon: 'heart', keywords: 'donate donation support kofi ko-fi tip money' },
    { id: 'feedback', label: 'Send feedback', icon: 'chat', keywords: 'feedback bug report idea suggestion beta contact problem' },
    { id: 'reader', label: t && t.url.startsWith('vanta://reader/') ? 'Exit reader view' : 'Reader view', icon: 'book', keywords: 'reader read article clean text focus' },
    { id: 'toggleVpn', label: data.vpn.on ? 'Turn VPN off' : 'Turn VPN on', icon: 'globe', keywords: 'vpn proxy location ip hide' },
    { id: 'history', label: 'History', hint: 'Ctrl+H', icon: 'clock', keywords: 'visited pages past browsing' },
    { id: 'profiles', label: 'Profiles: add, switch or manage', icon: 'user', keywords: 'profile account person switch work school' },
    ...readProfiles().list.filter((x) => x.id !== PROFILE_ID).map((x) => ({ id: `profile:${x.id}`, label: `Open profile: ${x.name}`, icon: 'user' })),
    { id: 'closeTab', label: 'Close tab', hint: 'Ctrl+W', icon: 'x' },
    { id: 'reopenTab', label: 'Reopen closed tab', hint: 'Ctrl+Shift+T', icon: 'undo' },
    { id: 'duplicateTab', label: 'Duplicate tab', icon: 'copy' },
    { id: 'overview', label: 'See all tabs', hint: 'Ctrl+Shift+A', icon: 'grid', keywords: 'overview grid tabs search expose thumbnails' },
    { id: 'groupTab', label: t && t.group ? 'Take tab out of its group' : 'Put tab in a new group', hint: 'Ctrl+Shift+G', icon: 'layers', keywords: 'tab group color folder' },
    { id: 'groupSites', label: 'Group tabs by website', icon: 'layers', keywords: 'tab groups sort organize tidy clean up automatic' },
    ...(visibleTabs().some((x) => x.group) ? [{ id: 'ungroupAll', label: 'Ungroup all tabs', icon: 'layers', keywords: 'tab groups remove' }] : []),
    { id: 'pinTab', label: t && t.pinned ? 'Unpin tab' : 'Pin tab', icon: 'pin' },
    { id: 'muteTab', label: t && t.muted ? 'Unmute tab' : 'Mute tab', icon: 'sound' },
    { id: 'soundManager', label: 'Sound manager', icon: 'sound', keywords: 'volume mixer mute audio music louder quieter' },
    { id: 'split', label: split ? 'Exit split view' : 'Split view (side by side)', hint: 'Ctrl+\\', icon: 'split' },
    { id: 'verticalTabs', label: s.verticalTabs ? 'Switch to horizontal tabs' : 'Switch to vertical tabs', hint: 'Ctrl+Shift+S', icon: 'sidebar' },
    { id: 'focusMode', label: focusMode ? 'Exit focus mode' : 'Focus mode (hide browser UI)', hint: 'Ctrl+Shift+F', icon: 'focus', keywords: 'zen distraction' },
    { id: 'bookmark', label: t && isBookmarked(t.url) ? 'Remove bookmark' : 'Bookmark this page', hint: 'Ctrl+D', icon: 'star' },
    { id: 'bookmarksBar', label: s.bookmarksBar ? 'Hide bookmarks bar' : 'Show bookmarks bar', hint: 'Ctrl+Shift+B', icon: 'star' },
    { id: 'newFolder', label: 'New bookmark folder…', icon: 'folder' },
    updateState.status === 'ready'
      ? { id: 'installUpdate', label: 'Restart to update Vanta', icon: 'reload', keywords: 'update upgrade new version' }
      : { id: 'checkUpdates', label: 'Check for updates', icon: 'reload', keywords: 'update upgrade new version about' },
    { id: 'importBookmarks', label: 'Import from another browser…', icon: 'star', keywords: 'brave chrome edge firefox opera bookmarks history' },
    { id: 'find', label: 'Find in page', hint: 'Ctrl+F', icon: 'search' },
    { id: 'copyCleanLink', label: 'Copy clean link (tracking removed)', hint: 'Ctrl+Shift+C', icon: 'link' },
    { id: 'siteShields', label: t && shieldsUpFor(t.url) ? 'Shields down for this site' : 'Shields up for this site', icon: 'shield' },
    { id: 'toggle:adblock', label: `Turn ad & tracker blocking ${on(s.adblock)}`, icon: 'shield' },
    { id: 'toggle:httpsOnly', label: `Turn HTTPS-Only mode ${on(s.httpsOnly)}`, icon: 'lock' },
    { id: 'toggle:block3pCookies', label: `Turn third-party cookie blocking ${on(s.block3pCookies)}`, icon: 'cookie' },
    { id: 'toggle:stripParams', label: `Turn tracking-parameter stripping ${on(s.stripParams)}`, icon: 'link' },
    { id: 'toggle:gpc', label: `Turn Global Privacy Control ${on(s.gpc)}`, icon: 'shield' },
    { id: 'toggle:fingerprint', label: `Turn fingerprint protection ${on(s.fingerprint)}`, icon: 'shield', keywords: 'farbling canvas webgl audio' },
    { id: 'toggle:restoreSession', label: s.restoreSession ? 'On startup: open a new tab (don’t reopen last tabs)' : 'On startup: continue where you left off', icon: 'plus', keywords: 'startup restore session reopen tabs fresh new tab' },
    { id: 'sleepOthers', label: 'Sleep all background tabs (free memory)', icon: 'moon' },
    { id: 'closeOthers', label: 'Close other tabs', icon: 'x' },
    { id: 'zoomIn', label: 'Zoom in', hint: 'Ctrl+=', icon: 'plus' },
    { id: 'zoomOut', label: 'Zoom out', hint: 'Ctrl+-', icon: 'minus' },
    { id: 'zoomReset', label: 'Reset zoom', hint: 'Ctrl+0', icon: 'search' },
    { id: 'print', label: 'Print…', hint: 'Ctrl+P', icon: 'print' },
    { id: 'devtools', label: 'Developer tools', hint: 'F12', icon: 'code' },
    { id: 'clearData', label: 'Clear browsing data…', icon: 'trash', keywords: 'history cookies cache' },
    { id: 'addApp', label: 'Add an app to the sidebar…', icon: 'plus', keywords: 'gmail whatsapp discord slack spotify web app shift account' },
    { id: 'appRail', label: s.appRail ? 'Hide the apps sidebar' : 'Show the apps sidebar', hint: 'Ctrl+Shift+E', icon: 'apps', keywords: 'apps rail dock hide show' },
    { id: 'dnd', label: s.dnd ? 'Turn off Do not disturb' : 'Turn on Do not disturb (no notifications)', icon: 'moon', keywords: 'notifications quiet silence mute dnd' },
    { id: 'newWorkspace', label: 'New workspace…', icon: 'plus', keywords: 'workspace space group context' },
    ...data.workspaces.filter((w) => w.id !== data.activeWorkspace).map((w) => ({ id: `ws:${w.id}`, label: `Switch to workspace: ${w.name}`, icon: 'tab', keywords: 'workspace space' })),
    ...data.apps.map((a) => ({ id: `app:${a.id}`, label: `Open app: ${a.name}`, icon: 'globe', keywords: 'app sidebar' })),
  ];
  for (const [k, e] of Object.entries(ENGINES)) list.push({ id: `engine:${k}`, label: `Search engine: ${e.name}${s.searchEngine === k ? '  ✓' : ''}`, icon: 'search' });
  return list;
}

function openPalette(initial = '') {
  const history = [...historyMap.values()].sort((a, b) => b.lastVisit - a.lastVisit).slice(0, 400);
  openOverlay('palette', {
    initial,
    commands: commandList(),
    tabs: tabs.filter((t) => !t.peek).map((t) => ({ id: t.id, title: t.title || displayUrl(t.url) || 'New Tab', url: displayUrl(t.url), private: t.private })),
    bookmarks: allBookmarks().map((b) => ({ url: b.url, title: b.title })),
    history: history.map((h) => ({ url: h.url, title: h.title })),
    activeId,
  });
}

function shieldsPanelData() {
  const t = activeTab();
  const domains = t ? Object.entries(t.blockedDomains).sort((a, b) => b[1] - a[1]).slice(0, 12) : [];
  return {
    host: t ? getHostname(t.url) || '' : '',
    web: t ? /^https?:/.test(t.url) : false,
    shieldsUp: t ? shieldsUpFor(t.url) : true,
    blocked: t ? t.blocked : 0,
    domains,
    popups: t ? t.popups || 0 : 0,
    hidden: t ? (data.hiddenParts[getHostname(t.url) || ''] || []).length : 0,
    listsAt: listsUpdatedAt(), rules: listsInfo.rules || 0,
    settings: settings(),
    stats: data.stats,
    blockerReady: !!blocker,
    secure: t ? t.url.startsWith('https:') : false,
  };
}
function refreshShieldsPanel() {
  if (overlayMode === 'shields') overlay.webContents.send('ov:update', shieldsPanelData());
}

function buildSuggestions(text) {
  const q = text.trim().toLowerCase();
  const items = [];
  if (!q) return items;
  const resolved = resolveInput(text);
  const isSearch = resolved === searchUrl(text.trim());
  items.push(isSearch
    ? { kind: 'search', title: text.trim(), sub: `Search ${(ENGINES[settings().searchEngine] || ENGINES.duckduckgo).name}`, url: resolved }
    : { kind: 'url', title: resolved, sub: 'Go to address', url: resolved });
  const words = q.split(/\s+/).filter(Boolean);
  const matches = (s) => words.every((w) => s.includes(w));
  const seen = new Set([resolved]);
  for (const t of tabs) {
    if (t.id === activeId) continue;
    const hay = `${t.title} ${t.url}`.toLowerCase();
    if (matches(hay) && !t.url.startsWith('vanta:')) { items.push({ kind: 'tab', title: t.title, sub: displayUrl(t.url), id: t.id }); seen.add(t.url); }
    if (items.length >= 4) break;
  }
  const scored = [];
  for (const b of allBookmarks()) {
    const hay = `${b.title} ${b.url}`.toLowerCase();
    if (!seen.has(b.url) && matches(hay)) scored.push({ s: 1000 + (b.url.toLowerCase().replace(/^https?:\/\/(www\.)?/, '').startsWith(q) ? 500 : 0), item: { kind: 'bookmark', title: b.title, sub: b.url, url: b.url } });
  }
  for (const h of historyMap.values()) {
    if (seen.has(h.url)) continue;
    const bare = h.url.toLowerCase().replace(/^https?:\/\/(www\.)?/, '');
    const hay = `${(h.title || '').toLowerCase()} ${bare}`;
    if (!matches(hay)) continue;
    const recency = Math.max(0, 30 - (Date.now() - h.lastVisit) / 864e5);
    scored.push({ s: h.visits * 3 + recency + (bare.startsWith(q) ? 400 : 0) - bare.length / 20, item: { kind: 'history', title: h.title || bare, sub: h.url, url: h.url } });
  }
  scored.sort((a, b) => b.s - a.s);
  for (const { item } of scored) { if (items.length >= 8) break; if (!seen.has(item.url)) { items.push(item); seen.add(item.url); } }
  return items;
}

function pickSuggestion(item) {
  closeOverlay(false);
  if (!item) return;
  if (item.kind === 'tab') activate(item.id);
  else navigateActive(item.url);
}

function navigateActive(url) {
  if (!url) return;
  let t = activeTab();
  if (!t) t = createTab(url);
  else {
    if (!t.view) wakeTab(t);
    t.url = url;
    t.view.webContents.loadURL(url).catch(() => {});
  }
  t.view.webContents.focus();
  pushStateSoon();
}

// ───────────────────────────── commands & shortcuts ─────────────────────────────
function setSetting(key, value, { trusted = false } = {}) {
  if (!trusted && !validSetting(key, value)) return false;
  const prev = SEASON_KEYS.includes(key) ? { ...data.settings } : null;
  data.settings[key] = value;
  saveSoon();
  if (key === 'verticalTabs') updateTitleBar();
  if (key === 'spellcheck') for (const ses of hardened) ses.setSpellCheckerEnabled(value);
  if (key === 'themeBase') data.settings[THEMES[value].light ? 'themeDay' : 'themeNight'] = value;
  if (key === 'themeSync' && !value) data.settings.themeBase = nativeTheme.shouldUseDarkColors ? data.settings.themeNight : data.settings.themeDay; // nothing jumps when you turn it off
  if (prev) rememberLook(prev);
  if (key.startsWith('theme')) themeChanged();
  if (key.startsWith('yt') || key.startsWith('accent') || key.startsWith('theme')) ytChanged();
  if (key === 'accent' || key === 'accentA' || key === 'accentB') sendTheme();
  if (key === 'uiFont' || LOOK_KEYS.has(key)) applyFontEverywhere();
  if (key === 'density') updateTitleBar();
  if (key === 'corners' || key === 'pageFrame') layout();
  if (key === 'uiScale') { applyUiScale(); updateTitleBar(); }
  if (key === 'devtoolsTheme') for (const t of tabs) if (t.devtools) applyDevtoolsTheme(t.devtools.view);
  if (key === 'secureDns') { applySecureDns(); for (const ses of hardened) ses.closeAllConnections().catch(() => {}); }
  if (key === 'annoyances') {
    listsChanged(); // keeps blocking with the current lists until the new set is ready
  }
  if (key === 'forceDark' && win) {
    dialog.showMessageBox(win, { type: 'info', buttons: ['Restart now', 'Later'], defaultId: 0, cancelId: 1, noLink: true, message: 'Restart Vanta to apply dark mode for websites.' })
      .then((r) => { if (r.response === 0) { closeConfirmed = true; app.relaunch(); app.quit(); } });
  }
  pushStateSoon();
  refreshShieldsPanel();
  broadcastSettings();
  return true;
}
// ───────────────────────────── interface font ─────────────────────────────
// Vanta's own windows and vanta:// pages get the chosen font via insertCSS. Uploaded fonts are embedded
// as data: URLs (those pages allow fonts only from themselves or data:). Websites are never touched.
const fontCssKeys = new Map(); // webContents id → inserted CSS key
const fontDataCache = new Map(); // file → data URL
function fontFace(f) {
  let url = fontDataCache.get(f.file);
  if (!url) {
    try { url = `data:font/${path.extname(f.file).slice(1).toLowerCase()};base64,${fs.readFileSync(path.join(FONT_DIR(), f.file)).toString('base64')}`; } catch { return ''; }
    fontDataCache.set(f.file, url);
  }
  const fmt = FONT_FORMATS[path.extname(f.file).toLowerCase()] || 'truetype';
  return `@font-face { font-family: "VantaFont-${f.id}"; src: url("${url}") format("${fmt}"); font-display: block; }\n`;
}
function fontStack(id) {
  const c = customFontById(id);
  if (c) return `"VantaFont-${c.id}", ${FONTS.system.stack}`;
  return (FONTS[id] || FONTS.system).stack;
}
function fontCss(wc) {
  const id = settings().uiFont;
  let url = '';
  try { url = wc.getURL(); } catch { /* ignore */ }
  const isSettings = url.startsWith('vanta://settings');
  let css = '';
  // The settings page previews every uploaded font; everything else only needs the active one.
  for (const f of data.customFonts) if (isSettings || `custom:${f.id}` === id) css += fontFace(f);
  if (id !== 'system' || isSettings) {
    css += `:where(html, body, body *):not(.mono, .secret, code, kbd, pre, .keep-font, .keep-font *, svg, svg *) { font-family: ${fontStack(id)} !important; }\n`;
  }
  return css + lookCss(wc, url);
}
// Everything else about Vanta's look, as one stylesheet for each surface (tab strip/toolbar, menus, vanta:// pages).
function lookCss(wc, url) {
  const s = settings();
  const isUi = wc === ui;
  const isOverlay = !!overlay && wc === overlay.webContents;
  let css = '';
  const t = look();
  if (t !== THEMES.midnight) {
    css += `${themeVars(t)}
      .card { background: color-mix(in srgb, ${t.bg2} 94%, transparent) !important; }\n`;
  }
  if (isUi) {
    const D = { compact: { strip: 34, bar: 38, tab: 26, omni: 30, btn: 28 }, normal: null, comfy: { strip: 46, bar: 50, tab: 36, omni: 38, btn: 36 } }[s.density];
    if (D) {
      css += `body { grid-template-rows: ${D.strip}px ${D.bar}px auto 1fr !important; }
        #brand { height: ${D.strip}px !important; }
        #tabs { padding-top: ${Math.max(3, D.strip - D.tab - 6)}px !important; }
        .tab { height: ${D.tab}px !important; }
        #omnibox { height: ${D.omni}px !important; }
        #toolbar > .icon-btn { width: ${D.btn}px !important; height: ${D.btn}px !important; }\n`;
    }
    if (s.tabStyle === 'pill') {
      css += `.tab { border-radius: 999px !important; padding-left: 12px !important; }
        .tab.active { background: color-mix(in srgb, var(--accent) 22%, var(--bg3)) !important; box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 40%, transparent) !important; }
        .tab.active::after { display: none !important; }
        body.vertical .tab { border-radius: 12px !important; }\n`;
    } else if (s.tabStyle === 'line') {
      css += `.tab, .tab:hover, .tab.active { background: transparent !important; box-shadow: none !important; border-radius: 0 !important; }
        .tab:hover { color: var(--text) !important; }
        .tab.active::after { left: 8px !important; right: 8px !important; bottom: -4px !important; height: 3px !important; opacity: 1 !important; }
        .tab + .tab::before { content: ""; position: absolute; left: -2px; top: 8px; bottom: 8px; width: 1px; background: var(--line2); }
        body.vertical .tab.active { background: var(--bg3) !important; }\n`;
    }
    const hide = { tbReload: '#b-reload', tbForward: '#b-forward', tbShields: '#shields', tbStar: '#star', tbExtensions: '#b-ext, #ext-actions', tbSplit: '#b-split', tbPalette: '#b-palette', tbVpn: '#b-vpn', tbSound: '#b-sound', tbBoost: '#boost', tbOverview: '#b-tabs' };
    const hidden = Object.entries(hide).filter(([k]) => s[k] === false).map(([, sel]) => sel);
    if (hidden.length) css += `${hidden.join(', ')} { display: none !important; }\n`;
  }
  if (s.corners === 'sharp') {
    css += isUi ? `${s.tabStyle === 'soft' ? '.tab, ' : ''}.icon-btn, #omnibox, .bm, .close, #vnewtab { border-radius: 3px !important; } .tab.active::after { border-radius: 0 !important; }\n`
      : isOverlay ? '.card { border-radius: 6px !important; } .vm-row, .vm-zoom, .vm-head, .vm-sb, .row, button { border-radius: 3px !important; }\n'
        : 'section, .card, .group, .row, .btn, input, select, textarea, .site .ico, #search, #stats { border-radius: 4px !important; }\n';
  } else if (s.corners === 'round') {
    css += isUi ? `${s.tabStyle === 'soft' ? '.tab { border-radius: 14px !important; } ' : ''}.icon-btn { border-radius: 50% !important; } #omnibox { border-radius: 999px !important; padding-left: 8px !important; } .bm { border-radius: 999px !important; }\n`
      : isOverlay ? '.card { border-radius: 22px !important; } .vm-row, .vm-zoom, .vm-head { border-radius: 12px !important; } .vm-sb { border-radius: 14px !important; }\n'
        : '.card, .group, #stats { border-radius: 22px !important; } .btn, #search, .search { border-radius: 999px !important; } .site .ico { border-radius: 50% !important; }\n';
  }
  if (s.motion === false) css += '*:not(.spinner), *::before, *::after { animation: none !important; transition: none !important; }\n';
  if (s.customCss && (isUi || isOverlay || url.startsWith('vanta://'))) css += `\n/* your custom CSS */\n${s.customCss}\n`;
  return css;
}
const uiScale = () => (LOOK_CHOICES.uiScale.includes(settings().uiScale) ? settings().uiScale : 100) / 100;
function applyUiScale() {
  for (const wc of [ui, overlay && overlay.webContents]) if (wc && !wc.isDestroyed()) wc.setZoomFactor(uiScale());
}
function isVantaSurface(wc) {
  if (!wc || wc.isDestroyed()) return false;
  if (wc === ui || (overlay && wc === overlay.webContents) || (peek && wc === peek.chrome.webContents)) return true;
  let url = '';
  try { url = wc.getURL(); } catch { return false; }
  return url.startsWith('vanta://');
}
// One at a time for each page: two at once would both add a stylesheet and only one would ever be taken away.
const fontTurns = new Map(); // webContents id → the change that's under way
function applyFont(wc) {
  if (!wc || wc.isDestroyed()) return Promise.resolve();
  const id = wc.id;
  const turn = (fontTurns.get(id) || Promise.resolve()).then(() => applyFontNow(wc)).catch(() => {});
  fontTurns.set(id, turn);
  turn.then(() => { if (fontTurns.get(id) === turn) fontTurns.delete(id); });
  return turn;
}
async function applyFontNow(wc) {
  if (!isVantaSurface(wc)) return;
  const id = wc.id;
  const old = fontCssKeys.get(id);
  fontCssKeys.delete(id);
  if (old) { try { await wc.removeInsertedCSS(old); } catch { /* page navigated */ } }
  const css = fontCss(wc);
  if (!css || wc.isDestroyed()) return;
  try { fontCssKeys.set(id, await wc.insertCSS(css, { cssOrigin: 'author' })); } catch { /* ignore */ }
}
function applyFontEverywhere() {
  for (const wc of webContents.getAllWebContents()) applyFont(wc);
}
function watchFont(wc) {
  wc.on('dom-ready', () => {
    fontCssKeys.delete(wc.id);
    applyFont(wc);
    if (wc === ui || (overlay && wc === overlay.webContents)) wc.setZoomFactor(uiScale());
  });
  wc.once('destroyed', () => fontCssKeys.delete(wc.id));
}
function fontList() {
  return {
    fonts: Object.entries(FONTS).map(([id, f]) => ({ id, name: f.name, note: f.note || '', stack: f.stack })),
    customFonts: data.customFonts.map((f) => ({ id: `custom:${f.id}`, name: f.name, stack: `"VantaFont-${f.id}", ${FONTS.system.stack}` })),
  };
}
// Accept only real font files: check the extension and the file's own signature.
function fontSignatureOk(buf, ext) {
  const sig = buf.subarray(0, 4).toString('latin1');
  if (ext === '.woff') return sig === 'wOFF';
  if (ext === '.woff2') return sig === 'wOF2';
  return sig === 'OTTO' || sig === 'true' || buf.readUInt32BE(0) === 0x00010000;
}
async function uploadFont() {
  const r = await dialog.showOpenDialog(win, {
    title: 'Choose a font file', properties: ['openFile'],
    filters: [{ name: 'Fonts', extensions: ['ttf', 'otf', 'woff', 'woff2'] }],
  });
  if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
  const src = r.filePaths[0];
  const ext = path.extname(src).toLowerCase();
  if (!FONT_FORMATS[ext]) return { ok: false, error: 'Choose a .ttf, .otf, .woff or .woff2 file.' };
  const st = await fs.promises.stat(src);
  if (st.size > FONT_MAX_BYTES) return { ok: false, error: 'That font is bigger than 8 MB.' };
  const buf = await fs.promises.readFile(src);
  if (buf.length < 12 || !fontSignatureOk(buf, ext)) return { ok: false, error: 'That file isn’t a font Vanta can use.' };
  if (data.customFonts.length >= 30) return { ok: false, error: 'You can keep up to 30 uploaded fonts. Remove one first.' };
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const name = (path.basename(src, path.extname(src)).replace(/[_]+/g, ' ').replace(/[^\p{L}\p{N} .'&()+-]/gu, '').replace(/\s+/g, ' ').trim() || 'My font').slice(0, 40);
  await fs.promises.mkdir(FONT_DIR(), { recursive: true });
  await fs.promises.writeFile(path.join(FONT_DIR(), `${id}${ext}`), buf);
  data.customFonts.push({ id, name, file: `${id}${ext}` });
  setSetting('uiFont', `custom:${id}`, { trusted: true });
  return { ok: true, name };
}
async function removeFont(id) {
  const f = customFontById(String(id));
  if (!f) return false;
  data.customFonts = data.customFonts.filter((x) => x !== f);
  fontDataCache.delete(f.file);
  try { await fs.promises.unlink(path.join(FONT_DIR(), f.file)); } catch { /* already gone */ }
  if (settings().uiFont === `custom:${f.id}`) setSetting('uiFont', 'system', { trusted: true });
  else { saveSoon(); applyFontEverywhere(); }
  return true;
}

function sendTheme() {
  if (overlay && !overlay.webContents.isDestroyed()) overlay.webContents.send('ov:theme', theme());
}
function themeChanged() {
  sendTheme(); updateTitleBar(); applyFontEverywhere();
  if (win) win.setBackgroundColor(look().bg);
  for (const t of tabs) {
    if (!t.view || !/^vanta:/.test(t.url)) continue;
    const wc = t.view.webContents;
    try { t.view.setBackgroundColor(look().bg); } catch { /* closing */ }
    applyFont(wc).then(() => { if (!wc.isDestroyed() && /^vanta:/.test(wc.getURL())) return wc.executeJavaScript("(document.getElementById('vanta-theme') || { remove() {} }).remove()"); }).catch(() => {}); // the theme it arrived with
  }
}
setInterval(() => { if (win) seasonCheck(); }, !app.isPackaged && process.env.VANTA_DATE ? 300 : 5 * 60e3).unref();
nativeTheme.on('updated', () => { if (win && settings().themeSync) { themeChanged(); pushStateSoon(); broadcastSettings(); } });
function broadcastSettings() {
  for (const t of tabs) {
    if (t.view && /^vanta:\/\/(settings|newtab|passwords|history)/.test(t.url)) t.view.webContents.send('settings:changed');
  }
}
function openSettings(section = '') {
  const existing = tabs.find((t) => t.url.startsWith('vanta://settings'));
  const url = `vanta://settings/${section ? `#${section}` : ''}`;
  if (existing) {
    activate(existing.id);
    if (section && existing.view) existing.view.webContents.loadURL(url);
  } else createTab(url);
}

// Window buttons (min/max/close) must match the tab strip's height, which density and UI size change.
function titleBarHeight() {
  const d = settings().density;
  const strip = d === 'compact' ? 34 : d === 'comfy' ? 46 : 40;
  const bar = d === 'compact' ? 38 : d === 'comfy' ? 50 : 44;
  const h = focusMode ? 32 : settings().verticalTabs ? bar + 2 : strip;
  return Math.round(h * uiScale());
}
function updateTitleBar() {
  if (!win) return;
  try { win.setTitleBarOverlay({ height: titleBarHeight(), ...titleBarColors() }); } catch { /* non-Windows */ }
}

async function clearBrowsingData() {
  const r = await dialog.showMessageBox(win, {
    type: 'warning', buttons: ['Clear everything', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true,
    title: 'Clear browsing data', message: 'Clear history, cookies, site data and cache?',
    detail: 'Bookmarks and settings are kept. You will be signed out of most sites. This cannot be undone.',
  });
  if (r.response !== 0) return;
  historyMap.clear();
  closedStack.length = 0;
  thumbs.clear();
  await tabSes.clearStorageData();
  await tabSes.clearCache();
  saveNow();
}

// Commands that never touch the current page, so they work while a locked private tab is shown.
const LOCK_SAFE = new Set(['newTab', 'newPrivateTab', 'closeTab', 'nextTab', 'prevTab', 'tabIndex', 'reopenTab', 'settings', 'palette', 'history', 'passwords',
  'downloads', 'focusOmnibox', 'verticalTabs', 'appRail', 'bookmarksBar', 'feedback', 'support', 'newWorkspace', 'dnd', 'checkUpdates', 'installUpdate',
  'toggleVpn', 'addApp', 'focusMode', 'fullscreen', 'split', 'extensions', 'webStore', 'clearData', 'soundManager', 'overview', 'groupSites', 'ungroupAll', 'closePeek', 'expandPeek']);
// While you peek at a link, these are about that page and not the one behind it.
const PEEK_CMDS = new Set(['reload', 'hardReload', 'stop', 'back', 'forward', 'zoomIn', 'zoomOut', 'zoomReset', 'print', 'copyCleanLink', 'muteTab', 'screenshot', 'pip']);
function runCommand(cmd, arg) {
  if (cmd === 'unlockPrivate') { unlockPrivateTabs(); return; }
  if (privateLocked && activeTab() && activeTab().private && !LOCK_SAFE.has(cmd) && !cmd.startsWith('app:') && !cmd.startsWith('ws:')) { unlockPrivateTabs(); return; }
  if (cmd === 'soundManager') { ui.send('ui:openMixer'); return; }
  if (cmd === 'overview') { openOverview(); return true; }
  if (peek && (cmd === 'closeTab' || cmd === 'closePeek')) { closePeek(); return true; }
  if (peek && cmd === 'expandPeek') { expandPeek(); return true; }
  if (cmd === 'reader') { toggleReader(); return; }
  if (cmd === 'feedback') { openFeedback(); return; }
  if (cmd === 'support') { openSupport(); return; }
  const t = peek && PEEK_CMDS.has(cmd) ? peek.tab : activeTab();
  const wc = t && t.view && t.view.webContents;
  if (cmd.startsWith('toggle:')) { const k = cmd.slice(7); setSetting(k, !settings()[k]); if (wc) wc.reload(); return true; }
  if (cmd.startsWith('profile:')) { profileAction('profileOpen', cmd.slice(8)); return true; }
  if (cmd === 'profiles') { openSettings('profiles'); return true; }
  if (cmd.startsWith('engine:')) { setSetting('searchEngine', cmd.slice(7)); return true; }
  if (cmd.startsWith('ws:')) { switchWorkspace(cmd.slice(3)); return true; }
  if (cmd.startsWith('app:')) { openApp(cmd.slice(4)); return true; }
  switch (cmd) {
    case 'newTab': createTab(NEWTAB); break;
    case 'newPrivateTab': createTab(NEWTAB, { private: true }); break;
    case 'toggleVpn': if (data.vpn.servers.length) vpnSet({ on: !data.vpn.on }); else openSettings('vpn'); break;
    case 'history': createTab('vanta://history/', { afterActive: true }); break;
    case 'closeTab': if (t) closeTab(t.id); break;
    case 'reopenTab': reopenTab(); break;
    case 'duplicateTab': if (t) createTab(t.url, { afterActive: true, private: t.private, partition: t.partition }); break;
    case 'pinTab': if (t) togglePin(t); break;
    case 'muteTab': if (t) muteTab(t, !t.muted); break;
    case 'split': toggleSplit(); break;
    case 'verticalTabs': setSetting('verticalTabs', !settings().verticalTabs); break;
    case 'focusMode': focusMode = !focusMode; updateTitleBar(); pushStateSoon(); break;
    case 'bookmark': {
      // Like Chrome: Ctrl+D / ☆ adds the page to the bookmarks bar and opens the "Bookmark added"
      // bubble (rename, pick a folder, remove). On a page that's already bookmarked it opens "Edit bookmark".
      if (!t || !/^https?:/.test(t.url)) break;
      let node = allBookmarks().find((b) => b.url === t.url);
      const added = !node;
      if (!node) {
        node = { id: newBmId(), url: t.url, title: t.title || displayUrl(t.url), favicon: t.private ? null : t.favicon };
        data.bookmarks.push(node);
        if (!settings().bookmarksBar) setSetting('bookmarksBar', true);
        saveSoon(); pushStateSoon();
      }
      bubbleFor = { id: node.id, added };
      ui.send('ui:bookmarkBubble');
      break;
    }
    case 'bookmarksBar': setSetting('bookmarksBar', !settings().bookmarksBar); break;
    case 'newFolder': newFolder(); break;
    case 'importBookmarks': importBookmarksPicker(); break;
    case 'find': if (t && t.view) openFind(); break;
    case 'palette': openPalette(arg || ''); break;
    case 'focusOmnibox': ui.focus(); ui.send('ui:focusOmnibox'); break;
    case 'nextTab': case 'prevTab': {
      const vis = visibleTabs().filter((x) => x === t || !isFolded(x));
      if (!vis.length) break;
      const cur = vis.indexOf(t);
      const i = cur === -1 ? 0 : cur + (cmd === 'nextTab' ? 1 : -1);
      activate(vis[(i + vis.length) % vis.length].id);
      break;
    }
    case 'groupTab': if (t && !t.pinned && !t.app) { if (t.group) { t.group = null; pushStateSoon(); } else newGroup([t.id]); } break;
    case 'groupSites': groupBySite(); break;
    case 'ungroupAll': { const here = new Set(visibleTabs()); for (const x of here) x.group = null; pushStateSoon(); break; }
    case 'tabIndex': { const vis = visibleTabs().filter((x) => !isFolded(x)); const target = arg === 9 ? vis[vis.length - 1] : vis[arg - 1]; if (target) activate(target.id); break; }
    case 'appRail': {
      const on = !settings().appRail;
      setSetting('appRail', on);
      if (!on) ui.send('ui:toast', 'Apps sidebar hidden. Press Ctrl+Shift+E, or use ⋮ › Apps sidebar, to bring it back.');
      break;
    }
    case 'checkUpdates': checkForUpdates(true); break;
    case 'installUpdate': installUpdate(); break;
    case 'dnd': setSetting('dnd', !settings().dnd); ui.send('ui:toast', settings().dnd ? 'Do not disturb is on: no notifications' : 'Notifications are back on'); break;
    case 'newWorkspace': addWorkspace(); break;
    case 'addApp': openAddApp(); break;
    case 'reload': if (wc) wc.reload(); break;
    case 'hardReload': if (wc) wc.reloadIgnoringCache(); break;
    case 'stop': if (wc) wc.stop(); break;
    case 'back': if (wc && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack(); break;
    case 'forward': if (wc && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward(); break;
    case 'siteShields': {
      if (!t) break;
      const host = getHostname(t.url);
      if (!host) break;
      const i = data.shieldsDown.indexOf(host);
      if (i >= 0) data.shieldsDown.splice(i, 1); else data.shieldsDown.push(host);
      saveSoon(); if (wc) wc.reload(); pushStateSoon(); refreshShieldsPanel();
      break;
    }
    case 'copyCleanLink': if (t) { clipboard.writeText(stripTracking(t.url) || t.url); ui.send('ui:toast', 'Clean link copied'); } break;
    case 'sleepOthers': for (const x of tabs) sleepTab(x); break;
    case 'closeOthers': for (const x of visibleTabs().filter((x) => x.id !== activeId && !x.pinned)) closeTab(x.id); break;
    case 'closeRight': { const vis = visibleTabs(); const i = vis.indexOf(t); if (i === -1) break; for (const x of vis.slice(i + 1)) closeTab(x.id); break; }
    case 'zoomIn': if (wc) zoomPage(t, wc, 0.1); break;
    case 'zoomOut': if (wc) zoomPage(t, wc, -0.1); break;
    case 'zoomReset': if (wc) { t.zoom = 1; wc.setZoomFactor(1); pushStateSoon(); } break;
    case 'print': if (wc) wc.print(); break;
    case 'devtools': if (t && t.view) { if (t.devtools) closeDevtools(t); else openDevtools(t); } break;
    case 'fullscreen': win.setFullScreen(!win.isFullScreen()); break;
    case 'clearData': openSettings('data'); break;
    case 'settings': openSettings(arg || ''); break;
    case 'passwords': openPasswords(); break;
    case 'extensions': openSettings('extensions'); break;
    case 'webStore': createTab(`${WEBSTORE}/category/extensions`, { afterActive: true }); break;
    case 'boost': if (overlayMode === 'boost') closeOverlay(true); else openBoost(); break;
    case 'pip': if (wc) pictureInPicture(wc); break;
    case 'screenshot': if (t && t.view) screenshotPage(t).catch((e) => ui.send('ui:toast', `Screenshot failed: ${e.message}`)); break;
    default: return false;
  }
  return true;
}

/** Vanta's own shortcut for a key press: [command, arg] or null. Runs nothing. */
function builtinShortcut(input) {
  const c = input.control || input.meta, s = input.shift, a = input.alt;
  const k = (input.key || '').toLowerCase();
  if (c && !a) {
    const map = {
      t: s ? 'reopenTab' : 'newTab', n: s ? 'newPrivateTab' : null, w: s ? null : 'closeTab', l: 'focusOmnibox', k: 'palette',
      r: s ? 'hardReload' : 'reload', f: s ? 'focusMode' : 'find', d: 'bookmark', h: s ? null : 'history', b: s ? 'bookmarksBar' : null, '\\': 'split', '|': 'split',
      s: s ? 'verticalTabs' : null, e: s ? 'appRail' : null, c: s ? 'copyCleanLink' : null, a: s ? 'overview' : null, g: s ? 'groupTab' : null, p: s ? 'palette' : 'print', x: s ? 'screenshot' : null,
      '=': 'zoomIn', '+': 'zoomIn', '-': 'zoomOut', '_': 'zoomOut', '0': 'zoomReset',
    };
    if (k === 'tab') return [s ? 'prevTab' : 'nextTab'];
    if (s && /^Digit[1-9]$/.test(input.code || '')) return ['workspace', Number(input.code.slice(5))];
    if (k === ',') return ['settings'];
    if (/^[1-9]$/.test(k)) return ['tabIndex', +k];
    if (map[k]) return [map[k]];
  }
  if (a && !c && !s) {
    if (k === 'arrowleft') return ['back'];
    if (k === 'arrowright') return ['forward'];
    if (k === 'p') return ['pip'];
    if (k === 'b') return ['boost'];
  }
  if (!c && !a) {
    if (k === 'f5') return [s ? 'hardReload' : 'reload'];
    if (k === 'f12') return ['devtools'];
    if (k === 'f11') return ['fullscreen'];
  }
  return null;
}
function handleShortcut(input) {
  if (input.type !== 'keyDown') return false;
  if (Date.now() < recordingShortcutUntil) return false; // Settings is recording a new extension shortcut
  const b = builtinShortcut(input);
  if (b && b[0] === 'workspace') { const w = data.workspaces[b[1] - 1]; if (w) switchWorkspace(w.id); return !!w; }
  if (b) return runCommand(b[0], b[1]);
  return extensionShortcut(input);
}

// ── Extension keyboard shortcuts (chrome.commands) ──
// The extensions library lists an extension's shortcuts but never fires them; Vanta does, from any tab
// or its own UI, the way Chrome does. Your changes are kept in data.extShortcuts[id][command].
let recordingShortcutUntil = 0;
const EXT_KEY_NAMES = { Comma: 'Comma', Period: 'Period', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Space: 'Space', Insert: 'Insert', Delete: 'Delete',
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', MediaTrackNext: 'MediaNextTrack', MediaTrackPrevious: 'MediaPrevTrack', MediaPlayPause: 'MediaPlayPause', MediaStop: 'MediaStop' };
const EXT_KEY_OK = new Set([...Object.values(EXT_KEY_NAMES), ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('')]);
const isMediaKey = (k) => /^Media/.test(k);
/** "ctrl + shift + y" / "Command+Shift+Y" → "Ctrl+Shift+Y", or '' if Chrome wouldn't accept it. */
function normShortcut(str) {
  if (typeof str !== 'string' || !str.trim()) return '';
  const parts = str.split('+').map((p) => p.trim()).filter(Boolean);
  const key = parts.pop() || '';
  const mods = new Set(parts.map((p) => ({ command: 'Ctrl', macctrl: 'Ctrl', control: 'Ctrl', ctrl: 'Ctrl', alt: 'Alt', option: 'Alt', shift: 'Shift' }[p.toLowerCase()] || '?')));
  const k = key.length === 1 ? key.toUpperCase() : Object.values(EXT_KEY_NAMES).find((n) => n.toLowerCase() === key.toLowerCase()) || '';
  if (!EXT_KEY_OK.has(k) || mods.has('?')) return '';
  if (isMediaKey(k)) return mods.size ? '' : k;
  if (!mods.has('Ctrl') && !mods.has('Alt')) return ''; // like Chrome: needs Ctrl or Alt
  if (mods.has('Ctrl') && mods.has('Alt')) return ''; // Ctrl+Alt is AltGr on many keyboards
  return [...['Ctrl', 'Alt', 'Shift'].filter((m) => mods.has(m)), k].join('+');
}
function inputToShortcut(input) {
  const code = input.code || '';
  const k = /^Key[A-Z]$/.test(code) ? code.slice(3) : /^Digit\d$/.test(code) ? code.slice(5) : EXT_KEY_NAMES[code] || '';
  if (!k) return '';
  return normShortcut([input.control || input.meta ? 'Ctrl' : '', input.alt ? 'Alt' : '', input.shift ? 'Shift' : '', k].filter(Boolean).join('+'));
}
/** The fake key press a shortcut string stands for (to ask builtinShortcut whether Vanta uses it). */
function shortcutToInput(sc) {
  const parts = sc.split('+'); const k = parts.pop();
  const code = /^[A-Z]$/.test(k) ? `Key${k}` : /^\d$/.test(k) ? `Digit${k}` : Object.keys(EXT_KEY_NAMES).find((c) => EXT_KEY_NAMES[c] === k) || k;
  return { type: 'keyDown', control: parts.includes('Ctrl'), alt: parts.includes('Alt'), shift: parts.includes('Shift'), key: k.length === 1 ? k.toLowerCase() : code, code };
}
function extCommandList() {
  if (!tabSes) return [];
  const own = data.extShortcuts && typeof data.extShortcuts === 'object' ? data.extShortcuts : {};
  const out = [];
  for (const x of sesExt().getAllExtensions()) {
    const cmds = (x.manifest && x.manifest.commands) || {};
    for (const [name, c] of Object.entries(cmds)) {
      if (!c || typeof c !== 'object') continue;
      const suggested = normShortcut(c.suggested_key && (c.suggested_key.windows || c.suggested_key.default));
      const set = own[x.id] && Object.prototype.hasOwnProperty.call(own[x.id], name) ? own[x.id][name] : null;
      const action = /^_execute_(action|browser_action|page_action)$/.test(name);
      out.push({ id: x.id, ext: x.name, name, desc: action ? 'Open the extension' : String(c.description || name).slice(0, 120), key: set !== null ? set : suggested, changed: set !== null });
    }
  }
  // A shortcut Vanta uses, or one an earlier extension already has, doesn't work.
  const seen = new Set();
  for (const c of out) {
    if (!c.key) continue;
    if (builtinShortcut(shortcutToInput(c.key))) c.conflict = 'Vanta uses this shortcut';
    else if (seen.has(c.key)) c.conflict = 'Another extension uses this shortcut';
    seen.add(c.key);
  }
  return out;
}
function extensionShortcut(input) {
  if (!extensions || !tabSes) return false;
  const sc = inputToShortcut(input);
  if (!sc) return false;
  const cmd = extCommandList().find((c) => c.key === sc && !c.conflict);
  if (!cmd) return false;
  const t = activeTab();
  if (!t || t.private) return true; // extensions never run in private tabs
  if (!t.view) wakeTab(t);
  const wc = t.view && t.view.webContents;
  if (!wc || wc.isDestroyed()) return true;
  if (/^_execute_/.test(cmd.name)) {
    try { extensions.api.browserAction.activateClick({ extensionId: cmd.id, tabId: wc.id }); } catch (e) { debug('ext shortcut', e.message); }
  } else {
    try { extensions.ctx.router.sendEvent(cmd.id, 'commands.onCommand', cmd.name, extensions.api.tabs.getTabDetails(wc)); } catch (e) { debug('ext shortcut', e.message); }
  }
  return true;
}
function setExtShortcut({ id, name, key } = {}) {
  if (!EXT_ID_RE.test(String(id || '')) || typeof name !== 'string') return { ok: false, error: 'Unknown shortcut.' };
  const cmd = extCommandList().find((c) => c.id === id && c.name === name);
  if (!cmd) return { ok: false, error: 'That extension no longer has this shortcut.' };
  const k = key === '' ? '' : normShortcut(key);
  if (key !== '' && !k) return { ok: false, error: 'Use Ctrl or Alt with a letter, number or arrow key, like Ctrl+Shift+Y.' };
  if (k && builtinShortcut(shortcutToInput(k))) return { ok: false, error: `Vanta already uses ${k}. Pick another.` };
  const other = k && extCommandList().find((c) => c.key === k && !(c.id === id && c.name === name));
  if (other) return { ok: false, error: `${k} is already used by “${other.ext}”.` };
  if (!data.extShortcuts || typeof data.extShortcuts !== 'object') data.extShortcuts = {};
  (data.extShortcuts[id] || (data.extShortcuts[id] = {}))[name] = k;
  saveSoon();
  return { ok: true };
}

function openFind() {
  const r = contentRect;
  const w = 380;
  openOverlay('find', {}, { x: Math.round(r.x + r.width - w - 16), y: Math.round(r.y + 10), width: w, height: 56 });
}

// ───────────────────────────── context menus ─────────────────────────────
function pageContextMenu(tab, wc, p) {
  const T = [];
  const sep = { type: 'separator' };
  const opt = { private: tab.private, partition: tab.partition };
  const here = wc.getURL();
  if (p.linkURL) {
    const enabled = linkAllowed(p.linkURL, here);
    T.push(
      { label: 'Open link in new tab', enabled, click: () => createTab(p.linkURL, { afterActive: true, background: true, ...opt }) },
      { label: 'Peek at link', enabled: enabled && /^https?:/i.test(p.linkURL), click: () => openPeek(p.linkURL, tab) },
      { label: 'Open link in split view', enabled, click: () => { const n = createTab(p.linkURL, { afterActive: true, background: true, ...opt }); splitWith(n.id); } },
      { label: 'Open link in private tab', enabled, click: () => createTab(p.linkURL, { afterActive: true, private: true }) },
      { label: 'Copy link', click: () => clipboard.writeText(p.linkURL) },
      { label: 'Copy clean link', click: () => clipboard.writeText(stripTracking(p.linkURL) || p.linkURL) },
      sep,
    );
  }
  if (p.mediaType === 'image' && p.srcURL) {
    T.push(
      { label: 'Open image in new tab', enabled: linkAllowed(p.srcURL, here), click: () => createTab(p.srcURL, { afterActive: true, background: true, ...opt }) },
      { label: 'Copy image', click: () => wc.copyImageAt(p.x, p.y) },
      { label: 'Save image…', click: () => { userDownloads.set(p.srcURL, Date.now() + 30000); wc.downloadURL(p.srcURL); } },
      sep,
    );
  }
  if (p.misspelledWord) {
    for (const s of p.dictionarySuggestions.slice(0, 5)) T.push({ label: s, click: () => wc.replaceMisspelling(s) });
    T.push({ label: 'Add to dictionary', click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) }, sep);
  }
  if (p.isEditable) {
    T.push(
      { label: 'Undo', enabled: p.editFlags.canUndo, click: () => wc.undo() },
      { label: 'Redo', enabled: p.editFlags.canRedo, click: () => wc.redo() }, sep,
      { label: 'Cut', enabled: p.editFlags.canCut, click: () => wc.cut() },
      { label: 'Copy', enabled: p.editFlags.canCopy, click: () => wc.copy() },
      { label: 'Paste', enabled: p.editFlags.canPaste, click: () => wc.paste() },
      { label: 'Paste as plain text', enabled: p.editFlags.canPaste, click: () => wc.pasteAndMatchStyle() },
      { label: 'Select all', click: () => wc.selectAll() }, sep,
    );
  } else if (p.selectionText) {
    const sel = p.selectionText.trim();
    const short = sel.length > 30 ? sel.slice(0, 30) + '…' : sel;
    T.push(
      { label: 'Copy', click: () => wc.copy() },
      { label: `Search for "${short}"`, click: () => createTab(searchUrl(sel), { afterActive: true, ...opt }) },
      sep,
    );
  }
  if (!p.linkURL && !p.selectionText && !p.isEditable && p.mediaType === 'none') {
    T.push(
      { label: 'Back', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
      { label: 'Forward', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() },
      { label: 'Reload', click: () => wc.reload() }, sep,
      { label: 'Copy clean page link', click: () => clipboard.writeText(stripTracking(tab.url) || tab.url) },
      { label: 'Print…', click: () => wc.print() }, sep,
    );
  }
  if (p.mediaType === 'video') T.push({ label: 'Picture in picture', click: () => pictureInPicture(wc) }, sep);
  if (extensions && !tab.partition) {
    let extItems = [];
    try { extItems = extensions.getContextMenuItems(wc, p); } catch { /* ignore */ }
    if (extItems.length) T.push(...extItems, sep);
  }
  if (/^https?:/i.test(tab.url) && !tab.peek) T.push({ label: 'Block element…', click: () => blockElement(tab, p.x, p.y) }, { label: 'Boost this site…', click: () => { if (activeTab() === tab) openBoost(); } });
  T.push({ label: 'Inspect', click: () => { const owner = tabByWc.get(wc.id); if (owner) openDevtools(owner); wc.inspectElement(p.x, p.y); } });
  Menu.buildFromTemplate(T).popup({ window: win });
}

function tabContextMenu(id) {
  const t = getTab(id);
  if (!t) return;
  const sep = { type: 'separator' };
  Menu.buildFromTemplate([
    { label: 'New tab to the right', click: () => { activate(id); createTab(NEWTAB, { afterActive: true }); } },
    sep,
    { label: 'Reload', click: () => t.view ? t.view.webContents.reload() : activate(id) },
    { label: 'Duplicate', click: () => createTab(t.url, { index: tabs.indexOf(t) + 1, private: t.private, partition: t.partition }) },
    { label: t.pinned ? 'Unpin' : 'Pin', click: () => togglePin(t) },
    { label: t.muted ? 'Unmute site' : 'Mute site', click: () => muteTab(t, !t.muted) },
    ...(t.pinned ? [] : [t.group
      ? { label: 'Take out of group', click: () => { t.group = null; pushStateSoon(); } }
      : { label: 'Add to new group', click: () => newGroup([id]) },
    ...(groupsHere().some((g) => g.id !== t.group) ? [{ label: 'Add to group', submenu: groupsHere().filter((g) => g.id !== t.group).map((g) => ({ label: g.name || groupTabs(g.id).length + ' tabs', icon: dotIcon(g.color), click: () => { t.group = g.id; pushStateSoon(); } })) }] : [])]),
    { label: 'Open in split view', enabled: id !== activeId, click: () => splitWith(id) },
    { label: 'Sleep tab (free memory)', enabled: !!t.view && id !== activeId && !t.private, click: () => sleepTab(t) },
    sep,
    { label: 'Close', click: () => closeTab(id) },
    { label: 'Close other tabs', click: () => { for (const x of visibleTabs().filter((x) => x.id !== id && !x.pinned)) closeTab(x.id); } },
    { label: 'Close tabs to the right', click: () => { const vis = visibleTabs(); const i = vis.indexOf(t); for (const x of vis.slice(i + 1)) closeTab(x.id); } },
    sep,
    {
      label: 'Move to workspace', submenu: [
        ...data.workspaces.filter((w) => w.id !== t.ws).map((w) => ({ label: `${w.icon}  ${w.name}`, click: () => moveTabToWorkspace(id, w.id) })),
        ...(data.workspaces.length > 1 ? [sep] : []),
        { label: 'New workspace…', click: () => addWorkspace(id) },
      ],
    },
  ]).popup({ window: win });
}

// The ⋮ menu: drawn by the overlay (styled like the rest of Vanta) instead of a native Windows menu.
// main keeps the click handlers; the overlay only gets labels, icons and ids.
let menuClicks = new Map();
const accelText = (a) => (a ? a.replace('CmdOrCtrl', 'Ctrl').replace(/\+,$/, '+,').replace('Ctrl+=', 'Ctrl++') : '');
function menuTree(items) {
  return items.filter(Boolean).map((it) => {
    if (it.type === 'separator') return { type: 'sep' };
    if (it.type === 'zoom' || it.type === 'header') return it;
    if (it.type === 'strip') return { type: 'strip', items: menuTree(it.items) };
    const id = String(menuClicks.size + 1);
    menuClicks.set(id, it.click || null);
    return {
      id, label: String(it.label || '').replace(/&&/g, '&'), icon: it.icon || '', accel: accelText(it.accelerator), hint: it.hint || '',
      type: it.submenu ? 'sub' : it.type === 'checkbox' ? 'check' : it.type === 'radio' ? 'radio' : 'item',
      checked: !!it.checked, enabled: it.enabled !== false, danger: !!it.danger, swatch: it.swatch || '',
      sub: it.submenu ? menuTree(it.submenu) : undefined,
    };
  });
}
const bmIcons = (list) => list.map((x) => (x.type === 'separator' ? x : { ...x, icon: x.icon || (x.submenu ? 'folder' : 'globe'), submenu: x.submenu ? bmIcons(x.submenu) : undefined }));
function mainMenuData() {
  const s = settings();
  const t = activeTab();
  const chk = (key, label) => ({ label, type: 'checkbox', checked: !!s[key], click: () => runCommand(`toggle:${key}`) });
  const prof = currentProfile();
  const profiles = readProfiles().list;
  menuClicks = new Map();
  const items = menuTree([
    { type: 'header', name: prof.name, color: prof.color, count: profiles.length, pic: profilePic(prof) },
    ...(updateState.status === 'ready' ? [{ label: 'Restart to update Vanta', icon: 'reload', click: () => installUpdate() }, { type: 'separator' }] : []),
    { label: 'New tab', icon: 'plus', accelerator: 'CmdOrCtrl+T', click: () => runCommand('newTab') },
    { label: 'New private tab', icon: 'mask', accelerator: 'CmdOrCtrl+Shift+N', click: () => runCommand('newPrivateTab') },
    { type: 'separator' },
    { label: 'History', icon: 'clock', accelerator: 'CmdOrCtrl+H', click: () => runCommand('history') },
    {
      label: 'Bookmarks', icon: 'star', submenu: [
        { label: 'Bookmark this page', icon: 'star', accelerator: 'CmdOrCtrl+D', click: () => runCommand('bookmark') },
        { label: 'Show bookmarks bar', type: 'checkbox', checked: s.bookmarksBar, accelerator: 'CmdOrCtrl+Shift+B', click: () => runCommand('bookmarksBar') },
        { label: 'New folder…', icon: 'folder', click: () => newFolder() },
        { label: 'Import from another browser…', icon: 'download', click: () => openSettings('import') },
        ...(data.bookmarks.length ? [{ type: 'separator' }, ...bmIcons(bookmarkMenuItems(data.bookmarks).slice(0, 40))] : []),
      ],
    },
    { label: 'Passwords', icon: 'key', click: () => openPasswords() },
    { label: 'Extensions', icon: 'puzzle', click: () => openSettings('extensions') },
    {
      label: 'Workspaces', icon: 'layers', hint: (wsById(data.activeWorkspace) || {}).name || '', submenu: [
        ...data.workspaces.map((w, i) => ({ label: `${w.icon}  ${w.name}`, type: 'radio', checked: w.id === data.activeWorkspace, accelerator: i < 9 ? `Ctrl+Shift+${i + 1}` : '', click: () => switchWorkspace(w.id) })),
        { type: 'separator' },
        { label: 'New workspace…', icon: 'plus', click: () => addWorkspace() },
      ],
    },
    { type: 'separator' },
    { type: 'zoom', level: Math.round(((t && t.zoom) || 1) * 100) },
    { type: 'strip', items: [
      { label: 'Find in page', icon: 'search', accelerator: 'CmdOrCtrl+F', click: () => runCommand('find') },
      { label: 'Print', icon: 'print', accelerator: 'CmdOrCtrl+P', click: () => runCommand('print') },
      { label: 'Screenshot', icon: 'camera', accelerator: 'CmdOrCtrl+Shift+X', click: () => runCommand('screenshot') },
      { label: 'Picture in picture', icon: 'pip', accelerator: 'Alt+P', click: () => runCommand('pip') },
      { label: 'Developer tools', icon: 'code', accelerator: 'F12', click: () => runCommand('devtools') },
    ] },
    { type: 'separator' },
    { label: 'Vertical tabs', icon: 'sidebar', type: 'checkbox', checked: s.verticalTabs, accelerator: 'CmdOrCtrl+Shift+S', click: () => runCommand('verticalTabs') },
    ...(boostHostOf(t) ? [{ label: 'Boost this site…', icon: 'wand', accelerator: 'Alt+B', click: () => runCommand('boost') }] : []),
    { label: 'Split view', icon: 'split', type: 'checkbox', checked: !!split, accelerator: 'CmdOrCtrl+\\', click: () => runCommand('split') },
    { label: 'Focus mode', icon: 'focus', type: 'checkbox', checked: focusMode, accelerator: 'CmdOrCtrl+Shift+F', click: () => runCommand('focusMode') },
    { label: 'Apps sidebar', icon: 'apps', type: 'checkbox', checked: s.appRail, accelerator: 'CmdOrCtrl+Shift+E', click: () => runCommand('appRail') },
    { label: 'Do not disturb', icon: 'moon', type: 'checkbox', checked: s.dnd, click: () => runCommand('dnd') },
    { type: 'separator' },
    {
      label: 'Privacy', icon: 'shield', submenu: [
        chk('adblock', 'Block ads & trackers'), chk('httpsOnly', 'HTTPS-Only mode'), chk('block3pCookies', 'Block third-party cookies'),
        chk('stripParams', 'Strip tracking from links'), chk('gpc', 'Send Global Privacy Control'),
        chk('fingerprint', 'Randomize fingerprints'),
        { type: 'separator' },
        { label: 'Clear browsing data…', icon: 'trash', click: () => clearBrowsingData() },
      ],
    },
    { label: 'Search engine', icon: 'globe', hint: (ENGINES[s.searchEngine] || {}).name || '', submenu: Object.entries(ENGINES).map(([k, e]) => ({ label: e.name, type: 'radio', checked: s.searchEngine === k, click: () => setSetting('searchEngine', k) })) },
    {
      label: 'Tabs', icon: 'tab', submenu: [
        { label: 'See all tabs', icon: 'grid', accelerator: 'Ctrl+Shift+A', click: () => runCommand('overview') },
        { label: 'Group tabs by website', icon: 'layers', click: () => runCommand('groupSites') },
        { label: 'Restore tabs on startup', type: 'checkbox', checked: s.restoreSession, click: () => setSetting('restoreSession', !s.restoreSession) },
        { label: 'Sleep background tabs after', icon: 'moon', submenu: SLEEP_CHOICES.map((m) => ({ label: m ? `${m} minutes` : 'Never', type: 'radio', checked: s.tabSleepMinutes === m, click: () => setSetting('tabSleepMinutes', m) })) },
        { label: 'Sleep all background tabs now', icon: 'moon', click: () => runCommand('sleepOthers') },
      ],
    },
    { type: 'separator' },
    { label: 'Command palette', icon: 'command', accelerator: 'CmdOrCtrl+K', click: () => runCommand('palette') },
    { label: 'Send feedback', icon: 'chat', hint: 'Early beta', click: () => openFeedback() },
    { label: 'Support Vanta', icon: 'heart', click: () => openSupport() },
    { label: 'Settings', icon: 'gear', accelerator: 'CmdOrCtrl+,', click: () => openSettings() },
    { label: 'Quit Vanta', icon: 'power', danger: true, click: () => app.quit() },
  ]);
  return { items };
}
function mainMenu(rect) {
  const r = rect && Number.isFinite(rect.x) ? rect : (() => { const [w] = win.getContentSize(); return { x: w - 44, y: 44, width: 32, height: 32 }; })();
  openOverlay('menu', { anchor: r, data: mainMenuData() });
}
// ── sound manager (the speaker button) ──
// Every tab that makes sound (or did, or that you changed), with its own volume and mute, plus one for all.
// The master settings last until Vanta closes, so a forgotten "mute all" never makes tomorrow's video silent.
const mixer = { master: 1, muteAll: false };
const mixerInfo = new Map(); // tab id -> { n, playing, title, artist }
const MIXER_KEEP = 15 * 60000;
const volumeOf = (t) => (t.volume == null ? 1 : t.volume) * mixer.master;
function applySound(t) {
  if (!t.view || t.view.webContents.isDestroyed()) return;
  const wc = t.view.webContents;
  wc.setAudioMuted(!!t.muted || mixer.muteAll);
  mixerPage.setVolume(wc, volumeOf(t)).catch(() => {});
}
function muteTab(t, on) { t.muted = !!on; if (!t.soundAt) t.soundAt = Date.now(); applySound(t); pushStateSoon(); refreshMixer(); }
const mixerTabs = () => tabs.filter((t) => t.view && (t.audible || t.muted || (t.volume != null && t.volume !== 1) || (t.soundAt && Date.now() - t.soundAt < MIXER_KEEP)));
function mixerData() {
  const s = settings();
  for (const id of mixerInfo.keys()) if (!getTab(id)) mixerInfo.delete(id);
  return {
    master: mixer.master, muteAll: mixer.muteAll,
    own: { on: !!s.sounds, volume: s.soundVolume || 'normal' },
    tabs: mixerTabs().map((t) => {
      const hidden = privateLocked && t.private; // a locked private tab stays a secret here too
      const i = mixerInfo.get(t.id) || {};
      return {
        id: t.id, title: hidden ? 'Private tab (locked)' : t.title || displayUrl(t.url) || 'New Tab',
        sub: hidden ? '' : [i.title, i.artist].filter(Boolean).join(' · ') || (getHostname(t.url) || '').replace(/^www\./, ''),
        favicon: t.private ? null : t.favicon, private: t.private, active: t.id === activeId,
        audible: !!t.audible && !t.muted && !mixer.muteAll, playing: !!i.playing || !!t.audible, canPlay: !hidden && (i.n || 0) > 0,
        muted: !!t.muted, volume: t.volume == null ? 1 : t.volume,
        fixed: !!t.audible && i.n === 0, // makes sound in a way that only muting can reach
      };
    }),
  };
}
let mixerTimer = 0;
let mixerBusy = false;
async function refreshMixer() {
  if (overlayMode !== 'mixer') return;
  overlay.webContents.send('ov:update', mixerData());
  if (mixerBusy) return;
  mixerBusy = true;
  try {
    await Promise.all(mixerTabs().map(async (t) => { const i = await mixerPage.media(t.view && t.view.webContents); mixerInfo.set(t.id, i); }));
  } catch { /* a tab closed meanwhile */ } finally { mixerBusy = false; }
  if (overlayMode !== 'mixer') return;
  overlay.webContents.send('ov:update', mixerData());
  clearTimeout(mixerTimer);
  mixerTimer = setTimeout(refreshMixer, 1500);
}
function openMixer(rect) {
  const r = rect && Number.isFinite(rect.x) && rect.width > 0 ? rect : (() => { const [w] = win.getContentSize(); return { x: w - 120, y: 44, width: 32, height: 32 }; })();
  openOverlay('mixer', { anchor: r, data: mixerData() }).then(refreshMixer);
}
const unit = (v) => Math.max(0, Math.min(1, Number(v) || 0));
function mixerAction(action, id, value) {
  const t = id == null ? null : getTab(Number(id));
  switch (action) {
    case 'volume': if (t) { t.volume = unit(value); if (t.muted && t.volume > 0) t.muted = false; applySound(t); } break;
    case 'mute': if (t) muteTab(t, !t.muted); break;
    case 'solo': if (t) { // only this one: again to bring the others back
      const others = mixerTabs().filter((x) => x !== t);
      const on = t.muted || others.some((x) => !x.muted);
      if (t.muted) muteTab(t, false);
      others.forEach((x) => muteTab(x, on));
    } break;
    case 'play': if (t && t.view && !(privateLocked && t.private)) { mixerPage.media(t.view.webContents, true).then((i) => { mixerInfo.set(t.id, i); refreshMixer(); }).catch(() => {}); } return;
    case 'go': if (t) { closeOverlay(false); if (t.ws && t.ws !== data.activeWorkspace && !t.app) switchWorkspace(t.ws); activate(t.id); } return;
    case 'master': mixer.master = unit(value); if (mixer.muteAll && mixer.master > 0) mixer.muteAll = false; tabs.forEach(applySound); break;
    case 'muteAll': mixer.muteAll = !mixer.muteAll; tabs.forEach(applySound); break;
    case 'reset': mixer.master = 1; mixer.muteAll = false; tabs.forEach((x) => { x.volume = 1; x.muted = false; applySound(x); }); break;
    case 'own': setSetting('sounds', !settings().sounds); break;
    case 'ownVolume': if (['quiet', 'normal', 'loud'].includes(value)) setSetting('soundVolume', value); break;
    default: return;
  }
  pushStateSoon(); refreshMixer();
}

// ── downloads panel (the ↓ button) ──
function downloadsPanelData() {
  return {
    items: downloads.slice(0, 30).map((d) => ({
      id: d.id, name: d.name, received: d.received || 0, total: d.total || 0, state: d.state,
      paused: !!d.paused, speed: Math.round(d.speed || 0), scan: d.scan || '', doneAt: d.doneAt || 0,
      gone: d.state === 'completed' && d.scan !== 'scanning' && !!d.path && !fs.existsSync(d.path),
    })),
    canClear: downloads.some((d) => d.state !== 'progressing'),
  };
}
let dlPanelSentAt = 0;
let dlPanelTimer = 0;
function refreshDownloadsPanel() {
  if (overlayMode !== 'downloads' || dlPanelTimer) return;
  const wait = Math.max(0, 250 - (Date.now() - dlPanelSentAt)); // at most 4 updates a second
  dlPanelTimer = setTimeout(() => {
    dlPanelTimer = 0; dlPanelSentAt = Date.now();
    if (overlayMode === 'downloads') overlay.webContents.send('ov:update', downloadsPanelData());
  }, wait);
}
function downloadsPanel(rect) {
  // A hidden toolbar button (no downloads yet) reports a 0×0 box at the corner: open under the toolbar instead.
  const r = rect && Number.isFinite(rect.x) && rect.width > 0 ? rect : (() => { const [w] = win.getContentSize(); return { x: w - 120, y: 44, width: 32, height: 32 }; })();
  openOverlay('downloads', { anchor: r, data: downloadsPanelData() });
}
function downloadsAction(action, id) {
  if (action === 'folder') { shell.openPath(downloadDir()); closeOverlay(false); return; }
  if (action === 'clear') {
    for (let i = downloads.length - 1; i >= 0; i--) if (downloads[i].state !== 'progressing') downloads.splice(i, 1);
    pushStateSoon();
    if (!downloads.length) closeOverlay(true);
    return;
  }
  const d = downloads.find((x) => x.id === id);
  if (!d) return;
  const item = dlItems.get(d.id);
  if (action === 'cancel' && item) item.cancel();
  else if (action === 'pause' && item && !item.isPaused()) item.pause();
  else if (action === 'resume' && item && item.canResume()) item.resume();
  else if (action === 'remove' && d.state !== 'progressing') {
    downloads.splice(downloads.indexOf(d), 1);
    pushStateSoon();
    if (!downloads.length) closeOverlay(true);
  } else if (d.state === 'completed' && d.scan !== 'threat' && d.scan !== 'scanning' && fs.existsSync(d.path)) {
    if (action === 'show') { shell.showItemInFolder(d.path); closeOverlay(false); }
    else if (action === 'open') { shell.openPath(d.path); closeOverlay(false); }
  }
}

// ───────────────────────────── password manager ─────────────────────────────
let vault = null;
const getVault = () => { if (!vault) { vault = new Vault(path.join(app.getPath('userData'), 'passwords.vault')); vault.load(); } else if (!vault.loaded) vault.load(); return vault; };
let pwFillState = null; // { tabId, frame, origin, items, newPassword }
let pwSaveState = null; // { tabId, origin, username, password, existingId }
let pwVerifiedUntil = 0;
let pwLastSubmit = { at: 0, key: '' };
let pwMaybe = null; // a click that may have been a sign-in: { tabId, origin, sub, at }
const pwPopups = new Map(); // sign-in windows a page opened: webContents id -> the tab it belongs to
const pwUsernames = new Map(); // tabId -> account name from step one of a username-first sign-in

// Windows Hello (PIN / face / fingerprint) before passwords are shown, copied or exported. Valid for 1 minute.
const HELLO_PS = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
[void][Windows.Security.Credentials.UI.UserConsentVerifier, Windows.Security.Credentials.UI, ContentType = WindowsRuntime]
$op = [Windows.Security.Credentials.UI.UserConsentVerifier]::RequestVerificationAsync($env:VANTA_REASON)
$t = $asTask.MakeGenericMethod([Windows.Security.Credentials.UI.UserConsentVerificationResult]).Invoke($null, @($op))
$t.Wait(); [Console]::Out.Write($t.Result)`;
function windowsHello(reason) {
  if (!app.isPackaged && process.env.VANTA_TEST_HELLO) return Promise.resolve(process.env.VANTA_TEST_HELLO); // automated tests only
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', HELLO_PS],
      { env: { ...process.env, VANTA_REASON: reason }, windowsHide: true, timeout: 120000 },
      // Nobody answered in time: that's a no, not "Windows Hello isn't set up".
      (err, stdout) => resolve(err ? (err.killed ? 'Canceled' : 'Error') : String(stdout).trim()));
  });
}
async function verifyUser(reason) {
  if (Date.now() < pwVerifiedUntil) return true;
  if (process.platform !== 'win32') return true;
  const r = await windowsHello(reason);
  if (r === 'Verified') { pwVerifiedUntil = Date.now() + 60000; return true; }
  if (['DeviceNotPresent', 'NotConfiguredForUser', 'DisabledByPolicy', 'Error'].includes(r)) {
    // No Windows Hello on this PC: fall back to an explicit confirmation.
    const c = await dialog.showMessageBox(win, {
      type: 'warning', buttons: ['Continue', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true,
      message: reason, detail: 'Windows Hello (PIN, face or fingerprint) isn’t set up, so Vanta can’t double-check that it’s you. Set it up in Windows Settings › Accounts › Sign-in options for better protection.',
    });
    if (c.response === 0) { pwVerifiedUntil = Date.now() + 60000; return true; }
  }
  return false;
}

let clipTimer = null;
function copySecret(text) {
  clipboard.writeText(text);
  clearTimeout(clipTimer);
  // readText returns a promise in this Electron, so it must be awaited before comparing.
  clipTimer = setTimeout(async () => { try { if (await clipboard.readText() === text) clipboard.clear(); } catch { /* ignore */ } }, 30000);
}

const frameOrigin = (frame) => { try { return originOf(frame.url); } catch { return null; } };

// Page → main: a login field got focus. Show the account picker just under it.
function onPwFocus(e, info) {
  const tab = tabByWc.get(e.sender.id);
  const frame = e.senderFrame;
  if (!tab || !frame || frame !== e.sender.mainFrame || !settings().autofillPasswords || !win) return;
  const origin = frameOrigin(frame);
  if (!origin) return;
  const pv = getVault();
  if (pv.error) return;
  let matches = pv.matchesFor(origin);
  // On step two of a username-first sign-in, put the account picked or typed on step one first.
  const step1 = pwUsernames.get(tab.id);
  if (step1 && step1.site === siteOf(origin) && Date.now() - step1.at < 10 * 60000) {
    matches = [...matches.filter(({ e: m }) => m.id === step1.id || m.username === step1.value), ...matches.filter(({ e: m }) => !(m.id === step1.id || m.username === step1.value))];
  }
  matches = matches.slice(0, 6);
  const newPassword = !!(info && info.newPassword);
  if (!matches.length && !newPassword) { if (overlayMode === 'pwfill') closeOverlay(false); return; }
  const items = matches.map(({ e: m, exact }) => ({ id: m.id, username: m.username, site: exact ? '' : new URL(m.origin).hostname }));
  if (newPassword && info.kind === 'password') items.push({ generate: true });
  pwFillState = { tabId: tab.id, frame, origin, items };
  const vb = tab.view.getBounds();
  const z = e.sender.getZoomFactor() || 1;
  const num = (v) => (Number.isFinite(v) ? v : 0);
  const fx = vb.x + num(info.x) * z, fy = vb.y + (num(info.y) + num(info.h)) * z;
  const [ww, wh] = win.getContentSize();
  const width = Math.min(360, Math.max(300, num(info.w) * z));
  const height = Math.min(items.length, 7) * 48 + 46;
  const x = Math.round(Math.max(4, Math.min(fx, ww - width - 4)));
  let y = Math.round(fy + 4);
  if (y + height > wh - 4) y = Math.round(Math.max(vb.y, vb.y + num(info.y) * z - height - 4));
  openOverlay('pwfill', { items, host: new URL(origin).hostname }, { x, y, width, height });
}
function pwPick(i) {
  const st = pwFillState;
  if (!st) return;
  const item = st.items[i];
  const tab = getTab(st.tabId);
  closeOverlay(false);
  if (!item || !tab || !tab.view) return;
  // The page must still be the same site it was when the picker opened.
  if (st.frame.isDestroyed() || frameOrigin(st.frame) !== st.origin) return;
  if (item.generate) {
    st.frame.send('pw:fill', { password: generatePassword(), onlyPassword: true, generated: true });
  } else {
    const entry = getVault().get(item.id);
    if (!entry) return;
    st.frame.send('pw:fill', { username: entry.username, password: entry.password });
    try { getVault().markUsed(entry.id); } catch (e) { debug('vault', e.message); }
    pwUsernames.set(tab.id, { id: entry.id, value: entry.username, site: siteOf(st.origin), at: Date.now() });
  }
  tab.view.webContents.focus();
}
// Page → main: a login form was submitted. Offer to save or update.
// "You typed your PayPal password on another site": a password saved for one site, typed on a site it
// isn't saved for, is the classic sign of a fake sign-in page. Checked on this PC only.
let pwReuseState = null; // { tabId, site, targets: [origin] }
function reusedPasswordWarning(tab, origin, password, sub) {
  if (!settings().pwReuseWarn) return false;
  const pv = getVault();
  if (pv.error || !pv.available()) return false;
  const site = siteOf(origin);
  if (!site || isLocalHost(new URL(origin).hostname) || (data.pwReuseOk || []).includes(site)) return false;
  const same = pv.entries.filter((x) => x.password === password);
  if (!same.length) return false;
  if (same.some((x) => siteOf(x.origin) === site) || pv.matchesFor(origin).some(({ e: m }) => m.password === password)) return false;
  const targets = [...new Set(same.map((x) => x.origin))];
  pwReuseState = { tabId: tab.id, site, targets, origin, sub };
  const hosts = targets.map((o) => new URL(o).hostname);
  const [ww] = win.getContentSize();
  const width = 380, height = 262;
  openOverlay('pwreuse', { host: new URL(origin).hostname, sites: hosts.slice(0, 3), more: Math.max(0, hosts.length - 3), lookalike: !!lookalikeFor(origin) },
    { x: ww - width - 12, y: (contentRect && contentRect.y) || 90, width, height });
  return true;
}
function pwReuseAction(action) {
  const st = pwReuseState;
  pwReuseState = null;
  closeOverlay(false);
  if (!st) return;
  if (action === 'fine') {
    if (!data.pwReuseOk.includes(st.site)) data.pwReuseOk.push(st.site);
    saveSoon();
    ui.send('ui:toast', `OK. Vanta won’t warn about this on ${st.site} again.`);
    const tab = getTab(st.tabId);
    if (tab) offerSave(tab, st.origin, st.sub);
  } else if (action === 'change' && st.targets[0]) {
    createTab(st.targets[0], { afterActive: true });
  }
}
function onPwSubmitted(e, sub) {
  const tab = tabByWc.get(e.sender.id) || getTab(pwPopups.get(e.sender.id));
  const frame = e.senderFrame;
  if (!tab || !frame || frame !== e.sender.mainFrame) return;
  const origin = frameOrigin(frame);
  if (!origin) return;
  if (!sub || typeof sub.password !== 'string' || !sub.password || sub.password.length > 500) return;
  sub = { username: typeof sub.username === 'string' ? sub.username : '', password: sub.password, generated: !!sub.generated, maybe: !!sub.maybe };
  if (sub.maybe) { pwMaybe = { tabId: tab.id, origin, sub, at: Date.now() }; return; }
  pwSignedIn(tab, origin, sub);
}
// The page went somewhere else right after such a click: it was a sign-in.
function pwNavigated(tab) {
  const m = pwMaybe;
  if (!m || m.tabId !== tab.id) return;
  pwMaybe = null;
  if (Date.now() - m.at < 10000) pwSignedIn(tab, m.origin, m.sub);
}
function pwSignedIn(tab, origin, sub) {
  pwMaybe = null;
  // The same sign-in told twice (a double click, Enter and a click) asks once.
  const key = `${tab.id}|${origin}|${sub.password}`;
  if (pwLastSubmit.key === key && Date.now() - pwLastSubmit.at < 3000) return;
  pwLastSubmit = { at: Date.now(), key };
  if (reusedPasswordWarning(tab, origin, sub.password, sub)) return; // private tabs too: that's where scams get opened
  offerSave(tab, origin, sub);
}
function offerSave(tab, origin, sub) {
  if (tab.private || !settings().offerSavePasswords) return;
  const pv = getVault();
  if (!origin || pv.error || pv.isNever(origin)) return;
  let username = typeof sub.username === 'string' ? sub.username.slice(0, 300) : '';
  // Username-first sign-in: the account name was typed on the previous screen.
  const step1 = pwUsernames.get(tab.id);
  if (!username && step1 && step1.site === siteOf(origin) && Date.now() - step1.at < 10 * 60000) username = step1.value;
  // Already saved for this site (also as an imported login.example.com / http:// entry)? Nothing to ask.
  if (pv.matchesFor(origin).some(({ e: m }) => m.password === sub.password && (!username || m.username === username))) return;
  const same = pv.entries.find((x) => x.origin === origin && x.username === username);
  pwSaveState = { tabId: tab.id, origin, username, password: sub.password, existingId: same ? same.id : null, generated: !!sub.generated, at: Date.now() };
  // Something you're busy with stays open, and this comes right after it.
  if (!overlayMode || ['pwfill', 'pwsave', 'suggest'].includes(overlayMode)) { if (tab.id === activeId || (split && split.includes(tab.id))) showPwSave(); }
}
function showPwSave() {
  const st = pwSaveState;
  const [ww] = win.getContentSize();
  const width = 360, height = 214;
  openOverlay('pwsave', { host: new URL(st.origin).hostname, username: st.username, length: st.password.length, update: !!st.existingId, generated: st.generated },
    { x: ww - width - 12, y: (contentRect && contentRect.y) || 90, width, height });
}
function pwSaveAction(action, username) {
  const st = pwSaveState;
  pwSaveState = null;
  closeOverlay(false);
  if (!st) return;
  const pv = getVault();
  try {
    if (action === 'save') {
      const user = typeof username === 'string' ? username.slice(0, 300) : st.username;
      const existing = st.existingId && user === st.username ? st.existingId : null;
      pv.upsert({ id: existing, origin: st.origin, username: user, password: st.password });
      ui.send('ui:toast', 'Password saved');
      setTimeout(breachAutoCheck, 2500);
    } else if (action === 'never') {
      pv.addNever(st.origin);
      ui.send('ui:toast', `Vanta won’t offer to save passwords on ${new URL(st.origin).hostname}`);
    }
  } catch (err) { ui.send('ui:toast', `Couldn’t save password: ${err.message}`); }
}

function openPasswords() {
  const existing = tabs.find((t) => t.url.startsWith('vanta://passwords'));
  if (existing) activate(existing.id); else createTab('vanta://passwords/');
}

const saveProblem = (e) => (['EBUSY', 'EPERM', 'EACCES'].includes(e.code) ? 'it’s open in another program, or that folder is protected.' : e.message);
async function importPasswordsCsv() {
  const r = await dialog.showOpenDialog(win, {
    title: 'Import passwords (.csv exported from Chrome, Edge, Brave, Firefox…)', properties: ['openFile'],
    filters: [{ name: 'Passwords export', extensions: ['csv'] }],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  const file = r.filePaths[0];
  let text;
  try {
    if (fs.statSync(file).size > 20 * 1024 * 1024) return { ok: false, message: 'That file is too big to be a passwords export.' };
    text = fs.readFileSync(file, 'utf8');
  } catch (e) { return { ok: false, message: `Couldn’t read the file: ${e.message}` }; }
  const parsed = parsePasswordCsv(text);
  text = null;
  if (parsed.error) return { ok: false, message: parsed.error };
  let res;
  try { res = getVault().importEntries(parsed.entries); } catch (e) { return { ok: false, message: e.message }; }
  const bits = [`Imported ${res.added} password${res.added === 1 ? '' : 's'}`];
  if (res.same) bits.push(`${res.same} already saved`);
  if (res.conflicts) bits.push(`${res.conflicts} kept as they were (Vanta already had a different password)`);
  if (parsed.skipped) bits.push(`${parsed.skipped} skipped (apps or empty entries)`);
  const message = bits.join(' · ');
  // The export is plain text: anyone who opens it can read every password. Offer to delete it.
  const del = await dialog.showMessageBox(win, {
    type: 'warning', buttons: ['Delete the file', 'Keep it'], defaultId: 0, cancelId: 1, noLink: true,
    message: `${message}.`,
    detail: `“${path.basename(file)}” still contains all of these passwords in plain text. Anyone or any program that opens it can read them.\n\nDelete it now? Your passwords are safe in Vanta.`,
  });
  let deleted = false;
  if (del.response === 0) { try { fs.unlinkSync(file); deleted = true; } catch (e) { dialog.showMessageBox(win, { type: 'error', message: 'Couldn’t delete the file', detail: e.message }); } }
  return { ok: true, ...res, skipped: parsed.skipped, deleted, message: deleted ? `${message} · export file deleted` : message };
}

async function exportPasswordsCsv() {
  if (getVault().error) return { ok: false, error: getVault().error };
  const c = await dialog.showMessageBox(win, {
    type: 'warning', buttons: ['Export…', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true,
    message: 'Export your passwords?',
    detail: 'The file will contain every saved password in plain text. Keep it somewhere safe and delete it once you’ve imported it elsewhere.',
  });
  if (c.response !== 0) return false;
  if (!(await verifyUser('Vanta wants to export your saved passwords'))) return false;
  const r = await dialog.showSaveDialog(win, { title: 'Export passwords', defaultPath: path.join(app.getPath('documents'), 'Vanta Passwords.csv'), filters: [{ name: 'CSV', extensions: ['csv'] }] });
  if (r.canceled || !r.filePath) return false;
  try { fs.writeFileSync(r.filePath, getVault().toCsv()); } catch (e) { return { ok: false, error: `Couldn’t save the file: ${saveProblem(e)}` }; }
  shell.showItemInFolder(r.filePath);
  return true;
}

// ── Breached-password check (Have I Been Pwned "range" API, k-anonymity) ──
// For each unique password, only the first 5 characters of its SHA-1 hash are sent. The service answers
// with every hash that starts with them (hundreds, plus random padding), and the match happens here.
const HIBP_RANGE = process.env.VANTA_HIBP_URL || 'https://api.pwnedpasswords.com/range/';
let breachRun = null;
function checkBreaches({ only } = {}) {
  if (breachRun) return breachRun;
  breachRun = (async () => {
    const pv = getVault();
    if (pv.error || !pv.available()) return { ok: false, error: 'Your saved passwords can’t be opened right now.' };
    let targets = pv.breachTargets();
    if (only) targets = targets.filter((t) => only.includes(t.hash));
    if (!targets.length) return { ok: true, checked: 0, breached: 0 };
    const byPrefix = new Map();
    for (const t of targets) { const p = t.hash.slice(0, 5); if (!byPrefix.has(p)) byPrefix.set(p, []); byPrefix.get(p).push(t); }
    const results = new Map();
    const queue = [...byPrefix.keys()];
    let failed = '';
    const fetcher = (tabSes && tabSes.fetch) ? (u, o) => tabSes.fetch(u, o) : (u, o) => net.fetch(u, o); // through the VPN when it's on
    const worker = async () => {
      while (queue.length && !failed) {
        const prefix = queue.shift();
        try {
          const res = await fetcher(HIBP_RANGE + prefix, { headers: { 'Add-Padding': 'true' }, cache: 'no-store', credentials: 'omit' });
          if (!res.ok) throw new Error(`the service answered ${res.status}`);
          const counts = new Map();
          for (const line of (await res.text()).split(/\r?\n/)) {
            const [suffix, n] = line.trim().split(':');
            if (suffix && suffix.length === 35) counts.set(suffix.toUpperCase(), Number(n) || 0);
          }
          for (const t of byPrefix.get(prefix)) results.set(t.hash, counts.get(t.hash.slice(5)) || 0); // padding rows have a count of 0
        } catch (e) { failed = e.message || 'no connection'; }
      }
    };
    await Promise.all(Array.from({ length: Math.min(6, queue.length) }, worker));
    if (results.size) pv.setBreachResults(results, failed ? (pv.breachCheckedAt || 0) : Date.now());
    const breached = [...results.values()].filter((n) => n > 0).length;
    return failed ? { ok: false, error: `Couldn’t finish the check (${failed}).`, checked: results.size, breached } : { ok: true, checked: results.size, breached };
  })().finally(() => { breachRun = null; });
  return breachRun;
}
// Automatic checks (Settings › Passwords › "Warn about breached passwords"): new passwords right after
// they're saved, and everything about once a week.
function breachAutoCheck() {
  if (!settings().breachAlerts) return;
  const pv = getVault();
  if (pv.error || !pv.available() || !pv.entries.length) return;
  const due = Date.now() - (pv.breachCheckedAt || 0) > 7 * 86400000 || pv.breachUnchecked() > 0;
  if (!due) return;
  const before = new Set(pv.summary().filter((e) => e.breached).map((e) => e.id));
  checkBreaches().then((r) => {
    const fresh = pv.summary().filter((e) => e.breached && !before.has(e.id));
    if (r.ok && fresh.length && ui && !ui.isDestroyed()) {
      ui.send('ui:toast', fresh.length === 1
        ? `Your password for ${fresh[0].host} has appeared in a data breach. Change it soon (Passwords page).`
        : `${fresh.length} of your saved passwords have appeared in data breaches. See the Passwords page.`);
    }
    broadcastPasswords();
  }).catch(() => {});
}
function broadcastPasswords() {
  for (const wc of webContents.getAllWebContents()) {
    if (!wc.isDestroyed() && wc.getURL().startsWith('vanta://passwords')) wc.send('settings:changed');
  }
}

async function passwordsAction(name, arg) {
  const pv = getVault();
  switch (name) {
    case 'list': return { entries: pv.summary(), never: [...pv.never], error: pv.error, available: pv.available(), autofill: settings().autofillPasswords, offerSave: settings().offerSavePasswords, reuseWarn: settings().pwReuseWarn,
      breach: { checkedAt: pv.breachCheckedAt || 0, unchecked: pv.breachUnchecked(), auto: settings().breachAlerts, running: !!breachRun } };
    case 'checkBreaches': return checkBreaches();
    case 'reveal': {
      const entry = pv.get(String(arg));
      if (!entry || !(await verifyUser('Vanta wants to show a saved password'))) return null;
      return entry.password;
    }
    case 'copyPassword': {
      const entry = pv.get(String(arg));
      if (!entry || !(await verifyUser('Vanta wants to copy a saved password'))) return false;
      copySecret(entry.password);
      return true;
    }
    case 'copyUsername': { const entry = pv.get(String(arg)); if (entry) clipboard.writeText(entry.username); return !!entry; }
    case 'save': {
      const o = arg || {};
      try {
        const cur = o.id ? pv.get(String(o.id)) : null;
        // Editing keeps the old password when the field is left untouched (the page never receives it).
        const password = o.password ? String(o.password) : (cur ? cur.password : '');
        pv.upsert({ id: cur ? cur.id : undefined, origin: String(o.origin || ''), username: String(o.username || ''), password, note: o.note == null ? undefined : String(o.note) });
        setTimeout(breachAutoCheck, 1500);
        return { ok: true };
      } catch (e) { return { ok: false, message: e.message }; }
    }
    case 'remove': pv.remove(String(arg)); return true;
    case 'removeAll': {
      const c = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Delete all', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true, message: `Delete all ${pv.entries.length} saved passwords?`, detail: 'This can’t be undone. Export them first if you might need them.' });
      if (c.response !== 0 || !(await verifyUser('Vanta wants to delete all saved passwords'))) return false;
      pv.removeAll();
      return true;
    }
    case 'removeNever': pv.removeNever(String(arg)); return true;
    case 'import': { const r = await importPasswordsCsv(); setTimeout(breachAutoCheck, 1500); return r; }
    case 'export': return exportPasswordsCsv();
    case 'generate': return generatePassword(Math.min(64, Math.max(12, Number(arg) || 20)));
    case 'setting': {
      const o = arg || {};
      if (['autofillPasswords', 'offerSavePasswords', 'breachAlerts', 'pwReuseWarn'].includes(o.key)) return setSetting(o.key, !!o.value);
      return false;
    }
    default: return null;
  }
}

// ───────────────────────────── settings page backend ─────────────────────────────
// ───────────────────────────── extensions ─────────────────────────────
// Chrome Web Store extensions, loaded into the normal-tab session only (never private tabs).
const WEBSTORE = 'https://chromewebstore.google.com';
const EXT_DIR = () => path.join(app.getPath('userData'), 'Extensions');
const EXT_OFF_DIR = () => path.join(app.getPath('userData'), 'Extensions-disabled');
const EXT_ID_RE = /^[a-p]{32}$/;
let extensions = null;
const sesExt = () => (tabSes.extensions || tabSes);

const EXT_PERMS = {
  tabs: 'Read your browsing history', history: 'Read and change your browsing history', topSites: 'Read your most-visited sites',
  cookies: 'Read and change cookies on the sites it can access', webRequest: 'See your network traffic on the sites it can access',
  declarativeNetRequest: 'Block or change content on pages', declarativeNetRequestWithHostAccess: 'Block or change content on pages',
  downloads: 'Manage your downloads', clipboardRead: 'Read text and images you copy', clipboardWrite: 'Change what you copy',
  nativeMessaging: 'Talk to programs installed on this PC', bookmarks: 'Read and change your bookmarks', management: 'Manage your other extensions',
  proxy: 'Control which proxy your traffic goes through', privacy: 'Change privacy-related settings', debugger: 'Control pages with the debugger',
  geolocation: 'Know your location', notifications: 'Show notifications', webNavigation: 'Read your browsing history', scripting: 'Run code on the sites it can access',
};
function describeExtPermissions(manifest) {
  const out = new Set();
  const hosts = [...(manifest.host_permissions || []), ...(manifest.permissions || []).filter((p) => /[:/*<]/.test(p)),
    ...(manifest.content_scripts || []).flatMap((c) => c.matches || [])];
  if (hosts.some((h) => h === '<all_urls>' || /^(\*|https?):\/\/\*\//.test(h))) out.add('Read and change everything on every website you visit');
  else {
    const sites = [...new Set(hosts.map((h) => String(h).replace(/^\*:\/\//, 'https://').replace(/^(https?:\/\/)\*\./, '$1').split('/')[2]).filter(Boolean))];
    if (sites.length) out.add(`Read and change your data on ${sites.slice(0, 4).join(', ')}${sites.length > 4 ? ` and ${sites.length - 4} more sites` : ''}`);
  }
  for (const p of manifest.permissions || []) if (EXT_PERMS[p]) out.add(EXT_PERMS[p]);
  return [...out];
}

async function confirmExtensionInstall(details) {
  // The library only checks that the page address *starts with* the store's; require the exact store.
  let origin = '';
  try { origin = details.frame && details.frame.origin; } catch { /* frame gone */ }
  if (origin !== WEBSTORE || !EXT_ID_RE.test(details.id || '')) return { action: 'deny' };
  const m = details.manifest || {};
  const name = String(details.localizedName || m.name || details.id).slice(0, 80);
  const perms = describeExtPermissions(m);
  let icon;
  try { if (details.icon && !details.icon.isEmpty()) icon = details.icon.resize({ width: 48, height: 48 }); } catch { /* no icon */ }
  const r = await dialog.showMessageBox(win, {
    type: 'question', icon, buttons: ['Add extension', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true,
    title: 'Add extension', message: `Add “${name}” to Vanta?`,
    detail: `${perms.length ? `It will be able to:\n• ${perms.join('\n• ')}` : 'It doesn’t ask for any special access.'}\n\nOnly add extensions you trust. You can remove it any time in Settings › Extensions.`,
  });
  return { action: r.response === 0 ? 'allow' : 'deny' };
}

// Wrap the store library's IPC handlers so only the real chromewebstore.google.com (exact origin)
// can use them, and an uninstall from the store page needs the user's OK.
function withExactStoreOrigin(fn) {
  const real = ipcMain.handle;
  ipcMain.handle = function handleGuarded(channel, handler) {
    return real.call(ipcMain, channel, async (e, ...args) => {
      let origin = '';
      try { origin = e.senderFrame ? e.senderFrame.origin : ''; } catch { /* ignore */ }
      if (origin !== WEBSTORE) return undefined;
      if (channel === 'chrome.management.uninstall') {
        const ext = sesExt().getExtension(String(args[0] || ''));
        if (!ext) return undefined;
        const r = await dialog.showMessageBox(win, { type: 'question', buttons: ['Remove', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true, message: `Remove “${ext.name}”?` });
        if (r.response !== 0) return 'user_cancelled';
        const res = await handler(e, ...args);
        refreshExtensionsUi();
        return res;
      }
      const res = await handler(e, ...args);
      if (channel === 'chromeWebstore.beginInstall') refreshExtensionsUi();
      return res;
    });
  };
  try { return fn(); } finally { ipcMain.handle = real; }
}

// ── Extension popups, drawn inside Vanta's window ──
// The library would open each popup as its own frameless Windows window (white flash, square corners,
// the Windows focus border, and a 25×25 → full-size jump). Instead the popup page runs in a view in
// this window, on a shadowed card the overlay draws, and appears only once its real size is known.
let extPopup = null;
const POPUP = { minW: 25, minH: 25, maxW: 800, maxH: 600 };
function extPopupFrame(p) {
  // anchorRect comes from the UI in CSS pixels; views are positioned in window pixels.
  const f = ui.getZoomFactor() || 1;
  const [ww, wh] = win.getContentSize();
  const a = p.anchor;
  const w = p.size.width;
  const h = Math.min(p.size.height, wh - 16);
  const right = (a.x + a.width) * f;
  const x = Math.max(8, Math.min(Math.round(right - w + 4), ww - w - 8));
  const y = Math.min(Math.round((a.y + a.height) * f + 8), Math.max(8, wh - h - 8));
  return { x, y, width: w, height: h };
}
function placeExtPopup(p) {
  if (!p.size || p.destroyed) return;
  const r = extPopupFrame(p);
  p.view.setBounds(r);
  const f = ui.getZoomFactor() || 1;
  const card = { x: r.x / f, y: r.y / f, width: r.width / f, height: r.height / f };
  if (overlayMode === 'extpopup') overlay.webContents.send('ov:update', { card });
  return card;
}
async function showExtPopup(p) {
  if (p.shown || p.destroyed) return;
  p.shown = true;
  const card = placeExtPopup(p);
  await openOverlay('extpopup', { card });
  if (p.destroyed) return;
  // Let the card's pop-in start, then put the page on it.
  setTimeout(() => {
    if (p.destroyed) return;
    win.contentView.addChildView(p.view);
    p.view.webContents.focus();
  }, 70);
}
function closeExtPopup() {
  const p = extPopup;
  if (!p || p.destroyed) return;
  p.destroyed = true;
  extPopup = null;
  clearTimeout(p.fallback);
  if (win) win.removeListener('resize', p.onResize);
  try { win.contentView.removeChildView(p.view); } catch { /* ignore */ }
  try { if (!p.view.webContents.isDestroyed()) p.view.webContents.close(); } catch { /* ignore */ }
  if (overlayMode === 'extpopup') closeOverlay(true);
}
function openExtPopup({ extensionId, url, anchorRect }) {
  closeExtPopup();
  const [ww] = win.getContentSize();
  const f = ui.getZoomFactor() || 1;
  const anchor = anchorRect && Number.isFinite(anchorRect.x) ? anchorRect : { x: ww / f - 120, y: 46, width: 32, height: 32 };
  const view = new WebContentsView({
    webPreferences: { session: tabSes, sandbox: true, contextIsolation: true, nodeIntegration: false, enablePreferredSizeMode: true },
  });
  view.setBackgroundColor('#ffffff');
  view.setBorderRadius(12);
  const p = {
    extensionId, view, anchor, size: null, shown: false, destroyed: false,
    isDestroyed() { return this.destroyed; },
    destroy() { if (extPopup === this) closeExtPopup(); },
  };
  extPopup = p;
  p.onResize = () => closeExtPopup();
  win.once('resize', p.onResize);
  const wc = view.webContents;
  wc.on('preferred-size-changed', (_e, size) => {
    p.size = {
      width: Math.round(Math.min(POPUP.maxW, Math.max(size.width || 0, POPUP.minW))),
      height: Math.round(Math.min(POPUP.maxH, Math.max(size.height || 0, POPUP.minH))),
    };
    if (p.shown) placeExtPopup(p);
    else if (p.loaded) showExtPopup(p);
  });
  wc.once('did-finish-load', () => {
    p.loaded = true;
    // Most popups report their size right after loading; give them a moment so it opens at its final size.
    p.fallback = setTimeout(() => { if (!p.size) p.size = { width: 360, height: 480 }; showExtPopup(p); }, 120);
    if (p.size) { clearTimeout(p.fallback); showExtPopup(p); }
  });
  wc.on('did-fail-load', (_e, code) => { if (code !== -3) closeExtPopup(); });
  wc.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape') { e.preventDefault(); closeExtPopup(); }
  });
  wc.on('close', () => closeExtPopup()); // the popup called window.close()
  wc.on('render-process-gone', () => closeExtPopup());
  wc.setWindowOpenHandler(({ url: u }) => { if (/^(https?|chrome-extension):/i.test(u || '')) { closeExtPopup(); createTab(u, { afterActive: true }); } return { action: 'deny' }; });
  wc.loadURL(url).catch(() => {});
  return p;
}

function setupExtensions() {
  ElectronChromeExtensions.handleCRXProtocol(session.defaultSession); // toolbar icons in Vanta's UI
  const okUrl = (u) => /^(https?|chrome-extension):/i.test(u || '');
  extensions = new ElectronChromeExtensions({
    session: tabSes,
    createTab: async (details) => {
      const t = createTab(okUrl(details.url) ? details.url : NEWTAB, { afterActive: true, background: details.active === false });
      if (!t.view) wakeTab(t);
      return [t.view.webContents, win];
    },
    selectTab: (wc) => { const t = tabByWc.get(wc.id); if (t && !t.peek) activate(t.id); },
    removeTab: (wc) => { const t = tabByWc.get(wc.id); if (t) closeTab(t.id); },
    createWindow: async (details) => {
      [].concat(details.url || NEWTAB).filter(okUrl).forEach((u) => createTab(u));
      return win;
    },
    removeWindow: () => { /* Vanta has one window; extensions may not close it */ },
  });
  // Route every popup (toolbar clicks and chrome.action.openPopup) to the in-window popup.
  const ba = extensions.api && extensions.api.browserAction;
  if (ba && typeof ba.activateClick === 'function' && typeof ba.getPopupUrl === 'function') {
    const original = ba.activateClick.bind(ba);
    ba.activateClick = (details) => {
      const { extensionId, tabId, anchorRect } = details;
      if (extPopup && !extPopup.destroyed) {
        const same = extPopup.extensionId === extensionId;
        closeExtPopup();
        if (same) return; // clicking the same extension again closes it
      }
      const store = ba.ctx && ba.ctx.store;
      const tab = store && (tabId >= 0 ? store.getTabById(tabId) : store.getActiveTabOfCurrentWindow());
      const url = tab && ba.getPopupUrl(extensionId, tab.id);
      if (!url) { ba.popup = undefined; return original(details); } // no popup: the library sends onClicked
      ba.popup = openExtPopup({ extensionId, url, anchorRect });
    };
  }
  extensions.on('browser-action-popup-created', (popup) => {
    // Popups are trusted extension UI, but links in them open as normal tabs.
    try {
      popup.browserWindow.webContents.setWindowOpenHandler(({ url }) => { if (okUrl(url)) createTab(url, { afterActive: true }); return { action: 'deny' }; });
    } catch { /* closed */ }
  });
  sesExt().on('extension-loaded', refreshExtensionsUi);
  sesExt().on('extension-unloaded', refreshExtensionsUi);
  withExactStoreOrigin(() => webStore.installChromeWebStore({
    session: tabSes, extensionsPath: EXT_DIR(), loadExtensions: true, allowUnpackedExtensions: false, autoUpdate: true,
    beforeInstall: confirmExtensionInstall,
  })).catch((e) => console.error('Extensions unavailable:', e.message));
  loadLocalExtensions();
}

// ── Your own extensions: an unpacked folder, a .crx or a .zip from your PC ──
// Copied into Extensions-local/<slot>/ so the original can be moved or deleted. Normal tabs only, like store ones.
const EXT_LOCAL_DIR = () => path.join(app.getPath('userData'), 'Extensions-local');
const SLOT_RE = /^[a-f0-9]{16}$/;
const LOCAL_EXT_MAX = 300 * 1024 * 1024;
function localExts() {
  if (!Array.isArray(data.localExtensions)) data.localExtensions = [];
  // Filter in place: callers keep this array across awaits and push into it.
  const list = data.localExtensions;
  for (let i = list.length - 1; i >= 0; i--) if (!list[i] || !SLOT_RE.test(list[i].slot)) list.splice(i, 1);
  return list;
}
function localExtRoot(x) {
  const base = path.join(EXT_LOCAL_DIR(), x.slot);
  const root = path.normalize(path.join(base, x.sub || ''));
  return root === base || root.startsWith(base + path.sep) ? root : base;
}
async function loadLocalExtensions() {
  let changed = false;
  for (const x of localExts()) {
    if (!x.enabled) continue;
    try {
      const e = await sesExt().loadExtension(localExtRoot(x), { allowFileAccess: false });
      if (e.id !== x.id) { x.id = e.id; changed = true; }
    } catch (err) { console.error('Couldn’t load your extension:', err.message); }
  }
  if (changed) saveSoon();
  refreshExtensionsUi();
}
// Chromium's load errors start with our own folder path; keep only the reason.
function extLoadError(e) {
  const m = String((e && e.message) || e || '').replace(/^Loading extension at .*? failed with:\s*/i, '').trim();
  return m ? (/[.!?]$/.test(m) ? m : `${m}.`) : 'Unknown error.';
}
// .crx = small signed header + a normal zip (CRX2 or CRX3).
function crxToZip(buf) {
  if (buf.subarray(0, 4).toString('latin1') !== 'Cr24') return buf; // already a zip
  if (buf.length < 16) throw new Error('That file isn’t a working .crx or .zip extension. It may be damaged or only partly downloaded.');
  const version = buf.readUInt32LE(4);
  if (version === 3) return buf.subarray(12 + buf.readUInt32LE(8));
  if (version === 2) return buf.subarray(16 + buf.readUInt32LE(8) + buf.readUInt32LE(12));
  throw new Error('That .crx file uses a format Vanta doesn’t know.');
}
function unzipInto(buf, dest) {
  const AdmZip = require('adm-zip');
  let zip, entries;
  try { zip = new AdmZip(buf); entries = zip.getEntries(); } catch { throw new Error('That file isn’t a working .crx or .zip extension. It may be damaged or only partly downloaded.'); }
  if (entries.length > 20000) throw new Error('That archive has too many files.');
  let total = 0;
  for (const en of entries) {
    const target = path.normalize(path.join(dest, en.entryName));
    if (target !== dest && !target.startsWith(dest + path.sep)) throw new Error('That archive contains unsafe file paths.');
    if (en.isDirectory) { fs.mkdirSync(target, { recursive: true }); continue; }
    total += en.header.size;
    if (total > LOCAL_EXT_MAX) throw new Error('That extension is too big (over 300 MB unpacked).');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, en.getData());
  }
}
async function importExtension(kind) {
  const r = kind === 'folder'
    ? await dialog.showOpenDialog(win, { title: 'Choose the extension’s folder (the one with manifest.json in it)', properties: ['openDirectory'] })
    : await dialog.showOpenDialog(win, { title: 'Choose an extension file', properties: ['openFile'], filters: [{ name: 'Chrome extensions', extensions: ['crx', 'zip'] }] });
  if (r.canceled || !r.filePaths[0]) return false;
  const src = r.filePaths[0];
  const slot = crypto.randomBytes(8).toString('hex');
  const dest = path.join(EXT_LOCAL_DIR(), slot);
  const cleanup = () => fs.rmSync(dest, { recursive: true, force: true });
  try {
    fs.mkdirSync(dest, { recursive: true });
    if (kind === 'folder') {
      if (!readManifest(src)) throw new Error('That folder has no manifest.json. Pick the folder that contains it.');
      await fs.promises.cp(src, dest, { recursive: true, filter: (p) => !/[\\/](\.git|node_modules)$/.test(p) });
    } else {
      const st = await fs.promises.stat(src);
      if (st.size > LOCAL_EXT_MAX) throw new Error('That file is too big (over 300 MB).');
      unzipInto(crxToZip(await fs.promises.readFile(src)), dest);
    }
    // Zips often wrap everything in one folder.
    let sub = '';
    if (!readManifest(dest)) {
      const dirs = fs.readdirSync(dest, { withFileTypes: true }).filter((d) => d.isDirectory() && readManifest(path.join(dest, d.name)));
      if (dirs.length !== 1) throw new Error('Couldn’t find the extension’s manifest.json in there.');
      sub = dirs[0].name;
    }
    const root = path.join(dest, sub);
    const m = readManifest(root);
    if (![2, 3].includes(m.manifest_version)) throw new Error('That doesn’t look like a Chrome extension (manifest_version must be 2 or 3).');
    const name = String(localizedName(root, m) || 'Unnamed extension').slice(0, 80);
    const perms = describeExtPermissions(m);
    const ok = await dialog.showMessageBox(win, {
      type: 'warning', buttons: ['Add extension', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true,
      message: `Add “${name}”${m.version ? ` ${String(m.version).slice(0, 20)}` : ''}?`,
      detail: `This extension isn’t from the Chrome Web Store, so nobody has reviewed it. Only add extensions you trust.\n\n${perms.length ? `It can:\n• ${perms.join('\n• ')}` : 'It asks for no special access.'}\n\nIt runs in normal tabs only, never in private tabs.`,
    });
    if (ok.response !== 0) { cleanup(); return false; }
    // Adding the same extension again replaces the old copy, but only once the new one has loaded.
    const list = localExts();
    const olds = list.filter((x) => { const om = readManifest(localExtRoot(x)); return om && localizedName(localExtRoot(x), om) === name; });
    const wasOn = olds.map((old) => { try { if (old.id && sesExt().getExtension(old.id)) { sesExt().removeExtension(old.id); return true; } } catch { /* ignore */ } return false; });
    let ext;
    try { ext = await sesExt().loadExtension(root, { allowFileAccess: false }); }
    catch (e) {
      // Put the old copies back the way they were.
      for (let i = 0; i < olds.length; i++) if (wasOn[i]) sesExt().loadExtension(localExtRoot(olds[i]), { allowFileAccess: false }).catch(() => {});
      throw new Error(`Couldn’t add that extension: ${extLoadError(e)}`);
    }
    for (const old of olds) {
      fs.rmSync(path.join(EXT_LOCAL_DIR(), old.slot), { recursive: true, force: true });
      const i = list.indexOf(old); if (i >= 0) list.splice(i, 1);
    }
    list.push({ slot, sub, id: ext.id, enabled: true });
    saveSoon(); refreshExtensionsUi();
    return { ok: true, name };
  } catch (err) {
    cleanup();
    return { ok: false, error: /manifest|extension|archive|crx|big|folder/i.test(err.message) ? err.message : `Couldn’t add that extension: ${err.message}` };
  }
}
async function localExtensionAction(name, x, loaded) {
  if (name === 'extToggle') {
    if (loaded) { sesExt().removeExtension(x.id); x.enabled = false; }
    else {
      try {
        const e = await sesExt().loadExtension(localExtRoot(x), { allowFileAccess: false });
        x.id = e.id; x.enabled = true;
      } catch (err) {
        refreshExtensionsUi();
        return { ok: false, error: `Couldn’t turn it on: ${extLoadError(err)} Try removing it and adding it again.` };
      }
    }
    saveSoon(); refreshExtensionsUi();
    return true;
  }
  if (name === 'extRemove') {
    const label = loaded ? loaded.name : (listExtensions().find((y) => y.id === x.id) || {}).name || 'this extension';
    const r = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Remove', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true, message: `Remove “${label}”?`, detail: 'Vanta deletes its copy. The original files on your PC stay where they are.' });
    if (r.response !== 0) return false;
    if (loaded) sesExt().removeExtension(x.id);
    fs.rmSync(path.join(EXT_LOCAL_DIR(), x.slot), { recursive: true, force: true });
    const list = localExts(); const i = list.indexOf(x); if (i >= 0) list.splice(i, 1);
    saveSoon(); refreshExtensionsUi();
    return true;
  }
  return false;
}

let extUiTimer = null;
function refreshExtensionsUi() {
  clearTimeout(extUiTimer);
  extUiTimer = setTimeout(broadcastSettings, 150);
}

function readManifest(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8').replace(/^﻿/, '')); } catch { return null; }
}
function localizedName(dir, m) {
  const name = String(m.name || '');
  const key = /^__MSG_(\w+)__$/.exec(name);
  if (!key) return name;
  for (const loc of [m.default_locale, 'en', 'en_US'].filter(Boolean)) {
    try {
      const msgs = JSON.parse(fs.readFileSync(path.join(dir, '_locales', loc, 'messages.json'), 'utf8').replace(/^﻿/, ''));
      const hit = Object.entries(msgs).find(([k]) => k.toLowerCase() === key[1].toLowerCase());
      if (hit && hit[1].message) return hit[1].message;
    } catch { /* next */ }
  }
  return name;
}
function extIconData(dir, m) {
  const icons = m.icons || {};
  const best = Object.keys(icons).map(Number).sort((a, b) => b - a).find((s) => s <= 128) || Object.keys(icons).map(Number)[0];
  if (!best) return '';
  const file = path.normalize(path.join(dir, String(icons[best])));
  if (!file.startsWith(path.normalize(dir) + path.sep) || !/\.png$/i.test(file)) return '';
  try { return `data:image/png;base64,${fs.readFileSync(file).toString('base64')}`; } catch { return ''; }
}
// Installed layout: Extensions/<id>/<version>/manifest.json — the disabled folder mirrors it.
function offVersionDir(id) {
  const base = path.join(EXT_OFF_DIR(), id);
  try {
    const v = fs.readdirSync(base).filter((d) => readManifest(path.join(base, d)));
    return v.length ? path.join(base, v.sort().pop()) : null;
  } catch { return null; }
}
function extPanelData() {
  const pinned = data.pinnedExtensions || [];
  return { items: listExtensions().map((x) => ({ ...x, pinned: pinned.includes(x.id) })) };
}
function listExtensions() {
  if (!tabSes) return [];
  const localIds = new Set(localExts().map((x) => x.id));
  const out = sesExt().getAllExtensions().map((x) => {
    const perms = describeExtPermissions(x.manifest || {});
    return {
      id: x.id, name: x.name, version: x.version, enabled: true, icon: extIconData(x.path, x.manifest),
      options: !!((x.manifest.options_ui && x.manifest.options_ui.page) || x.manifest.options_page),
      action: !!(x.manifest.action || x.manifest.browser_action), local: localIds.has(x.id),
      perms, everySite: perms.some((p) => /every website/.test(p)), description: String(x.manifest.description || '').replace(/^__MSG_\w+__$/, '').slice(0, 160),
    };
  });
  for (const x of localExts()) {
    if (x.enabled || out.some((y) => y.id === x.id)) continue;
    const dir = localExtRoot(x);
    const m = readManifest(dir);
    if (m) out.push({ id: x.id, name: localizedName(dir, m), version: m.version, enabled: false, icon: extIconData(dir, m), options: false, local: true });
  }
  try {
    for (const id of fs.readdirSync(EXT_OFF_DIR())) {
      if (!EXT_ID_RE.test(id) || out.some((x) => x.id === id)) continue;
      const dir = offVersionDir(id);
      const m = dir && readManifest(dir);
      if (m) out.push({ id, name: localizedName(dir, m), version: m.version, enabled: false, icon: extIconData(dir, m), options: false });
    }
  } catch { /* none disabled */ }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

async function extensionAction(name, id) {
  if (!EXT_ID_RE.test(String(id || ''))) return false;
  const loaded = sesExt().getExtension(id);
  if (name === 'extOptions') {
    const page = loaded && ((loaded.manifest.options_ui && loaded.manifest.options_ui.page) || loaded.manifest.options_page);
    if (page) createTab(`chrome-extension://${id}/${String(page).replace(/^\/+/, '')}`, { afterActive: true });
    return !!page;
  }
  const local = localExts().find((x) => x.id === id);
  if (local) return localExtensionAction(name, local, loaded);
  if (name === 'extToggle') {
    if (loaded) {
      // Turn off: unload and move its files aside so it isn't loaded on the next start.
      sesExt().removeExtension(id);
      fs.mkdirSync(EXT_OFF_DIR(), { recursive: true });
      fs.rmSync(path.join(EXT_OFF_DIR(), id), { recursive: true, force: true });
      fs.renameSync(path.join(EXT_DIR(), id), path.join(EXT_OFF_DIR(), id));
    } else {
      const from = path.join(EXT_OFF_DIR(), id);
      if (!fs.existsSync(from)) return false;
      fs.mkdirSync(EXT_DIR(), { recursive: true });
      fs.renameSync(from, path.join(EXT_DIR(), id));
      await webStore.loadAllExtensions(tabSes, EXT_DIR(), { allowUnpacked: false });
    }
    refreshExtensionsUi();
    return true;
  }
  if (name === 'extRemove') {
    const label = loaded ? loaded.name : (listExtensions().find((x) => x.id === id) || {}).name || 'this extension';
    const r = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Remove', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true, message: `Remove “${label}”?`, detail: 'Its settings and data are deleted too.' });
    if (r.response !== 0) return false;
    if (loaded) await webStore.uninstallExtension(id, { session: tabSes, extensionsPath: EXT_DIR() });
    fs.rmSync(path.join(EXT_OFF_DIR(), id), { recursive: true, force: true });
    refreshExtensionsUi();
    return true;
  }
  return false;
}

// ───────────────────────────── page tools ─────────────────────────────
async function pictureInPicture(wc) {
  const r = await wc.executeJavaScript(`(async () => {
    if (document.pictureInPictureElement) { await document.exitPictureInPicture(); return 'exit'; }
    const vids = [...document.querySelectorAll('video')].filter((v) => v.readyState > 0 && !v.disablePictureInPicture);
    vids.sort((a, b) => (b.clientWidth * b.clientHeight) - (a.clientWidth * a.clientHeight));
    if (!vids[0]) return 'none';
    await vids[0].requestPictureInPicture();
    return 'ok';
  })().catch(() => 'error')`, true).catch(() => 'error');
  if (r === 'none') ui.send('ui:toast', 'No video on this page');
  else if (r === 'error') ui.send('ui:toast', 'This video can’t pop out');
}

async function screenshotPage(tab) {
  const img = await tab.view.webContents.capturePage();
  clipboard.writeImage(img);
  const dir = path.join(app.getPath('pictures'), 'Vanta Screenshots');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
  const host = (getHostname(tab.url) || 'page').replace(/[^\w.-]/g, '_');
  const file = path.join(dir, `${host} ${stamp}.png`);
  fs.writeFileSync(file, img.toPNG());
  ui.send('ui:toast', 'Screenshot copied and saved to Pictures › Vanta Screenshots');
  return file;
}

function settingsSnapshot() {
  refreshDefaultBrowser();
  ensureAntivirus();
  return {
    settings: settings(),
    theme: theme(),
    season: seasonInfo(),
    accents: offered('accent', ACCENTS).map(([id, t]) => ({ id, ...(id === 'custom' ? { ...t, a: settings().accentA, b: settings().accentB } : t) })),
    themeBg: look().bg, themeLight: !!look().light,
    themes: offered('themeBase', THEMES).map(([id, t]) => ({ id, season: isSeasonal('themeBase', id), name: t.name, bg: t.bg, bg3: t.bg3, line: t.line2, text: t.text, light: !!t.light })),
    themeNow: lookId(),
    hasWallpaper: !!wallpaperFile(),
    ...fontList(),
    profiles: profilesData(),
    apps: data.apps.map((a) => ({ id: a.id, name: a.name, url: a.url, color: a.color, icon: a.icon, separate: a.separate, notify: a.notify, badge: a.badge, keepAlive: a.keepAlive, open: !!tabForApp(a.id) })),
    workspaces: data.workspaces.map((w) => ({ ...w, active: w.id === data.activeWorkspace, tabs: tabs.filter((t) => !t.app && !t.peek && t.ws === w.id).length })),
    dnsProviders: Object.entries(DNS_PROVIDERS).map(([id, p]) => ({ id, name: p.name })),
    engines: Object.entries(ENGINES).map(([id, e]) => ({ id, name: e.name })),
    bangs: Object.entries(BANGS).map(([k, u]) => ({ bang: `!${k}`, site: getHostname(u) })),
    sleepChoices: SLEEP_CHOICES,
    shieldsDown: [...data.shieldsDown],
    httpExceptions: [...httpExceptions],
    exceptions: { jsBlocked: [...data.jsBlocked], lookalikeOk: [...data.lookalikeOk], pwReuseOk: [...data.pwReuseOk] },
    permissions: [...permDecisions].filter(([k]) => k.startsWith('main|')).map(([key, allowed]) => {
      const [, origin, permission] = key.split('|');
      return { key, origin, permission: PERM_LABELS[permission] || permission, allowed };
    }),
    stats: data.stats,
    blocker: { ready: !!blocker, updatedAt: listsUpdatedAt(), source: blockerSource, error: listsError, rules: listsInfo.rules || 0, busy: !!listsUpdating },
    filterLists: LISTS.map((l) => ({ id: l.id, name: l.name, group: l.group, on: listsOn().some((x) => x.id === l.id) })),
    filters: data.filters,
    boosts: Object.entries(data.boosts).map(([host, b]) => ({ host, on: b.on, tint: b.tint, dark: b.dark })),
    hiddenParts: Object.entries(data.hiddenParts).flatMap(([host, list]) => list.map((sel) => ({ host, sel }))),
    safety: {
      lists: threats ? { size: threats.size, updatedAt: threats.updatedAt, updating: !!threats.updating, error: threats.error } : { size: 0 },
      sources: safety.SOURCES.map((s) => s.name),
      av: { checked: avInfo.checked, defender: avInfo.defender && !!avInfo.exe, other: avInfo.other },
    },
    forget: { forgetSites: data.forgetSites, keepSites: data.keepSites },
    extensions: listExtensions(),
    extShortcuts: extCommandList(),
    downloads: { dir: downloadDir(), custom: !!settings().downloadDir, defaultDir: app.getPath('downloads') },
    counts: { bookmarks: allBookmarks().length, history: historyMap.size },
    versions: { vanta: app.getVersion(), electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node },
    isDefault: defaultBrowserCached,
    bloat: (() => { refreshBloatSize(); return { bytes: bloatInfo.bytes }; })(),
    appShortcuts: { available: process.platform === 'win32' && ((app.isPackaged && !userDataArg) || (!app.isPackaged && !!process.env.VANTA_TEST_SHORTCUTS)), desktop: hasDesktopShortcut(), pinned: isPinnedToTaskbar() },
    vpn: vpnPublic(),
    license: (() => { try { return fs.readFileSync(path.join(__dirname, '..', 'LICENSE'), 'utf8'); } catch { return ''; } })(),
    update: { available: !!updater, status: updateState.status, version: updateState.version, percent: updateState.percent, error: updateState.error, checkedAt: updateState.checkedAt },
  };
}

// ── Safety check (Settings › Safety check) ──
const HELLO_CHECK_PS = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
[void][Windows.Security.Credentials.UI.UserConsentVerifier, Windows.Security.Credentials.UI, ContentType = WindowsRuntime]
$op = [Windows.Security.Credentials.UI.UserConsentVerifier]::CheckAvailabilityAsync()
$t = $asTask.MakeGenericMethod([Windows.Security.Credentials.UI.UserConsentVerifierAvailability]).Invoke($null, @($op))
$t.Wait(); [Console]::Out.Write($t.Result)`;
function windowsHelloAvailable() {
  if (process.platform !== 'win32') return Promise.resolve('Unknown');
  return new Promise((resolve) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', HELLO_CHECK_PS],
    { windowsHide: true, timeout: 20000 }, (err, out) => resolve(err ? 'Unknown' : String(out).trim() || 'Unknown')));
}
// Protections Safety check expects on, with how they're named there.
const SAFETY_DEFAULTS = { adblock: 'Ad and tracker blocking', safeBrowsing: 'Dangerous-site warnings', httpsOnly: 'HTTPS-Only mode', block3pCookies: 'Third-party cookie blocking',
  scanDownloads: 'Antivirus checks of downloads', lookalikeWarn: 'Lookalike-site warnings', pwReuseWarn: 'Password-on-another-site warnings', fingerprint: 'Fingerprint protection' };
const waitFor = (fn, ms) => new Promise((resolve) => { const t0 = Date.now(); const tick = () => (fn() || Date.now() - t0 > ms ? resolve() : setTimeout(tick, 250)); tick(); });
async function safetyCheck() {
  const items = [];
  const add = (id, status, title, desc, action = null) => items.push({ id, status, title, desc, action });
  const hello = windowsHelloAvailable();
  // 1. Updates
  const ver = `Vanta Early Beta (Chromium ${process.versions.chrome.split('.')[0]})`; // Vanta's own version isn't shown while it's in beta
  if (!updater) add('update', 'info', 'Updates', `${ver}. Automatic updates work in the installed version of Vanta.`);
  else {
    if (updateState.status !== 'ready' && Date.now() - (updateState.checkedAt || 0) > 10 * 60000) {
      checkForUpdates(false);
      await waitFor(() => !['checking'].includes(updateState.status), 20000);
    }
    if (updateState.status === 'ready') add('update', 'warn', 'An update is ready', 'A new Vanta update has security fixes and improvements. Restart to finish installing it.', { action: 'installUpdate', label: 'Restart to update' });
    else if (updateState.status === 'downloading') add('update', 'info', 'Downloading an update', 'A Vanta update is downloading and installs the next time Vanta closes.');
    else if (updateState.status === 'error') add('update', 'warn', 'Couldn’t check for updates', `${updateState.error || 'No connection'}. Browsers get security fixes through updates, so try again soon.`, { action: 'checkUpdates', label: 'Try again' });
    else if (!settings().autoUpdate) add('update', 'warn', 'Automatic updates are off', `${ver}. Without updates, security holes that are fixed in newer versions stay open.`, { action: 'safetyEnable', arg: 'autoUpdate', label: 'Turn on' });
    else add('update', 'ok', 'Vanta is up to date', ver);
  }
  // 2. Passwords
  const pv = getVault();
  if (pv.error) add('passwords', 'warn', 'Saved passwords', pv.error, { action: 'openPasswords', label: 'Open' });
  else if (!pv.entries.length) add('passwords', 'ok', 'Passwords', 'No saved passwords to check.');
  else {
    let note = '';
    if (settings().breachAlerts) { const r = await checkBreaches(); if (!r.ok) note = ` ${r.error}`; } else note = ' Breach check is off (Settings › Passwords).';
    const s = pv.summary();
    const breached = s.filter((e) => e.breached).length, weak = s.filter((e) => e.weak).length, reused = s.filter((e) => e.reused).length;
    const parts = [breached && `${breached} found in data breaches`, weak && `${weak} weak`, reused && `${reused} reused`].filter(Boolean);
    if (breached) add('passwords', 'bad', `${breached} password${breached === 1 ? '' : 's'} found in data breaches`, `Change ${breached === 1 ? 'it' : 'them'} now: attackers try leaked passwords first. ${parts.join(', ')}.${note}`, { action: 'openPasswords', label: 'Review' });
    else if (weak || reused) add('passwords', 'warn', 'Some passwords could be stronger', `${parts.join(', ')} of ${s.length}. A unique, strong password for every site keeps one leak from opening the others.${note}`, { action: 'openPasswords', label: 'Review' });
    else add('passwords', note ? 'info' : 'ok', 'Your passwords look good', `${s.length} checked: none in known data breaches, none weak or reused.${note}`);
  }
  // 3. Extensions
  const exts = tabSes ? sesExt().getAllExtensions() : [];
  const localIds = new Set(localExts().map((x) => x.id));
  const broad = exts.filter((x) => describeExtPermissions(x.manifest || {}).some((p) => /every website/.test(p)));
  const own = exts.filter((x) => localIds.has(x.id));
  if (!exts.length) add('extensions', 'ok', 'Extensions', 'No extensions installed.');
  else if (broad.length || own.length) {
    const names = (l) => l.slice(0, 3).map((x) => `“${x.name}”`).join(', ') + (l.length > 3 ? ` and ${l.length - 3} more` : '');
    add('extensions', 'warn', 'Check your extensions', [broad.length && `${names(broad)} can read and change everything on every site you visit.`, own.length && `${names(own)} ${own.length === 1 ? 'was' : 'were'} added from your PC, not the Chrome Web Store.`].filter(Boolean).join(' ') + ' Remove any you don’t use or don’t recognize.', { goto: 'extensions', label: 'Review' });
  } else add('extensions', 'ok', 'Extensions', `${exts.length} installed, none with access to every site.`);
  // 4. Site permissions
  const sens = { camera: 'camera', microphone: 'microphone', geolocation: 'location', notifications: 'notifications', 'clipboard-read': 'clipboard' };
  const allowed = [...permDecisions].filter(([k, v]) => v === true && k.startsWith('main|') && sens[k.split('|')[2]]);
  if (allowed.length) {
    const sites = [...new Set(allowed.map(([k]) => getHostname(k.split('|')[1]) || k.split('|')[1]))];
    add('permissions', 'info', `${sites.length} site${sites.length === 1 ? ' has' : 's have'} extra access`, `${sites.slice(0, 3).join(', ')}${sites.length > 3 ? ` and ${sites.length - 3} more` : ''} can use your ${[...new Set(allowed.map(([k]) => sens[k.split('|')[2]]))].join(', ')}.`, { goto: 'sites', label: 'Review' });
  } else add('permissions', 'ok', 'Site permissions', 'No site can use your camera, microphone, location, notifications or clipboard.');
  // 5. Protections
  const off = Object.keys(SAFETY_DEFAULTS).filter((k) => !settings()[k]).map((k) => SAFETY_DEFAULTS[k]);
  if (settings().secureDns === 'off') off.push('Secure DNS');
  const down = data.shieldsDown.length;
  if (off.length) add('protections', 'warn', 'Some protections are off', `${off.join(', ')}.${down ? ` Shields are also down on ${down} site${down === 1 ? '' : 's'}.` : ''}`, { action: 'safetyFixShields', label: 'Turn them on' });
  else add('protections', 'ok', 'All protections are on', `Ad and tracker blocking, dangerous-site and lookalike warnings, HTTPS-Only, secure DNS and more.${down ? ` Shields are down on ${down} site${down === 1 ? '' : 's'} you chose.` : ''}`);
  // 6. Antivirus
  await ensureAntivirus();
  if (avInfo.defender || avInfo.other) add('antivirus', 'ok', 'Antivirus', `${avInfo.defender ? 'Windows Defender' : avInfo.other} protects your PC${settings().scanDownloads ? ' and checks your downloads' : ''}.`);
  else if (avInfo.checked) add('antivirus', 'bad', 'No antivirus found', 'Turn on Windows Defender in Windows Security, so downloads and files are checked for malware.', { action: 'openWindowsSecurity', label: 'Open Windows Security' });
  // 7. Windows Hello
  const h = await hello;
  if (h === 'Available') add('hello', 'ok', 'Windows Hello', 'Your saved passwords and locked private tabs need your PIN, face or fingerprint.');
  else if (h !== 'Unknown') add('hello', 'warn', 'Windows Hello isn’t set up', 'Without a PIN, face or fingerprint, anyone using your unlocked PC can see your saved passwords. Set it up in Windows › Accounts › Sign-in options.', { action: 'openHelloSettings', label: 'Set it up' });
  const rank = { bad: 0, warn: 1, info: 2, ok: 3 };
  return { at: Date.now(), items: items.sort((a, b) => rank[a.status] - rank[b.status]) };
}

const escHtml = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function bookmarksToHtml(nodes, depth = 1) {
  const pad = '    '.repeat(depth);
  return nodes.map((n) => (n.folder
    ? `${pad}<DT><H3>${escHtml(n.title)}</H3>\n${pad}<DL><p>\n${bookmarksToHtml(n.children, depth + 1)}${pad}</DL><p>\n`
    : `${pad}<DT><A HREF="${escHtml(n.url)}">${escHtml(n.title || n.url)}</A>\n`)).join('');
}

async function settingsAction(name, arg) {
  const confirm = async (message, detail, ok) => (await dialog.showMessageBox(win, {
    type: 'warning', buttons: [ok, 'Cancel'], defaultId: 1, cancelId: 1, noLink: true, message, detail,
  })).response === 0;
  if (name.startsWith('profile')) return profileAction(name, arg);
  switch (name) {
    case 'addApp': openAddApp(); return true;
    case 'appSet': {
      if (!arg || !appById(String(arg.id)) || !['name', 'color', 'notify', 'badge', 'keepAlive', 'separate'].includes(arg.key)) return false;
      setApp(String(arg.id), arg.key, arg.value); return true;
    }
    case 'appRemove': await removeApp(String(arg)); return true;
    case 'wsAdd': await addWorkspace(); return true;
    case 'wsRename': if (arg && wsById(String(arg.id))) setWorkspace(String(arg.id), 'name', arg.name); return true;
    case 'wsDelete': return { ok: await deleteWorkspace(String(arg)) };
    case 'removeShieldsDown': data.shieldsDown = data.shieldsDown.filter((h) => h !== arg); saveSoon(); pushStateSoon(); return true;
    case 'wallColors': return setWallColors(arg);
    case 'filterToggle': {
      const l = LISTS.find((x) => x.id === String(arg && arg.id));
      if (!l) return false;
      data.filters.choice[l.id] = !!arg.on;
      if (l.group === 'annoy' && arg.on && !settings().annoyances) { data.settings.annoyances = true; for (const x of LISTS) if (x.group === 'annoy') data.filters.choice[x.id] = x.id === l.id; }
      saveSoon(); broadcastSettings(); listsChanged(); return true;
    }
    case 'filterAdd': {
      let u; try { u = new URL(String(arg || '').trim()); } catch { return { ok: false, error: 'That isn’t a link.' }; }
      if (u.protocol !== 'https:') return { ok: false, error: 'The link has to start with https://' };
      if (data.filters.custom.some((c) => c.url === u.href)) return { ok: false, error: 'You already have that list.' };
      if (data.filters.custom.length >= 20) return { ok: false, error: '20 lists is the most.' };
      const l = { id: `c${crypto.randomBytes(5).toString('hex')}`, url: u.href, name: `${u.hostname}${u.pathname}`.slice(-60) };
      const got = await listStore().get({ ...l, urls: [l.url], group: 'custom', every: 0 }, true);
      if (got.text === null) return { ok: false, error: `Couldn’t use that list (${got.error.split(': ').pop()}).` };
      const title = /^!\s*Title:\s*(.+)$/mi.exec(got.text.slice(0, 5000));
      if (title) l.name = title[1].trim().slice(0, 80);
      data.filters.custom.push(l); saveSoon(); broadcastSettings(); listsChanged(); return { ok: true };
    }
    case 'filterRemove': data.filters.custom = data.filters.custom.filter((c) => c.id !== String(arg)); saveSoon(); broadcastSettings(); listsChanged(); return true;
    case 'filterMine': data.filters.mine = String(arg || '').slice(0, 100000); saveSoon(); broadcastSettings(); listsChanged(); return true;
    case 'seasonOn': return seasonAction('on');
    case 'seasonBack': return seasonAction('back');
    case 'boostRemove': delete data.boosts[String(arg)]; saveSoon(); for (const x of tabs) paintBoost(x); pushStateSoon(); return true;
    case 'unhidePart': if (arg) unhideParts(String(arg.host), String(arg.sel)); return true;
    case 'clearShieldsDown': data.shieldsDown = []; saveSoon(); pushStateSoon(); return true;
    case 'removeHttpException': httpExceptions.delete(String(arg)); return true;
    case 'exceptionRemove': {
      const o = arg || {};
      if (!['jsBlocked', 'lookalikeOk', 'pwReuseOk'].includes(o.list)) return false;
      data[o.list] = (data[o.list] || []).filter((x) => x !== String(o.value));
      saveSoon(); return true;
    }
    case 'safetyCheck': return safetyCheck();
    case 'safetyEnable': if (arg === 'autoUpdate') { setSetting('autoUpdate', true); checkForUpdates(false); } return true;
    case 'safetyFixShields': {
      for (const k of Object.keys(SAFETY_DEFAULTS)) if (!settings()[k]) setSetting(k, true);
      if (settings().secureDns === 'off') setSetting('secureDns', DEFAULT_SETTINGS.secureDns);
      return true;
    }
    case 'openHelloSettings': shell.openExternal('ms-settings:signinoptions'); return true;
    case 'openWindowsSecurity': shell.openExternal('windowsdefender:'); return true;
    case 'checkBreachesNow': return checkBreaches();
    case 'uploadFont': return uploadFont();
    case 'uploadWallpaper': return uploadWallpaper();
    case 'removeWallpaper': return removeWallpaper();
    case 'resetLook': {
      if (!(await confirm('Reset Vanta’s look?', 'Theme, colors, font, layout, toolbar, new tab page and custom CSS go back to the defaults. Nothing else changes.', 'Reset look'))) return false;
      for (const k of [...LOOK_KEYS, 'uiFont', 'uiScale', 'verticalTabs', 'bookmarksBar', 'ntpWallpaper', 'ntpWallColors', 'ntpDim', 'ntpName', 'ntpClock24', 'ntpGreeting', 'ntpSearch', 'ntpClock', 'ntpTopSites', 'ntpStats', 'ntpTips', 'ntpAurora', 'ntpWeather', 'ntpTodo', 'ntpFocus', 'ntpNotes', 'siteTint']) data.settings[k] = DEFAULT_SETTINGS[k];
      sendTheme(); applyFontEverywhere(); applyUiScale(); updateTitleBar(); layout(); saveSoon(); pushStateSoon(); broadcastSettings();
      return true;
    }
    case 'removeFont': {
      const f = customFontById(String(arg));
      if (!f || !(await confirm(`Remove the font “${f.name}”?`, 'It will be deleted from Vanta. The file you uploaded it from isn’t touched.', 'Remove'))) return false;
      return removeFont(String(arg));
    }
    case 'removePermission': forgetPerm(String(arg)); return true;
    case 'updateThreatLists': return threats ? threats.update().then(() => ({ ok: !threats.error, error: threats.error, size: threats.size })) : { ok: false };
    case 'forgetListRemove': {
      const s = String(arg || '');
      data.forgetSites = data.forgetSites.filter((x) => x !== s); data.keepSites = data.keepSites.filter((x) => x !== s);
      saveSoon(); return true;
    }
    case 'clearPermissions': for (const k of [...permDecisions.keys()]) if (k.startsWith('main|')) forgetPerm(k); return true;
    case 'chooseDownloadDir': {
      const r = await dialog.showOpenDialog(win, { title: 'Choose download folder', defaultPath: downloadDir(), properties: ['openDirectory', 'createDirectory'] });
      if (r.canceled || !r.filePaths[0]) return false;
      setSetting('downloadDir', r.filePaths[0], { trusted: true });
      return true;
    }
    case 'resetDownloadDir': setSetting('downloadDir', '', { trusted: true }); return true;
    case 'openDownloads': shell.openPath(downloadDir()); return true;
    case 'importSources':
      return importer.detectSources().map((s) => ({ id: s.id, label: sourceLabel(s), browser: s.browser, kind: s.kind, has: s.has }));
    case 'importPreview': {
      const src = importer.detectSources().find((s) => s.id === String(arg));
      return src ? importer.preview(src) : null;
    }
    case 'importRun': {
      const o = arg || {};
      return runImport({ sourceId: String(o.sourceId), bookmarks: !!o.bookmarks, history: !!o.history });
    }
    case 'importHtml': {
      const r = await dialog.showOpenDialog(win, { title: 'Import bookmarks file', properties: ['openFile'], filters: [{ name: 'Bookmarks file', extensions: ['html', 'htm'] }] });
      if (r.canceled || !r.filePaths[0]) return null;
      return runImport({ htmlFile: r.filePaths[0], bookmarks: true, history: false });
    }
    case 'exportBookmarks': {
      const r = await dialog.showSaveDialog(win, { title: 'Export bookmarks', defaultPath: path.join(app.getPath('documents'), 'vanta-bookmarks.html'), filters: [{ name: 'Bookmarks HTML', extensions: ['html'] }] });
      if (r.canceled || !r.filePath) return false;
      try { fs.writeFileSync(r.filePath, bookmarksFileHtml()); } catch (e) { return { ok: false, error: `Couldn’t save the file: ${saveProblem(e)}` }; }
      shell.showItemInFolder(r.filePath);
      return true;
    }
    case 'clearData': {
      const o = arg || {};
      const what = [o.history && 'browsing history', o.cookies && 'cookies & site data', o.cache && 'cached files', o.downloads && 'download list'].filter(Boolean);
      if (!what.length) return false;
      if (!(await confirm(`Clear ${what.join(', ')}?`, o.cookies ? 'You will be signed out of most sites. This cannot be undone.' : 'This cannot be undone.', 'Clear'))) return false;
      if (o.history) { historyMap.clear(); closedStack.length = 0; }
      if (o.cookies) await tabSes.clearStorageData();
      if (o.cache) await tabSes.clearCache();
      if (o.downloads) for (let i = downloads.length - 1; i >= 0; i--) if (downloads[i].state !== 'progressing') downloads.splice(i, 1);
      saveNow(); pushStateSoon();
      return true;
    }
    case 'updateFilters': {
      try { await updateFilterLists(true); return { ok: true }; } catch (e) { return { ok: false, error: e.message }; }
    }
    case 'openPasswords': openPasswords(); return true;
    case 'openWebStore': createTab(`${WEBSTORE}/category/extensions`, { afterActive: true }); return true;
    case 'extOptions': case 'extToggle': case 'extRemove': return extensionAction(name, arg);
    case 'extShortcutSet': { const r = setExtShortcut(arg); recordingShortcutUntil = 0; return r; }
    case 'extShortcutRecord': recordingShortcutUntil = arg ? Date.now() + 15000 : 0; return true;
    case 'extStorePage': if (EXT_ID_RE.test(String(arg || ''))) createTab(`${WEBSTORE}/detail/${arg}`, { afterActive: true }); return true;
    case 'extCheckUpdates': {
      const store = sesExt().getAllExtensions().filter((x) => !localExts().some((l) => l.id === x.id));
      if (!store.length) return { ok: true, message: 'No Chrome Web Store extensions to update.' };
      const before = new Map(store.map((x) => [x.id, x.version]));
      try { await webStore.updateExtensions(tabSes); } catch (e) { return { ok: false, error: `Couldn’t check for updates: ${e.message}` }; }
      const updated = sesExt().getAllExtensions().filter((x) => before.has(x.id) && before.get(x.id) !== x.version);
      refreshExtensionsUi();
      return { ok: true, message: updated.length ? `Updated ${updated.map((x) => x.name).join(', ')}` : 'Your extensions are up to date' };
    }
    case 'extImportFolder': return importExtension('folder');
    case 'extImportFile': return importExtension('file');
    case 'makeDefault': openDefaultAppsSettings(); return true;
    case 'desktopShortcut': return createDesktopShortcut();
    case 'clearBloat': return clearBloat();
    case 'exportAllData': return exportAllData();
    case 'deleteAllData': return deleteAllData();
    case 'openPrivacy': openPrivacy(); return true;
    case 'pinHowTo': await showPinHowTo(win); broadcastSettings(); return true;
    case 'openSupport': openSupport(); return true;
    case 'openThirdParty': shell.openPath(path.dirname(process.execPath)); return true;
    case 'vpnToggle': return vpnSet({ on: !data.vpn.on });
    case 'vpnUse': return vpnSet({ on: true, current: String(arg) });
    case 'vpnAdd': return arg && typeof arg === 'object' ? vpnAddServer(arg) : { ok: false, error: 'Fill in the server details.' };
    case 'vpnScan': await pcScanRun(true); return true;
    case 'vpnAddLocal': return pcAddProxy(arg);
    case 'vpnApp': return arg && typeof arg === 'object' ? pcAppAction(arg.id, arg.action) : false;
    case 'vpnRemove': {
      const s = data.vpn.servers.find((x) => x.id === String(arg));
      if (!s || !(await confirm(`Remove the VPN server “${s.name}”?`, 'Its address and login are deleted from Vanta.', 'Remove'))) return false;
      return vpnRemoveServer(s.id);
    }
    case 'checkUpdates': checkForUpdates(true); return true;
    case 'installUpdate': installUpdate(); return true;
    case 'resetStats': data.stats = { blocked: 0, upgraded: 0, paramsStripped: 0, cookiesBlocked: 0, skipped: 0 }; saveSoon(); return true;
    case 'resetSettings': {
      if (!(await confirm('Reset all settings to their defaults?', 'Bookmarks, history and site exceptions are kept.', 'Reset'))) return false;
      const was = settings();
      data.settings = { ...DEFAULT_SETTINGS };
      // These only take effect when applied.
      for (const k of ['secureDns', 'annoyances', 'forceDark']) if (was[k] !== DEFAULT_SETTINGS[k]) setSetting(k, DEFAULT_SETTINGS[k]);
      for (const ses of hardened) ses.setSpellCheckerEnabled(true);
      updateTitleBar(); sendTheme(); applyFontEverywhere(); applyUiScale(); saveSoon(); pushStateSoon(); refreshShieldsPanel(); ytChanged();
      return true;
    }
    default: return false;
  }
}

// ───────────────────────────── IPC ─────────────────────────────
const fromUI = (fn) => (e, ...a) => { if (ui && e.sender === ui) return fn(...a); };
const fromOverlay = (fn) => (e, ...a) => { if (overlay && e.sender === overlay.webContents) return fn(...a); };
const fromVantaPage = (fn) => (e, ...a) => {
  let url = '';
  try { url = e.senderFrame ? e.senderFrame.url : e.sender.getURL(); } catch { /* ignore */ }
  if (url.startsWith('vanta://')) return fn(e, ...a);
};

function wireIpc() {
  ipcMain.on('ui:ready', fromUI(() => { pushState(); layout(); }));
  // The UI reports CSS pixels; with an interface size other than 100% those differ from window pixels.
  ipcMain.on('ui:devtoolsResize', fromUI((paneRight, x) => {
    const f = ui.getZoomFactor() || 1;
    data.devtoolsWidth = Math.round((Number(paneRight) - Number(x)) * f);
    layout();
  }));
  ipcMain.on('ui:devtoolsResizeEnd', fromUI(() => saveSoon()));
  ipcMain.on('ui:contentRect', fromUI((r) => {
    const f = ui.getZoomFactor() || 1;
    contentRect = { x: Math.round(r.x * f), y: Math.round(r.y * f), width: Math.round(r.width * f), height: Math.round(r.height * f) };
    layout();
  }));
  ipcMain.on('ui:newTab', fromUI(() => createTab(NEWTAB)));
  ipcMain.on('ui:activate', fromUI((id) => activate(id)));
  ipcMain.on('ui:close', fromUI((id) => closeTab(id)));
  ipcMain.on('ui:moveTab', fromUI((id, to, group) => moveTab(id, to, group)));
  ipcMain.on('ui:moveGroup', fromUI((id, to) => moveGroup(String(id), Number(to))));
  ipcMain.on('ui:foldGroup', fromUI((id) => foldGroup(String(id))));
  ipcMain.on('ui:nameGroup', fromUI((id, name) => { const g = groupById(id); if (g) { g.name = cleanName(name); pushStateSoon(); } }));
  ipcMain.on('ui:groupMenu', fromUI((id) => groupMenu(String(id))));
  ipcMain.on('ui:tabHover', fromUI((id, rect, tall) => tabCard(id, rect, !!tall)));
  ipcMain.on('ui:tabLeave', fromUI(() => { hoverId = null; if (overlayMode === 'tabcard') closeOverlay(false); }));
  ipcMain.on('ov:overview', fromOverlay((action, arg) => overviewAction(String(action), arg)));
  ipcMain.on('ov:peek', (e, action) => { if (!peek || e.sender !== peek.chrome.webContents) return; if (action === 'expand') expandPeek(); else if (action === 'split') expandPeek(true); else if (action === 'ready') refreshPeek(true); else if (['back', 'reload', 'copyCleanLink'].includes(action)) runCommand(action); else closePeek(); });
  ipcMain.on('ui:command', fromUI((cmd, arg) => runCommand(cmd, arg)));
  ipcMain.on('ui:tabMenu', fromUI((id) => tabContextMenu(id)));
  ipcMain.on('ui:mainMenu', fromUI((rect) => { if (overlayMode === 'menu') closeOverlay(true); else mainMenu(rect); }));
  ipcMain.on('ov:menuPick', fromOverlay((id) => {
    const fn = menuClicks.get(String(id));
    closeOverlay(true);
    if (typeof fn === 'function') { try { fn(); } catch (e) { console.error('menu:', e.message); } }
  }));
  ipcMain.on('ov:menuProfiles', fromOverlay(() => {
    const [w] = win.getContentSize();
    openOverlay('profiles', { anchor: { x: w - 44, y: 45, width: 32, height: 32 }, data: profilesData() });
  }));
  ipcMain.on('ov:menuZoom', fromOverlay((dir) => {
    runCommand(dir === 'in' ? 'zoomIn' : dir === 'out' ? 'zoomOut' : 'zoomReset');
    const t = activeTab();
    if (overlayMode === 'menu') overlay.webContents.send('ov:menuZoomLevel', Math.round(((t && t.zoom) || 1) * 100));
  }));
  ipcMain.on('ui:downloadsMenu', fromUI((rect) => { if (overlayMode === 'downloads') closeOverlay(true); else downloadsPanel(rect); }));
  ipcMain.on('ov:dlAction', fromOverlay((action, id) => {
    if (overlayMode === 'downloads' && typeof action === 'string' && (id === undefined || Number.isInteger(id))) downloadsAction(action, id);
  }));
  ipcMain.on('ui:openApp', fromUI((id) => openApp(String(id))));
  ipcMain.on('ui:moveApp', fromUI((id, to) => moveApp(String(id), to)));
  ipcMain.on('ui:appMenu', fromUI((id, rect) => { const d = appMenuData(String(id)); if (d) openOverlay('menu', { anchor: rect, data: d }); }));
  ipcMain.on('ui:mixer', fromUI((rect) => { if (overlayMode === 'mixer') closeOverlay(true); else openMixer(rect); }));
  ipcMain.on('ui:muteTab', fromUI((id) => { const t = getTab(id); if (t) muteTab(t, !t.muted); }));
  ipcMain.on('ov:mixer', fromOverlay((action, id, value) => mixerAction(String(action), id, value)));
  ipcMain.on('ui:vpnMenu', fromUI((rect) => openVpnPanel(rect)));
  ipcMain.on('ov:vpnToggle', fromOverlay(() => { if (overlayMode === 'vpn' && data.vpn.servers.length) vpnSet({ on: !data.vpn.on }); }));
  ipcMain.on('ov:vpnUse', fromOverlay((id) => { if (overlayMode === 'vpn') vpnSet({ on: true, current: String(id) }); }));
  ipcMain.on('ov:vpnPing', fromOverlay(() => { if (overlayMode === 'vpn') vpnMeasure(true); }));
  ipcMain.on('ov:vpnApp', fromOverlay(async (id, action) => {
    if (overlayMode !== 'vpn') return;
    const r = await pcAppAction(id, action);
    if (!r.ok && ui && !ui.isDestroyed()) ui.send('ui:toast', r.error);
    if (r.ok && action === 'open') closeOverlay(false);
    refreshVpnPanel();
  }));
  ipcMain.on('ov:vpnAddLocal', fromOverlay(async (port) => {
    if (overlayMode !== 'vpn') return;
    const r = await pcAddProxy(port);
    if (!r.ok && ui && !ui.isDestroyed()) ui.send('ui:toast', r.error);
    refreshVpnPanel();
  }));
  ipcMain.on('ov:vpnSettings', fromOverlay(() => { closeOverlay(false); openSettings('vpn'); }));

  ipcMain.on('ui:workspaceMenu', fromUI((rect) => { if (overlayMode === 'menu') closeOverlay(true); else openOverlay('menu', { anchor: rect, data: workspaceMenuData() }); }));
  ipcMain.on('ui:addApp', fromUI((rect) => { if (overlayMode === 'addapp') closeOverlay(true); else openAddApp(rect); }));
  ipcMain.on('ov:addApp', fromOverlay((d) => {
    if (overlayMode !== 'addapp' || !d || typeof d !== 'object') return;
    const preset = Number.isInteger(d.preset) ? APP_PRESETS[d.preset] : null;
    if (Number.isInteger(d.preset) && !preset) return;
    const r = addApp(preset ? { ...preset, separate: !!d.separate } : { name: d.name, url: d.url, separate: !!d.separate });
    if (r.error) overlay.webContents.send('ov:addAppError', r.error);
    else if (overlayMode === 'addapp') closeOverlay(true);
  }));
  ipcMain.on('ui:openProfiles', fromUI((rect) => openOverlay('profiles', { anchor: rect, data: profilesData() })));
  ipcMain.on('ov:profileOpen', fromOverlay((id) => { closeOverlay(false); profileAction('profileOpen', String(id)); }));
  ipcMain.on('ov:profileManage', fromOverlay(() => { closeOverlay(false); openSettings('profiles'); }));
  ipcMain.on('ui:openBookmarkBubble', fromUI((rect) => {
    const d = bubbleFor && bookmarkBubbleData(bubbleFor.id, bubbleFor.added);
    bubbleFor = null;
    if (d) openOverlay('bookmark', { anchor: rect, data: d });
  }));
  ipcMain.on('ov:bmSave', fromOverlay((id, title, folderId) => {
    const f = findBm(String(id));
    if (f && f.node.url) {
      const name = String(title || '').trim().slice(0, 300);
      if (name) f.node.title = name;
      const want = String(folderId || '');
      const parent = parentFolderOf(f.node.id);
      if ((parent ? parent.id : '') !== want) {
        const target = want ? findBm(want) : null;
        if (!want || (target && target.node.folder)) {
          f.list.splice(f.list.indexOf(f.node), 1);
          (want ? target.node.children : data.bookmarks).push(f.node);
        }
      }
      saveSoon(); pushStateSoon();
    }
    closeOverlay();
  }));
  ipcMain.on('ov:bmRemove', fromOverlay((id) => {
    const f = findBm(String(id));
    if (f) { f.list.splice(f.list.indexOf(f.node), 1); saveSoon(); pushStateSoon(); ui.send('ui:toast', 'Bookmark removed'); }
    closeOverlay();
  }));
  ipcMain.on('ui:openExtensions', fromUI((rect) => openOverlay('extensions', { anchor: rect, data: extPanelData() })));
  const refreshExtPanel = () => { if (overlayMode === 'extensions') overlay.webContents.send('ov:update', extPanelData()); };
  ipcMain.on('ov:extToggle', fromOverlay(async (id) => {
    try { await extensionAction('extToggle', String(id)); } catch (e) { ui.send('ui:toast', `Couldn’t switch that extension: ${e.message}`); }
    refreshExtPanel(); pushStateSoon();
  }));
  ipcMain.on('ov:extPin', fromOverlay((id) => {
    id = String(id);
    if (!EXT_ID_RE.test(id)) return;
    const p = data.pinnedExtensions || (data.pinnedExtensions = []);
    const i = p.indexOf(id);
    if (i === -1) p.push(id); else p.splice(i, 1);
    saveSoon(); pushStateSoon(); refreshExtPanel();
  }));
  ipcMain.on('ov:extOptions', fromOverlay((id) => { closeOverlay(false); extensionAction('extOptions', String(id)); }));
  ipcMain.on('ov:extManage', fromOverlay(() => { closeOverlay(false); openSettings('extensions'); }));
  ipcMain.on('ov:extStore', fromOverlay(() => { closeOverlay(false); createTab(`${WEBSTORE}/category/extensions`, { afterActive: true }); }));
  ipcMain.on('ov:feedbackSend', fromOverlay((p) => { if (overlayMode === 'feedback') sendFeedback(p); }));
  ipcMain.on('ui:siteInfo', fromUI((rect) => { if (overlayMode === 'site') closeOverlay(true); else openSitePanel(rect); }));
  ipcMain.on('ui:reader', fromUI(() => toggleReader()));
  ipcMain.on('ov:sitePerm', fromOverlay((perm, value) => sitePanelAction('perm', String(perm), String(value))));
  ipcMain.on('ov:siteForget', fromOverlay((on) => sitePanelAction('forget', !!on)));
  ipcMain.on('ov:siteClear', fromOverlay(() => sitePanelAction('clear')));
  ipcMain.on('ov:siteReload', fromOverlay(() => { const tb = activeTab(); closeOverlay(true); if (tb && tb.view) tb.view.webContents.reload(); }));
  ipcMain.on('ov:siteSettings', fromOverlay(() => { closeOverlay(false); openSettings('privacy'); }));
  ipcMain.on('ui:openShields', fromUI((rect) => openOverlay('shields', { anchor: rect, data: shieldsPanelData() })));
  ipcMain.on('ui:omniboxInput', fromUI(async (text, rect) => {
    const items = buildSuggestions(text);
    suggestState = { items, selected: -1 };
    if (!items.length) { if (overlayMode === 'suggest') closeOverlay(false); return; }
    const h = Math.min(items.length, 8) * 44 + 12;
    const bounds = { x: Math.round(rect.x), y: Math.round(rect.y + rect.height + 4), width: Math.round(rect.width), height: h };
    if (overlayMode !== 'suggest') await openOverlay('suggest', { items, selected: -1 }, bounds);
    else { overlay.setBounds(bounds); overlay.webContents.send('ov:suggest', suggestState); }
  }));
  ipcMain.on('ui:omniboxKey', fromUI((key) => {
    if (overlayMode !== 'suggest') return;
    const n = suggestState.items.length;
    if (key === 'down') suggestState.selected = (suggestState.selected + 1) % n;
    if (key === 'up') suggestState.selected = suggestState.selected <= 0 ? n - 1 : suggestState.selected - 1;
    overlay.webContents.send('ov:suggest', suggestState);
    const it = suggestState.items[suggestState.selected];
    if (it) ui.send('ui:omniboxPreview', it.kind === 'search' ? it.title : it.kind === 'tab' ? it.sub : it.url);
  }));
  ipcMain.on('ui:omniboxEnter', fromUI((text) => {
    const sel = overlayMode === 'suggest' && suggestState.items[suggestState.selected];
    if (sel) return pickSuggestion(sel);
    closeOverlay(false);
    navigateActive(resolveInput(text));
  }));
  ipcMain.on('ui:omniboxBlur', fromUI(() => { setTimeout(() => { if (overlayMode === 'suggest') closeOverlay(false); }, 180); }));

  ipcMain.on('ui:bookmarkOpen', fromUI((id, how) => openBookmark(String(id), ['current', 'new', 'background', 'private', 'split'].includes(how) ? how : 'current')));
  ipcMain.on('ui:bookmarkFolder', fromUI((id, rect) => folderMenu(String(id), rect)));
  ipcMain.on('ui:bookmarkMenu', fromUI((id) => bookmarkContextMenu(String(id))));
  ipcMain.on('ui:bookmarksOverflow', fromUI((from, rect) => overflowMenu(Number(from) || 0, rect)));
  ipcMain.on('ui:barMenu', fromUI(() => barContextMenu()));
  ipcMain.on('ui:urlMenu', fromUI((o) => urlContextMenu({ selection: !!(o && o.selection), empty: !!(o && o.empty) })));
  ipcMain.on('ui:railMenu', fromUI(() => railContextMenu()));
  ipcMain.on('ui:unlockPrivate', fromUI(() => { unlockPrivateTabs(); }));
  ipcMain.on('ui:moveBookmark', fromUI((id, to, into) => moveBookmark(String(id), to == null ? null : Number(to), into ? String(into) : null)));

  ipcMain.on('ov:signin', fromOverlay((user, pass) => { if (overlayMode === 'signin') answerSignin(String(user || '').slice(0, 1000), String(pass || '').slice(0, 1000)); }));
  ipcMain.on('ov:boost', fromOverlay((action, b) => { if (overlayMode === 'boost') boostAction(String(action), b); }));
  ipcMain.on('ui:openBoost', fromUI((rect) => { if (overlayMode === 'boost') closeOverlay(true); else openBoost(rect); }));
  ipcMain.on('ov:close', fromOverlay(() => {
    if (overlayMode === 'signin') { answerSignin(null); return; } if (overlayMode === 'pwsave') pwSaveState = null; closeOverlay(true); }));
  ipcMain.on('ov:promptResult', fromOverlay((value) => {
    const r = promptResolve;
    promptResolve = null;
    closeOverlay(true);
    if (r) r(value == null ? null : String(value).slice(0, 2048));
  }));
  ipcMain.on('ov:pickSuggestion', fromOverlay((i) => pickSuggestion(suggestState.items[i])));
  ipcMain.on('ov:action', fromOverlay((a) => {
    closeOverlay(true);
    if (a.type === 'tab') activate(a.id);
    else if (a.type === 'url') navigateActive(a.url);
    else if (a.type === 'text') navigateActive(resolveInput(a.text));
    else if (a.type === 'newTabUrl') createTab(resolveInput(a.text) || NEWTAB);
    else if (a.type === 'cmd') { runCommand(a.id); }
  }));
  ipcMain.on('ov:siteShields', fromOverlay(() => runCommand('siteShields')));
  ipcMain.on('ov:blockElement', fromOverlay(() => { closeOverlay(false); blockElement(activeTab()); }));
  ipcMain.on('ov:unhideParts', fromOverlay(() => { const t = activeTab(); if (t) unhideParts(getHostname(t.url) || ''); }));
  ipcMain.on('ov:setSetting', fromOverlay((k, v) => { setSetting(k, v); const t = activeTab(); if (t && t.view) t.view.webContents.reload(); }));
  ipcMain.on('ov:find', fromOverlay(({ text, forward, newSearch }) => {
    const t = activeTab();
    if (!t || !t.view) return;
    if (!text) { t.view.webContents.stopFindInPage('clearSelection'); overlay.webContents.send('ov:findResult', { active: 0, total: 0 }); return; }
    // Electron: findNext=true starts a new find session, false continues it.
    t.view.webContents.findInPage(text, { forward, findNext: !!newSearch });
  }));

  // ── password manager ──
  ipcMain.on('pw:focus', (e, info) => { try { onPwFocus(e, info || {}); } catch (err) { debug('pw:focus', err.message); } });
  ipcMain.on('pw:blur', (e) => {
    if (overlayMode !== 'pwfill' || !pwFillState || tabByWc.get(e.sender.id) !== getTab(pwFillState.tabId)) return;
    setTimeout(() => { if (overlayMode === 'pwfill' && !overlay.webContents.isFocused()) closeOverlay(false); }, 200);
  });
  ipcMain.on('pw:username', (e, value) => {
    const tab = tabByWc.get(e.sender.id);
    const origin = e.senderFrame === e.sender.mainFrame ? frameOrigin(e.senderFrame) : null;
    if (!tab || tab.private || !origin || typeof value !== 'string' || !value) return;
    pwUsernames.set(tab.id, { id: null, value: value.slice(0, 200), site: siteOf(origin), at: Date.now() });
  });
  ipcMain.on('pw:submitted', (e, sub) => { try { onPwSubmitted(e, sub); } catch (err) { debug('pw:submitted', err.message); } });
  ipcMain.on('ov:pwPick', fromOverlay((i) => pwPick(Number(i))));
  ipcMain.on('ov:permAnswer', fromOverlay((id, answer, remember) => askAnswer(Number(id), String(answer), !!remember)));
  ipcMain.on('ov:pwSave', fromOverlay((action, username) => pwSaveAction(String(action), username)));
  ipcMain.on('ov:pwReuse', fromOverlay((action) => { if (overlayMode === 'pwreuse') pwReuseAction(String(action)); }));
  ipcMain.on('ov:pwManage', fromOverlay(() => { closeOverlay(false); openPasswords(); }));
  const fromPasswordsPage = (fn) => (e, ...a) => {
    let url = '';
    try { url = e.senderFrame ? e.senderFrame.url : ''; } catch { /* ignore */ }
    if (!url.startsWith('vanta://passwords/') || e.senderFrame !== e.sender.mainFrame || !tabByWc.has(e.sender.id)) return undefined;
    return fn(e, ...a);
  };
  ipcMain.handle('passwords:action', fromPasswordsPage((_e, name, arg) => passwordsAction(String(name), arg)));

  ipcMain.on('yt:blocked', (e, n) => {
    const tab = tabByWc.get(e.sender.id);
    n = Math.min(10, Math.max(0, Math.floor(Number(n) || 0)));
    if (!tab || !n) return;
    data.stats.blocked += n;
    data.stats.ytAds = (data.stats.ytAds || 0) + n;
    tab.blocked = (tab.blocked || 0) + n;
    saveSoon(); pushStateSoon();
  });
  const frameUrlOf = (e) => { try { return e.senderFrame ? e.senderFrame.url : ''; } catch { return ''; } };
  ipcMain.on('fp:config', (e) => {
    let top = '';
    try { top = (e.senderFrame && e.senderFrame.top && e.senderFrame.top.url) || e.sender.getURL(); } catch { /* ignore */ }
    if (!top || top === 'about:blank') { try { top = e.sender.getURL(); } catch { /* ignore */ } }
    const web = /^https?:/.test(top);
    const up = web && shieldsUpFor(top);
    const google = isGoogleSignin(top) || isGoogleSignin(frameUrlOf(e));
    const enabled = settings().fingerprint && up && !google;
    let frameUrl = '';
    try { frameUrl = e.senderFrame ? e.senderFrame.url : ''; } catch { /* ignore */ }
    const ytHost = /^https:\/\/([a-z0-9-]+\.)?(youtube\.com|youtube-nocookie\.com)(\/|$)/i;
    const yt = settings().adblock && settings().youtubeShield && up && (ytHost.test(frameUrl) || ytHost.test(top));
    // Google's "Before you continue" cookie dialog pauses YouTube until it's answered, and the
    // annoyance filters hide it, which left videos black. Vanta answers it with "Reject all".
    const consentHost = /^https:\/\/([a-z0-9-]+\.)?(youtube\.com|consent\.google\.[a-z.]+)(\/|$)/i;
    const consent = settings().annoyances !== false && up && consentHost.test(frameUrl) && (!e.senderFrame || e.senderFrame === e.sender.mainFrame);
    e.returnValue = { enabled, seed: enabled ? fpSeedFor(top) : 0, gpc: settings().gpc, yt, consent, adScripts: adScriptsFor(e, frameUrl, top), hiding: hidingFor(frameUrl, top) };
  });

  ipcMain.handle('page:stats', fromVantaPage(() => {
    const s = settings();
    return {
      ...data.stats, adblock: s.adblock, blockerReady: !!blocker, theme: theme(),
      ntp: {
        season: seasonInfo(),
        widgets: { weather: s.ntpWeather, todo: s.ntpTodo, focus: s.ntpFocus, notes: s.ntpNotes },
        clock: s.ntpClock, topSites: s.ntpTopSites, stats: s.ntpStats, tips: s.ntpTips, aurora: s.ntpAurora,
        wallpaper: s.ntpWallpaper, wallColors: s.ntpWallColors, wallUrl: s.ntpWallpaper === 'image' ? wallpaperUrl() : '', dim: s.ntpDim,
        name: s.ntpName, motion: s.motion, clock24: s.ntpClock24, greeting: s.ntpGreeting, search: s.ntpSearch,
        base: look().bg, light: !!look().light,
      },
    };
  }));

  // ── Settings page API: only vanta://settings (loaded in a tab) can call these ──
  const fromSettingsPage = (fn) => (e, ...a) => {
    let url = '';
    try { url = e.senderFrame ? e.senderFrame.url : ''; } catch { /* ignore */ }
    if (!url.startsWith('vanta://settings/') || !tabByWc.has(e.sender.id)) return undefined;
    return fn(e, ...a);
  };
  ipcMain.handle('settings:get', fromSettingsPage(() => settingsSnapshot()));
  ipcMain.handle('settings:set', fromSettingsPage((_e, key, value) => {
    const ok = setSetting(String(key), value);
    if (ok && ['adblock', 'httpsOnly', 'block3pCookies', 'stripParams', 'gpc', 'fingerprint'].includes(key)) {
      for (const t of tabs) if (t.view && /^https?:/.test(t.url)) t.view.webContents.reload();
    }
    return ok;
  }));
  ipcMain.handle('settings:action', fromSettingsPage(async (_e, name, arg) => {
    let r;
    try { r = await settingsAction(String(name), arg); } catch (e) { console.error('settings:', e); r = { ok: false, error: `That didn’t work: ${e.message}` }; }
    broadcastSettings();
    return r;
  }));
  // Only the shortcuts you added yourself: sites you visit (or bookmark) never show up here on their own.
  ipcMain.handle('page:topSites', fromVantaPage(() =>
    data.shortcuts.map((s) => ({ id: s.id, url: s.url, title: s.title, host: getHostname(s.url) || '', custom: true }))));
  ipcMain.handle('page:engine', fromVantaPage(() => (ENGINES[settings().searchEngine] || ENGINES.duckduckgo).name));
  ipcMain.on('page:go', fromVantaPage((e, text) => {
    const tab = tabByWc.get(e.sender.id);
    const url = resolveInput(text);
    if (tab && url) { tab.url = url; e.sender.loadURL(url).catch(() => {}); }
  }));
  ipcMain.on('page:allowHttp', fromVantaPage((e, url) => {
    // Only the HTTPS-Only warning page may grant an HTTP exception, and only for the site it shows.
    const frameUrl = e.senderFrame ? e.senderFrame.url : '';
    if (!frameUrl.startsWith('vanta://error/')) return;
    let shown = '';
    try { const q = new URL(frameUrl).searchParams; if (q.get('https') === '1') shown = q.get('url') || ''; } catch { /* ignore */ }
    if (!shown || shown !== url || !/^http:\/\//i.test(url)) return;
    const host = getHostname(url);
    if (host) httpExceptions.add(host);
  }));
  ipcMain.handle('page:allowDanger', fromVantaPage((e, url) => {
    // Only the dangerous-site warning may make an exception, only for the site it shows, until restart.
    const frameUrl = e.senderFrame ? e.senderFrame.url : '';
    if (!frameUrl.startsWith('vanta://error/')) return;
    let shown = '', kind = '';
    try { const q = new URL(frameUrl).searchParams; kind = q.get('danger') || ''; if (kind) shown = q.get('url') || ''; } catch { /* ignore */ }
    if (!shown || shown !== url || !/^https?:\/\//i.test(url)) return;
    const host = getHostname(url);
    if (!host) return;
    if (kind === 'lookalike') { // a lookalike you chose to open: remembered, so it doesn't nag you again
      const site = getDomain(host) || host;
      if (!data.lookalikeOk.includes(site)) data.lookalikeOk.push(site);
      saveSoon();
    } else dangerExceptions.add(host);
  }));
  const fromReader = (fn) => (e, ...a) => ((e.senderFrame ? e.senderFrame.url : '').startsWith('vanta://reader/') ? fn(e, ...a) : null);
  ipcMain.handle('page:readerArticle', fromReader((e) => {
    let id = '';
    try { id = new URL(e.senderFrame.url).searchParams.get('id') || ''; } catch { /* ignore */ }
    const r = readerStore.get(id);
    const s = settings();
    return r ? { url: r.url, ...r.article, prefs: { theme: s.readerTheme, font: s.readerFont, size: s.readerSize } } : null;
  }));
  ipcMain.on('page:readerPrefs', fromReader((_e, p) => {
    if (!p || typeof p !== 'object') return;
    for (const [k, key] of [['theme', 'readerTheme'], ['font', 'readerFont'], ['size', 'readerSize']]) if (p[k] !== undefined && validSetting(key, p[k])) setSetting(key, p[k]);
  }));
  ipcMain.on('page:readerExit', fromReader((e) => { const tb = tabByWc.get(e.sender.id); if (tb) toggleReader(tb); }));
  ipcMain.on('page:hideTopSite', fromVantaPage((_e, url) => { data.hiddenTopSites.push(url); saveSoon(); }));
  // vanta://history (Ctrl+H)
  const fromHistoryPage = (fn) => (e, ...a) => ((e.senderFrame ? e.senderFrame.url : '').startsWith('vanta://history/') ? fn(e, ...a) : null);
  ipcMain.handle('page:history', fromHistoryPage(() => [...historyMap.values()]
    .sort((a, b) => b.lastVisit - a.lastVisit).slice(0, 20000)
    .map((h) => ({ url: h.url, title: h.title || '', lastVisit: h.lastVisit || 0, visits: h.visits || 1 }))));
  ipcMain.on('page:historyRemove', fromHistoryPage((_e, url) => { if (historyMap.delete(String(url))) saveSoon(); }));
  // Custom new tab shortcuts — only the new tab page may change them.
  const fromNewTab = (fn) => fromVantaPage((e, ...a) => { if ((e.senderFrame ? e.senderFrame.url : '').startsWith(NEWTAB)) return fn(e, ...a); return { ok: false, message: 'Not allowed' }; });
  ipcMain.handle('page:shortcutSave', fromNewTab((_e, s) => {
    s = s && typeof s === 'object' ? s : {};
    let raw = String(s.url || '').trim();
    if (!raw) return { ok: false, field: 'url', message: 'Enter a web address.' };
    if (!/^[a-z][a-z0-9+.-]*:/i.test(raw)) raw = `https://${raw}`;
    let u;
    try { u = new URL(raw); } catch { return { ok: false, field: 'url', message: 'That doesn’t look like a web address.' }; }
    if (!/^https?:$/.test(u.protocol) || !u.hostname || (!u.hostname.includes('.') && !isLocalHost(u.hostname))) {
      return { ok: false, field: 'url', message: 'Use a website address, like youtube.com or https://example.com' };
    }
    const title = (String(s.title || '').trim() || (getHostname(u.href) || '').replace(/^www\./, '')).slice(0, 40);
    const existing = s.id ? data.shortcuts.find((x) => x.id === s.id) : null;
    if (existing) { existing.title = title; existing.url = u.href; }
    else {
      if (data.shortcuts.length >= 24) return { ok: false, message: 'You can have up to 24 shortcuts.' };
      data.shortcuts.push({ id: `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, title, url: u.href });
    }
    data.hiddenTopSites = data.hiddenTopSites.filter((h) => getHostname(h) !== getHostname(u.href));
    saveSoon(); broadcastSettings();
    return { ok: true };
  }));
  // The new tab page's own right-click menu on a shortcut tile.
  // "Customize" panel on the new tab page: wallpaper, darkening, theme and colors, right where you see them.
  const NTP_CUSTOM_KEYS = new Set(['ntpWallpaper', 'ntpDim', 'themeBase', 'accent', 'ntpAurora', 'ntpWeather', 'ntpTodo', 'ntpFocus', 'ntpNotes']);
  ipcMain.handle('page:customGet', fromNewTab(() => {
    const s = settings();
    return {
      wallpaper: s.ntpWallpaper, wallColors: s.ntpWallColors, theme: theme(), base: look().bg, light: !!look().light, dim: s.ntpDim, themeBase: lookId(), accent: s.accent, aurora: s.ntpAurora !== false, widgets: { ntpWeather: s.ntpWeather, ntpTodo: s.ntpTodo, ntpFocus: s.ntpFocus, ntpNotes: s.ntpNotes }, hasImage: !!wallpaperFile(), imageUrl: wallpaperUrl(),
      season: seasonInfo(),
      themes: offered('themeBase', THEMES).map(([id, t]) => ({ id, season: isSeasonal('themeBase', id), name: t.name, bg: t.bg, bg3: t.bg3 })),
      accents: offered('accent', ACCENTS).filter(([id]) => id !== 'custom').map(([id, a]) => ({ id, season: isSeasonal('accent', id), name: a.name, a: a.a, b: a.b })),
    };
  }));
  ipcMain.handle('page:customSet', fromNewTab((_e, key, value) => {
    key = String(key);
    if (key === 'wallColors') return setWallColors(value);
    if (key === 'season') return ['on', 'back', 'seen'].includes(value) && seasonAction(value);
    if (!NTP_CUSTOM_KEYS.has(key)) return false;
    const ok = setSetting(key, value);
    if (ok) broadcastSettings();
    return ok;
  }));
  // YouTube tools
  ipcMain.on('yt:config', (e) => { e.returnValue = fromYoutube(e) ? ytConfig() : null; });
  ipcMain.handle('yt:segments', (e, id) => {
    if (!fromYoutube(e) || !Object.values(ytConfig().skip).some(Boolean)) return [];
    if (!segments) segments = new Segments((u, o) => tabSes.fetch(u, o)); // through the VPN when it's on
    return segments.get(String(id));
  });
  ipcMain.on('yt:set', (e, key, value) => { if (fromYoutube(e) && /^yt(Skip|Hide)/.test(String(key))) setSetting(String(key), value); });
  ipcMain.on('yt:skipped', (e, s) => { if (fromYoutube(e) && Number.isFinite(s) && s > 0 && s < 7200) { data.stats.skipped = (Number(data.stats.skipped) || 0) + Math.round(s); saveSoon(); } });
  // Widgets on the new tab page. Private tabs don't show them.
  const widgets = new Widgets({
    data: data.widgets, fetch: (u, o) => tabSes.fetch(u, o),
    save: (w) => { data.widgets = w; saveSoon(); },
    changed: () => { for (const t of tabs) if (t.view && !t.private && t.url.startsWith(NEWTAB)) t.view.webContents.send('widgets:changed'); },
    done: (kind) => {
      const text = kind === 'focus' ? 'Focus time is over. Take a break.' : 'Break’s over. Ready for another one?';
      if (ui && !ui.isDestroyed()) { ui.send('ui:toast', text); ui.send('ui:sound', 'done'); }
      if (!settings().dnd && !(win && win.isFocused()) && Notification.isSupported()) { const n = new Notification({ title: 'Focus timer', body: text, silent: true }); n.on('click', () => { if (win) { win.show(); win.focus(); } }); n.show(); }
    },
  });
  const forWidgets = (fn) => fromNewTab((e, ...a) => { const t = tabByWc.get(e.sender.id); return t && !t.private ? fn(...a) : null; });
  ipcMain.handle('page:widgets', forWidgets(() => widgets.view()));
  ipcMain.handle('page:widgetAct', forWidgets((name, a) => widgets.act(String(name), a)));
  ipcMain.handle('page:widgetCity', forWidgets((name) => widgets.setCity(name)));
  ipcMain.handle('page:widgetWeather', forWidgets(() => widgets.getWeather()));
  ipcMain.handle('page:customUpload', fromNewTab(async () => { const r = await uploadWallpaper(); broadcastSettings(); return r; }));
  ipcMain.on('page:tileAction', fromNewTab((e, action, url) => {
    url = String(url || '');
    if (!/^https?:\/\//i.test(url)) return;
    const tab = tabByWc.get(e.sender.id);
    const opt = { private: !!(tab && tab.private), partition: tab && tab.partition };
    switch (String(action)) {
      case 'newTab': createTab(url, { afterActive: true, background: true, ...opt }); break;
      case 'split': { const n = createTab(url, { afterActive: true, background: true, ...opt }); splitWith(n.id); break; }
      case 'private': createTab(url, { afterActive: true, private: true }); break;
      case 'copy': clipboard.writeText(url); break;
      case 'copyClean': clipboard.writeText(stripTracking(url) || url); break;
      default: break;
    }
  }));
  ipcMain.handle('page:shortcutOrder', fromNewTab((_e, ids) => {
    if (!Array.isArray(ids)) return { ok: false };
    const at = new Map(ids.slice(0, 100).map((id, i) => [String(id), i]));
    // One added in another window meanwhile keeps its place at the end.
    data.shortcuts = data.shortcuts.map((s, i) => [at.has(s.id) ? at.get(s.id) : 1000 + i, s]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    saveSoon(); broadcastSettings();
    return { ok: true };
  }));
  ipcMain.handle('page:shortcutRemove', fromNewTab((_e, id) => {
    data.shortcuts = data.shortcuts.filter((x) => x.id !== String(id));
    saveSoon(); broadcastSettings();
    return { ok: true };
  }));
}

// ───────────────────────────── lifecycle ─────────────────────────────
function startSleepTimer() {
  setInterval(() => {
    const mins = settings().tabSleepMinutes;
    if (!mins) return;
    const cutoff = Date.now() - mins * 60e3;
    for (const t of tabs) if (t.view && t.lastActive < cutoff) sleepTab(t);
  }, 60e3);
}

// Settings that must be applied before Chromium starts.
// Web page cache: at most 500 MB per profile (Chromium's own limit grows with your free disk space and can
// reach many GB). Pages still load from cache; the oldest entries are dropped first.
app.commandLine.appendSwitch('disk-cache-size', String(500 * 1024 * 1024));
// Compatibility mode: graphics acceleration off, for PCs whose graphics driver can't draw Vanta's window
// (seen on older Windows 10 PCs). Turned on automatically when the window can't be drawn, and remembered.
const COMPAT_FILE = path.join(PROFILE_BASE, 'compatibility-mode');
const compatMode = process.argv.includes('--vanta-compat') || fs.existsSync(COMPAT_FILE);
if (compatMode) app.disableHardwareAcceleration();
try {
  const early = JSON.parse(fs.readFileSync(DATA_FILE(), 'utf8').replace(/^﻿/, ''));
  if (early && early.settings && early.settings.forceDark === true) app.commandLine.appendSwitch('enable-features', 'WebContentsForceDark');
} catch { /* first run or unreadable: defaults */ }

// ── Automatic updates ─────────────────────────────────────────────
// The installed app checks the release feed (set by "publish" in package.json) shortly after start
// and every few hours, downloads new versions in the background and installs them when Vanta closes,
// or right away from "Restart to update". Installers are checked against the SHA-512 in latest.yml.
const UPDATE_EVERY = 4 * 60 * 60 * 1000;
let updater = null;
let updaterTimer = null;
let installingUpdate = false;
let lastUpdateStatus = 'idle';
const updateState = { status: 'idle', version: null, percent: 0, error: null, checkedAt: 0, manual: false };
function updateChanged() {
  if (ui && !ui.isDestroyed()) ui.send('ui:update', { status: updateState.status, version: updateState.version });
  // Settings re-reads its snapshot on this (status changes only, not every progress tick).
  if (updateState.status === lastUpdateStatus) return;
  lastUpdateStatus = updateState.status;
  for (const wc of webContents.getAllWebContents()) {
    if (!wc.isDestroyed() && wc.getURL().startsWith('vanta://settings')) wc.send('settings:changed');
  }
}
// Every update must carry a signature (vantaSignature in latest.yml) made with the release key, which
// never leaves the developer's PC (scripts/sign-update.js). So someone who took over the download
// server still couldn't push a fake update: the checksum next to the file proves nothing on its own.
let pendingUpdateInfo = null;
const UPDATE_PUBLIC_KEY = (!app.isPackaged && process.env.VANTA_UPDATE_PUBKEY) || require('./update-key');
async function verifyUpdateFile(file) {
  const info = pendingUpdateInfo || (updater && updater.updateInfoAndProvider && updater.updateInfoAndProvider.info);
  if (!info || !info.version) return 'no information about this update';
  if (typeof info.vantaSignature !== 'string' || !info.vantaSignature) return 'the update isn’t signed';
  const sha512 = await new Promise((resolve, reject) => {
    const h = crypto.createHash('sha512');
    fs.createReadStream(file).on('data', (c) => h.update(c)).on('error', reject).on('end', () => resolve(h.digest('base64')));
  });
  try {
    const ok = crypto.verify(null, Buffer.from(`vanta-update\n${info.version}\n${sha512}`, 'utf8'), crypto.createPublicKey(UPDATE_PUBLIC_KEY), Buffer.from(info.vantaSignature, 'base64'));
    return ok ? null : 'the update’s signature doesn’t match';
  } catch (e) { return `the update’s signature couldn’t be checked (${e.message})`; }
}
// "0.9.2-beta" < "0.9.4-beta" < "0.9.4"; -1, 0 or 1.
function compareVersions(a, b) {
  const p = (v) => { const [main, pre = ''] = String(v || '').split('-'); return { n: main.split('.').map((x) => Number(x) || 0), pre }; };
  const x = p(a), y = p(b);
  for (let i = 0; i < 3; i++) if ((x.n[i] || 0) !== (y.n[i] || 0)) return (x.n[i] || 0) < (y.n[i] || 0) ? -1 : 1;
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1; if (!y.pre) return -1;
  return x.pre < y.pre ? -1 : 1;
}
// The updater leaves a downloaded installer in <LocalAppData>/vanta-updater/pending even after it's been
// installed (or skipped). Remove it once it's not newer than the running version. installer.exe and
// current.blockmap next to it are kept on purpose: they let the next update download only what changed.
function cleanUpdaterCache(dir) {
  const pending = path.join(dir, 'pending');
  let info = null;
  try { info = JSON.parse(fs.readFileSync(path.join(pending, 'update-info.json'), 'utf8')); } catch { /* none */ }
  let names = [];
  try { names = fs.readdirSync(pending); } catch { return 0; }
  const m = info && /^Vanta-Setup-(.+)\.exe$/.exec(String(info.fileName || ''));
  const keep = m && compareVersions(m[1], app.getVersion()) > 0 ? info.fileName : null; // a real, newer download waiting to install
  let freed = 0;
  for (const n of names) {
    if (keep && (n === keep || n === 'update-info.json' || n === 'current.blockmap')) continue;
    const f = path.join(pending, n);
    // A download in progress writes temp-<name> (and a fresh current.blockmap): leave anything that recent alone.
    if (!keep && (n.startsWith('temp-') || n === 'current.blockmap')) { try { if (Date.now() - fs.statSync(f).mtimeMs < 10 * 60000) continue; } catch { continue; } }
    try { freed += fs.statSync(f).size; fs.rmSync(f, { recursive: true, force: true }); } catch { /* in use: next time */ }
  }
  if (freed) debug('updater cache: freed', Math.round(freed / 1048576), 'MB');
  return freed;
}
// ── Your data: export everything, or delete everything ──
const PRIVACY_URL = 'https://vanta-browser-iota.vercel.app/privacy';
function openPrivacy() { createTab(PRIVACY_URL, { afterActive: true }); }
const bookmarksFileHtml = () => '<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n'
  + `    <DT><H3 PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3>\n    <DL><p>\n${bookmarksToHtml(data.bookmarks, 2)}    </DL><p>\n</DL><p>\n`;
const EXPORT_README = (withPw) => `Your Vanta data
===============

Everything Vanta keeps about you in this profile, exported ${new Date().toLocaleString()}.

vanta-data.json   Your settings, bookmarks, history, open tabs, workspaces, sidebar apps,
                  new tab shortcuts, site permissions and exceptions, VPN servers, download
                  list, installed extensions and privacy statistics (JSON, readable in any
                  text editor).
bookmarks.html    Your bookmarks, in the format every browser can import.
${withPw ? 'passwords.csv     Your saved passwords IN PLAIN TEXT. Keep this file safe and delete it\n                  when you no longer need it.\n' : ''}files\\            Your own wallpaper, fonts and profile picture, if you added any.

Not included: cookies and site data. They are sign-in keys for websites, not something
you can read or use elsewhere.${withPw ? '' : ' Saved passwords are only included if you tick the\nbox when exporting (Settings > Bookmarks & data > Export my data).'}

Privacy policy: ${PRIVACY_URL}
`;
async function exportAllData() {
  const c = await dialog.showMessageBox(win, {
    type: 'info', buttons: ['Export…', 'Cancel'], defaultId: 0, cancelId: 1, noLink: true,
    message: 'Export your Vanta data?',
    detail: 'Saves a folder with your settings, bookmarks, history, open tabs, workspaces, sidebar apps, site permissions, VPN servers, download list and extensions, plus your own wallpaper, fonts and profile picture. Cookies aren’t included: they’re sign-in keys for sites, not something you can use elsewhere.',
    checkboxLabel: 'Also include my saved passwords (in plain text)', checkboxChecked: false,
  });
  if (c.response !== 0) return false;
  const withPw = !!c.checkboxChecked;
  if (withPw && !(await verifyUser('Vanta wants to export your saved passwords'))) return false;
  const pick = await dialog.showOpenDialog(win, { title: 'Choose where to save your data', defaultPath: app.getPath('documents'), properties: ['openDirectory', 'createDirectory'] });
  if (pick.canceled || !pick.filePaths || !pick.filePaths[0]) return false;
  saveNow(); // so history and open tabs are current
  const day = new Date().toISOString().slice(0, 10);
  let dir = path.join(pick.filePaths[0], `Vanta data ${day}`);
  let pwOk = false; // passwords really written to passwords.csv
  for (let n = 2; fs.existsSync(dir); n++) dir = path.join(pick.filePaths[0], `Vanta data ${day} (${n})`);
  try {
    fs.mkdirSync(dir, { recursive: true });
    const d = JSON.parse(JSON.stringify(data));
    delete d.window; // where the window was on screen: not about you
    if (d.vpn && Array.isArray(d.vpn.servers)) {
      const byId = new Map(data.vpn.servers.map((s) => [s.id, s]));
      d.vpn.servers = d.vpn.servers.map((s) => {
        const { pass, ...rest } = s;
        if (!pass) return rest;
        return { ...rest, password: withPw ? vpnSecret(byId.get(s.id)) : '(saved; tick “include my saved passwords” to export it)' };
      });
    }
    let pwNote = 'Not included. Tick “Also include my saved passwords” when exporting to get them in passwords.csv.';
    if (withPw) {
      const pv = getVault();
      if (pv.error || !pv.available()) pwNote = 'Your saved passwords couldn’t be opened, so they aren’t included.';
      else { fs.writeFileSync(path.join(dir, 'passwords.csv'), pv.toCsv()); pwOk = true; pwNote = `${pv.entries.length} saved passwords, in passwords.csv (plain text).`; }
    }
    let extensions = [];
    try { extensions = sesExt().getAllExtensions().map((x) => ({ id: x.id, name: x.name, version: x.version })); } catch { /* none */ }
    const me = currentProfile();
    const out = {
      about: 'Everything Vanta stores about you in this profile. See README.txt.',
      exportedAt: new Date().toISOString(),
      profile: { name: me.name, color: me.color },
      savedPasswords: pwNote,
      downloads: downloads.filter((x) => x.state !== 'progressing').map((x) => ({ file: x.name, savedTo: x.path, state: x.state })),
      extensions,
      ...d,
    };
    fs.writeFileSync(path.join(dir, 'vanta-data.json'), JSON.stringify(out, null, 2));
    fs.writeFileSync(path.join(dir, 'bookmarks.html'), bookmarksFileHtml());
    const files = path.join(dir, 'files');
    for (const [from, name] of [[WALL_DIR(), 'Wallpaper'], [FONT_DIR(), 'Fonts']]) {
      try { if (fs.readdirSync(from).length) fs.cpSync(from, path.join(files, name), { recursive: true }); } catch { /* none */ }
    }
    try { if (fs.existsSync(avatarFile(PROFILE_ID))) { fs.mkdirSync(files, { recursive: true }); fs.copyFileSync(avatarFile(PROFILE_ID), path.join(files, 'profile-picture.png')); } } catch { /* none */ }
    fs.writeFileSync(path.join(dir, 'README.txt'), EXPORT_README(pwOk).replace(/\n/g, '\r\n'));
  } catch (e) {
    return { ok: false, error: `Couldn’t save your data there: ${e.code || e.message}` };
  }
  shell.openPath(dir);
  return { ok: true, folder: dir, passwords: pwOk, passwordsFailed: withPw && !pwOk };
}
async function deleteAllData() {
  const profiles = readProfiles().list;
  const many = profiles.length > 1;
  const me = currentProfile();
  const buttons = many ? [`Delete “${me.name}” only`, 'Delete all profiles', 'Cancel'] : ['Delete all my data', 'Cancel'];
  const cancel = buttons.length - 1;
  const r = await dialog.showMessageBox(win, {
    type: 'warning', buttons, defaultId: cancel, cancelId: cancel, noLink: true,
    message: 'Delete all your Vanta data?',
    detail: `This deletes your bookmarks, history, saved passwords, cookies and site data (you’ll be signed out of every site), open tabs, extensions, settings, sidebar apps, workspaces, VPN servers, wallpaper, fonts and profile picture from this PC.${many ? ` You have ${profiles.length} profiles: delete just this one (“${me.name}”), or all of them.` : ''} Files you downloaded stay where they are.\n\nVanta restarts to finish. This can’t be undone, so export your data first if you want a copy.${userDataArg ? `\n\nData folder: ${PROFILE_BASE}` : ''}`,
  });
  if (r.response === cancel) return false;
  const scope = many && r.response === 1 ? 'all' : (many ? 'profile' : 'all');
  if (!safeDataFolder(PROFILE_BASE)) return { ok: false, error: 'Vanta’s data is in a folder it won’t empty for safety. Close Vanta and delete your data folder yourself.' };
  if (scope === 'all') {
    const open = profiles.filter((p) => p.id !== PROFILE_ID && profileRunning(p.id));
    if (open.length) return { ok: false, error: `Close the other Vanta window${open.length > 1 ? 's' : ''} first (${open.map((p) => `“${p.name}”`).join(', ')}), then try again.` };
  }
  if (!(await verifyUser('Vanta wants to delete all your data'))) return false;
  try { fs.writeFileSync(WIPE_FILE, JSON.stringify({ scope, id: PROFILE_ID, pid: process.pid, at: Date.now() })); } catch (e) {
    return { ok: false, error: `Couldn’t start deleting: ${e.code || e.message}` };
  }
  restartToWipe(scope);
  return { ok: true, scope };
}
function restartToWipe(scope) {
  sessionFrozen = true; // nothing more is written; it's all going
  const args = process.argv.slice(1).filter((a) => !a.startsWith('--profile=') && !/^https?:/i.test(a) && !a.startsWith('--inspect'));
  args.push(`--profile=${scope === 'all' ? 'default' : PROFILE_ID}`);
  setTimeout(() => { app.relaunch({ args }); app.exit(0); }, 300);
}
app.whenReady().then(() => setTimeout(async () => {
  if (!wipeOutcome) return;
  const o = wipeOutcome; wipeOutcome = null;
  if (o.stale) {
    if (!win || win.isDestroyed()) return;
    const when = o.at ? new Date(o.at).toLocaleString() : 'earlier';
    const r = await dialog.showMessageBox(win, {
      type: 'warning', buttons: ['Delete my data', 'Keep my data'], defaultId: 1, cancelId: 1, noLink: true,
      message: 'Finish deleting your Vanta data?',
      detail: `On ${when}, you asked Vanta to delete ${o.scope === 'all' ? 'all your data, in every profile' : 'this profile’s data'}, but it couldn’t finish then. Delete it now? Vanta restarts to do it. This can’t be undone.`,
    }).catch(() => ({ response: 1 }));
    if (r.response !== 0) { try { fs.rmSync(WIPE_FILE, { force: true }); } catch { /* ignore */ } return; }
    try { fs.writeFileSync(WIPE_FILE, JSON.stringify({ scope: o.scope, id: PROFILE_ID, pid: process.pid, at: Date.now() })); } catch { return; }
    restartToWipe(o.scope);
    return;
  }
  const opts = o.postponed
    ? { type: 'warning', message: 'Your Vanta data isn’t deleted yet', detail: 'Another Vanta window was still open. Close every Vanta window, then start Vanta again to finish deleting.' }
    : o.failed.length
      ? { type: 'warning', message: 'Some of your Vanta data couldn’t be deleted', detail: `Windows kept these in use: ${o.failed.slice(0, 6).join(', ')}. Restart your PC, then use Delete all my data again.` }
      : { type: 'info', message: 'Your Vanta data was deleted', detail: o.scope === 'all' ? 'Vanta is now just like a fresh install.' : 'This profile is now empty, just like a new one.' };
  if (win && !win.isDestroyed()) dialog.showMessageBox(win, { ...opts, buttons: ['OK'], noLink: true }).catch(() => {});
}, 2500));

// ── Clear Bloat: frees space taken by files Vanta can always download or rebuild again ──
// Web cache, compiled script cache, sites' offline caches (CacheStorage), GPU shader caches and update
// installers that are already installed. Logins, history, passwords, bookmarks, settings, extensions and
// sites' own storage (IndexedDB, local storage, service workers) are never touched.
const BLOAT_DIRS = ['Cache', 'Code Cache', 'GPUCache', 'GrShaderCache', 'ShaderCache', 'DawnGraphiteCache', 'DawnWebGPUCache', path.join('Service Worker', 'CacheStorage')];
async function dirBytes(dir) {
  let entries;
  try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return 0; }
  let total = 0;
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) total += await dirBytes(p);
    else if (e.isFile()) { try { total += (await fs.promises.stat(p)).size; } catch { /* gone */ } }
  }
  return total;
}
function partitionNames() {
  try { return fs.readdirSync(path.join(app.getPath('userData'), 'Partitions'), { withFileTypes: true }).filter((d) => d.isDirectory() && /^[a-z0-9-]{1,80}$/.test(d.name)).map((d) => d.name); } catch { return []; }
}
async function measureBloat() {
  const base = app.getPath('userData');
  const roots = [base, ...partitionNames().map((n) => path.join(base, 'Partitions', n))];
  let total = 0;
  for (const r of roots) for (const d of BLOAT_DIRS) total += await dirBytes(path.join(r, d));
  return total;
}
const updaterCacheDir = () => (process.env.LOCALAPPDATA && (app.isPackaged || process.env.VANTA_UPDATE_URL)
  ? path.join(process.env.LOCALAPPDATA, process.env.VANTA_UPDATE_URL ? 'vanta-updtest-cache' : 'vanta-updater') : null);
let bloatInfo = { bytes: null, at: 0, busy: false };
function refreshBloatSize(force = false) {
  if (bloatInfo.busy || (!force && Date.now() - bloatInfo.at < 30000)) return;
  bloatInfo.busy = true;
  measureBloat().then((b) => { const changed = b !== bloatInfo.bytes; bloatInfo.bytes = b; bloatInfo.at = Date.now(); if (changed) broadcastSettings(); })
    .catch(() => {}).finally(() => { bloatInfo.busy = false; });
}
let clearingBloat = null;
function clearBloat() {
  if (clearingBloat) return clearingBloat;
  clearingBloat = (async () => {
    const before = await measureBloat();
    // Every part of this profile, including apps with their own sign-in that aren't open right now.
    const sessions = new Set([session.defaultSession, ...hardened, ...partitionNames().map((n) => session.fromPartition(`persist:${n}`))]);
    for (const ses of sessions) {
      await ses.clearCache().catch(() => {});
      await ses.clearCodeCaches({}).catch(() => {});
      await ses.clearStorageData({ storages: ['cachestorage', 'shadercache'] }).catch(() => {});
    }
    let updates = 0;
    const u = updaterCacheDir();
    if (u && !['checking', 'downloading'].includes(updateState.status)) { try { updates = cleanUpdaterCache(u); } catch { /* ignore */ } }
    const after = await measureBloat();
    bloatInfo = { bytes: after, at: Date.now(), busy: false };
    broadcastSettings();
    return { ok: true, freed: Math.max(0, before - after) + updates, left: after };
  })().finally(() => { clearingBloat = null; });
  return clearingBloat;
}
function setupUpdater() {
  const testFeed = process.env.VANTA_UPDATE_URL; // local testing of the update flow only
  if (!app.isPackaged && !testFeed) return;
  // Same folder electron-updater uses (%LOCALAPPDATA%\vanta-updater); tests use their own.
  if (process.env.LOCALAPPDATA) { try { cleanUpdaterCache(path.join(process.env.LOCALAPPDATA, testFeed ? 'vanta-updtest-cache' : 'vanta-updater')); } catch { /* ignore */ } }
  try { ({ autoUpdater: updater } = require('electron-updater')); } catch (e) { debug('updater unavailable', e.message); return; }
  updater.verifySignature = (file) => verifyUpdateFile(file); // replaces the Windows code-signing check (Vanta isn't code-signed yet)
  updater.logger = { info: (m) => debug('[update]', m), warn: (m) => debug('[update]', m), error: (m) => debug('[update]', m), debug: () => {} };
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.allowDowngrade = false;
  updater.allowPrerelease = false;
  updater.disableWebInstaller = true;
  if (testFeed) { updater.forceDevUpdateConfig = !app.isPackaged; updater.setFeedURL({ provider: 'generic', url: testFeed }); }
  updater.on('checking-for-update', () => { Object.assign(updateState, { status: 'checking', error: null }); updateChanged(); });
  updater.on('update-not-available', () => {
    Object.assign(updateState, { status: 'latest', checkedAt: Date.now() });
    if (updateState.manual && ui) ui.send('ui:toast', 'Vanta is up to date');
    updateState.manual = false; updateChanged();
  });
  updater.on('update-available', (info) => { pendingUpdateInfo = info; Object.assign(updateState, { status: 'downloading', version: info.version, percent: 0, checkedAt: Date.now() }); updateChanged(); });
  updater.on('download-progress', (p) => { updateState.percent = Math.round(p.percent || 0); updateChanged(); });
  updater.on('update-downloaded', (info) => {
    Object.assign(updateState, { status: 'ready', version: info.version, percent: 100 });
    if (ui) ui.send('ui:toast', 'A Vanta update is ready. Restart from the ⋮ menu to update.');
    updateState.manual = false; updateChanged();
  });
  updater.on('error', (err) => {
    const msg = String((err && err.message) || err).split('\n')[0].slice(0, 200);
    debug('[update] error', msg);
    Object.assign(updateState, { status: 'error', error: msg, checkedAt: Date.now() });
    if (updateState.manual && ui) ui.send('ui:toast', 'Couldn’t check for updates. Try again later.');
    updateState.manual = false; updateChanged();
  });
  setTimeout(() => checkForUpdates(false), 15000);
  updaterTimer = setInterval(() => checkForUpdates(false), UPDATE_EVERY);
}
function checkForUpdates(manual) {
  if (!updater) { if (manual && ui) ui.send('ui:toast', 'Updates work in the installed version of Vanta'); return; }
  if (!manual && !settings().autoUpdate) return;
  if (['checking', 'downloading', 'ready'].includes(updateState.status)) {
    if (manual && ui) ui.send('ui:toast', { ready: 'A Vanta update is ready. Restart to update.', downloading: 'An update is downloading already.', checking: 'Checking for updates…' }[updateState.status]);
    if (manual && updateState.status === 'checking') updateState.manual = true; // say how it ends
    return;
  }
  updateState.manual = !!manual;
  updater.autoDownload = true;
  updater.checkForUpdates().catch(() => { /* reported through the 'error' event */ });
}
function installUpdate() {
  if (!updater || updateState.status !== 'ready') return;
  installingUpdate = true;
  try { saveNow(); } catch { /* ignore */ }
  // Silent install into the same folder, then start Vanta again.
  setImmediate(() => updater.quitAndInstall(true, true));
}

// ── Opening links and files from Windows (Vanta as the default browser) ──
// Windows starts Vanta with the link or file as an argument; a running Vanta gets it through
// 'second-instance'. Only web addresses and local web documents are accepted.
const OPENABLE_FILE = /\.(html?|xhtml|shtml|svg|pdf|mht|mhtml)$/i;
function launchTargets(argv) {
  const out = [];
  for (const a of argv.slice(1)) {
    if (typeof a !== 'string' || a.startsWith('-')) continue;
    if (/^https?:\/\//i.test(a)) { out.push(a); continue; }
    if (OPENABLE_FILE.test(a) && path.isAbsolute(a)) {
      try { if (fs.statSync(a).isFile()) out.push(require('url').pathToFileURL(a).href); } catch { /* not a file */ }
    }
  }
  return out.slice(0, 20);
}

// ── Default browser: asked once, the first time Vanta starts after it's installed ──
// Windows doesn't let apps make themselves the default; the installer registers Vanta as a browser
// and this opens Windows' own Default apps page on Vanta, where you confirm with one click.
let defaultBrowserCached = false;
let defaultCheckedAt = 0;
let defaultCheckUntil = 0; // after opening Windows' Default apps page, check again when Vanta is focused
const DEFAULT_ASKED_FILE = () => path.join(PROFILE_BASE, 'default-browser-asked');
// Asked only when the answer is shown (Settings), at most every 30 seconds unless forced: each check runs
// Windows' reg.exe, and doing that constantly looks suspicious to antivirus scanners.
function refreshDefaultBrowser(force) {
  if (!force && Date.now() - defaultCheckedAt < 30000) return;
  defaultCheckedAt = Date.now();
  isDefaultBrowser().then((v) => {
    if (v === defaultBrowserCached) return;
    defaultBrowserCached = v;
    for (const wc of webContents.getAllWebContents()) if (!wc.isDestroyed() && wc.getURL().startsWith('vanta://settings')) wc.send('settings:changed');
  }).catch(() => {});
}
function isDefaultBrowser() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve(app.isDefaultProtocolClient('https'));
    require('child_process').execFile('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice', '/v', 'ProgId'],
      { windowsHide: true, timeout: 5000 }, (err, stdout) => resolve(!err && /\bVantaHTML\b/.test(String(stdout))));
  });
}
function openDefaultAppsSettings() {
  defaultCheckUntil = Date.now() + 10 * 60 * 1000;
  if (process.platform === 'win32') shell.openExternal('ms-settings:defaultapps?registeredAppUser=Vanta').catch(() => shell.openExternal('ms-settings:defaultapps').catch(() => {}));
  else app.setAsDefaultProtocolClient('https');
}
async function askDefaultBrowserOnce() {
  if (!app.isPackaged && !process.env.VANTA_ASK_DEFAULT) return; // the installed app only
  if (fs.existsSync(DEFAULT_ASKED_FILE())) return;
  // Remember first, so it really is only once, even if Vanta is closed while the question is open.
  try { fs.writeFileSync(DEFAULT_ASKED_FILE(), new Date().toISOString()); } catch { return; }
  if (await isDefaultBrowser()) return;
  if (!win || win.isDestroyed()) return;
  const r = await dialog.showMessageBox(win, {
    type: 'question', buttons: ['Make Vanta my default browser', 'Not now'], defaultId: 0, cancelId: 1, noLink: true,
    title: 'Vanta', message: 'Make Vanta your default browser?',
    detail: 'Links you open from other apps, emails and documents will open in Vanta, with ad and tracker blocking.\n\nWindows will open its Default apps settings: click "Set default" next to Vanta. Vanta won’t ask again — you can change this any time in Settings.',
  });
  if (r.response === 0) openDefaultAppsSettings();
}

// ── Taskbar pin and desktop shortcut ──
// Windows doesn't let apps pin themselves to the taskbar (only you can), so Vanta checks whether it's pinned
// and, once, shows how. The desktop shortcut can be put back from Settings if it was deleted.
const PIN_ASKED_FILE = () => path.join(PROFILE_BASE, 'taskbar-pin-asked');
const TASKBAR_PIN_DIR = () => path.join(app.getPath('appData'), 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar');
const DESKTOP_SHORTCUT = () => path.join(app.getPath('desktop'), 'Vanta.lnk');
const isVantaShortcut = (file) => {
  try { return path.resolve(shell.readShortcutLink(file).target || '').toLowerCase() === path.resolve(process.execPath).toLowerCase(); } catch { return false; }
};
function isPinnedToTaskbar() {
  if (process.platform !== 'win32') return false;
  try { return fs.readdirSync(TASKBAR_PIN_DIR()).some((n) => /\.lnk$/i.test(n) && isVantaShortcut(path.join(TASKBAR_PIN_DIR(), n))); } catch { return false; }
}
const hasDesktopShortcut = () => process.platform === 'win32' && isVantaShortcut(DESKTOP_SHORTCUT());
function createDesktopShortcut() {
  if (process.platform !== 'win32') return { ok: false, error: 'Desktop shortcuts are made by the installer on this system.' };
  const ok = shell.writeShortcutLink(DESKTOP_SHORTCUT(), 'create', {
    target: process.execPath, cwd: path.dirname(process.execPath), description: 'Vanta - a fast, private browser',
    icon: process.execPath, iconIndex: 0, appUserModelId: APP_USER_MODEL_ID,
  });
  broadcastSettings();
  return ok ? { ok: true } : { ok: false, error: 'Windows didn’t let Vanta put a shortcut on your desktop.' };
}
function showPinHowTo(parent, asking = false) {
  return dialog.showMessageBox(parent, {
    type: 'info', buttons: ['Got it'], defaultId: 0, noLink: true, title: 'Vanta',
    message: asking ? 'Pin Vanta to your taskbar?' : 'Pin Vanta to your taskbar',
    detail: 'Keep Vanta one click away, even when it’s closed. Windows only lets you do this yourself:\n\n'
      + '1. Find the Vanta icon on the taskbar at the bottom of your screen.\n2. Right-click it.\n3. Choose “Pin to taskbar”.'
      + (asking ? '\n\nVanta won’t ask again. You can find this any time in Settings › General.' : ''),
  });
}
async function askPinOnce() {
  if (!app.isPackaged && !process.env.VANTA_ASK_DEFAULT) return; // the installed app only
  if (process.platform !== 'win32' || fs.existsSync(PIN_ASKED_FILE())) return;
  try { fs.writeFileSync(PIN_ASKED_FILE(), new Date().toISOString()); } catch { return; }
  if (isPinnedToTaskbar() || !win || win.isDestroyed()) return;
  await showPinHowTo(win, true);
}

// ── Starting up: never fail silently ──────────────────────────────
// If anything stops the window from appearing (an error, a step that hangs, a graphics driver that can't
// draw it), Vanta says so instead of running invisibly, and saves a short report (no browsing data) to
// startup-problem.txt in its data folder.
const STARTUP_REPORT = path.join(PROFILE_BASE, 'startup-problem.txt');
const startT0 = Date.now();
const startLog = [];
const startStep = (s) => { if (startLog.length < 60) startLog.push(`${((Date.now() - startT0) / 1000).toFixed(1)}s  ${s}`); };
let windowShown = false;
let startupDialogOpen = false;
let gpuCrashes = 0;
const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(`${what} took longer than ${ms / 1000} s`)), ms))]);
function writeStartupReport(reason) {
  try {
    fs.writeFileSync(STARTUP_REPORT, [
      `Vanta ${app.getVersion()} on Windows ${process.getSystemVersion()} (${process.arch})${compatMode ? ', compatibility mode' : ''}`,
      `Problem: ${reason}`, '', ...startLog, '',
    ].join('\r\n'));
  } catch { /* ignore */ }
}
function relaunchCompat() {
  try { fs.writeFileSync(COMPAT_FILE, 'Graphics acceleration is off because Vanta could not draw its window with it on. Delete this file to turn it back on.'); } catch { /* ignore */ }
  const args = process.argv.slice(1).filter((a) => !/^https?:/i.test(a) && !a.startsWith('--inspect') && a !== '--vanta-compat');
  app.relaunch({ args: [...args, '--vanta-compat'] });
  app.exit(0);
}
// The window can't be drawn (graphics driver): restart once in compatibility mode, which usually fixes it.
function windowCantDraw(reason) {
  if (windowShown) return;
  startStep(`window problem: ${reason}`);
  writeStartupReport(reason);
  if (!compatMode) return relaunchCompat();
  startupProblem(`Vanta’s window couldn’t be drawn (${reason}), even with graphics acceleration off.`);
}
async function startupProblem(reason, { waiting = false } = {}) {
  if (startupDialogOpen || (windowShown && waiting)) return;
  startupDialogOpen = true;
  startStep(`problem: ${reason}`);
  writeStartupReport(reason);
  const buttons = waiting ? ['Keep waiting', 'Restart Vanta', 'Close Vanta', 'Show report'] : ['Close Vanta', 'Restart Vanta', 'Show report'];
  for (;;) {
    let r = 0;
    try {
      r = (await dialog.showMessageBox({
        type: waiting ? 'warning' : 'error', title: 'Vanta', noLink: true, buttons, defaultId: 0, cancelId: 0,
        message: waiting ? 'Vanta is taking a long time to open' : 'Vanta couldn’t start',
        detail: `${reason}\n\nA short report (no browsing data) was saved to:\n${STARTUP_REPORT}`,
      })).response;
    } catch { r = buttons.indexOf('Close Vanta'); }
    const pick = buttons[r];
    if (pick === 'Show report') { shell.showItemInFolder(STARTUP_REPORT); continue; }
    if (pick === 'Close Vanta') app.exit(1);
    else if (pick === 'Restart Vanta') { app.relaunch(); app.exit(0); }
    break;
  }
  startupDialogOpen = false;
}
process.on('uncaughtException', (e) => {
  console.error(e);
  if (!windowShown) startupProblem(`Error: ${e && e.message}`);
});
app.on('child-process-gone', (_e, d) => {
  if (d.type !== 'GPU' || d.reason === 'clean-exit' || windowShown) return;
  startStep(`graphics process stopped (${d.reason}, code ${d.exitCode})`);
  if (++gpuCrashes >= 2) windowCantDraw('the graphics process kept crashing');
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  finishPendingWipe(); // before anything opens the data folder
  app.on('second-instance', (_e, argv) => {
    // Clicked again while this Vanta is still starting (or stuck): say so instead of doing nothing.
    if (!win || !windowShown) { startupProblem('Vanta started but its window hasn’t appeared yet.', { waiting: true }); return; }
    if (win.isMinimized()) win.restore();
    win.focus();
    for (const url of launchTargets(argv)) createTab(url);
  });

  app.whenReady().then(async () => {
    startStep('ready');
    // Still no window after 25 seconds: say so (the user can keep waiting, restart or close).
    setTimeout(() => { if (!windowShown) startupProblem('Vanta started but its window hasn’t appeared after 25 seconds.', { waiting: true }); }, 25000).unref();
    try {
    loadData();
    startStep('data loaded');
    if (process.env.VANTA_TEST_STARTUP === 'throw') throw new Error('test startup error');
    applySecureDns();
    const unclean = fs.existsSync(RUN_FILE(PROFILE_ID)); // Vanta didn't close normally last time (a crash, Windows shutting down)
    try { fs.writeFileSync(RUN_FILE(PROFILE_ID), String(process.pid)); } catch { /* ignore */ }
    app.on('will-quit', () => { try { fs.unlinkSync(RUN_FILE(PROFILE_ID)); } catch { /* ignore */ } });
    Menu.setApplicationMenu(null);
    // Global hardening for every web contents Vanta (or a website) ever creates — tabs,
    // popups (e.g. OAuth sign-in windows), devtools.
    app.on('web-contents-created', (_e, contents) => {
      contents.on('will-attach-webview', (ev) => ev.preventDefault()); // no <webview> escape hatch
      if (contents.getType() === 'devtools') return;
      guardNavigation(contents);
      googleSigninIdentity(contents);
      applyWebRtcPolicy(contents);
      watchFont(contents);
      // Popup windows opened by sites (sign-in windows) get their rules from the tab that opened them:
      // see popupWindowRules. Tabs keep their own handler, so their popups stay linked to the page.
    });
    initThreats().catch((e) => debug('threat lists', e.message));
    setTimeout(() => forgetSweep().catch(() => {}), 6000);
    setTimeout(breachAutoCheck, 90000); setInterval(breachAutoCheck, 6 * 3600 * 1000).unref();
    // Never wait forever on the VPN before showing the window; if it isn't ready, browsing is blocked
    // (kill switch) until it is, as when it drops.
    const vpnStart = vpnApply();
    await withTimeout(process.env.VANTA_TEST_STARTUP === 'hang' ? new Promise(() => {}) : vpnStart, 8000, 'Starting the VPN')
      .catch((e) => { if (vpnCurrent()) { proxyConfig = KILL_PROXY; session.defaultSession.setProxy(KILL_PROXY).catch(() => {}); } startStep(e.message); debug('vpn', e.message); });
    startStep('vpn ready');
    loadBlockerNow(); // before any session or tab, so the first page is already protected
    startStep('blocker ready');
    tabSes = hardenSession(session.fromPartition('persist:vanta'));
    // "Clear when Vanta closes" couldn't happen then, so it happens now, before the first page.
    if (unclean && settings().clearHistoryOnExit) { historyMap.clear(); saveSoon(); }
    if (unclean && settings().clearOnExit) await withTimeout(Promise.all([tabSes.clearStorageData(), tabSes.clearCache()]), 8000, 'Clearing browsing data').catch((e) => startStep(e.message));
    setupExtensions();
    startStep('extensions ready');
    wireIpc();
    createWindow();
    startStep('window created');
    const argUrls = launchTargets(process.argv);
    const restore = settings().restoreSession ? (data.session || []).filter((s) => s && typeof s.url === 'string' && sessionUrl(s.url)) : [];
    if (restore.length) {
      let activeBefore = null;
      groups = cleanGroups(data.groups);
      restore.forEach((s) => { const t = createTab(sessionUrl(s.url), {
        pinned: s.pinned, ws: s.ws, group: s.group, lazy: true, background: true, title: s.title,
        partition: typeof s.partition === 'string' && /^persist:vanta-app-[a-z0-9]+$/.test(s.partition) ? s.partition : null,
      }); if (s.active === true) activeBefore = t.id; });
      tidyGroups();
      const vis = visibleTabs();
      const last = vis.find((t) => t.id === activeBefore) || vis[vis.length - 1];
      if (last) activate(last.id);
    }
    for (const u of argUrls) createTab(u);
    if (!visibleTabs().length) createTab(NEWTAB);
    // Sidebar apps start in the background so their notifications and unread counts work.
    for (const a of data.apps) if (a.keepAlive) createTab(a.url, { app: a.id, background: true });
    // Fresh lists in the background; right away if there's nothing usable saved.
    scheduleListsUpdate(blockerSource === 'saved' ? 8000 : 1500);
    startSleepTimer();
    setupUpdater();
    // Asked once each, one after the other: default browser, then pinning to the taskbar.
    setTimeout(() => { askDefaultBrowserOnce().catch((e) => debug('default browser', e.message)).then(() => askPinOnce()).catch((e) => debug('taskbar pin', e.message)); }, 2500);
    } catch (e) {
      console.error(e);
      startupProblem(`Error while starting: ${e && e.message}`);
    }
  });

  app.on('window-all-closed', () => app.quit());
  let exitCleaned = false;
  app.on('before-quit', (e) => {
    // Ask first: "Clear when Vanta closes" below can't be undone by a Cancel.
    if (mustConfirmClose()) { e.preventDefault(); confirmClose(() => app.quit()); return; }
    saveNow();
    const s = settings();
    const forgetOpen = tabSes && !s.clearOnExit ? [...new Set([...openSites(), ...forgetTimers.keys()])].filter(shouldForget) : [];
    if (exitCleaned || (!s.clearOnExit && !s.clearHistoryOnExit && !forgetOpen.length) || !tabSes) return;
    // "Clear when Vanta closes": finish wiping before the process exits.
    e.preventDefault();
    exitCleaned = true;
    (async () => {
      try {
        if (s.clearHistoryOnExit) { historyMap.clear(); closedStack.length = 0; saveNow(); }
        if (s.clearOnExit) { await tabSes.clearStorageData(); await tabSes.clearCache(); }
        for (const site of forgetOpen) await clearSiteData(site);
      } catch { /* ignore */ }
      app.quit();
    })();
  });
}
