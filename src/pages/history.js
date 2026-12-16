/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
const api = window.vanta;
const $ = (s) => document.querySelector(s);
const PAGE = 300;
let all = [];
let shown = PAGE;

function dayLabel(t) {
  const d = new Date(t);
  const start = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(new Date()) - start(d)) / 86400000);
  const date = d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
  return diff === 0 ? `Today — ${date}` : diff === 1 ? `Yesterday — ${date}` : date;
}
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };

function render() {
  const q = $('#q').value.trim().toLowerCase();
  const items = q ? all.filter((h) => `${h.title} ${h.url}`.toLowerCase().includes(q)) : all;
  const list = $('#list');
  list.replaceChildren();
  $('#empty').hidden = items.length > 0;
  $('#empty').textContent = q ? 'Nothing in your history matches that.' : 'Your history is empty. Pages you visit (outside private tabs) show up here.';
  let day = ''; let group = null;
  for (const h of items.slice(0, shown)) {
    const label = dayLabel(h.lastVisit);
    if (label !== day) {
      day = label;
      const sec = document.createElement('section');
      sec.className = 'day';
      const h2 = document.createElement('h2'); h2.textContent = label;
      group = document.createElement('div'); group.className = 'group';
      sec.append(h2, group); list.appendChild(sec);
    }
    const a = document.createElement('a');
    a.className = 'item'; a.href = h.url; a.title = h.url;
    const time = document.createElement('time');
    time.textContent = new Date(h.lastVisit).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const host = hostOf(h.url);
    const fav = document.createElement('span'); fav.className = 'fav'; fav.textContent = host.charAt(0).toUpperCase();
    const img = new Image(); img.alt = ''; img.src = `https://${host}/favicon.ico`;
    img.onload = () => { if (img.naturalWidth > 1) fav.replaceChildren(img); };
    const t = document.createElement('span'); t.className = 't';
    const b = document.createElement('b'); b.textContent = h.title || host;
    const s = document.createElement('span'); s.textContent = host;
    t.append(b, s);
    const rm = document.createElement('button');
    rm.className = 'rm'; rm.title = 'Remove from history';
    rm.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M17 7L7 17M7 7l10 10"/></svg>';
    rm.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      api.removeHistory(h.url);
      all = all.filter((x) => x.url !== h.url);
      const g = a.parentElement; a.remove();
      if (g && !g.children.length) g.parentElement.remove();
    });
    a.append(time, fav, t, rm);
    group.appendChild(a);
  }
  if (items.length > shown) {
    const more = document.createElement('button');
    more.id = 'more'; more.textContent = `Show more (${items.length - shown} left)`;
    more.addEventListener('click', () => { shown += PAGE; render(); });
    list.appendChild(more);
  }
}
async function load() {
  if (!api || !api.history) return;
  all = await api.history();
  render();
}
let t = 0;
$('#q').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { shown = PAGE; render(); }, 80); });
$('#clear').addEventListener('click', () => { location.href = 'vanta://settings/#data'; });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('#q').value) { $('#q').value = ''; render(); } });
load();
if (api && api.onSettingsChanged) api.onSettingsChanged(load);
