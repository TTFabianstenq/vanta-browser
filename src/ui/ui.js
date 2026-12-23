/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
const $ = (s) => document.querySelector(s);
const send = (...a) => window.vanta.send(...a);
const tabsEl = $('#tabs');
const urlEl = $('#url');
const tabEls = new Map();
let state = null;
let editing = false;
let justFocused = false;

// static icons
$('#newtab').innerHTML = icon('plus');
$('#vnewtab span').outerHTML = icon('plus');
$('#b-back').innerHTML = icon('back');
$('#b-forward').innerHTML = icon('forward');
$('#b-reload').innerHTML = icon('reload');
$('#b-split').innerHTML = icon('split');
$('#b-vpn').innerHTML = icon('vpn');
$('#b-tabs').innerHTML = icon('grid');
$('#b-sound').insertAdjacentHTML('beforeend', icon('sound'));
$('#b-palette').innerHTML = icon('command');
$('#b-ext').innerHTML = icon('puzzle');
$('#b-menu').innerHTML = icon('menu');
$('#b-sidebar').innerHTML = icon('sidebar');
$('#b-downloads').insertAdjacentHTML('beforeend', icon('download'));
$('#star').innerHTML = icon('star');
$('#boost').innerHTML = icon('wand');
$('#boost').onclick = () => send('ui:openBoost', rectOf($('#boost')));
window.vanta.on('ui:sound', (name) => { const s = state && state.settings; if (s && s.sounds && !s.dnd && !(state.mixer && state.mixer.muteAll)) Sound.play(String(name), s.soundVolume); });
$('#focus-exit').innerHTML = icon('focus');

const cmd = (c, a) => send('ui:command', c, a);
$('#newtab').onclick = () => send('ui:newTab');
$('#vnewtab').onclick = () => send('ui:newTab');
$('#b-back').onclick = () => cmd('back');
$('#b-forward').onclick = () => cmd('forward');
$('#b-reload').onclick = () => cmd(state && state.active && state.active.loading ? 'stop' : 'reload');
$('#b-split').onclick = () => cmd('split');
$('#b-tabs').onclick = () => cmd('overview');
$('#b-vpn').onclick = () => send('ui:vpnMenu', rectOf($('#b-vpn')));
$('#b-sound').onclick = () => send('ui:mixer', rectOf($('#b-sound')));
window.vanta.on('ui:openMixer', () => send('ui:mixer', rectOf($('#b-sound'))));
$('#reader').innerHTML = icon('book');
$('#reader').onclick = () => send('ui:reader');
$('#security').addEventListener('click', () => { if ($('#security').classList.contains('site')) send('ui:siteInfo', rectOf($('#security'))); });
$('#b-palette').onclick = () => cmd('palette');
$('#b-ext').onclick = () => {
  const r = $('#b-ext').getBoundingClientRect();
  send('ui:openExtensions', { x: r.x, y: r.y, width: r.width, height: r.height });
};
$('#b-menu').onclick = () => { const r = $('#b-menu').getBoundingClientRect(); send('ui:mainMenu', { x: r.x, y: r.y, width: r.width, height: r.height }); };
$('#b-profile').onclick = () => {
  const r = $('#b-profile').getBoundingClientRect();
  send('ui:openProfiles', { x: r.x, y: r.y, width: r.width, height: r.height });
};
$('#b-sidebar').onclick = () => cmd('verticalTabs');
$('#b-downloads').onclick = () => send('ui:downloadsMenu', rectOf($('#b-downloads')));
$('#star').onclick = () => cmd('bookmark');
window.vanta.on('ui:bookmarkBubble', () => {
  const r = $('#star').getBoundingClientRect();
  send('ui:openBookmarkBubble', { x: r.x, y: r.y, width: r.width, height: r.height });
});
$('#zoom').onclick = () => cmd('zoomReset');
$('#focus-exit').onclick = () => cmd('focusMode');
$('#shields').onclick = () => {
  const r = $('#shields').getBoundingClientRect();
  send('ui:openShields', { x: r.x, y: r.y, width: r.width, height: r.height });
};

// ── tabs ─────────────────────────────────────────────
function makeTab(id) {
  const el = document.createElement('div');
  el.className = 'tab';
  el.innerHTML = `<span class="fav"></span><span class="title"></span><span class="badges"></span><button class="close" title="Close (Ctrl+W)">${icon('x')}</button><i class="g-line"></i>`;
  el.addEventListener('mouseenter', () => hoverTab(id, el));
  el.addEventListener('mouseleave', () => unhoverTab());
  el.addEventListener('mousedown', (e) => {
    unhoverTab(true);
    if (e.button === 0 && !e.target.closest('.close, [data-mute]')) send('ui:activate', id);
  });
  el.addEventListener('auxclick', (e) => { if (e.button === 1) { e.preventDefault(); send('ui:close', id); } });
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); send('ui:tabMenu', id); });
  el.querySelector('.close').addEventListener('click', (e) => { e.stopPropagation(); send('ui:close', id); });
  el.querySelector('.badges').addEventListener('click', (e) => { if (e.target.closest('[data-mute]')) { e.stopPropagation(); send('ui:muteTab', id); } });
  el._k = {};
  return el;
}
// Point at a tab for a moment: a card with its title and a small picture. Once one is up, the next comes at once.
let hoverTimer = 0; let hoverUp = false; let hoverOff = 0;
function hoverTab(id, el) {
  clearTimeout(hoverTimer); clearTimeout(hoverOff);
  if (!state || !state.settings.tabPreviews) return;
  hoverTimer = setTimeout(() => {
    if (tabSort.active || !el.isConnected || !el.matches(':hover')) return;
    hoverUp = true;
    send('ui:tabHover', id, rectOf(el), document.body.classList.contains('vertical'));
  }, hoverUp ? 70 : 480);
}
function unhoverTab(now) {
  clearTimeout(hoverTimer); clearTimeout(hoverOff);
  if (!hoverUp) return;
  hoverOff = setTimeout(() => { hoverUp = false; send('ui:tabLeave'); }, now ? 0 : 90);
}
window.addEventListener('blur', () => unhoverTab(true));

