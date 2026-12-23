/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
// YouTube tools: skips sponsor messages, and a Vanta button in the player with speed, louder sound, loop and a
// picture of the video. Runs in the isolated world and only ever touches the page's <video> and its own elements;
// removing ads is done elsewhere (preload-page.js and the filter lists) and isn't changed by anything here.
if (/^(www|m)\.youtube\.com$/.test(location.hostname) && window === window.top) (() => {
  const { ipcRenderer } = require('electron');
  let cfg = null; try { cfg = ipcRenderer.sendSync('yt:config'); } catch { /* not a tab */ }
  if (!cfg) return;
  const COLORS = { sponsor: '#22d36b', selfpromo: '#ffe14d', interaction: '#d05bff', intro: '#28e0e6', outro: '#3d6bff' };
  const NAMES = { sponsor: 'the sponsor', selfpromo: 'self-promotion', interaction: 'a “like and subscribe”', intro: 'the intro', outro: 'the end cards' };
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const NS = 'http://www.w3.org/2000/svg';
  const svg = (paths, size = 24) => { const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', size); s.setAttribute('height', size); for (const [d, fill] of paths) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); p.setAttribute('fill', fill ? 'currentColor' : 'none'); if (!fill) { p.setAttribute('stroke', 'currentColor'); p.setAttribute('stroke-width', '2'); p.setAttribute('stroke-linecap', 'round'); p.setAttribute('stroke-linejoin', 'round'); } s.append(p); } return s; };

  // ── hiding what you don't want to see ──
  const hideCss = make('style');
  const applyHide = () => {
    const css = [];
    if (cfg.hideShorts) css.push('ytd-rich-shelf-renderer[is-shorts], ytd-reel-shelf-renderer, grid-shelf-view-model:has(a[href^="/shorts/"]), ytd-rich-section-renderer:has(ytd-rich-shelf-renderer[is-shorts]), ytd-guide-entry-renderer:has(a[title="Shorts"]), ytd-mini-guide-entry-renderer:has(a[title="Shorts"]), ytd-video-renderer:has(a#thumbnail[href^="/shorts/"]), ytd-rich-item-renderer:has(a[href^="/shorts/"]), yt-tab-shape[tab-title="Shorts"], ytm-reel-shelf-renderer');
    if (cfg.hideRecs) css.push('ytd-watch-next-secondary-results-renderer, .ytp-endscreen-content, .ytp-ce-element, ytd-browse[page-subtype="home"] ytd-rich-grid-renderer');
    hideCss.textContent = css.map((s) => `${s} { display: none !important; }`).join('\n');
    if (!hideCss.isConnected && document.documentElement) document.documentElement.append(hideCss);
  };

  // ── the video ──
  const video = () => document.querySelector('#movie_player video.html5-main-video') || document.querySelector('#movie_player video');
  const player = () => document.querySelector('#movie_player');
  const adOn = () => { const p = player(); return !!(p && p.classList.contains('ad-showing')); };
  const idNow = () => { const u = new URL(location.href); return u.pathname === '/watch' ? u.searchParams.get('v') || '' : ''; };
  let id = ''; let segs = []; let allowed = new Set(); let speed = 1; let loop = false; let gain = 1; let freshFor = '';
  const amps = new WeakMap();
  const shown = () => segs.filter((s) => cfg.skip[s.kind]);

  // Louder than the player allows. Only wired up when you ask for it: it can't be undone for that player.
  function setGain(g) {
    const v = video(); if (!v) return false;
    let a = amps.get(v);
    if (!a) {
      if (g === 1) { gain = 1; return true; }
      try {
        const ctx = new AudioContext(); const src = ctx.createMediaElementSource(v); const node = ctx.createGain();
        const limit = ctx.createDynamicsCompressor(); limit.threshold.value = -3; limit.ratio.value = 12; limit.attack.value = 0.003; limit.release.value = 0.15; // no crackling
        src.connect(node).connect(limit).connect(ctx.destination); a = { ctx, node }; amps.set(v, a);
      } catch { return false; }
    }
    if (a.ctx.state === 'suspended') a.ctx.resume().catch(() => {});
    a.node.gain.value = g; gain = g; return true;
  }
  function setSpeed(x) { const v = video(); speed = x; if (v) { v.preservesPitch = true; v.playbackRate = x; } }

  // ── a message on the player ──
  let note = null; let noteTimer = 0;
  function say(text, undo) {
    const p = player(); if (!p) return;
    if (note) note.remove();
    note = make('div', 'vanta-note'); note.append(svg([['M5 5l8 7-8 7z', true], ['M18 5v14']], 18), make('span', '', text));
    if (undo) { const b = make('button', '', 'Undo'); b.addEventListener('click', (e) => { e.stopPropagation(); undo(); note.remove(); }); note.append(b); }
    p.append(note); clearTimeout(noteTimer); const mine = note; noteTimer = setTimeout(() => { mine.classList.add('bye'); setTimeout(() => mine.remove(), 300); }, 4500);
  }
  function tick() {
    const v = video(); if (!v || adOn() || !segs.length || v.seeking || id !== idNow()) return;
    const t = v.currentTime;
    for (const s of shown()) {
      if (allowed.has(s) || t < s.from || t > s.to - 0.4) continue;
      const end = Math.min(s.to, (v.duration || s.to) - 0.05);
      if (end - t < 0.4) continue;
      v.currentTime = end;
      ipcRenderer.send('yt:skipped', Math.round(end - t));
      say(`Skipped ${NAMES[s.kind]}`, () => { allowed.add(s); v.currentTime = s.from; });
      return;
    }
  }
  function marks() {
    const old = document.querySelector('.vanta-marks'); const list = document.querySelector('#movie_player .ytp-progress-list'); const v = video();
    const key = `${id}|${v && Math.round(v.duration)}|${shown().map((s) => s.from).join()}`;
    if (old && old.dataset.k === key && old.isConnected) return;
    if (old) old.remove();
    if (!list || !v || !(v.duration > 0) || adOn() || !shown().length) return;
    const box = make('div', 'vanta-marks'); box.dataset.k = key;
    for (const s of shown()) { const m = make('i'); m.style.left = `${s.from / v.duration * 100}%`; m.style.width = `${Math.max(0.3, (Math.min(s.to, v.duration) - s.from) / v.duration * 100)}%`; m.style.background = COLORS[s.kind]; box.append(m); }
    list.append(box);
  }

  // ── the button and its panel ──
  const STYLE = `
  .vanta-marks { position: absolute; inset: 0; pointer-events: none; z-index: 45; } .vanta-marks i { position: absolute; top: 0; bottom: 0; opacity: .9; border-radius: 1px; }
  .vanta-note { position: absolute; right: 18px; bottom: 74px; z-index: 70; display: flex; align-items: center; gap: 10px; height: 42px; padding: 0 8px 0 14px; border-radius: 13px; background: #101018e8; color: #fff; font: 500 14px "Segoe UI Variable Text", "Segoe UI", sans-serif; border: 1px solid #ffffff24; box-shadow: 0 14px 44px #0009; animation: vantaUp .28s cubic-bezier(.2,.9,.3,1.3); transition: opacity .28s, transform .28s; }
  .vanta-note span { padding-right: 8px; } .vanta-note svg { color: var(--va2); } .vanta-note.bye { opacity: 0; transform: translateY(8px); }
  .vanta-note button { height: 28px; padding: 0 12px; border: 0; border-radius: 8px; background: #ffffff1f; color: #fff; font: inherit; font-size: 13px; cursor: pointer; } .vanta-note button:hover { background: #ffffff38; }
  @keyframes vantaUp { from { opacity: 0; transform: translateY(14px); } }
  .vanta-btn.ytp-button { display: inline-flex !important; align-items: center; justify-content: center; vertical-align: top; color: #fff; }
  .vanta-btn svg { transition: transform .25s cubic-bezier(.2,.9,.3,1.6); } .vanta-btn:hover svg { transform: scale(1.14) rotate(-6deg); } .vanta-btn.on { color: var(--va2); }
  .vanta-pop { color-scheme: dark; position: absolute; right: 14px; bottom: 68px; z-index: 71; width: 304px; max-height: calc(100% - 90px); overflow-y: auto; scrollbar-width: none; box-sizing: border-box; padding: 16px; border-radius: 18px; background: #101018f2; color: #ececf4; border: 1px solid #ffffff1f; box-shadow: 0 24px 70px #000b; font: 13px/1.35 "Segoe UI Variable Text", "Segoe UI", sans-serif; text-align: left; animation: vantaUp .24s cubic-bezier(.2,.9,.3,1.2); cursor: default; }
  .vanta-pop * { box-sizing: border-box; font-family: inherit; } .vanta-pop h4 { margin: 0 0 12px; font-size: 14.5px; font-weight: 600; display: flex; align-items: center; gap: 8px; } .vanta-pop h4 svg { color: var(--va2); }
  .vanta-line { display: flex; align-items: center; justify-content: space-between; margin: 12px 0 7px; color: #b9bbcb; font-size: 12.5px; } .vanta-line b { color: #fff; font-variant-numeric: tabular-nums; }
  .vanta-chips { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 5px; } .vanta-chips button, .vanta-acts button { height: 32px; border: 0; border-radius: 9px; background: #ffffff14; color: #ececf4; font-size: 12.5px; cursor: pointer; transition: background .12s, transform .12s; }
  .vanta-chips button:hover, .vanta-acts button:hover { background: #ffffff26; } .vanta-chips button:active, .vanta-acts button:active { transform: scale(.95); } .vanta-chips button.on, .vanta-acts button.on { background: linear-gradient(135deg, var(--va), var(--va2)); color: #fff; font-weight: 600; }
  .vanta-pop input[type=range] { width: 100%; margin: 9px 0 0; accent-color: var(--va); cursor: pointer; }
  .vanta-acts { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin: 14px 0 4px; }
  .vanta-tog { display: flex; align-items: center; gap: 10px; width: 100%; padding: 7px 0; border: 0; background: none; color: inherit; font-size: 13px; text-align: left; cursor: pointer; } .vanta-tog span { flex: 1; } .vanta-tog u { width: 8px; height: 8px; border-radius: 50%; }
  .vanta-tog i { width: 34px; height: 20px; border-radius: 10px; background: #ffffff24; position: relative; transition: background .18s; } .vanta-tog i::after { content: ""; position: absolute; left: 3px; top: 3px; width: 14px; height: 14px; border-radius: 50%; background: #fff; transition: transform .2s cubic-bezier(.2,.9,.3,1.4); }
  .vanta-tog.on i { background: var(--va); } .vanta-tog.on i::after { transform: translateX(14px); } .vanta-pop hr { border: 0; border-top: 1px solid #ffffff17; margin: 10px 0 6px; }
  .vanta-pop button:focus-visible, .vanta-note button:focus-visible { outline: 2px solid var(--va2); }`;
  let pop = null; let btn = null;
  const styleEl = make('style');
  const colors = () => { styleEl.textContent = `:root { --va: ${cfg.a}; --va2: ${cfg.b}; }${STYLE}`; };
  const setCfg = (k, v) => { ipcRenderer.send('yt:set', k, v); };
  function closePop() { if (pop) { pop.remove(); pop = null; if (btn) btn.setAttribute('aria-expanded', 'false'); } }
  function drawPop() {
    const at = pop ? pop.scrollTop : 0; const still = !!pop; if (pop) pop.remove();
    pop = make('div', 'vanta-pop'); if (still) pop.style.animation = 'none';
    const h = make('h4', '', ''); h.append(svg([['M12 2.8l2.1 6.1 6.1 2.1-6.1 2.1L12 19.200l-2.100-6.100L3.800 11l6.100-2.100z', true]], 18), 'YouTube tools'); pop.append(h);
    const line = (name, val) => { const l = make('div', 'vanta-line'); const b = make('b', '', val); l.append(name, b); pop.append(l); return b; };
    const chips = (vals, cur, show, set) => { const c = make('div', 'vanta-chips'); for (const x of vals) { const b = make('button', Math.abs(x - cur) < 0.01 ? 'on' : '', show(x)); b.addEventListener('click', () => { set(x); drawPop(); }); c.append(b); } pop.append(c); };
    const v = video(); if (v && !adOn()) speed = v.playbackRate;
    const sp = line('Speed', `${+speed.toFixed(2)}×`);
    chips([1, 1.25, 1.5, 2, 3], speed, (x) => `${x}×`, setSpeed);
    const r = make('input'); r.type = 'range'; r.min = '0.25'; r.max = '4'; r.step = '0.05'; r.value = String(speed); r.setAttribute('aria-label', 'Speed');
    r.addEventListener('input', () => { setSpeed(Number(r.value)); sp.textContent = `${+speed.toFixed(2)}×`; }); r.addEventListener('change', drawPop); pop.append(r);
    line('Louder', `${Math.round(gain * 100)}%`);
    chips([1, 1.5, 2, 3], gain, (x) => `${x * 100}%`, (x) => { if (!setGain(x)) say('This video’s sound can’t be made louder'); });
    const acts = make('div', 'vanta-acts');
    const lo = make('button', loop ? 'on' : '', loop ? 'Looping' : 'Loop video'); lo.addEventListener('click', () => { loop = !loop; const x = video(); if (x) x.loop = loop; drawPop(); });
    const ph = make('button', '', 'Save picture'); ph.addEventListener('click', picture); acts.append(lo, ph); pop.append(acts, make('hr'));
    const tog = (name, on, set, color) => { const b = make('button', `vanta-tog${on ? ' on' : ''}`); if (color) { const d = make('u'); d.style.background = color; b.append(d); } b.append(make('span', '', name), make('i')); b.setAttribute('aria-pressed', String(on)); b.addEventListener('click', () => set(!on)); pop.append(b); };
    tog('Skip sponsors', cfg.skip.sponsor, (x) => setCfg('ytSkipSponsor', x), COLORS.sponsor);
    tog('Skip self-promotion', cfg.skip.selfpromo, (x) => setCfg('ytSkipSelfpromo', x), COLORS.selfpromo);
    tog('Skip “like & subscribe”', cfg.skip.interaction, (x) => setCfg('ytSkipInteraction', x), COLORS.interaction);
    tog('Skip intros', cfg.skip.intro, (x) => setCfg('ytSkipIntro', x), COLORS.intro);
    tog('Skip end cards', cfg.skip.outro, (x) => setCfg('ytSkipOutro', x), COLORS.outro);
    pop.append(make('hr'));
    tog('Hide Shorts', cfg.hideShorts, (x) => setCfg('ytHideShorts', x));
    tog('Hide suggested videos', cfg.hideRecs, (x) => setCfg('ytHideRecs', x));
    for (const t of ['click', 'dblclick', 'mousedown', 'mouseup', 'wheel', 'keydown', 'contextmenu']) pop.addEventListener(t, (e) => e.stopPropagation(), { passive: true });
    player().append(pop); pop.scrollTop = at;
  }
  function picture() {
    const v = video(); if (!v || !v.videoWidth) return;
    try {
      const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; c.getContext('2d').drawImage(v, 0, 0);
      c.toBlob((b) => { if (!b) return; const a = make('a'); a.href = URL.createObjectURL(b); const t = Math.floor(v.currentTime); a.download = `YouTube ${id} ${Math.floor(t / 60)}.${String(t % 60).padStart(2, '0')}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 30000); say('Picture saved'); }, 'image/png');
    } catch { say('This video doesn’t allow pictures'); }
  }
  function button() {
    const bar = document.querySelector('#movie_player .ytp-right-controls'); if (!bar || bar.querySelector('.vanta-btn')) return;
    btn = make('button', 'ytp-button vanta-btn'); btn.title = 'Vanta: YouTube tools'; btn.setAttribute('aria-label', 'YouTube tools'); btn.setAttribute('aria-expanded', 'false');
    btn.append(svg([['M12 2.8l2.100 6.100 6.100 2.100-6.100 2.100L12 19.200l-2.100-6.100L3.800 11l6.100-2.100z', true], ['M19 16.500v4M17 18.500h4']]));
    btn.addEventListener('click', (e) => { e.stopPropagation(); if (pop) closePop(); else { drawPop(); btn.setAttribute('aria-expanded', 'true'); } });
    bar.prepend(btn);
  }

  // ── following the page from video to video ──
  async function load() {
    const want = id;
    if (!want || !Object.values(cfg.skip).some(Boolean)) return;
    const got = await ipcRenderer.invoke('yt:segments', want).catch(() => []);
    if (want === id) { segs = Array.isArray(got) ? got : []; marks(); }
  }
  function check() {
    if (!cfg.on) { closePop(); return; }
    const now = idNow();
    if (now !== id) {
      id = now; segs = []; allowed = new Set(); loop = false; closePop(); marks(); load();
    }
    if (!id) return;
    button(); marks();
    // Your usual speed, once per video.
    const v = video();
    if (v && v.readyState > 1 && !adOn() && freshFor !== id) { freshFor = id; v.loop = loop; if (cfg.speed !== 1) setSpeed(cfg.speed); }
  }
  ipcRenderer.on('yt:changed', (_e, c) => { const had = Object.values(cfg.skip).some(Boolean); cfg = c; colors(); applyHide(); if (!had) load(); if (!cfg.on) { document.querySelectorAll('.vanta-btn, .vanta-marks').forEach((x) => x.remove()); closePop(); } check(); if (pop) drawPop(); });
  const start = () => {
    colors(); document.documentElement.append(styleEl); applyHide();
    document.addEventListener('timeupdate', () => { if (cfg.on) tick(); }, true);
    document.addEventListener('durationchange', check, true); document.addEventListener('yt-navigate-finish', check); document.addEventListener('loadeddata', check, true);
    document.addEventListener('mousedown', (e) => { if (pop && !pop.contains(e.target) && !(btn && btn.contains(e.target))) closePop(); }, true);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && pop) { closePop(); e.stopPropagation(); } }, true);
    setInterval(check, 1000); check();
  };
  if (document.documentElement) start(); else document.addEventListener('DOMContentLoaded', start, { once: true });
})();
