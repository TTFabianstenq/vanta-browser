/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
// Two things the overlay draws about tabs: the card when you point at one, and the overview of them all.

const tabIcon = (t) => (t.private ? icon('mask') : t.favicon ? `<img src="${esc(t.favicon)}" alt="">` : t.internal ? '<span class="ov-logo"></span>' : icon('globe'));

function renderTabCard(p) {
  const was = root.querySelector('.tabcard');
  root.innerHTML = `<div class="tabcard${p.tall ? ' tall' : ''}${was ? ' again' : ''}${p.img ? '' : ' plain'}">
    ${p.img ? `<div class="tc-img"><img src="${p.img}" alt=""></div>` : ''}
    <div class="tc-txt"><b>${esc(p.title)}</b>
      <small>${p.group ? `<span class="tc-g" style="--gc:${esc(p.group.color)}">${esc(p.group.name || 'Group')}</span>` : ''}<span class="tc-h">${esc(p.private ? 'Private tab' : p.host || 'Vanta')}</span>${p.note ? `<span class="tc-n">${esc(p.note)}</span>` : ''}</small></div>
  </div>`;
}

let ov = null; // { data, ws, query, sel }
function renderOverview(data) {
  ov = { data, ws: data.ws, query: '', sel: (data.tabs.find((t) => t.active) || {}).id };
  root.innerHTML = `<div class="ov">
    <div class="ov-top">
      <label class="ov-search">${icon('search')}<input placeholder="Search your tabs" spellcheck="false" autocomplete="off"></label>
      <div class="ov-acts"></div>
    </div>
    <div class="ov-ws"></div>
    <div class="ov-body"></div>
  </div>`;
  const box = root.querySelector('.ov');
  const input = box.querySelector('input');
  input.addEventListener('input', () => { ov.query = input.value.trim().toLowerCase(); drawOverview(true); const f = box.querySelector('.ov-tab'); ov.sel = ov.query ? (f ? Number(f.dataset.id) : null) : ov.sel; markOverview(); });
  box.addEventListener('mousedown', (e) => { if (e.target.closest('.ov-top, .ov-ws') && !e.target.closest('input, label')) e.preventDefault(); });
  box.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (b) {
      if (b.dataset.act === 'ws') { ov.ws = b.dataset.id; ov.query = input.value = ''; drawOverview(false); } else if (b.dataset.act === 'new') send('ov:overview', 'new', ov.ws); else send('ov:overview', b.dataset.act);
      input.focus();
      return;
    }
    const t = e.target.closest('.ov-tab');
    if (t && e.target.closest('.ov-x')) closeFrom(t); else if (t) leaveTo(t); else if (!e.target.closest('.ov-top, .ov-ws')) close();
  });
  box.addEventListener('auxclick', (e) => { const t = e.target.closest('.ov-tab'); if (t && e.button === 1) { e.preventDefault(); closeFrom(t); } });
  box.addEventListener('keydown', (e) => {
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    const cur = box.querySelector('.ov-tab.sel');
    if (dir && !(ov.query && dir[0])) { e.preventDefault(); stepOverview(cur, dir); } else if (e.key === 'Enter' && cur) { e.preventDefault(); leaveTo(cur); } else if (e.key === 'Delete' && cur && !ov.query) { e.preventDefault(); closeFrom(cur); }
  });
  drawOverview(false);
  setTimeout(() => input.focus(), 0);
}
function leaveTo(el) { el.classList.add('chosen'); send('ov:overview', 'go', Number(el.dataset.id)); }
function closeFrom(el) {
  const all = [...root.querySelectorAll('.ov-tab')]; const i = all.indexOf(el);
  if (Number(el.dataset.id) === ov.sel) { const n = all[i + 1] || all[i - 1]; ov.sel = n ? Number(n.dataset.id) : null; }
  el.classList.add('gone');
  setTimeout(() => send('ov:overview', 'close', Number(el.dataset.id)), 130);
}
// Arrow keys go to the nearest tab in that direction.
function stepOverview(cur, [dx, dy]) {
  const all = [...root.querySelectorAll('.ov-tab')];
  if (!all.length) return;
  if (!cur) { ov.sel = Number(all[0].dataset.id); markOverview(true); return; }
  if (dx) { const n = all[all.indexOf(cur) + dx]; if (n) ov.sel = Number(n.dataset.id); markOverview(true); return; }
  const a = cur.getBoundingClientRect(); let best = null; let far = Infinity;
  for (const el of all) {
    const b = el.getBoundingClientRect(); const down = (b.top - a.top) * dy;
    if (down < 10) continue;
    const d = down * 3 + Math.abs(b.left - a.left);
    if (d < far) { far = d; best = el; }
  }
  if (best) ov.sel = Number(best.dataset.id);
  markOverview(true);
}
function markOverview(show) {
  root.querySelectorAll('.ov-tab').forEach((el) => el.classList.toggle('sel', Number(el.dataset.id) === ov.sel));
  const el = root.querySelector('.ov-tab.sel');
  if (el && show) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
const ovCard = (t, i) => `<div class="ov-tab${t.active ? ' active' : ''}${t.sleeping ? ' asleep' : ''}${t.private ? ' private' : ''}" data-id="${t.id}" style="--i:${Math.min(i, 24)}${t.tint ? `;--tint:${esc(t.tint)}` : ''}">
    <div class="ov-img">${t.img ? `<img src="${t.img}" alt="" draggable="false">` : `<span class="ov-big">${tabIcon(t)}</span>`}${t.audible ? `<span class="ov-snd">${icon('sound')}</span>` : ''}</div>
    <div class="ov-cap"><span class="ov-fav">${tabIcon(t)}</span><span class="ov-t"><b>${esc(t.title)}</b><small>${esc(t.url || (t.private ? 'Private' : 'Vanta'))}</small></span></div>
    <button class="ov-x" title="Close tab" tabindex="-1">${icon('x')}</button></div>`;
function drawOverview(calmly) {
  const { data, query } = ov;
  const box = root.querySelector('.ov');
  if (!data.workspaces.some((w) => w.id === ov.ws)) ov.ws = data.ws;
  const words = query.split(/\s+/).filter(Boolean);
  const hit = (t) => words.every((w) => `${t.title} ${t.url}`.toLowerCase().includes(w));
  const list = data.tabs.filter((t) => (words.length ? hit(t) : t.ws === ov.ws)); // a search looks in every workspace
  const parts = []; let i = 0;
  for (const t of list) {
    const g = !words.length && data.groups.find((x) => x.id === t.group);
    const key = g ? g.id : '';
    if (!parts.length || parts[parts.length - 1].key !== key) parts.push({ key, g, html: '', n: 0 });
    const p = parts[parts.length - 1]; p.html += ovCard(t, i++); p.n++;
  }
  const body = box.querySelector('.ov-body');
  const top = body.scrollTop;
  body.classList.toggle('calm', !!calmly);
  body.innerHTML = parts.map((p) => `<section class="${p.g ? 'ov-group' : ''}"${p.g ? ` style="--gc:${esc(p.g.color)}"` : ''}>${p.g ? `<h2><i></i>${esc(p.g.name || 'Group')}<small>${p.n}</small></h2>` : ''}<div class="ov-grid">${p.html}</div></section>`).join('')
    || `<div class="ov-none">${icon('search')}<b>No tab matches that</b><span>Try part of the title or the address.</span></div>`;
  body.querySelectorAll('.ov-fav img, .ov-big img').forEach((im) => { im.onerror = () => { im.outerHTML = icon('globe'); }; });
  body.scrollTop = top;
  const here = data.tabs.filter((t) => t.ws === ov.ws);
  box.querySelector('.ov-ws').innerHTML = data.workspaces.length > 1 ? data.workspaces.map((w) => `<button data-act="ws" data-id="${esc(w.id)}" class="${w.id === ov.ws && !words.length ? 'on' : ''}" style="--wsc:${esc(w.color)}"><span>${esc(w.icon)}</span>${esc(w.name)}<small>${data.tabs.filter((t) => t.ws === w.id).length}</small></button>`).join('') : '';
  box.querySelector('.ov-acts').innerHTML = `<span class="ov-count">${words.length ? `${list.length} found` : `${here.length} tab${here.length === 1 ? '' : 's'}`}</span>
    ${data.twins ? `<button data-act="twins">${icon('copy')}Close ${data.twins} duplicate${data.twins === 1 ? '' : 's'}</button>` : ''}
    <button data-act="sort">${icon('layers')}Group by website</button>
    <button data-act="new" class="main">${icon('plus')}New tab</button>`;
  markOverview(!calmly);
}
let ovKey = '';
window.vanta.on('ov:overviewData', (data) => {
  if (mode !== 'overview' || !ov) return;
  const key = JSON.stringify(data);
  if (key === ovKey) return;
  ovKey = key;
  ov.data = data;
  if (!data.tabs.some((t) => t.id === ov.sel)) ov.sel = (data.tabs.find((t) => t.active) || {}).id;
  drawOverview(true);
});