// ── tab groups: a colored label in front of the group's tabs. Click folds them away. ──
const chipEls = new Map(); // group id → label
const groupOf = (id) => (state.groups || []).find((g) => g.id === id) || null;
let naming = null; // the group whose name you're typing
function makeChip(id) {
  const el = document.createElement('div');
  el.className = 'g-chip';
  el.innerHTML = '<span class="g-name"></span><span class="g-n"></span>';
  el.addEventListener('click', (e) => { if (!e.target.closest('input')) send('ui:foldGroup', id); });
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); send('ui:groupMenu', id); });
  el._k = {};
  return el;
}
function paintChips() {
  for (const [id, el] of chipEls) {
    const g = groupOf(id);
    if (!g) continue;
    const n = state.tabs.filter((t) => t.group === id).length;
    el.style.setProperty('--gc', g.color);
    el.classList.toggle('folded-up', g.collapsed);
    el.classList.toggle('has-active', state.tabs.some((t) => t.group === id && t.id === state.activeId));
    el.classList.toggle('nameless', !g.name);
    setIf(el, 'name', g.name, (v) => { el.querySelector('.g-name').textContent = v; });
    setIf(el, 'n', g.collapsed ? n : 0, (v) => { el.querySelector('.g-n').textContent = v || ''; });
    el.title = `${g.name || 'Group'}: ${n} tab${n === 1 ? '' : 's'}. Click to ${g.collapsed ? 'unfold' : 'fold'}, right-click for more`;
  }
}
window.vanta.on('ui:nameGroup', (id) => { naming = id; nameGroup(); });
function nameGroup() {
  const el = naming && chipEls.get(naming);
  if (!el || el.querySelector('input')) return;
  const id = naming; naming = null;
  const g = groupOf(id);
  const input = document.createElement('input');
  input.value = g ? g.name : ''; input.maxLength = 30; input.placeholder = 'Name'; input.spellcheck = false;
  el.classList.add('naming'); el.append(input);
  let over = false;
  const done = (save) => {
    if (over) return;
    over = true; // taking the box away blurs it, which would come back here
    const v = input.value; input.remove(); el.classList.remove('naming');
    if (save) send('ui:nameGroup', id, v);
  };
  input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') done(true); else if (e.key === 'Escape') done(false); });
  input.addEventListener('blur', () => done(true));
  input.focus(); input.select();
}
// The strip in order: tabs, with each group's label in front of its first tab.
function strip() {
  const list = []; let last = null;
  for (const t of state.tabs) {
    if (t.group && t.group !== last && groupOf(t.group)) list.push({ chip: t.group });
    list.push({ tab: t });
    last = t.group;
  }
  return list;
}
const elOf = (x) => (x.chip ? chipEls.get(x.chip) : tabEls.get(x.tab.id));

// Drag tabs into another order. Pinned tabs stay together at the front.
const still = () => !!(state && state.settings.motion === false);
const tabSort = vantaSortable(tabsEl, {
  items: () => strip().map(elOf).filter(Boolean),
  // A group moves as one by its label; a folded one is always one piece.
  units: (el) => {
    const whole = [...chipEls.values()].includes(el);
    const list = [];
    for (const x of strip()) {
      const g = x.tab && groupOf(x.tab.group);
      if (g && (whole || g.collapsed)) list[list.length - 1].push(elOf(x)); else list.push([elOf(x)]);
    }
    return list;
  },
  axis: () => (document.body.classList.contains('vertical') ? 'y' : 'x'),
  skip: '.close, [data-mute], input',
  scroller: () => (document.body.classList.contains('vertical') ? $('#vtabs-host') : tabsEl),
  calm: still,
  range: (i) => {
    const pins = state.tabs.filter((t) => t.pinned).length;
    return i < pins ? [0, pins - 1] : [pins, Infinity];
  },
  onDrop: (el, _to, _from, units) => {
    const tabOf = (x) => { const f = [...tabEls].find(([, y]) => y === x); return f && state.tabs.find((t) => t.id === f[0]); };
    const chipOf = (x) => { const f = [...chipEls].find(([, y]) => y === x); return f ? f[0] : null; };
    const order = units.flat().map(tabOf).filter(Boolean);
    const gid = chipOf(el);
    if (gid) {
      state.tabs = order;
      send('ui:moveGroup', gid, order.findIndex((t) => t.group === gid));
      return;
    }
    // Between a group's label and its tabs, or between two of them, it joins. At the end it only stays if it was in already.
    const t = tabOf(el);
    const at = units.findIndex((u) => u.includes(el));
    const left = at > 0 ? units[at - 1].at(-1) : null, right = at + 1 < units.length ? units[at + 1][0] : null;
    const l = left ? chipOf(left) || (tabOf(left) || {}).group : null, r = right ? (tabOf(right) || {}).group : null;
    const open = l && groupOf(l) && !groupOf(l).collapsed;
    t.group = open && (l === r || l === t.group) ? l : null;
    state.tabs = order;
    send('ui:moveTab', t.id, order.indexOf(t), t.group);
  },
  onEnd: () => { renderTabs(); },
});

