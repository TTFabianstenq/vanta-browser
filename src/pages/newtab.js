/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
const $ = (s) => document.querySelector(s);
const api = window.vanta;

let NTP = {};
const calm = () => NTP.motion === false || matchMedia('(prefers-reduced-motion: reduce)').matches;
// The clock, one box per character, so only the digit that changes rolls over. "PM" is small.
let clockText = '';
function drawClock(text) {
  if (text === clockText) return;
  const el = $('#clock');
  const sameShape = clockText.replace(/\d/g, '0') === text.replace(/\d/g, '0');
  const m = /^([\d\s]*\d.\d+)\s*(.*)$/.exec(text);
  const main = m ? m[1] : text;
  if (!sameShape || !el.children.length) {
    el.replaceChildren(...[...main].map((c) => Object.assign(document.createElement('span'), { className: /\d/.test(c) ? 'd' : 'sep', textContent: c })));
    if (m && m[2]) el.append(Object.assign(document.createElement('small'), { textContent: m[2] }));
  } else {
    [...main].forEach((c, i) => {
      const s = el.children[i];
      if (!s || s.textContent === c) return;
      s.textContent = c;
      if (!calm()) s.animate([{ transform: 'translateY(-.35em)', opacity: 0, filter: 'blur(6px)' }, { transform: 'none', opacity: 1, filter: 'none' }], { duration: 420, easing: 'cubic-bezier(.2,.9,.25,1.2)' });
    });
    const s = el.querySelector('small'); if (s && m) s.textContent = m[2];
  }
  el.setAttribute('aria-label', text);
  clockText = text;
}
// Numbers count up once, when the page opens.
let counted = false;
function countUp(el, to, show) {
  if (counted || calm() || document.hidden || !to) { el.textContent = show(to); return; }
  const t0 = performance.now();
  const step = (now) => {
    const k = Math.min(1, (now - t0) / 1100), v = 1 - Math.pow(1 - k, 4);
    el.textContent = show(k < 1 ? Math.round(to * v) : to);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
setTimeout(() => document.body.classList.remove('intro'), 1300);
function tick() {
  const d = new Date();
  // 24-hour: 08:09. 12-hour: 8:09 PM (no leading zero, like a normal clock).
  drawClock(d.toLocaleTimeString([], { hour: NTP.clock24 ? '2-digit' : 'numeric', minute: '2-digit', hour12: !NTP.clock24 }));
  const h = d.getHours();
  const part = h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  const date = d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
  $('#greet').textContent = NTP.greeting === false ? date : `${part}${NTP.name ? `, ${NTP.name}` : ''} · ${date}`;
}
tick();
setInterval(tick, 1000);

$('#search').addEventListener('submit', (e) => {
  e.preventDefault();
  const v = $('#q').value.trim();
  if (v) api.go(v);
});

const fmt = (n) => Number(n || 0).toLocaleString();
function timeSaved(blocked) {
  const secs = Math.round(blocked * 0.05);
  if (secs < 60) return `${secs}s`;
  if (secs < 3600) return `${Math.round(secs / 60)} min`;
  return `${(secs / 3600).toFixed(1)} h`;
}

// "Plain" in a color you picked, with text that stays readable on it.
function plainWall(c) {
  document.body.style.colorScheme = c ? (window.vantaColors.wantsDarkText(c) ? 'light' : 'dark') : '';
  if (c) $('#wall').style.background = window.vantaColors.plainCss(c);
}
async function load() {
  if (!api) return;
  const [stats, sites, engine] = await Promise.all([api.stats(), api.topSites(), api.engine()]);
  $('#q').placeholder = `Search privately with ${engine}`;
  const root = document.documentElement.style;
  if (stats.theme) { root.setProperty('--accent', stats.theme.a); root.setProperty('--accent2', stats.theme.b); }
  const n = stats.ntp || {};
  $('#clock').hidden = $('#greet').hidden = n.clock === false;
  $('#sites').hidden = n.topSites === false;
  $('#stats').hidden = n.stats === false;
  $('#tips').hidden = n.tips === false;
  NTP = n;
  const wall = n.wallpaper || 'aurora';
  document.body.dataset.wall = wall;
  document.body.classList.toggle('light', !!n.light);
  if (n.base) document.body.style.backgroundColor = n.base;
  document.body.classList.toggle('calm', calm());
  { // a note about the season's looks, until you've seen it
    let el = $('#season'); const want = n.season && n.season.hint && api.custom;
    if (el && !want) el.remove();
    else if (!el && want) {
      el = document.createElement('div'); el.id = 'season';
      el.innerHTML = '<i aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="10" width="16" height="10" rx="1.5"/><path d="M3 7h18v3H3zM12 7v13M12 7C10 2 5.500 3 7 6c.6 1 3 1 5 1zM12 7c2-5 6.500-4 5-1-.6 1-3 1-5 1z"/></svg></i><span><b></b><small></small></span><button data-s="on">Try it</button><button data-s="seen" class="no" aria-label="No thanks" title="No thanks">\u2715</button>';
      el.querySelector('b').textContent = `${n.season.name} looks are here`; el.querySelector('small').textContent = `Until ${n.season.until}. Your own look comes back after.`;
      el.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) api.custom.set('season', b.dataset.s); });
      document.body.append(el);
    }
  }
  if (window.vantaWidgets) window.vantaWidgets.render(n.widgets || {});
  // Live wallpaper where the PC can draw it, else the plain one.
  const info = window.vantaWall.info(wall) || {};
  const own = !!info.a; // comes in its own colors, not the theme's
  const col = window.vantaColors.colorsOf(wall, (n.wallColors || {})[wall], stats.theme, n.base);
  const live = window.vantaWall.has(wall)
    && window.vantaWall.show(wall, { ...col, base: n.light && !own ? '#101014' : n.base, flip: !!n.light && !own, move: n.aurora !== false && !calm() });
  if (!live) window.vantaWall.hide();
  document.body.classList.toggle('live', live);
  document.body.classList.toggle('own', own);
  $('#wall').style.background = '';
  plainWall(wall === 'solid' && (n.wallColors || {}).solid ? col : null);
  if (own && !live) $('#wall').style.background = `linear-gradient(0deg, ${col.a}, ${col.b} 70%)`; // no graphics card
  $('.aurora').classList.toggle('off', live || own || !['aurora', 'nebula', 'silk', 'topo'].includes(wall));
  $('.aurora').classList.toggle('still', n.aurora === false || calm());
  if (wall === 'image' && n.wallUrl) $('#wall').style.backgroundImage = `url("${n.wallUrl.replace(/["\\]/g, '')}")`;
  $('#dim').style.opacity = String((Number(n.dim) || 0) / 100);
  $('#search').hidden = n.search === false;
  tick();
  countUp($('#s-blocked'), stats.blocked, fmt);
  countUp($('#s-upgraded'), stats.upgraded, fmt);
  countUp($('#s-params'), stats.paramsStripped, fmt);
  countUp($('#s-time'), stats.blocked, timeSaved);
  counted = true;

  drawSites(sites);
}

