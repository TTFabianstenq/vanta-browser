/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
// Runs in every frame of every tab (sandboxed, isolated world).
// 1. Exposes an API to Vanta's own vanta:// pages only.
// 2. Installs fingerprint protection in the page's main world before any page script runs.
const { contextBridge, ipcRenderer, webFrame } = require('electron');

if (location.protocol === 'vanta:') {
  const api = {
    stats: () => ipcRenderer.invoke('page:stats'),
    topSites: () => ipcRenderer.invoke('page:topSites'),
    engine: () => ipcRenderer.invoke('page:engine'),
    go: (text) => ipcRenderer.send('page:go', String(text)),
    hideTopSite: (url) => ipcRenderer.send('page:hideTopSite', String(url)),
    allowHttp: (url) => ipcRenderer.send('page:allowHttp', String(url)),
    allowDanger: (url) => ipcRenderer.invoke('page:allowDanger', String(url)),
    onSettingsChanged: (cb) => { ipcRenderer.on('settings:changed', () => cb()); },
  };
  if (location.host === 'newtab' && window === window.top) {
    api.saveShortcut = (s) => ipcRenderer.invoke('page:shortcutSave', { id: s && s.id ? String(s.id) : '', title: String((s && s.title) || ''), url: String((s && s.url) || '') });
    api.removeShortcut = (id) => ipcRenderer.invoke('page:shortcutRemove', String(id));
    api.orderShortcuts = (ids) => ipcRenderer.invoke('page:shortcutOrder', (Array.isArray(ids) ? ids : []).map(String));
    api.tileAction = (action, url) => ipcRenderer.send('page:tileAction', String(action), String(url));
    api.custom = {
      get: () => ipcRenderer.invoke('page:customGet'),
      set: (key, value) => ipcRenderer.invoke('page:customSet', String(key), value),
      upload: () => ipcRenderer.invoke('page:customUpload'),
    };
  }
  if (location.host === 'history' && window === window.top) {
    api.history = () => ipcRenderer.invoke('page:history');
    api.removeHistory = (url) => ipcRenderer.send('page:historyRemove', String(url));
  }
  if (location.host === 'settings' && window === window.top) {
    api.settings = {
      get: () => ipcRenderer.invoke('settings:get'),
      set: (key, value) => ipcRenderer.invoke('settings:set', String(key), value),
      action: (name, arg) => ipcRenderer.invoke('settings:action', String(name), arg),
    };
  }
  if (location.host === 'reader' && window === window.top) {
    api.reader = {
      article: () => ipcRenderer.invoke('page:readerArticle'),
      setPrefs: (p) => ipcRenderer.send('page:readerPrefs', { theme: p && p.theme, font: p && p.font, size: p && p.size }),
      exit: () => ipcRenderer.send('page:readerExit'),
    };
  }
  if (location.host === 'passwords' && window === window.top) {
    api.passwords = (name, arg) => ipcRenderer.invoke('passwords:action', String(name), arg);
  }
  contextBridge.exposeInMainWorld('vanta', api);
} else {
  let cfg = null;
  try { cfg = ipcRenderer.sendSync('fp:config'); } catch { cfg = null; }
  if (cfg && cfg.enabled) {
    try { contextBridge.executeInMainWorld({ func: farble, args: [cfg.seed, !!cfg.gpc] }); } catch { /* frame gone */ }
  }
  // Ad-blocking scripts for this frame, run in the page's main world before any page script.
  if (cfg && Array.isArray(cfg.adScripts)) {
    for (const code of cfg.adScripts) { try { webFrame.executeJavaScript(String(code)).catch(() => {}); } catch { /* frame gone */ } }
  }
  if (cfg && cfg.consent) rejectGoogleConsent();
  if (cfg && cfg.yt) {
    // The shield reports removed ads through a DOM event whose name page scripts can't guess.
    const evt = `v${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
    document.addEventListener(evt, (e) => { const n = Number(e.detail) || 0; if (n > 0 && n < 50) ipcRenderer.send('yt:blocked', n); }, true);
    try { contextBridge.executeInMainWorld({ func: ytShield, args: [evt, !(Array.isArray(cfg.adScripts) && cfg.adScripts.length)] }); } catch { /* frame gone */ }
  }
  if (window === window.top && /^https?:$/.test(location.protocol)) setupPasswordManager();
}

/*
 * YouTube shield. Runs in YouTube's main world before any YouTube script.
 * 1. Only when the filter lists have no YouTube fixes of their own (pruneData; both at once get in each
 *    other's way): strips ad data out of player responses (inline JSON, fetch/XHR responses, JSON.parse) so the
 *    player never schedules ads — there are no blocked ad requests for YouTube to notice.
 * 2. Fallback: if an ad still starts (e.g. server-inserted), mutes it, jumps to its end and presses Skip.
 * 3. Removes the "ad blockers are not allowed" pop-up if it ever appears, and resumes playback.
 * Patched functions keep their native toString and properties, so page checks see an untouched browser.
 * NOTE: serialized into the page — must be self-contained.
 */
// Answers Google's cookie dialog (YouTube's "Before you continue" box, or the consent.* page) with "Reject all".
function rejectGoogleConsent() {
  const REJECT = /reject|ablehnen|refuser|tout refuser|rechazar|rifiuta|weiger|odrzu|recusar|rejeitar|avvisa|afvis|hylkää|odmítnout|elutasít|respinge|отклонить|відхилити|拒否|거부|拒绝|拒絕/i;
  let done = false;
  const labelOf = (b) => `${b.getAttribute('aria-label') || ''} ${b.textContent || ''}`;
  function tryReject() {
    if (done) return;
    // consent.youtube.com / consent.google.com: the "Reject all" form sets set_eom=true.
    const eom = document.querySelector('form[action*="consent."] input[name="set_eom"][value="true"]');
    if (eom && eom.form) {
      const btn = eom.form.querySelector('button, input[type="submit"]');
      done = true;
      if (btn) btn.click(); else eom.form.submit();
      return;
    }
    // In-page dialog on youtube.com.
    const box = document.querySelector('ytd-consent-bump-v2-lightbox, tp-yt-paper-dialog ytd-consent-bump-v2-renderer');
    if (!box) return;
    const buttons = [...box.querySelectorAll('button')];
    if (!buttons.length) return;
    const btn = buttons.find((b) => REJECT.test(labelOf(b))) || box.querySelector('.eom-buttons .eom-button-row button');
    if (!btn) return;
    done = true;
    btn.click();
  }
  const start = () => {
    tryReject();
    if (done) return;
    // YouTube mutates its DOM constantly, so check at most once per frame.
    let queued = false;
    const mo = new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; tryReject(); if (done) mo.disconnect(); });
    });
    mo.observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(() => mo.disconnect(), 60000);
  };
  if (document.documentElement) start(); else document.addEventListener('DOMContentLoaded', start, { once: true });
}

function ytShield(evt, pruneData) {
  let removed = 0;
  const report = () => { if (removed) { document.dispatchEvent(new CustomEvent(evt, { detail: removed })); removed = 0; } };
  setInterval(report, 4000);

  const AD_KEYS = ['adPlacements', 'adSlots', 'playerAds', 'adBreakHeartbeatParams', 'adParams', 'adInferredBlockingStatus'];
  const prune = (o) => {
    if (!o || typeof o !== 'object') return o;
    let hit = false;
    for (const k of AD_KEYS) if (Object.prototype.hasOwnProperty.call(o, k)) { delete o[k]; hit = true; }
    if (hit) removed++;
    return o;
  };
  const pruneAll = (o) => {
    if (!o || typeof o !== 'object') return o;
    prune(o);
    if (o.playerResponse) prune(o.playerResponse);
    if (o.response && o.response.playerResponse) prune(o.response.playerResponse);
    if (Array.isArray(o)) for (const x of o) if (x && typeof x === 'object') { prune(x); if (x.playerResponse) prune(x.playerResponse); }
    return o;
  };
  const looksLikePlayer = (s) => typeof s === 'string' && s.length > 200 && (s.includes('"adPlacements"') || s.includes('"playerAds"') || s.includes('"adSlots"'));

  // Make a patched function indistinguishable from the original (name, length, toString output).
  const realOf = new WeakMap();
  // Errors passing through a patched function must not show the patch in their stack trace
  // (pages can JSON.parse('{') on purpose and read e.stack). Our frames are the only ones without a URL.
  const OWN_FRAME = /^\s*at (?:(?:Object|Proxy|Reflect)\.(?:apply|<anonymous>) \(<anonymous>:\d+:\d+\)|<anonymous>:\d+:\d+)$/;
  const scrub = (err) => {
    try { if (err && typeof err.stack === 'string') err.stack = err.stack.split('\n').filter((l) => !OWN_FRAME.test(l)).join('\n'); } catch { /* frozen */ }
    return err;
  };
  const disguise = (fake, real) => {
    const p = new Proxy(real, {
      apply: (t, self, args) => {
        try {
          const r = fake(t, self, args);
          return r && typeof r.then === 'function' && r instanceof Promise ? r.catch((e) => { throw scrub(e); }) : r;
        } catch (e) { throw scrub(e); }
      },
    });
    realOf.set(p, real);
    return p;
  };
  const realToString = Function.prototype.toString;
  Function.prototype.toString = disguise((t, self, args) => Reflect.apply(t, realOf.get(self) || self, args), realToString);

  if (pruneData) {
  // JSON.parse — catches inline/serialized player responses.
  const realParse = JSON.parse;
  JSON.parse = disguise((t, self, args) => {
    const r = Reflect.apply(t, self, args);
    try { if (looksLikePlayer(args[0])) pruneAll(r); } catch { /* never break the page */ }
    return r;
  }, realParse);

  // fetch() responses for /youtubei/v1/player and /next.
  const isPlayerUrl = (u) => /\/youtubei\/v1\/(player|next|reel)/.test(String(u));
  const RP = Response.prototype;
  const realJson = RP.json, realText = RP.text;
  RP.json = disguise((t, self, args) => Reflect.apply(t, self, args).then((j) => { try { if (isPlayerUrl(self.url)) pruneAll(j); } catch { /* ignore */ } return j; }), realJson);
  RP.text = disguise((t, self, args) => Reflect.apply(t, self, args).then((s) => {
    try {
      if (isPlayerUrl(self.url) && looksLikePlayer(s)) return JSON.stringify(pruneAll(realParse(s)));
    } catch { /* ignore */ }
    return s;
  }), realText);

  // Inline page data: ytInitialPlayerResponse / ytInitialData set by YouTube's own <script>.
  // The trap turns itself back into an ordinary `var` (same descriptor) on first assignment.
  for (const name of ['ytInitialPlayerResponse']) {
    try {
      Object.defineProperty(window, name, {
        configurable: true, enumerable: true, get: () => undefined,
        set: (v) => { Object.defineProperty(window, name, { value: pruneAll(v), writable: true, enumerable: true, configurable: false }); },
      });
    } catch { /* already defined */ }
  }
  }

  // ── fallback: skip any ad that still plays ──
  let lastAdSrc = '';
  let touched = null; // the <video> we sped up and muted for an ad; YouTube reuses it for the real video
  const restoreAfterAd = () => {
    if (!touched) return;
    const p = document.querySelector('#movie_player, .html5-video-player');
    if (p && p.classList.contains('ad-showing')) return;
    const v = touched; touched = null;
    try {
      v.playbackRate = p && typeof p.getPlaybackRate === 'function' ? (Number(p.getPlaybackRate()) || 1) : 1;
      v.muted = p && typeof p.isMuted === 'function' ? !!p.isMuted() : false;
    } catch { /* ignore */ }
  };
  const skipAd = () => {
    const player = document.querySelector('#movie_player.ad-showing, .html5-video-player.ad-showing');
    if (!player) { restoreAfterAd(); return false; }
    const video = player.querySelector('video');
    if (video) {
      touched = video;
      video.muted = true;
      try { video.playbackRate = 16; } catch { /* ignore */ }
      if (Number.isFinite(video.duration) && video.duration > 0 && video.currentTime < video.duration - 0.1) video.currentTime = video.duration;
      if (video.paused) video.play().catch(() => {});
      const src = video.currentSrc || video.src || '';
      if (src && src !== lastAdSrc) { lastAdSrc = src; removed++; }
    }
    const skip = player.querySelector('.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, button[id^="skip-button"]');
    if (skip) skip.click();
    return true;
  };
  // Class changes don't fire when an ad's video only gets its length later, so also watch media events.
  for (const ev of ['loadedmetadata', 'durationchange', 'playing', 'timeupdate']) {
    document.addEventListener(ev, () => { try { skipAd(); } catch { /* ignore */ } }, true);
  }
  // ── fallback: remove the anti-ad-blocker pop-up and resume ──
  const killEnforcement = () => {
    const msg = document.querySelector('ytd-enforcement-message-view-model');
    if (!msg) return;
    // Only the pop-up itself: ytd-popup-container also hosts YouTube's Share and Save menus.
    const dialog = msg.closest('tp-yt-paper-dialog') || msg;
    dialog.remove();
    document.querySelectorAll('tp-yt-iron-overlay-backdrop').forEach((b) => b.remove());
    const v = document.querySelector('#movie_player video');
    if (v && v.paused) v.play().catch(() => {});
  };
  // ── start times in links ──
  // Never make the player load a video again when it seems stuck: the filter lists' own YouTube fixes answer
  // a reload with another reload, and the video never starts. After a removed ad YouTube may wait a few
  // seconds before it plays; that passes on its own.
  // YouTube drops ?t= from the address right after loading, so remember each link's start time up front.
  const parseT = (raw) => {
    raw = String(raw || '');
    const hms = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(raw);
    return hms && raw ? (Number(hms[1] || 0) * 3600) + (Number(hms[2] || 0) * 60) + Number(hms[3] || 0) : 0;
  };
  const startFor = new Map(); // video id -> start seconds from the link
  const noteUrl = (u) => {
    try {
      const url = new URL(String(u), location.href);
      const v = url.searchParams.get('v');
      if (v) startFor.set(v, parseT(url.searchParams.get('t') || url.searchParams.get('start')));
    } catch { /* ignore */ }
  };
  noteUrl(location.href);
  for (const k of ['pushState', 'replaceState']) {
    try {
      history[k] = disguise((t, self, args) => {
        // A replaceState that only strips t= keeps the time we already know; a real navigation always counts.
        try { if (args[2] != null) { const v = new URL(String(args[2]), location.href).searchParams; if (k === 'pushState' || v.get('t') || v.get('start') || !startFor.has(v.get('v'))) noteUrl(args[2]); } } catch { /* ignore */ }
        return Reflect.apply(t, self, args);
      }, history[k]);
    } catch { /* ignore */ }
  }
  const jumped = new Set(); // video ids whose link time we've checked
  setInterval(() => {
    try {
      if (!/^\/watch/.test(location.pathname) || document.visibilityState !== 'visible') return;
      const p = document.querySelector('#movie_player');
      if (!p || typeof p.getPlayerState !== 'function' || typeof p.getVideoData !== 'function') return;
      if (p.classList.contains('ad-showing') || p.classList.contains('ended-mode')) return;
      const id = (p.getVideoData() || {}).video_id;
      if (!id) return;
      const st = p.getPlayerState();
      // With ads removed YouTube sometimes ignores a link's ?t= and starts at 0:00. Jump there once, early on.
      const want = startFor.get(id) || 0;
      if (want > 0 && st === 1 && !jumped.has(id) && typeof p.getCurrentTime === 'function') {
        jumped.add(id);
        const now = Number(p.getCurrentTime()) || 0;
        if (now < 8 && want - now > 3 && typeof p.seekTo === 'function') p.seekTo(want, true);
      }
    } catch { /* never break the page */ }
  }, 500);

  const tick = () => { try { skipAd(); killEnforcement(); } catch { /* ignore */ } };
  const start = () => {
    new MutationObserver(tick).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
    tick();
  };
  if (document.documentElement) start(); else document.addEventListener('readystatechange', start, { once: true });
}

/*
 * Password manager, page side. Runs in the isolated world: page scripts can't see or call any of this.
 * It never receives a password unless you pick an account in Vanta's own picker (drawn outside the page).
 */
function setupPasswordManager() {
  const USER_TYPES = new Set(['text', 'email', 'tel', '']);
  const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  const scopeOf = (el) => el.form || el.closest('form') || document;
  // "Show password" turns the field into a normal text field, and some sites build their fields where a
  // normal search of the page can't see them. So fields that were a password field, and the ones you
  // typed a password in, are remembered.
  const wasPassword = new WeakSet();
  const typedIn = new Set();
  const isPassword = (el) => el.type === 'password' || wasPassword.has(el);
  const within = (scope, el) => { for (let n = el; n; n = n.getRootNode().host) if (scope.contains(n)) return true; return false; };
  const passwordsIn = (scope) => {
    const found = [...scope.querySelectorAll('input')].filter(isPassword);
    for (const el of typedIn) { if (!el.isConnected) typedIn.delete(el); else if (!found.includes(el) && within(scope, el)) found.push(el); }
    return found.filter((p) => !p.disabled && visible(p));
  };
  const targetOf = (e) => (e.composedPath && e.composedPath()[0]) || e.target;
  const usernameFor = (scope, pw) => {
    const inputs = [...scope.querySelectorAll('input')].filter((i) => USER_TYPES.has(i.type) && !isPassword(i) && !i.disabled && !i.readOnly && visible(i));
    const named = (list) => list.find((i) => /user|email|login|account|phone/i.test(`${i.autocomplete} ${i.name} ${i.id} ${i.type}`));
    if (pw && pw.getRootNode() !== scope.getRootNode()) return named(inputs) || null; // which one comes before it can't be told
    const before = pw ? inputs.filter((i) => i.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING) : inputs;
    const pool = before.length ? before : inputs;
    return named(pool) || pool[pool.length - 1] || null;
  };
  const isNewPasswordField = (el, scope) => el.autocomplete === 'new-password' || passwordsIn(scope).length >= 2
    || /sign.?up|register|create|new.?pass|join/i.test(`${el.name} ${el.id} ${scope === document ? '' : `${scope.id} ${scope.getAttribute('action') || ''}`}`);

  // Username-first sign-ins (Google, Microsoft, Amazon, Apple…) show the email field on its own,
  // with the password on the next screen. Recognise such a field by what it says it is.
  const SEARCHY = /search|query|^q$|coupon|promo|captcha|otp|one.?time|verification|code|zip|postal/i;
  const looksLikeLogin = (el) => {
    const ac = (el.autocomplete || '').toLowerCase();
    if (/\b(username|email|webauthn)\b/.test(ac)) return true;
    const label = `${el.name} ${el.id} ${el.getAttribute('aria-label') || ''} ${el.placeholder || ''}`;
    if (SEARCHY.test(label) || el.type === 'search') return false;
    if (/\b(off|nope|false)\b/.test(ac) && el.type !== 'email' && !/user|login|identifier/i.test(label)) return false;
    return el.type === 'email' || /user.?name|user.?id|e.?mail|login|identifier|account|sign.?in/i.test(label);
  };
  const kindOf = (el) => {
    if (!(el instanceof HTMLInputElement) || el.disabled || el.readOnly) return null;
    if (isPassword(el)) return 'password';
    if (!USER_TYPES.has(el.type)) return null;
    const scope = scopeOf(el);
    const pws = passwordsIn(scope);
    if (pws.length) return usernameFor(scope, pws[0]) === el ? 'username' : null;
    return looksLikeLogin(el) ? 'username' : null;
  };

  let current = null;
  let filling = false;
  const offer = (el) => {
    const kind = kindOf(el);
    if (!kind) return;
    current = el;
    const r = el.getBoundingClientRect();
    ipcRenderer.send('pw:focus', { x: r.left, y: r.top, w: r.width, h: r.height, kind, newPassword: kind === 'password' && isNewPasswordField(el, scopeOf(el)) });
  };
  document.addEventListener('focusin', (e) => { const el = targetOf(e); if (el instanceof HTMLInputElement && el.type === 'password') wasPassword.add(el); if (!filling && e.isTrusted) offer(el); }, true);
  // Clicking a field that already has focus (e.g. autofocused on load) brings the picker back.
  document.addEventListener('pointerdown', (e) => {
    const host = e.target, el = targetOf(e);
    if (e.isTrusted && host === document.activeElement) setTimeout(() => { if (document.activeElement === host) offer(el); }, 0);
  }, true);
  document.addEventListener('focusout', (e) => { if (targetOf(e) === current) ipcRenderer.send('pw:blur'); }, true);

  const setValue = (el, value) => {
    filling = true;
    try { el.focus(); } finally { filling = false; }
    el.value = value;
    if (isPassword(el)) typedIn.add(el);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  let lastGenerated = null;
  ipcRenderer.on('pw:fill', (_e, d) => {
    if (!current || !current.isConnected || !d || typeof d.password !== 'string') return;
    const scope = scopeOf(current);
    const pws = passwordsIn(scope);
    if (d.onlyPassword) {
      // Strong password for a sign-up form: fill the new-password field(s), including "confirm password".
      const targets = pws.filter((p) => p.autocomplete !== 'current-password');
      (targets.length ? targets : [current]).forEach((p) => setValue(p, d.password));
      if (d.generated) lastGenerated = d.password;
      return;
    }
    const pw = isPassword(current) ? current : pws[0];
    const user = isPassword(current) ? usernameFor(scope, pw) : current;
    if (user && user !== pw && typeof d.username === 'string' && d.username) setValue(user, d.username);
    if (pw) setValue(pw, d.password);
  });

  // Step one of a username-first sign-in: remember the account name so a password saved on step two
  // gets it. Main keeps it for this tab and site only, for a few minutes.
  const noteUsername = (el) => {
    if (el instanceof HTMLInputElement && el.value && kindOf(el) === 'username' && !passwordsIn(scopeOf(el)).length) {
      ipcRenderer.send('pw:username', el.value.slice(0, 200));
    }
  };

  // Offer to save after you sign in. Only trusted (real user) actions count.
  // Scripts can fire "trusted" submit events (form.requestSubmit()), so also require that the
  // user actually clicked or typed within the last few seconds.
  let lastGesture = 0;
  for (const t of ['pointerdown', 'keydown']) document.addEventListener(t, (e) => { if (e.isTrusted) lastGesture = Date.now(); }, true);
  const userActed = () => Date.now() - lastGesture < 3000;
  let typedUser = ''; // the last account name you typed, for sites where it isn't next to the password
  document.addEventListener('input', (e) => {
    const el = targetOf(e);
    if (!e.isTrusted || !(el instanceof HTMLInputElement)) return;
    if (el.type === 'password') wasPassword.add(el);
    if (isPassword(el)) typedIn.add(el);
    else if (USER_TYPES.has(el.type) && looksLikeLogin(el)) typedUser = el.value.slice(0, 200);
  }, true);
  // What would be saved. Read during your click or key press, before the page can clear or remove the fields.
  const read = (scope) => {
    if (!userActed()) return null;
    const pws = passwordsIn(scope);
    const pw = pws.find((p) => p.value);
    if (!pw) return null;
    const newPws = pws.filter((p) => p.value && p.autocomplete !== 'current-password');
    const password = (newPws.length > 1 ? newPws[newPws.length - 1] : pw).value;
    const user = usernameFor(scope, pws[0]);
    return { username: (user && user.value) || typedUser, password, generated: password === lastGenerated };
  };
  const capture = (scope) => { const got = read(scope); if (got) ipcRenderer.send('pw:submitted', got); };
  // Clicked something that may or may not be the sign-in button. It was one if the password field goes
  // away soon after, or the page moves on (Vanta itself sees that).
  let watching = 0;
  const maybe = (scope) => {
    const got = read(scope);
    if (!got) return;
    const pws = passwordsIn(scope);
    ipcRenderer.send('pw:submitted', { ...got, maybe: true });
    clearInterval(watching);
    const until = Date.now() + 8000;
    watching = setInterval(() => {
      if (Date.now() > until) { clearInterval(watching); return; }
      if (pws.some((p) => p.isConnected && visible(p))) return;
      clearInterval(watching);
      ipcRenderer.send('pw:submitted', got);
    }, 250);
  };
  const NOT_SIGN_IN = /\b(show|hide|reveal|toggle|visib\w*|eye|forgot\w*|reset|cancel|close|back|clear|generate|copy|help)\b/i;
  const words = (el) => `${(el.innerText || el.value || '').slice(0, 60)} ${el.getAttribute('aria-label') || ''} ${el.title || ''}`.trim();
  // No 'submit' listener on purpose: a page script can fire one at any time. Only your own click on a
  // button in the form, or your own Enter key in it, counts as signing in.
  document.addEventListener('click', (e) => {
    if (!e.isTrusted) return;
    const path = e.composedPath().filter((x) => x instanceof Element);
    const b = path.find((x) => x.matches('button, input[type="submit"], input[type="image"], input[type="button"], [role="button"]'));
    if (!b) {
      // Not a real button: a styled box or a link that runs a script. Fields and links to elsewhere don't sign you in.
      const el = path[0];
      if (!el || !typedIn.size || path.some((x) => x.matches('input, textarea, select, label, a[href]:not([href^="#"]):not([href^="javascript:"]):not([href=""])'))) return;
      maybe(scopeOf(el));
      return;
    }
    const scope = scopeOf(b);
    if (passwordsIn(scope).length) {
      const submits = b.form && (b.type === 'submit' || b.type === 'image');
      const label = words(b);
      if (submits) capture(scope);
      else if (NOT_SIGN_IN.test(label)) return;          // "show password", "forgot password?"
      else if (label) capture(scope);
      else maybe(scope);                                 // a button with only a picture on it
    } else if (userActed() && current && current.isConnected && !passwordsIn(document).length) noteUsername(current);
  }, true);
  document.addEventListener('keydown', (e) => {
    const el = targetOf(e);
    if (!e.isTrusted || e.key !== 'Enter' || !(el instanceof HTMLInputElement)) return;
    if (isPassword(el) || passwordsIn(scopeOf(el)).length) capture(scopeOf(el));
    else noteUsername(el);
  }, true);
}

/*
 * "Farbling": instead of blocking fingerprinting APIs (which itself is identifying),
 * return values that are slightly, deterministically randomized per site + per session.
 * The same site sees a stable device during a session; different sites (and the same
 * site after a restart) see different devices, so fingerprints can't link you.
 * NOTE: serialized and run in the page's main world — must be self-contained.
 */
function farble(seed, gpc) {

  // ── deterministic PRNG / hash ─────────────────────────────
  const hash = (n) => {
    let h = (seed ^ Math.imul(n | 0, 0x9e3779b1)) >>> 0;
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
    return (h ^ (h >>> 16)) >>> 0;
  };
  const pick = (n, arr) => arr[hash(n) % arr.length];

  // ── make patched functions look native ─────────────────────
  const nativeToString = Function.prototype.toString;
  const disguised = new WeakMap();
  const fnToString = function toString() {
    if (disguised.has(this)) return disguised.get(this);
    return nativeToString.call(this);
  };
  disguised.set(fnToString, 'function toString() { [native code] }');
  Function.prototype.toString = fnToString;

  const patch = (proto, name, make) => {
    if (!proto) return;
    const desc = Object.getOwnPropertyDescriptor(proto, name);
    if (!desc || typeof desc.value !== 'function') return;
    const orig = desc.value;
    const wrapped = make(orig);
    disguised.set(wrapped, `function ${name}() { [native code] }`);
    Object.defineProperty(wrapped, 'name', { value: name });
    Object.defineProperty(wrapped, 'length', { value: orig.length });
    Object.defineProperty(proto, name, { ...desc, value: wrapped });
  };
  const patchGetter = (proto, name, value) => {
    if (!proto) return;
    const desc = Object.getOwnPropertyDescriptor(proto, name);
    if (!desc || !desc.get) return;
    const getter = function () { return value; };
    disguised.set(getter, `function get ${name}() { [native code] }`);
    Object.defineProperty(proto, name, { ...desc, get: getter });
  };

  // ── canvas: flip low bits of a sparse, seed-chosen set of pixels ───
  const MAX_PIXELS = 4096 * 4096;
  const noisePixels = (data, w, h) => {
    if (w * h > MAX_PIXELS) return;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) continue;               // leave transparent pixels alone
      const r = hash(i);
      if ((r & 31) !== 0) continue;                  // ~3% of pixels
      data[i + (r >>> 5) % 3] ^= 1;                  // flip LSB of R, G or B
    }
  };
  const getImageData2D = CanvasRenderingContext2D.prototype.getImageData;
  const putImageData2D = CanvasRenderingContext2D.prototype.putImageData;
  const farbledCopy = (canvas) => {
    const w = canvas.width, h = canvas.height;
    if (!w || !h || w * h > MAX_PIXELS) return null;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    ctx.drawImage(canvas, 0, 0);
    const img = getImageData2D.call(ctx, 0, 0, w, h);
    noisePixels(img.data, w, h);
    putImageData2D.call(ctx, img, 0, 0);
    return c;
  };
  patch(HTMLCanvasElement.prototype, 'toDataURL', (orig) => function (...a) {
    try { const c = farbledCopy(this); if (c) return orig.apply(c, a); } catch { /* tainted etc */ }
    return orig.apply(this, a);
  });
  patch(HTMLCanvasElement.prototype, 'toBlob', (orig) => function (...a) {
    try { const c = farbledCopy(this); if (c) return orig.apply(c, a); } catch { /* ignore */ }
    return orig.apply(this, a);
  });
  patch(CanvasRenderingContext2D.prototype, 'getImageData', (orig) => function (...a) {
    const img = orig.apply(this, a);
    try { noisePixels(img.data, img.width, img.height); } catch { /* ignore */ }
    return img;
  });
  if (window.OffscreenCanvasRenderingContext2D) {
    patch(OffscreenCanvasRenderingContext2D.prototype, 'getImageData', (orig) => function (...a) {
      const img = orig.apply(this, a);
      try { noisePixels(img.data, img.width, img.height); } catch { /* ignore */ }
      return img;
    });
  }

  // ── WebGL: hide the real GPU, noise readPixels ─────────────
  const GPU = pick(7, [
    'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)',
    'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)',
    'ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 Direct3D11 vs_5_0 ps_5_0, D3D11)',
    'ANGLE (AMD, AMD Radeon(TM) Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)',
  ]);
  const VENDOR = GPU.includes('NVIDIA') ? 'Google Inc. (NVIDIA)' : GPU.includes('AMD') ? 'Google Inc. (AMD)' : 'Google Inc. (Intel)';
  for (const G of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
    if (!G) continue;
    patch(G.prototype, 'getParameter', (orig) => function (p) {
      if (p === 0x9245) return VENDOR;   // UNMASKED_VENDOR_WEBGL
      if (p === 0x9246) return GPU;      // UNMASKED_RENDERER_WEBGL
      return orig.call(this, p);
    });
    patch(G.prototype, 'readPixels', (orig) => function (...a) {
      const r = orig.apply(this, a);
      const buf = a[6];
      try { if (buf && buf.length && a[2] && a[3]) noisePixels(buf, a[2], a[3]); } catch { /* ignore */ }
      return r;
    });
  }

  // ── Web Audio: tiny deterministic noise on rendered samples ──
  const audioDone = new WeakSet();
  const noiseFloat = (arr) => {
    for (let i = 0; i < arr.length; i += 1) {
      if (arr[i] === 0) continue;
      arr[i] += ((hash(i + 99991) & 0xffff) / 0xffff - 0.5) * 1e-7;
    }
  };
  if (window.AudioBuffer) {
    patch(AudioBuffer.prototype, 'getChannelData', (orig) => function (...a) {
      const data = orig.apply(this, a);
      if (!audioDone.has(data)) { audioDone.add(data); try { noiseFloat(data); } catch { /* ignore */ } }
      return data;
    });
  }
  if (window.AnalyserNode) {
    for (const m of ['getFloatFrequencyData', 'getFloatTimeDomainData']) {
      patch(AnalyserNode.prototype, m, (orig) => function (arr) {
        const r = orig.call(this, arr);
        try { noiseFloat(arr); } catch { /* ignore */ }
        return r;
      });
    }
  }

  // ── hardware & device hints ────────────────────────────
  const realCores = navigator.hardwareConcurrency || 4;
  patchGetter(Navigator.prototype, 'hardwareConcurrency', Math.max(2, Math.min(realCores, pick(11, [2, 4, 4, 6, 8, 8]))));
  if ('deviceMemory' in Navigator.prototype) patchGetter(Navigator.prototype, 'deviceMemory', 8);
  if (window.WorkerNavigator) patchGetter(WorkerNavigator.prototype, 'hardwareConcurrency', 4);
  if (gpc) patchGetter(Navigator.prototype, 'globalPrivacyControl', true);
  if (gpc && !('globalPrivacyControl' in Navigator.prototype)) {
    Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: () => true, configurable: true, enumerable: true });
  }

  // ── fonts: jitter text metrics so font probing can't enumerate installed fonts precisely ──
  patch(CanvasRenderingContext2D.prototype, 'measureText', (orig) => function (text) {
    const m = orig.call(this, text);
    const f = 1 + ((hash(String(this.font).length * 31 + 7) & 0xff) / 0xff - 0.5) * 0.0004;
    try {
      const w = m.width * f;
      Object.defineProperty(m, 'width', { get: () => w });
    } catch { /* ignore */ }
    return m;
  });

  // ── battery & connection details are high-entropy and rarely needed ──
  if (Navigator.prototype.getBattery) {
    patch(Navigator.prototype, 'getBattery', () => function () {
      return Promise.resolve({ charging: true, chargingTime: 0, dischargingTime: Infinity, level: 1, addEventListener() {}, removeEventListener() {}, onchargingchange: null, onlevelchange: null });
    });
  }
}