function setIf(el, key, val, fn) {
  if (el._k[key] === val) return;
  el._k[key] = val;
  fn(val);
}

function renderTabs() {
  const ids = new Set(state.tabs.map((t) => t.id));
  const gone = [...tabEls.keys()].filter((id) => !ids.has(id));
  const fresh = state.tabs.filter((t) => !tabEls.has(t.id));
  const list = strip();
  const chips = new Set(list.filter((x) => x.chip).map((x) => x.chip));
  if (gone.length || fresh.length) unhoverTab(true);
  if (tabSort.active) { if (!gone.length && !fresh.length) return paintTabs(); tabSort.cancel(); tabSort.cancel(); return; } // onEnd draws them
  // One tab opened or closed slides in or out. A whole new set (start, another workspace) is just there.
  const move = tabsDrawn && state.settings.motion !== false && gone.length + fresh.length <= 2 && gone.length < tabEls.size;
  // Tabs that change places without being dragged (pinned, moved by a shortcut) glide there.
  const was = move && !gone.length && !fresh.length ? new Map([...tabEls, ...chipEls].map(([id, el]) => [id, el.getBoundingClientRect()])) : null;
  let moved = false;
  tabsDrawn = true;
  for (const id of gone) {
    const el = tabEls.get(id);
    tabEls.delete(id);
    if (move) leaveTab(el); else el.remove();
  }
  for (const [id, el] of [...chipEls]) if (!chips.has(id)) { chipEls.delete(id); if (move) leaveTab(el); else el.remove(); }
  if (!move) tabsEl.querySelectorAll('.leaving').forEach((x) => x.remove());
  let at = tabsEl.firstElementChild; // where the next tab belongs; tabs sliding out don't count
  list.forEach((x) => {
    let el = elOf(x);
    if (!el) {
      if (x.chip) { el = makeChip(x.chip); chipEls.set(x.chip, el); } else { el = makeTab(x.tab.id); tabEls.set(x.tab.id, el); }
      if (move) { el.classList.add('entering'); el.addEventListener('animationend', () => el.classList.remove('entering'), { once: true }); }
    }
    while (at && at.classList.contains('leaving')) at = at.nextElementSibling;
    if (at === el) at = at.nextElementSibling; else { tabsEl.insertBefore(el, at); moved = true; }
  });
  paintTabs();
  if (was && moved) glide(was);
  if (naming) nameGroup();
  const active = tabEls.get(state.activeId);
  if (active) active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  requestAnimationFrame(placeGlow);
}
function glide(was) {
  for (const [id, el] of [...tabEls, ...chipEls]) {
    const a = was.get(id), b = el.getBoundingClientRect();
    if (a && (Math.abs(a.x - b.x) > 1 || Math.abs(a.y - b.y) > 1)) el.animate([{ transform: `translate(${a.x - b.x}px, ${a.y - b.y}px)` }, { transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.2, .85, .25, 1)' });
  }
}
// Everything about the tabs but their order.
function paintTabs() {
  paintChips();
  state.tabs.forEach((t) => {
    const el = tabEls.get(t.id);
    const g = groupOf(t.group);
    el.classList.toggle('grouped', !!g);
    el.classList.toggle('folded', !!g && g.collapsed);
    if (g) el.style.setProperty('--gc', g.color); else el.style.removeProperty('--gc');
    el.classList.toggle('active', t.id === state.activeId);
    el.classList.toggle('private', t.private);
    el.classList.toggle('pinned', t.pinned);
    el.classList.toggle('sleeping', t.sleeping);
    if (state.settings.tabPreviews) el.removeAttribute('title'); else el.title = `${t.title}${t.sleeping ? ' (sleeping)' : ''}`;
    setIf(el, 'title', t.title, (v) => { el.querySelector('.title').textContent = v; });
    const favKey = t.loading && !t.sleeping ? 'loading' : t.private ? 'private' : t.favicon || (t.url.startsWith('vanta:') ? 'vanta' : 'globe');
    setIf(el, 'fav', favKey, (v) => {
      const f = el.querySelector('.fav');
      if (v === 'loading') f.innerHTML = '<span class="spinner"></span>';
      else if (v === 'private') f.innerHTML = icon('mask');
      else if (v === 'vanta') f.innerHTML = '<span class="logo" style="width:12px;height:12px"></span>';
      else if (v === 'globe') f.innerHTML = icon('globe');
      else {
        const img = new Image();
        img.onerror = () => { f.innerHTML = icon('globe'); };
        img.src = v;
        f.replaceChildren(img);
      }
    });
    const badgeKey = `${t.audible}|${t.muted}|${t.inSplit}`;
    setIf(el, 'badges', badgeKey, () => {
      el.querySelector('.badges').innerHTML =
        (t.inSplit ? `<span class="badge-split" title="In split view">${icon('split')}</span>` : '') +
        (t.muted ? `<button data-mute title="Muted: click to unmute">${icon('muted')}</button>` : t.audible ? `<button data-mute title="Playing: click to mute">${icon('sound')}</button>` : '');
    });
  });
}
let tabsDrawn = false;
function leaveTab(el) {
  const r = el.getBoundingClientRect();
  const tall = document.body.classList.contains('vertical');
  el.classList.add('leaving'); el.classList.remove('active', 'entering');
  el.removeAttribute('title');
  const size = tall ? { height: `${r.height}px` } : { width: `${r.width}px`, minWidth: '0px', paddingLeft: '10px', paddingRight: '6px' };
  const none = tall ? { height: '0px', marginTop: '-2px' } : { width: '0px', minWidth: '0px', paddingLeft: '0px', paddingRight: '0px', marginRight: '-3px' };
  const a = el.animate([{ ...size, opacity: 1 }, { ...none, opacity: 0 }], { duration: 170, easing: 'cubic-bezier(.3, 0, .2, 1)', fill: 'forwards' });
  a.onfinish = a.oncancel = () => el.remove();
  setTimeout(() => el.remove(), 400); // a hidden window may not finish it
}
// The soft light behind the toolbar: sits under the active tab, in the site's own color when it has one.
function placeGlow() {
  if (!state) return;
  const el = tabEls.get(state.activeId);
  const amb = $('#ambient');
  const tall = document.body.classList.contains('vertical');
  if (el) { const r = el.getBoundingClientRect(); amb.style.setProperty('--x', `${Math.round(tall ? 124 : r.x + r.width / 2)}px`); }
  const a = state.active || {};
  const tint = state.settings.siteTint !== false && a.tint ? a.tint : '';
  if (tint) amb.style.setProperty('--tint', tint); else amb.style.removeProperty('--tint');
}

// ── bookmarks bar ─────────────────────────────────────────
const barEl = $('#bookmarks-bar');
const bmItems = $('#bm-items');
const bmMore = $('#bm-more');
bmMore.innerHTML = icon('more');
const bmSort = vantaSortable(bmItems, {
  items: () => [...bmItems.querySelectorAll('.bm')].filter((x) => !x.hidden),
  axis: 'x',
  calm: still,
  into: (el) => el.classList.contains('folder'),
  onDrop: (el, to) => {
    const [n] = state.bookmarksBar.splice(state.bookmarksBar.findIndex((x) => x.id === el.dataset.id), 1);
    state.bookmarksBar.splice(to, 0, n);
    barKey = JSON.stringify(state.bookmarksBar);
    send('ui:moveBookmark', n.id, to, null);
  },
  onInto: (el, folder) => { el.remove(); send('ui:moveBookmark', el.dataset.id, null, folder.dataset.id); },
  onEnd: () => renderBar(),
});
let barKey = '';
const rectOf = (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; };
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };

function renderBar() {
  const items = state.bookmarksBar;
  barEl.hidden = !items;
  if (!items) { barKey = ''; return; }
  const key = JSON.stringify(items);
  if (key === barKey || bmSort.active) return;
  barKey = key;
  bmItems.innerHTML = '';
  if (!items.length) {
    bmItems.innerHTML = '<span class="bm-empty">Press <b>Ctrl+D</b> or ★ to add pages here · right-click to import from Chrome, Edge, Brave or Firefox</span>';
  }
  items.forEach((n) => {
    const b = document.createElement('button');
    b.className = 'bm' + (n.folder ? ' folder' : '');
    b.dataset.id = n.id;
    b.title = n.folder ? `${n.title} (${n.count})` : `${n.title}\n${n.url}`;
    const label = document.createElement('span');
    label.textContent = n.title || (n.url ? hostOf(n.url) : '');
    if (n.folder) b.innerHTML = icon('folder');
    else if (n.favicon) {
      const img = new Image();
      img.onerror = () => { img.outerHTML = icon('globe'); };
      img.src = n.favicon;
      b.appendChild(img);
    } else b.innerHTML = icon('globe');
    if (label.textContent) b.appendChild(label); else b.classList.add('icon-only');

    b.addEventListener('click', (e) => {
      if (n.folder) send('ui:bookmarkFolder', n.id, rectOf(b));
      else send('ui:bookmarkOpen', n.id, e.ctrlKey || e.metaKey ? 'background' : e.shiftKey ? 'new' : 'current');
    });
    b.addEventListener('auxclick', (e) => { if (e.button === 1 && !n.folder) { e.preventDefault(); send('ui:bookmarkOpen', n.id, 'background'); } });
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); send('ui:bookmarkMenu', n.id); });
    bmItems.appendChild(b);
  });
  requestAnimationFrame(fitBar);
}