// ── shortcuts ──────────────────────────────────────────────
let sitesKey = '';
let sitesNow = [];
const siteSort = window.vantaSortable ? window.vantaSortable($('#sites'), {
  items: () => [...document.querySelectorAll('#sites .site.custom')],
  axis: 'grid',
  skip: '.rm, .ed',
  calm: () => calm(),
  onDrop: (el, to, from) => {
    const [s] = sitesNow.splice(from, 1);
    sitesNow.splice(to, 0, s);
    sitesKey = JSON.stringify(sitesNow);
    api.orderShortcuts(sitesNow.map((x) => x.id));
  },
  onEnd: () => { if (waiting) { const w = waiting; waiting = null; drawSites(w); } },
}) : { active: false };
let waiting = null; // changed elsewhere while you were dragging
function drawSites(sites) {
  if (siteSort.active) { waiting = sites; return; }
  if (document.querySelector('#sites .gone')) { setTimeout(() => load(), 280); return; } // let a deleted tile leave first
  const key = JSON.stringify(sites);
  if (key === sitesKey) return; // nothing new: leave the tiles alone, so they don't flash
  sitesKey = key; sitesNow = sites.slice();
  closeTileMenu();
  const host = $('#sites');
  host.innerHTML = '';
  const hues = [262, 200, 330, 160, 30, 220, 290, 180];
  sites.forEach((s, i) => {
    const a = document.createElement('a');
    a.className = `site${s.custom ? ' custom' : ''}`;
    a.style.setProperty('--i', i);
    a.href = s.url;
    a.title = s.custom ? `${s.title}\n${s.url}` : s.title;
    const name = s.custom ? s.title : s.host.replace(/^www\./, '').split('.')[0];
    const ico = document.createElement('div');
    ico.className = 'ico';
    ico.style.background = `linear-gradient(135deg, hsl(${hues[i % 8]} 60% 32%), hsl(${hues[i % 8] + 30} 60% 22%))`;
    if (s.host) {
      const img = new Image();
      img.src = `https://${s.host}/favicon.ico`;
      img.onload = () => { if (img.naturalWidth > 1) { ico.style.background = ''; ico.classList.add('pic'); ico.replaceChildren(img); } };
    }
    ico.textContent = (name || '?').charAt(0).toUpperCase();
    const nm = document.createElement('div');
    nm.className = 'nm';
    nm.textContent = name;
    const rm = document.createElement('button');
    rm.className = 'rm';
    rm.textContent = '×';
    rm.title = s.custom ? 'Delete shortcut' : 'Remove';
    rm.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      if (s.custom) api.removeShortcut(s.id); else api.hideTopSite(s.url);
      goneTile(a);
    });
    a.append(ico, nm, rm);
    if (s.custom) {
      const ed = document.createElement('button');
      ed.className = 'ed';
      ed.title = 'Edit shortcut';
      ed.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>';
      ed.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openShortcutForm(s); });
      a.append(ed);
    }
    if (api.tileAction) a.addEventListener('contextmenu', (e) => { e.preventDefault(); openTileMenu(e, s, name, a); });
    host.appendChild(a);
  });
  if (api.saveShortcut) {
    const add = document.createElement('button');
    add.className = 'site add';
    add.title = 'Add shortcut';
    add.style.setProperty('--i', sites.length);
    add.innerHTML = '<div class="ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg></div><div class="nm">Add shortcut</div>';
    add.addEventListener('click', () => openShortcutForm(null));
    host.appendChild(add);
  }
}

