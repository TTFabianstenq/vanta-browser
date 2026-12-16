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
let dragId = null;

// static icons
$('#newtab').innerHTML = icon('plus');
$('#vnewtab span').outerHTML = icon('plus');
$('#b-back').innerHTML = icon('back');
$('#b-forward').innerHTML = icon('forward');
$('#b-reload').innerHTML = icon('reload');
$('#b-split').innerHTML = icon('split');
$('#b-vpn').innerHTML = icon('vpn');
$('#b-palette').innerHTML = icon('command');
$('#b-ext').innerHTML = icon('puzzle');
$('#b-menu').innerHTML = icon('menu');
$('#b-sidebar').innerHTML = icon('sidebar');
$('#b-downloads').insertAdjacentHTML('beforeend', icon('download'));
$('#star').innerHTML = icon('star');
$('#focus-exit').innerHTML = icon('focus');

const cmd = (c, a) => send('ui:command', c, a);
$('#newtab').onclick = () => send('ui:newTab');
$('#vnewtab').onclick = () => send('ui:newTab');
$('#b-back').onclick = () => cmd('back');
$('#b-forward').onclick = () => cmd('forward');
$('#b-reload').onclick = () => cmd(state && state.active && state.active.loading ? 'stop' : 'reload');
$('#b-split').onclick = () => cmd('split');
$('#b-vpn').onclick = () => send('ui:vpnMenu', rectOf($('#b-vpn')));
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
  el.draggable = true;
  el.innerHTML = `<span class="fav"></span><span class="title"></span><span class="badges"></span><button class="close" title="Close (Ctrl+W)">${icon('x')}</button>`;
  el.addEventListener('mousedown', (e) => {
    if (e.button === 0 && !e.target.closest('.close')) send('ui:activate', id);
  });
  el.addEventListener('auxclick', (e) => { if (e.button === 1) { e.preventDefault(); send('ui:close', id); } });
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); send('ui:tabMenu', id); });
  el.querySelector('.close').addEventListener('click', (e) => { e.stopPropagation(); send('ui:close', id); });
  el.addEventListener('dragstart', (e) => { dragId = id; el.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; });
  el.addEventListener('dragend', () => { dragId = null; el.classList.remove('dragging'); clearDrop(); });
  el.addEventListener('dragover', (e) => { if (dragId == null || dragId === id) return; e.preventDefault(); clearDrop(); el.classList.add('drop-before'); });
  el.addEventListener('drop', (e) => {
    e.preventDefault();
    if (dragId == null || dragId === id) return;
    const ids = state.tabs.map((t) => t.id);
    let to = ids.indexOf(id);
    if (ids.indexOf(dragId) < to) to -= 1;
    send('ui:moveTab', dragId, to);
    clearDrop();
  });
  el._k = {};
  return el;
}
const clearDrop = () => document.querySelectorAll('.drop-before').forEach((x) => x.classList.remove('drop-before'));

function setIf(el, key, val, fn) {
  if (el._k[key] === val) return;
  el._k[key] = val;
  fn(val);
}

function renderTabs() {
  const ids = new Set(state.tabs.map((t) => t.id));
  for (const [id, el] of tabEls) if (!ids.has(id)) { el.remove(); tabEls.delete(id); }
  state.tabs.forEach((t, i) => {
    let el = tabEls.get(t.id);
    if (!el) { el = makeTab(t.id); tabEls.set(t.id, el); }
    el.classList.toggle('active', t.id === state.activeId);
    el.classList.toggle('private', t.private);
    el.classList.toggle('pinned', t.pinned);
    el.classList.toggle('sleeping', t.sleeping);
    el.title = `${t.title}${t.sleeping ? ' (sleeping)' : ''}`;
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
        (t.muted ? `<span title="Muted">${icon('muted')}</span>` : t.audible ? `<span title="Playing audio">${icon('sound')}</span>` : '');
    });
    if (tabsEl.children[i] !== el) tabsEl.insertBefore(el, tabsEl.children[i] || null);
  });
  const active = tabEls.get(state.activeId);
  if (active) active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

// ── bookmarks bar ─────────────────────────────────────────
const barEl = $('#bookmarks-bar');
const bmItems = $('#bm-items');
const bmMore = $('#bm-more');
bmMore.innerHTML = icon('more');
let dragBm = null;
let barKey = '';
const rectOf = (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; };
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };

function renderBar() {
  const items = state.bookmarksBar;
  barEl.hidden = !items;
  if (!items) { barKey = ''; return; }
  const key = JSON.stringify(items);
  if (key === barKey) return;
  barKey = key;
  bmItems.innerHTML = '';
  if (!items.length) {
    bmItems.innerHTML = '<span class="bm-empty">Press <b>Ctrl+D</b> or ★ to add pages here · right-click to import from Chrome, Edge, Brave or Firefox</span>';
  }
  items.forEach((n, index) => {
    const b = document.createElement('button');
    b.className = 'bm' + (n.folder ? ' folder' : '');
    b.draggable = true;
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
    b.addEventListener('dragstart', (e) => { dragBm = n.id; b.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; });
    b.addEventListener('dragend', () => { dragBm = null; b.classList.remove('dragging'); clearBmDrop(); });
    const intoFolder = (e) => n.folder && (() => { const r = b.getBoundingClientRect(); const x = e.clientX - r.left; return x > r.width * 0.25 && x < r.width * 0.75; })();
    b.addEventListener('dragover', (e) => {
      if (!dragBm || dragBm === n.id) return;
      e.preventDefault(); clearBmDrop();
      b.classList.add(intoFolder(e) ? 'drop-into' : 'drop-before');
    });
    b.addEventListener('drop', (e) => {
      e.preventDefault();
      if (!dragBm || dragBm === n.id) return;
      if (intoFolder(e)) send('ui:moveBookmark', dragBm, null, n.id);
      else {
        const from = items.findIndex((x) => x.id === dragBm);
        send('ui:moveBookmark', dragBm, from !== -1 && from < index ? index - 1 : index, null);
      }
      clearBmDrop();
    });
    bmItems.appendChild(b);
  });
  requestAnimationFrame(fitBar);
}
const clearBmDrop = () => barEl.querySelectorAll('.drop-before,.drop-into').forEach((x) => x.classList.remove('drop-before', 'drop-into'));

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
barEl.addEventListener('dragover', (e) => { if (dragBm && e.target === bmItems) { e.preventDefault(); clearBmDrop(); } });
barEl.addEventListener('drop', (e) => {
  if (!dragBm || e.target !== bmItems) return;
  e.preventDefault();
  send('ui:moveBookmark', dragBm, 1e6, null); // dropped on empty space → move to end
});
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
function syncOmnibox() {
  if (editing || !state) return;
  urlEl.value = state.active ? prettyUrl(state.active.url) : '';
}
const omniRect = () => { const r = $('#omnibox').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; };
urlEl.addEventListener('focus', () => {
  editing = true; justFocused = true;
  urlEl.value = (state && state.active && state.active.url) || '';
  urlEl.select();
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
window.vanta.on('ui:focusOmnibox', () => { urlEl.focus(); urlEl.select(); });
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
let dragApp = null;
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
  if (key === railKey) return;
  railKey = key;
  railApps.replaceChildren(...(s.apps || []).map((a, i) => {
    const b = document.createElement('button');
    b.className = `rail-app${a.open ? ' open' : ''}${a.active ? ' active' : ''}${a.notify ? '' : ' muted'}`;
    b.style.setProperty('--ac', a.color);
    b.draggable = true;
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
    b.addEventListener('dragstart', (e) => { dragApp = a.id; b.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; });
    b.addEventListener('dragend', () => { dragApp = null; b.classList.remove('dragging'); railApps.querySelectorAll('.drop-before').forEach((x) => x.classList.remove('drop-before')); });
    b.addEventListener('dragover', (e) => { if (!dragApp || dragApp === a.id) return; e.preventDefault(); railApps.querySelectorAll('.drop-before').forEach((x) => x.classList.remove('drop-before')); b.classList.add('drop-before'); });
    b.addEventListener('drop', (e) => {
      e.preventDefault();
      if (!dragApp || dragApp === a.id) return;
      const ids = s.apps.map((x) => x.id);
      let to = i;
      if (ids.indexOf(dragApp) < to) to -= 1;
      send('ui:moveApp', dragApp, to);
    });
    return b;
  }));
}

// ── state ─────────────────────────────────────────────
let lastLayoutKey = '';
function render() {
  const s = state;
  const a = s.active || {};
  document.body.classList.toggle('vertical', !!s.settings.verticalTabs && !s.focusMode);
  document.body.classList.toggle('focus', !!s.focusMode);
  document.body.classList.toggle('private-active', !!a.private);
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
  $('#b-reload').innerHTML = icon(a.loading ? 'x' : 'reload');
  $('#b-reload').title = a.loading ? 'Stop' : 'Reload (Ctrl+R)';
  $('#b-split').classList.toggle('on', s.split);
  const vpn = s.vpn || { state: 'off' };
  const vb = $('#b-vpn');
  vb.classList.toggle('vpn-on', vpn.state === 'on');
  vb.classList.toggle('vpn-err', vpn.state === 'error');
  vb.title = vpn.state === 'on' ? `VPN on: ${vpn.server}` : vpn.state === 'error' ? `VPN not working: ${vpn.error}` : vpn.servers ? 'VPN off: click to turn on' : 'VPN: set up a server';
  $('#b-sidebar').classList.toggle('on', s.settings.verticalTabs);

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
window.addEventListener('resize', sendRect);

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
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 1800);
});

send('ui:ready');
sendRect();