// Hide bookmarks that don't fit; the » button lists the rest.
function fitBar() {
  if (barEl.hidden) return;
  const kids = [...bmItems.querySelectorAll('.bm')];
  kids.forEach((k) => { k.hidden = false; });
  bmMore.hidden = true;
  const overflowAt = () => {
    const limit = bmItems.getBoundingClientRect().right - 2;
    return kids.findIndex((k) => k.getBoundingClientRect().right > limit);
  };
  if (overflowAt() === -1) return;
  bmMore.hidden = false; // the » button takes space, so measure again
  const firstHidden = Math.max(0, overflowAt());
  kids.slice(firstHidden).forEach((k) => { k.hidden = true; });
  bmMore.dataset.from = String(firstHidden);
}
bmMore.addEventListener('click', () => send('ui:bookmarksOverflow', Number(bmMore.dataset.from || 0), rectOf(bmMore)));
barEl.addEventListener('contextmenu', (e) => { e.preventDefault(); send('ui:barMenu'); });
new ResizeObserver(() => fitBar()).observe(barEl);

// ── omnibox ─────────────────────────────────────────────
const prettyUrl = (u) => {
  if (!u) return '';
  try {
    const x = new URL(u);
    if (x.protocol === 'https:') return (x.host + (x.pathname === '/' ? '' : x.pathname) + x.search + x.hash).replace(/^www\./, '');
  } catch { /* ignore */ }
  return u;
};
// "Hide address" (right-click the address bar): the address of a web page isn't shown, not even when you
// click into the box, so it can't be seen on a shared screen or a stream. Vanta's own pages still show.
const addressHidden = () => !!(state && state.settings && state.settings.hideAddress && state.active && !state.active.internal && state.active.url);
function syncOmnibox() {
  if (!state) return;
  const hidden = addressHidden();
  urlEl.classList.toggle('addr-hidden', hidden);
  urlEl.placeholder = hidden ? 'Address hidden' : 'Search or enter address';
  if (editing) return;
  urlEl.value = hidden ? '' : state.active ? prettyUrl(state.active.url) : '';
}
const omniRect = () => { const r = $('#omnibox').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; };
urlEl.addEventListener('focus', () => {
  editing = true; justFocused = true;
  urlEl.value = addressHidden() ? '' : (state && state.active && state.active.url) || '';
  urlEl.select();
});
urlEl.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  send('ui:urlMenu', { selection: urlEl.selectionStart !== urlEl.selectionEnd, empty: !urlEl.value });
});
urlEl.addEventListener('mouseup', (e) => { if (justFocused) { e.preventDefault(); justFocused = false; } });
urlEl.addEventListener('blur', () => { editing = false; justFocused = false; send('ui:omniboxBlur'); syncOmnibox(); });
urlEl.addEventListener('input', () => { justFocused = false; send('ui:omniboxInput', urlEl.value, omniRect()); });
urlEl.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); send('ui:omniboxKey', e.key === 'ArrowDown' ? 'down' : 'up'); }
  else if (e.key === 'Enter') {
    e.preventDefault();
    const v = urlEl.value;
    editing = false;
    send('ui:omniboxEnter', v);
    urlEl.blur();
  } else if (e.key === 'Escape') {
    editing = false;
    urlEl.blur();
  }
});
// fresh: another tab came to the front, so what was typed for the last one doesn't belong here.
window.vanta.on('ui:focusOmnibox', (fresh) => { urlEl.focus(); if (fresh) urlEl.value = ''; urlEl.select(); });
window.vanta.on('ui:blurOmnibox', () => { editing = false; urlEl.blur(); syncOmnibox(); });
window.vanta.on('ui:omniboxPreview', (text) => { urlEl.value = text; });