// A tile you delete shrinks away and the others move up.
function goneTile(el) {
  if (calm() || !el.animate) { el.remove(); return; }
  const w = el.offsetWidth;
  el.style.pointerEvents = 'none';
  el.classList.add('gone');
  el.animate([{ width: `${w}px`, opacity: 1, transform: 'none' }, { width: `${w}px`, opacity: 0, transform: 'scale(.6)', offset: 0.5 }, { width: '0px', paddingLeft: 0, paddingRight: 0, opacity: 0, transform: 'scale(.6)' }], { duration: 260, easing: 'ease-out', fill: 'forwards' });
  setTimeout(() => el.remove(), 260);
}

// ── right-click menu on a tile ─────────────────────────────
const MENU_ICONS = {
  tab: '<path d="M4 6h16v13H4zM4 10h16"/>',
  split: '<path d="M4 5h16v14H4zM12 5v14"/>',
  priv: '<path d="M3 11h18M6 11l2-6h8l2 6"/><circle cx="7.5" cy="15.5" r="2.5"/><circle cx="16.5" cy="15.5" r="2.5"/><path d="M10 15.5h4"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  clean: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  rename: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  url: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.6 2.5 14.4 0 17M12 3.5c-2.5 2.6-2.5 14.4 0 17"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
};
function openTileMenu(ev, s, name, tileEl) {
  closeTileMenu();
  const items = [
    ['Open in new tab', 'tab', () => api.tileAction('newTab', s.url)],
    ['Open in split view', 'split', () => api.tileAction('split', s.url)],
    ['Open in private tab', 'priv', () => api.tileAction('private', s.url)],
    null,
    ['Copy link', 'copy', () => api.tileAction('copy', s.url)],
    ['Copy clean link', 'clean', () => api.tileAction('copyClean', s.url)],
    null,
    ['Rename…', 'rename', () => editTile(s, name, 'name')],
    ['Change URL…', 'url', () => editTile(s, name, 'url')],
    [s.custom ? 'Delete shortcut' : 'Remove from this page', 'trash', () => {
      if (s.custom) api.removeShortcut(s.id); else api.hideTopSite(s.url);
      goneTile(tileEl);
    }, true],
  ];
  const m = document.createElement('div');
  m.id = 'tile-menu';
  m.setAttribute('role', 'menu');
  const head = document.createElement('div');
  head.className = 'tm-head';
  head.textContent = s.url.replace(/^https?:\/\//, '').replace(/\/$/, '');
  m.appendChild(head);
  for (const it of items) {
    if (!it) { m.appendChild(Object.assign(document.createElement('div'), { className: 'tm-sep' })); continue; }
    const [label, ic, run, danger] = it;
    const b = document.createElement('button');
    b.className = `tm-item${danger ? ' danger' : ''}`;
    b.setAttribute('role', 'menuitem');
    b.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${MENU_ICONS[ic]}</svg><span></span>`;
    b.querySelector('span').textContent = label;
    b.addEventListener('click', (e) => { e.preventDefault(); closeTileMenu(); run(); });
    b.addEventListener('mouseenter', () => b.focus({ preventScroll: true }));
    m.appendChild(b);
  }
  m.addEventListener('contextmenu', (e) => e.preventDefault());
  m.addEventListener('keydown', (e) => {
    const all = [...m.querySelectorAll('.tm-item')];
    const i = all.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); all[(i + 1) % all.length].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); all[(i - 1 + all.length) % all.length].focus(); }
    else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); closeTileMenu(); tileEl.focus({ preventScroll: true }); }
  });
  document.body.appendChild(m);
  // Keep it on screen.
  const r = m.getBoundingClientRect();
  const x = Math.min(ev.clientX, window.innerWidth - r.width - 8);
  const y = ev.clientY + r.height > window.innerHeight - 8 ? Math.max(8, ev.clientY - r.height) : ev.clientY;
  m.style.left = `${Math.max(8, x)}px`;
  m.style.top = `${y}px`;
  tileEl.classList.add('menu-open');
  if (!ev.clientX && !ev.clientY) m.querySelector('.tm-item').focus(); // opened with the keyboard
  setTimeout(() => {
    document.addEventListener('mousedown', outsideMenu, true);
    window.addEventListener('blur', closeTileMenu);
    window.addEventListener('resize', closeTileMenu);
    window.addEventListener('wheel', closeTileMenu, { passive: true });
  });
}
function outsideMenu(e) { const m = document.getElementById('tile-menu'); if (m && !m.contains(e.target)) closeTileMenu(); }
function closeTileMenu() {
  const m = document.getElementById('tile-menu');
  if (m) m.remove();
  document.querySelectorAll('.site.menu-open').forEach((x) => x.classList.remove('menu-open'));
  document.removeEventListener('mousedown', outsideMenu, true);
  window.removeEventListener('blur', closeTileMenu);
  window.removeEventListener('resize', closeTileMenu);
  window.removeEventListener('wheel', closeTileMenu);
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeTileMenu(); });
// Renaming or re-pointing a bookmark/most-visited tile turns it into your own shortcut in the same place.
function editTile(s, name, focus) {
  if (s.custom) openShortcutForm(s, { focus });
  else openShortcutForm(null, { focus, prefill: { title: name, url: s.url }, replaces: s.url, heading: focus === 'url' ? 'Change URL' : 'Rename shortcut' });
}

// ── add / edit a shortcut ─────────────────────────────────
function openShortcutForm(existing, opts = {}) {
  closeTileMenu();
  closeShortcutForm();
  const wrap = document.createElement('div');
  wrap.id = 'sc-modal';
  wrap.innerHTML = `
    <form class="sc-card" novalidate>
      <h2></h2>
      <label>Name<input name="scName" maxlength="40" autocomplete="off" spellcheck="false" placeholder="e.g. YouTube"></label>
      <label>URL<input name="scUrl" autocomplete="off" spellcheck="false" placeholder="e.g. youtube.com"></label>
      <div class="sc-err" hidden></div>
      <div class="sc-btns"><button type="button" class="sc-cancel">Cancel</button><button type="submit" class="sc-save">Done</button></div>
    </form>`;
  const form = wrap.querySelector('form');
  form.querySelector('h2').textContent = opts.heading || (existing ? (opts.focus === 'url' ? 'Change URL' : opts.focus === 'name' ? 'Rename shortcut' : 'Edit shortcut') : 'Add shortcut');
  const nameIn = form.elements.scName;
  const urlIn = form.elements.scUrl;
  const pre = existing || opts.prefill || {};
  nameIn.value = pre.title || '';
  urlIn.value = pre.url || '';
  const err = form.querySelector('.sc-err');
  const save = form.querySelector('.sc-save');
  const sync = () => { save.disabled = !urlIn.value.trim(); };
  urlIn.addEventListener('input', () => { sync(); err.hidden = true; urlIn.classList.remove('bad'); });
  sync();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (save.disabled) return;
    save.disabled = true;
    let r;
    try { r = await api.saveShortcut({ id: existing ? existing.id : '', title: nameIn.value, url: urlIn.value }); } catch (x) { r = { ok: false, message: x.message }; }
    if (r && r.ok) {
      if (opts.replaces) api.hideTopSite(opts.replaces);
      closeShortcutForm(); setTimeout(load, 50); return;
    }
    err.textContent = (r && r.message) || 'Couldn’t save that shortcut.';
    err.hidden = false;
    if (r && r.field === 'url') { urlIn.classList.add('bad'); urlIn.focus(); }
    sync();
  });
  form.querySelector('.sc-cancel').addEventListener('click', closeShortcutForm);
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) closeShortcutForm(); });
  wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeShortcutForm(); });
  document.body.appendChild(wrap);
  const f = opts.focus === 'url' ? urlIn : nameIn;
  f.focus();
  if (opts.focus) f.select();
}
function closeShortcutForm() {
  const m = document.getElementById('sc-modal');
  if (m) m.remove();
}
// ── Customize panel: wallpaper, darkening, theme and colors right on this page ──
const CZ_WALLS = [...window.vantaWall.list.map((w) => [w.id, w.name]), ['image', 'Your photo']];
const CZ_DIM = [[0, 'Off'], [20, 'Light'], [40, 'Medium'], [60, 'Strong']];
const CZ_SVG = {
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  img: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M20.5 16l-5-5-8 8"/>',
  up: '<path d="M12 16V4M7 9l5-5 5 5M5 20h14"/>',
};
const czIcon = (k) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${CZ_SVG[k]}</svg>`;
const czEsc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let czErr = '';
async function renderCustomize() {
  const box = $('#cz');
  if (box.hidden || !api || !api.custom) return;
  const c = await api.custom.get();
  const wallUrl = c.imageUrl ? String(c.imageUrl).replace(/["\\']/g, '') : '';
  const wallBtn = ([id, name]) => {
    if (id === 'image') {
      const style = c.hasImage && wallUrl ? ` style="background-image:url('${czEsc(wallUrl)}')"` : '';
      return `<button class="cz-wall w-image${c.wallpaper === 'image' ? ' on' : ''}" data-k="ntpWallpaper" data-v="image" data-has="${c.hasImage ? 1 : 0}"${style} title="${c.hasImage ? 'Use your photo' : 'Choose a photo from your PC'}">${c.hasImage ? '' : czIcon('img')}<span>${name}</span></button>`;
    }
    return `<button class="cz-wall w-${id}${c.wallpaper === id ? ' on' : ''}" data-shot="${id}" data-k="ntpWallpaper" data-v="${id}"><span>${name}</span></button>`;
  };
  const walls = CZ_WALLS.map(wallBtn).join('');
  const dim = CZ_DIM.map(([v, n]) => `<button class="${Number(c.dim) === v ? 'on' : ''}" data-k="ntpDim" data-v="${v}" data-num="1">${n}</button>`).join('');
  const themeBtn = (t) => `<button class="cz-theme${c.themeBase === t.id ? ' on' : ''}" data-k="themeBase" data-v="${czEsc(t.id)}"><i style="background:linear-gradient(135deg,${czEsc(t.bg3)},${czEsc(t.bg)})"></i>${czEsc(t.name)}</button>`;
  const themes = c.themes.filter((t) => !t.season).map(themeBtn).join('');
  const accentBtn = (a) => `<button class="cz-accent${c.accent === a.id ? ' on' : ''}" data-k="accent" data-v="${czEsc(a.id)}" title="${czEsc(a.name)}" aria-label="${czEsc(a.name)}" style="background:linear-gradient(135deg,${czEsc(a.a)},${czEsc(a.b)})"></button>`;
  const accents = c.accents.filter((a) => !a.season).map(accentBtn).join('');
  const season = c.season ? `<div class="cz-season"><div class="cz-label">${czEsc(c.season.name)} <em>until ${czEsc(c.season.until)}</em></div>
        <div class="cz-walls">${window.vantaWall.seasonal.map((w) => wallBtn([w.id, w.name])).join('')}</div>
        <div class="cz-themes">${c.themes.filter((t) => t.season).map(themeBtn).join('')}</div>
        <div class="cz-accents">${c.accents.filter((a) => a.season).map(accentBtn).join('')}<button class="cz-all" data-k="season" data-v="${c.season.on ? 'back' : 'on'}">${c.season.on ? 'Back to my old look' : 'Dress up everything'}</button></div></div>` : '';
  // Changing something draws the panel again: stay where you were.
  const old = box.querySelector('.cz-body'); const top = old ? old.scrollTop : 0;
  const at = document.activeElement && box.contains(document.activeElement) ? ['data-wc', 'data-pre', 'data-wcact', 'data-v'].map((a) => document.activeElement.hasAttribute(a) && `[${a}="${CSS.escape(document.activeElement.getAttribute(a))}"]`).find(Boolean) : '';
  box.innerHTML = `
    <div class="cz-head"><b>Customize</b><button class="cz-x" title="Close" aria-label="Close">${czIcon('x')}</button></div>
    <div class="cz-body">
      ${season}
      <div class="cz-label">Wallpaper</div>
      <div class="cz-walls">${walls}</div>
      <button class="cz-upload">${czIcon('up')}${c.hasImage ? 'Choose a different photo' : 'Upload your own photo'}</button>
      ${czErr ? `<div class="cz-err">${czEsc(czErr)}</div>` : ''}
      ${c.wallpaper === 'image' ? '' : `<div class="cz-label">Wallpaper colors</div>${window.vantaColors.html(c.wallpaper, c.wallColors[c.wallpaper], c.theme, c.base)}`}
      ${!['solid', 'image'].includes(c.wallpaper) ? `<div class="cz-row">Animate the wallpaper<button class="cz-toggle${c.aurora ? ' on' : ''}" data-k="ntpAurora" data-v="${c.aurora ? '0' : '1'}" data-bool="1" aria-label="Animate the wallpaper"></button></div>` : ''}
      <div class="cz-label">Widgets</div>
      ${[['ntpWeather', 'Weather'], ['ntpTodo', 'To-do list'], ['ntpFocus', 'Focus timer'], ['ntpNotes', 'Notes']].map(([k, name]) => `<div class="cz-row">${name}<button class="cz-toggle${c.widgets[k] ? ' on' : ''}" data-k="${k}" data-v="${c.widgets[k] ? '0' : '1'}" data-bool="1" aria-label="${name}"></button></div>`).join('')}
      <div class="cz-label">Darken wallpaper</div>
      <div class="cz-seg">${dim}</div>
      <div class="cz-label">Theme</div>
      <div class="cz-themes">${themes}</div>
      <div class="cz-label">Theme colors</div>
      <div class="cz-accents">${accents}</div>
      <a class="cz-more" href="vanta://settings/#appearance">More options in Settings</a>
    </div>`;
  box.querySelector('.cz-body').scrollTop = top;
  if (at) { const f = box.querySelector(at); if (f) f.focus({ preventScroll: true }); }
  window.vantaColors.paint(box, { all: c.wallColors, theme: c.theme, base: c.base, light: c.light });
}
async function czUpload() {
  czErr = '';
  const r = await api.custom.upload();
  if (r && r.ok === false && r.error) czErr = r.error;
  renderCustomize();
}
function openCustomize() {
  const box = $('#cz');
  box.hidden = false;
  document.body.classList.add('cz-open');
  renderCustomize().then(() => { const x = box.querySelector('.cz-x'); if (x) x.focus(); });
}
function closeCustomize() {
  $('#cz').hidden = true;
  document.body.classList.remove('cz-open');
  czErr = '';
}
if (api && api.custom) {
  window.vantaColors.bind($('#cz'), {
    onLive: (id, c) => { if (id === 'solid') plainWall(c); else window.vantaWall.tune(c); },
    onSave: (id, colors) => api.custom.set('wallColors', { id, colors }),
  });
  $('#customize').addEventListener('click', openCustomize);
  $('#cz').addEventListener('click', async (e) => {
    if (e.target.closest('.cz-x')) { closeCustomize(); $('#customize').focus(); return; }
    if (e.target.closest('.cz-upload')) { czUpload(); return; }
    const b = e.target.closest('[data-k]');
    if (!b) return;
    let v = b.dataset.v;
    if (b.dataset.num) v = Number(v);
    if (b.dataset.bool) v = v === '1';
    // Picking "Your photo" without one yet opens the file picker straight away.
    if (b.dataset.k === 'ntpWallpaper' && v === 'image' && b.dataset.has !== '1') { czUpload(); return; }
    await api.custom.set(b.dataset.k, v);
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#cz').hidden) closeCustomize(); });
  document.addEventListener('mousedown', (e) => {
    const box = $('#cz');
    if (!box.hidden && !box.contains(e.target) && !e.target.closest('#customize') && !e.target.closest('#sc-modal')) closeCustomize();
  });
} else {
  $('#customize').hidden = true;
}

load();
// Tiles lean a little toward the pointer.
document.addEventListener('pointermove', (e) => {
  const t = e.target.closest && e.target.closest('.site, #stats > div');
  if (!t || calm()) return;
  const r = t.getBoundingClientRect();
  t.style.setProperty('--mx', `${e.clientX - r.left}px`); t.style.setProperty('--my', `${e.clientY - r.top}px`);
}, { passive: true });
if (api && api.onSettingsChanged) api.onSettingsChanged(() => { load().then(renderCustomize); });

const TIPS = [
  'Press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>A</kbd> to see all your tabs at once.',
  '<kbd>Shift</kbd>+click a link to peek at it without leaving the page.',
  'Right-click a tab to put it in a group. Click the group’s label to fold it away.',
  'Press <kbd>Ctrl</kbd>+<kbd>K</kbd> for the command palette — tabs, history and every setting in one place.',
  'Press <kbd>Ctrl</kbd>+<kbd>\\</kbd> to put two tabs side by side.',
  'Press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd> to switch to vertical tabs.',
  'Press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> for focus mode.',
  'Press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>C</kbd> to copy a link with trackers removed.',
  'Every private tab gets its own isolated, in-memory cookie jar.',
  'Type <kbd>!w</kbd> <kbd>!yt</kbd> <kbd>!gh</kbd> before a search to jump straight to Wikipedia, YouTube or GitHub.',
  'Background tabs fall asleep automatically to save memory.',
];
$('#tips').innerHTML = TIPS[Math.floor(Math.random() * TIPS.length)];
