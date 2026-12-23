/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
// The wallpaper pictures and their color controls, shared by the new tab page's Customize panel and Settings.
// Only for Vanta's own wallpapers: your photo stays the way it is.
(() => {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const HEX = /^#[0-9a-f]{6}$/i;
  const PRESETS = [
    ['Sunset', '#ff8a3d', '#c2255c'], ['Ice', '#a5e8ff', '#3b6cff'], ['Forest', '#b8f171', '#0f7a55'], ['Candy', '#ff7ad9', '#7a5cff'],
    ['Gold', '#ffd166', '#a8521c'], ['Neon', '#19f5c1', '#c026ff'], ['Cherry', '#ff4d5e', '#7a1038'], ['Moon', '#d7dcea', '#4a5372'],
  ];
  const SLIDERS = [['sat', 'Color strength', 0, 200], ['light', 'Brightness', 40, 140], ['speed', 'Speed', 0, 300]];

  // What a wallpaper looks like right now: its own or the theme's colors, with your changes on top.
  function colorsOf(id, mine, theme, base) {
    const w = window.vantaWall.info(id) || {};
    const c = mine || {};
    const plain = id === 'solid';
    const a = c.a || w.a || (plain ? base : theme && theme.a) || '#7c5cff';
    return { a, b: c.b || w.b || (plain ? a : theme && theme.b) || '#22d3ee', sat: c.sat == null ? 100 : c.sat, light: c.light == null ? 100 : c.light, speed: c.speed == null ? 100 : c.speed };
  }
  const plainCss = (c) => (c.a === c.b ? c.a : `linear-gradient(160deg, ${c.a}, ${c.b})`);
  const lum = (h) => { const n = parseInt(h.slice(1), 16); const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(n >> 16 & 255) + 0.7152 * f(n >> 8 & 255) + 0.0722 * f(n & 255); };
  // Dark or light text on a plain color, whichever reads better.
  const wantsDarkText = (c) => { const l = (lum(c.a) + lum(c.b)) / 2; return (l + 0.05) / 0.05 > 1.05 / (l + 0.05); };

  // Small pictures of every wallpaper, drawn one at a time so nothing stutters, and remembered.
  const shots = new Map(); let queue = []; let busy = false;
  const keyOf = (id, c, base, light) => [id, c.a, c.b, c.sat, c.light, base, light].join();
  function next() {
    const job = queue.shift();
    if (!job) { busy = false; return; }
    busy = true;
    if (job.el.isConnected) {
      if (!shots.has(job.key)) { if (shots.size > 200) shots.clear(); shots.set(job.key, window.vantaWall.shot(job.id, job.look, 256, 160)); }
      const url = shots.get(job.key);
      if (url) { job.el.style.backgroundImage = `url("${url}")`; job.el.classList.add('shot'); }
    }
    setTimeout(next, 12);
  }
  // Fills every [data-shot="aurora"] inside root.
  function paint(root, { all, theme, base, light }) {
    queue = queue.filter((j) => !root.contains(j.el));
    for (const el of root.querySelectorAll('[data-shot]')) {
      const id = el.dataset.shot; const c = colorsOf(id, all[id], theme, base);
      if (id === 'solid') { el.style.background = plainCss(c); continue; }
      const own = !!(window.vantaWall.info(id) || {}).a;
      el.classList.toggle('flip', !!light && !own);
      const key = keyOf(id, c, base, light); const job = { el, id, key, look: { ...c, base: light && !own ? '#101014' : base, flip: !!light && !own } };
      if (shots.get(key)) { el.style.backgroundImage = `url("${shots.get(key)}")`; el.classList.add('shot'); } else queue.push(job);
    }
    if (!busy) next();
  }

  function html(id, mine, theme, base) {
    if (id === 'image') return '';
    const c = colorsOf(id, mine, theme, base); const plain = id === 'solid';
    const swatch = (k, name) => `<label class="wc-sw"><input type="color" data-wc="${k}" value="${esc(c[k])}" aria-label="${name}"><span>${name}</span></label>`;
    return `<div class="wcol" data-wall-id="${esc(id)}">
      <div class="wc-presets">${PRESETS.map(([n, a, b]) => `<button type="button" class="wc-pre${c.a === a && c.b === b ? ' on' : ''}" data-pre="${a},${b}" title="${n}" aria-label="${n}" style="background:linear-gradient(135deg,${a} 50%,${b} 50%)"></button>`).join('')}</div>
      <div class="wc-pair">${swatch('a', plain ? 'Color' : 'First color')}${swatch('b', plain ? 'Fades into' : 'Second color')}</div>
      ${plain ? '' : SLIDERS.map(([k, name, min, max]) => `<label class="wc-sl"><span>${name}</span><input type="range" data-wc="${k}" min="${min}" max="${max}" step="5" value="${c[k]}" aria-label="${name}"><output>${c[k]}%</output></label>`).join('')}
      <div class="wc-acts"><button type="button" data-wcact="shuffle">Surprise me</button><button type="button" data-wcact="reset"${mine ? '' : ' disabled'}>Back to normal</button></div>
    </div>`;
  }
  const hsl = (h, s, l) => { const f = (n) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0'); }; return `#${f(0)}${f(8)}${f(4)}`; };
  // onLive(id, colors): while dragging. onSave(id, colors or null): when done.
  function bind(root, { onLive, onSave }) {
    const read = (box) => { const v = {}; for (const i of box.querySelectorAll('[data-wc]')) v[i.dataset.wc] = i.type === 'range' ? Number(i.value) : i.value.toLowerCase(); return v; };
    root.addEventListener('input', (e) => {
      const box = e.target.dataset && e.target.dataset.wc && e.target.closest('.wcol'); if (!box) return;
      const out = e.target.parentElement.querySelector('output'); if (out) out.textContent = `${e.target.value}%`;
      onLive(box.dataset.wallId, read(box));
    });
    root.addEventListener('change', (e) => { const box = e.target.dataset && e.target.dataset.wc && e.target.closest('.wcol'); if (box) { e.stopPropagation(); onSave(box.dataset.wallId, read(box)); } });
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-pre], [data-wcact]'); const box = b && b.closest('.wcol'); if (!box) return;
      const id = box.dataset.wallId;
      if (b.dataset.wcact === 'reset') { onSave(id, null); return; }
      let a, b2;
      if (b.dataset.pre) [a, b2] = b.dataset.pre.split(',');
      else { const h = Math.random() * 360, gap = [40, 75, 150, 200][Math.floor(Math.random() * 4)]; a = hsl(h, 0.95, 0.64); b2 = hsl((h + gap) % 360, 0.75, 0.42); }
      onSave(id, { ...read(box), a, b: b2 });
    });
  }
  window.vantaColors = { html, bind, paint, colorsOf, plainCss, wantsDarkText, valid: (h) => HEX.test(h) };
})();