// ── apps sidebar (rail) ─────────────────────────────────────
const railApps = $('#rail-apps');
$('#rail-add').innerHTML = icon('plus');
$('#rail-dnd').innerHTML = icon('moon');
$('#rail-add').onclick = () => send('ui:addApp', rectOf($('#rail-add')));
$('#rail-dnd').onclick = () => cmd('dnd');
$('#rail-hide').innerHTML = icon('sidebar');
$('#rail-hide').onclick = () => cmd('appRail');
// Right-click on the sidebar's empty space (apps have their own menu).
$('#rail').addEventListener('contextmenu', (e) => { e.preventDefault(); if (e.target.closest('.rail-app')) return; send('ui:railMenu'); });
$('#ws-btn').onclick = () => send('ui:workspaceMenu', rectOf($('#ws-btn')));
const appSort = vantaSortable(railApps, {
  items: () => [...railApps.querySelectorAll('.rail-app')],
  axis: 'y',
  calm: still,
  scroller: () => railApps,
  onDrop: (el, to) => {
    const [a] = state.apps.splice(state.apps.findIndex((x) => x.id === el.dataset.id), 1);
    state.apps.splice(to, 0, a);
    railKey = JSON.stringify(state.apps);
    send('ui:moveApp', a.id, to);
  },
  onEnd: () => renderRail(),
});
let railKey = '';
function renderRail() {
  const s = state;
  document.body.classList.toggle('rail', !!s.settings.appRail);
  const w = s.workspace || {};
  const wb = $('#ws-btn');
  const wkey = `${w.icon}|${w.name}|${w.color}|${w.count}|${w.index}`;
  if (wb.dataset.key !== wkey) {
    wb.dataset.key = wkey;
    wb.style.setProperty('--wsc', w.color || '');
    wb.title = `Workspace: ${w.name || ''} — click to switch or edit${w.count > 1 ? ' (Ctrl+Shift+1…9)' : ''}`;
    wb.innerHTML = `<span class="ws-ic"></span>${w.count > 1 ? `<span class="ws-n">${w.index + 1}</span>` : ''}`;
    wb.querySelector('.ws-ic').textContent = w.icon || '🏠';
  }
  $('#rail-dnd').classList.toggle('on', !!s.settings.dnd);
  $('#rail-dnd').title = s.settings.dnd ? 'Do not disturb is on — click to allow notifications' : 'Do not disturb (pause all notifications)';
  const key = JSON.stringify(s.apps || []);
  if (key === railKey || appSort.active) return;
  railKey = key;
  railApps.replaceChildren(...(s.apps || []).map((a) => {
    const b = document.createElement('button');
    b.className = `rail-app${a.open ? ' open' : ''}${a.active ? ' active' : ''}${a.notify ? '' : ' muted'}`;
    b.style.setProperty('--ac', a.color);
    b.dataset.id = a.id;
    const extra = [a.separate ? 'separate account' : '', a.badge > 0 ? `${a.badge} unread` : a.badge < 0 ? 'unread' : '', a.notify ? '' : 'notifications off'].filter(Boolean).join(', ');
    b.title = `${a.name}${extra ? ` (${extra})` : ''}`;
    const letter = () => { const l = document.createElement('span'); l.className = 'ra-l'; l.textContent = (a.name || '?').charAt(0).toUpperCase(); return l; };
    if (a.icon) {
      const img = new Image();
      img.alt = '';
      img.onerror = () => img.replaceWith(letter());
      img.src = a.icon;
      b.append(img);
    } else b.append(letter());
    if (a.badge) {
      const bd = document.createElement('span');
      bd.className = `ra-b${a.badge < 0 ? ' dot' : ''}`;
      if (a.badge > 0) bd.textContent = a.badge > 99 ? '99+' : String(a.badge);
      b.append(bd);
    } else if (a.separate) {
      const sp = document.createElement('span');
      sp.className = 'ra-s';
      sp.innerHTML = icon('user');
      b.append(sp);
    }
    b.addEventListener('click', () => send('ui:openApp', a.id));
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); send('ui:appMenu', a.id, rectOf(b)); });
    return b;
  }));
}

// ── loading bar, sounds and little reactions ─────────────────
const bar = $('#load-bar');
let barTab = null; let barTimer = 0;
function loadBar(id, loading) {
  if (loading && (barTab !== id || !bar.classList.contains('on'))) {
    clearTimeout(barTimer); barTab = id;
    bar.className = ''; void bar.offsetWidth; // start again from the left
    bar.className = 'on';
  } else if (!loading && bar.classList.contains('on')) {
    if (barTab !== id) { bar.className = ''; return; } // another tab came to the front
    bar.className = 'on full';
    clearTimeout(barTimer);
    barTimer = setTimeout(() => { bar.className = ''; }, 420);
  }
}
const pulse = (el, name) => { el.classList.remove(name); void el.offsetWidth; el.classList.add(name); };
$('#b-reload').addEventListener('click', () => pulse($('#b-reload'), 'spin-once'));
let was = null; // what the last state looked like, to notice what changed
function react(s) {
  const a = s.active || {};
  const now = {
    ids: s.tabs.map((t) => t.id), ws: s.workspace && s.workspace.id, url: a.rawUrl, star: !!a.bookmarked, boosted: !!a.boosted, blocked: a.blocked || 0,
    vpn: s.vpn && s.vpn.state, dl: Object.fromEntries(s.downloads.map((d) => [d.id, d.state])), sounds: s.settings.sounds, vol: s.settings.soundVolume, id: s.activeId,
  };
  const b = was; was = now;
  if (!b) return;
  const samePage = b.id === now.id && b.url === now.url;
  if (samePage && now.star && !b.star) pulse($('#star'), 'burst');
  if (samePage && now.boosted && !b.boosted) pulse($('#boost'), 'burst');
  if (samePage && now.blocked > b.blocked) pulse($('#shields'), 'bump');
  let play = '';
  if (now.sounds && (!b.sounds || b.vol !== now.vol)) { Sound.play('bookmark', now.vol); return; } // so you hear what you picked
  const opened = s.tabs.filter((t) => !b.ids.includes(t.id));
  const closed = b.ids.filter((id) => !now.ids.includes(id));
  if (b.ws === now.ws) {
    if (opened.length === 1 && !closed.length) play = opened[0].private ? 'private' : 'open';
    else if (closed.length && !opened.length) play = 'close';
  }
  if (samePage && now.star !== b.star) play = now.star ? 'bookmark' : 'unbookmark';
  for (const [id, st] of Object.entries(now.dl)) {
    if (b.dl[id] && b.dl[id] !== st && st === 'completed') play = 'done';
    else if (b.dl[id] && b.dl[id] !== st && st === 'interrupted') play = 'problem';
  }
  if (b.vpn !== now.vpn) { if (now.vpn === 'on') play = 'vpnOn'; else if (now.vpn === 'error') play = 'problem'; else if (now.vpn === 'off') play = 'vpnOff'; }
  // Never over your music or a video, and not in do not disturb.
  const busy = s.tabs.some((t) => t.audible && !t.muted) || (s.apps || []).some((x) => x.audible);
  if (play && now.sounds && !s.settings.dnd && !busy && !(s.mixer && s.mixer.muteAll)) Sound.play(play, now.vol);
}

// ── state ─────────────────────────────────────────────
let lastLayoutKey = '';
function render() {
  const s = state;
  const a = s.active || {};
  document.body.classList.toggle('vertical', !!s.settings.verticalTabs && !s.focusMode);
  document.body.classList.toggle('focus', !!s.focusMode);
  document.body.classList.toggle('private-active', !!a.private);
  document.body.classList.toggle('float', s.settings.pageFrame !== 'edge' && !s.focusMode);
  const host = s.settings.verticalTabs ? $('#vtabs-host') : $('#tabstrip');
  if (tabsEl.parentElement !== host) {
    if (s.settings.verticalTabs) host.appendChild(tabsEl);
    else $('#tabstrip').insertBefore(tabsEl, $('#newtab'));
  }
  renderRail();
  renderTabs();
  renderBar();
  syncOmnibox();

  $('#b-back').disabled = !a.canGoBack;
  $('#b-forward').disabled = !a.canGoForward;
  const ri = a.loading ? 'x' : 'reload';
  if ($('#b-reload').dataset.i !== ri) { $('#b-reload').dataset.i = ri; $('#b-reload').innerHTML = icon(ri); }
  loadBar(s.activeId, !!a.loading && !a.internal);
  $('#b-reload').title = a.loading ? 'Stop' : 'Reload (Ctrl+R)';
  $('#b-split').classList.toggle('on', s.split);
  const vpn = s.vpn || { state: 'off' };
  const vb = $('#b-vpn');
  vb.classList.toggle('vpn-on', vpn.state === 'on');
  vb.classList.toggle('vpn-err', vpn.state === 'error');
  vb.title = vpn.state === 'on' ? `VPN on: ${vpn.server}` : vpn.state === 'error' ? `VPN not working: ${vpn.error}` : vpn.servers ? 'VPN off: click to turn on' : 'VPN: set up a server';
  $('#b-sidebar').classList.toggle('on', s.settings.verticalTabs);
  const mx = s.mixer || {};
  const mb = $('#b-sound');
  const mi = mx.muteAll ? 'muted' : 'sound';
  if (mb.dataset.i !== mi) { mb.dataset.i = mi; mb.querySelector('.i').outerHTML = icon(mi); }
  mb.classList.toggle('playing', !!mx.playing);
  mb.classList.toggle('off', !!mx.muteAll);
  mb.title = mx.muteAll ? 'Sound manager: everything is muted' : mx.playing ? 'Sound manager: something is playing' : 'Sound manager';

  const sh = $('#shields');
  const web = a.url && /^https?:/.test(a.rawUrl || '');
  sh.className = !web ? 'na' : a.shieldsUp && s.settings.adblock ? 'up' : 'down';
  sh.querySelector('.shield-icon').innerHTML = icon(a.shieldsUp && s.settings.adblock ? 'shield' : 'shieldOff');
  $('#shield-count').textContent = web && a.shieldsUp && a.blocked ? (a.blocked > 999 ? '999+' : a.blocked) : '';
  sh.title = !s.blockerReady ? 'Vanta Shields (loading filter lists…)' : `Vanta Shields — ${a.blocked || 0} blocked on this page`;

  const sec = $('#security');
  if (a.reader) { sec.className = 'internal site'; sec.innerHTML = icon('book'); sec.title = 'Reader view · site controls'; }
  else if (a.internal || !a.url) { sec.className = 'internal'; sec.innerHTML = a.url ? icon('bolt') : icon('search'); sec.title = ''; }
  else if (a.secure) { sec.className = 'site'; sec.innerHTML = icon('lock'); sec.title = 'Connection is secure · site controls'; }
  else { sec.className = 'insecure site'; sec.innerHTML = icon('unlock'); sec.title = 'Not secure · site controls'; }
  const rd = $('#reader');
  rd.hidden = !(a.reader || a.readerable);
  rd.classList.toggle('on', !!a.reader);
  rd.title = a.reader ? 'Exit reader view' : 'Reader view';

  $('#star').classList.toggle('on', !!a.bookmarked);
  $('#star').hidden = !web;
  $('#boost').hidden = !a.boostable;
  $('#boost').classList.toggle('on', !!a.boosted);
  // Profile button: once there's more than one profile, or you've given yours a picture.
  const pf = s.profile || { count: 1 };
  const pb = $('#b-profile');
  pb.hidden = !(pf.count > 1 || pf.pic);
  if (!pb.hidden) {
    const key = `${pf.name}|${pf.color}|${(pf.pic || '').length}|${(pf.pic || '').slice(-24)}`;
    if (pb.dataset.key !== key) {
      pb.dataset.key = key;
      pb.title = pf.count > 1 ? `${pf.name} — switch profile` : `${pf.name} — profiles`;
      const dot = document.createElement('span');
      dot.className = 'avatar';
      dot.style.background = pf.color;
      if (pf.pic) { const im = document.createElement('img'); im.src = pf.pic; im.alt = ''; dot.append(im); dot.classList.add('pic'); }
      else dot.textContent = (pf.name || '?').charAt(0).toUpperCase();
      pb.replaceChildren(dot);
    }
  }
  $('#private-pill').hidden = !a.private;
  const z = Math.round((a.zoom || 1) * 100);
  $('#zoom').hidden = z === 100;
  $('#zoom').textContent = `${z}%`;
  $('#focus-title').textContent = (s.tabs.find((t) => t.id === s.activeId) || {}).title || 'Vanta';

  const dl = $('#b-downloads');
  dl.hidden = !s.downloads.length;
  const prog = s.downloads.filter((d) => d.state === 'progressing');
  dl.classList.toggle('active', prog.length > 0);
  dl.classList.toggle('done', !prog.length && s.downloads[0] && s.downloads[0].state === 'completed');
  if (prog.length) {
    const tot = prog.reduce((x, d) => x + (d.total || 0), 0);
    const rec = prog.reduce((x, d) => x + d.received, 0);
    const pct = tot ? rec / tot : 0.15;
    dl.querySelector('.ring circle').style.strokeDashoffset = String(94.2 * (1 - pct));
    dl.title = `Downloading ${prog.length} file(s) — ${Math.round(pct * 100)}%`;
  } else dl.title = 'Downloads';

  const key = `${document.body.className}|${barEl.hidden}`;
  if (key !== lastLayoutKey) { lastLayoutKey = key; requestAnimationFrame(sendRect); }
}
window.vanta.on('ui:state', (s) => {
  state = s;
  if (s.theme) {
    document.documentElement.style.setProperty('--accent', s.theme.a);
    document.documentElement.style.setProperty('--accent2', s.theme.b);
  }
  render();
  react(s);
  const pins = (s.pinnedExtensions || []).join(',');
  if (s.activeId !== extLastActive || pins !== extLastPins) { extLastActive = s.activeId; extLastPins = pins; refreshExt(); }
});

// ── extension buttons ─────────────────────────────────────
const extHost = $('#ext-actions');
const ext = window.vanta.ext;
let extLastActive = null;
let extLastPins = '';
let extBusy = false, extAgain = false;
async function refreshExt() {
  if (!ext) return;
  if (extBusy) { extAgain = true; return; }
  extBusy = true;
  try { renderExt(await ext.state()); } catch { /* extensions not ready yet */ }
  extBusy = false;
  if (extAgain) { extAgain = false; refreshExt(); }
}
function renderExt(st) {
  // Only pinned extensions get their own toolbar button; the rest live in the puzzle menu.
  const pinned = (state && state.pinnedExtensions) || [];
  const actions = ((st && st.actions) || []).filter((a) => pinned.includes(a.id));
  const tabId = st && st.activeTabId != null ? st.activeTabId : -1;
  const hadButtons = !extHost.hidden;
  extHost.hidden = !actions.length;
  extHost.replaceChildren(...actions.map((a) => {
    const info = { ...a, ...((a.tabs || {})[tabId] || {}) };
    const b = document.createElement('button');
    b.className = 'icon-btn ext-btn';
    b.title = typeof info.title === 'string' ? info.title : '';
    const q = new URLSearchParams({ tabId: String(tabId), partition: 'persist:vanta' });
    if (info.iconModified) q.append('t', info.iconModified);
    const img = new Image();
    img.alt = '';
    img.onerror = () => { const l = document.createElement('span'); l.className = 'ext-letter'; l.textContent = (b.title || '?').charAt(0).toUpperCase(); img.replaceWith(l); };
    img.src = `crx://extension-icon/${encodeURIComponent(a.id)}/32/2?${q}`;
    b.append(img);
    if (info.text) {
      const badge = document.createElement('span');
      badge.className = 'ext-badge';
      badge.textContent = String(info.text).slice(0, 4);
      if (info.color) badge.style.background = info.color;
      b.append(badge);
    }
    const fire = (eventType) => {
      const r = b.getBoundingClientRect();
      ext.activate({ eventType, extensionId: a.id, tabId, anchorRect: { x: r.left, y: r.top, width: r.width, height: r.height } }).catch(() => {});
    };
    b.addEventListener('click', () => fire('click'));
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); fire('contextmenu'); });
    return b;
  }));
  if (hadButtons !== !extHost.hidden) requestAnimationFrame(sendRect);
}
if (ext) {
  ext.onUpdate(refreshExt);
  ext.observe().catch(() => {});
  refreshExt();
  setTimeout(refreshExt, 3000); // extensions finish loading shortly after start
}

// ── content rect & split outlines ─────────────────────────
function sendRect() {
  const r = $('#content').getBoundingClientRect();
  send('ui:contentRect', { x: r.x, y: r.y, width: r.width, height: r.height });
}
new ResizeObserver(sendRect).observe($('#content'));
window.addEventListener('resize', () => { sendRect(); placeGlow(); });

window.vanta.on('ui:layout', ({ panes, locked = [], split, devtools = [], zoom = 1 }) => {
  const host = $('#panes');
  host.innerHTML = '';
  const c = $('#content').getBoundingClientRect();
  const z = (r) => ({ x: r.x / zoom, y: r.y / zoom, width: r.width / zoom, height: r.height / zoom }); // window px → CSS px
  // Private tabs locked while Vanta was in the background.
  for (const l of locked) {
    const r = z(l.rect);
    const d = document.createElement('section');
    d.className = 'priv-lock';
    Object.assign(d.style, { left: `${r.x - c.x}px`, top: `${r.y - c.y}px`, width: `${r.width}px`, height: `${r.height}px` });
    d.innerHTML = `<div class="pl-card"><span class="pl-ic">${icon('lock')}</span><b>Private tabs are locked</b>
      <small>They were hidden while Vanta was in the background. Unlock with Windows Hello to see them again.</small>
      <button class="pl-btn">Unlock</button></div>`;
    d.querySelector('.pl-btn').addEventListener('click', () => send('ui:unlockPrivate'));
    host.appendChild(d);
  }
  if (split) {
    for (const p of panes) {
      const r = z(p.rect);
      const d = document.createElement('div');
      if (p.active) d.className = 'active';
      Object.assign(d.style, { left: `${r.x - c.x - 2}px`, top: `${r.y - c.y - 2}px`, width: `${r.width + 4}px`, height: `${r.height + 4}px` });
      host.appendChild(d);
    }
  }
  // Drag handle between a page and its docked DevTools.
  for (const d of devtools) {
    const r = z(d.rect);
    const pane = z(d.pane);
    const h = document.createElement('div');
    h.className = 'dt-handle';
    h.title = 'Drag to resize DevTools';
    Object.assign(h.style, { left: `${r.x - c.x - 7}px`, top: `${r.y - c.y}px`, height: `${r.height}px` });
    h.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      h.setPointerCapture(e.pointerId);
      h.classList.add('drag');
      const move = (ev) => send('ui:devtoolsResize', pane.x + pane.width, ev.clientX);
      const up = () => { h.removeEventListener('pointermove', move); h.classList.remove('drag'); send('ui:devtoolsResizeEnd'); };
      h.addEventListener('pointermove', move);
      h.addEventListener('pointerup', up, { once: true });
      h.addEventListener('lostpointercapture', up, { once: true });
    });
    host.appendChild(h);
  }
});

// A downloaded update puts a dot on the ⋮ button until Vanta restarts.
window.vanta.on('ui:update', (u) => {
  const b = $('#b-menu');
  b.classList.toggle('has-update', !!u && u.status === 'ready');
  b.title = u && u.status === 'ready' ? 'A Vanta update is ready — restart to update' : 'Menu';
});

let toastTimer;
window.vanta.on('ui:toast', (msg) => {
  const t = $('#toast');
  t.textContent = msg; t.title = msg; t.hidden = false; t.classList.remove('out');
  pulse(t, 'in');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.classList.add('out'); toastTimer = setTimeout(() => { t.hidden = true; }, 200); }, Math.max(1800, Math.min(9000, 900 + String(msg).length * 55))); // long enough to read
});

send('ui:ready');
sendRect();
