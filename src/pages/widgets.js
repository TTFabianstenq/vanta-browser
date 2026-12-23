/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
// Widgets on the new tab page: to-do list, notes, weather and focus timer. The data lives in src/widgets.js.
(() => {
  const api = window.vanta && window.vanta.widgets; if (!api) return;
  const left = document.getElementById('w-left'), right = document.getElementById('w-right'), tray = document.getElementById('w-tray');
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const I = {
    check: '<path d="M5 12.500l4.500 4.500L19 7.500"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>', play: '<path d="M8 5.500v13l10.500-6.500z" fill="currentColor"/>', pause: '<path d="M8 5.500v13M16 5.500v13" stroke-width="3"/>', reset: '<path d="M4 12a8 8 0 1 0 2.500-5.800M4 4v4.500h4.500"/>',
    sun: '<circle cx="12" cy="12" r="4.500" fill="currentColor"/><path d="M12 2.500v2.500M12 19v2.500M2.500 12H5M19 12h2.500M5.300 5.300l1.800 1.800M16.900 16.900l1.800 1.800M5.300 18.700l1.800-1.800M16.900 7.100l1.800-1.800"/>', moon: '<path d="M20 14.500A8.500 8.500 0 0 1 9.500 4a8.500 8.500 0 1 0 10.500 10.500z" fill="currentColor"/>',
    cloud: '<path d="M7 18.500a4.500 4.500 0 0 1-.4-9A6 6 0 0 1 18 11a3.800 3.800 0 0 1-.5 7.500z" fill="currentColor" fill-opacity=".28"/>', rain: '<path d="M7 15.500a4.300 4.300 0 0 1-.4-8.500A6 6 0 0 1 18 8.500a3.600 3.600 0 0 1-.5 7z" fill="currentColor" fill-opacity=".28"/><path d="M8.500 18.500l-1 2.500M12.500 18.500l-1 2.500M16.500 18.500l-1 2.500"/>',
    snow: '<path d="M7 15a4.300 4.300 0 0 1-.4-8.500A6 6 0 0 1 18 8a3.600 3.600 0 0 1-.5 7z" fill="currentColor" fill-opacity=".28"/><path d="M8 19h.01M12 21h.01M16 19h.01" stroke-width="3"/>', storm: '<path d="M7 15a4.300 4.300 0 0 1-.4-8.500A6 6 0 0 1 18 8a3.600 3.600 0 0 1-.5 7z" fill="currentColor" fill-opacity=".28"/><path d="M12.500 13l-2.500 4h3.500l-2 4"/>', fog: '<path d="M4 9h16M6 13h13M4 17h15"/>',
  };
  const icon = (n) => { const s = make('span', 'w-ic'); s.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.900" stroke-linecap="round" stroke-linejoin="round">${I[n]}</svg>`; return s; };
  const btn = (cls, ic, title, fn) => { const b = make('button', cls); b.type = 'button'; b.title = title; b.setAttribute('aria-label', title); if (ic) b.append(icon(ic)); b.addEventListener('click', fn); return b; };
  const sky = (c, day) => (c == null ? ['cloud', ''] : c === 0 ? [day ? 'sun' : 'moon', 'Clear'] : c <= 2 ? [day ? 'sun' : 'moon', 'Mostly clear'] : c === 3 ? ['cloud', 'Cloudy'] : c <= 48 ? ['fog', 'Fog'] : c <= 67 || (c >= 80 && c <= 82) ? ['rain', 'Rain'] : c <= 77 || c === 85 || c === 86 ? ['snow', 'Snow'] : ['storm', 'Storm']);
  let S = null; let on = {}; let skew = 0; const cards = {};
  const act = async (n, a) => { await api.act(n, a); };

  function card(id, title, side) {
    if (cards[id]) return cards[id];
    const el = make('section', `w-card w-${id}`); el.setAttribute('aria-label', title);
    const head = make('header'); const h = make('b', '', title); const tools = make('span', 'w-tools');
    tools.append(btn('w-x', 'x', `Remove ${title.toLowerCase()} from this page`, () => window.vanta.custom.set(`ntp${id[0].toUpperCase()}${id.slice(1)}`, false)));
    head.append(h, tools); const body = make('div', 'w-body'); el.append(head, body);
    cards[id] = { el, body, tools, h, side }; return cards[id];
  }

  // ── to-do ──
  function todo(c) {
    let input = c.body.querySelector('input');
    if (!input) {
      const f = make('form', 'w-add'); input = make('input'); input.maxLength = 200; input.placeholder = 'Add something to do'; input.setAttribute('aria-label', 'Add something to do'); input.autocomplete = 'off';
      f.append(input); f.addEventListener('submit', (e) => { e.preventDefault(); const t = input.value.trim(); if (t) { input.value = ''; act('todoAdd', t); } });
      c.list = make('ul', 'w-list'); c.body.append(c.list, f);
      c.clear = btn('w-clear', '', 'Remove the finished ones', () => act('todoClear')); c.clear.textContent = 'Clear done'; c.tools.prepend(c.clear);
    }
    const have = new Map([...c.list.children].map((li) => [li.dataset.id, li]));
    for (const x of S.todo) {
      let li = have.get(x.id); have.delete(x.id);
      if (!li) {
        li = make('li', c.ready ? 'new' : ''); li.dataset.id = x.id;
        const tick = btn('w-tick', 'check', 'Done', () => act('todoDone', x.id)); li.append(tick, make('span', '', x.t), btn('w-rm', 'x', 'Remove', () => act('todoRemove', x.id)));
      }
      li.classList.toggle('done', x.done); li.firstChild.setAttribute('aria-pressed', String(x.done)); c.list.append(li);
    }
    for (const li of have.values()) li.remove();
    c.ready = true; const n = S.todo.filter((x) => !x.done).length;
    c.h.textContent = n ? `To do · ${n}` : S.todo.length ? 'All done' : 'To do'; c.clear.hidden = !S.todo.some((x) => x.done);
  }
  // ── notes ──
  let noteTimer = 0;
  function notes(c) {
    let t = c.body.querySelector('textarea');
    if (!t) {
      t = make('textarea'); t.maxLength = 20000; t.placeholder = 'Write anything. It’s saved on this PC only.'; t.setAttribute('aria-label', 'Notes'); t.spellcheck = false;
      const keep = () => { clearTimeout(noteTimer); noteTimer = 0; act('note', t.value); };
      t.addEventListener('input', () => { clearTimeout(noteTimer); noteTimer = setTimeout(keep, 400); }); t.addEventListener('blur', () => { if (noteTimer) keep(); });
      addEventListener('pagehide', () => { if (noteTimer) keep(); }); c.body.append(t);
    }
    // Not while you type here. Another tab's older copy must follow along, or it would overwrite this one later.
    if (!(document.activeElement === t && document.hasFocus()) && !noteTimer && t.value !== S.note) t.value = S.note;
  }
  // ── weather ──
  async function weather(c) {
    const key = S.city ? `${S.city.lat},${S.city.lon},${S.unit}` : 'none';
    if (c.key === key && (key === 'none' || Date.now() - c.at < 10 * 60e3)) return;
    c.key = key; c.at = Date.now();
    if (!S.city) {
      c.h.textContent = 'Weather'; const f = make('form', 'w-add'); const i = make('input'); i.placeholder = 'Your city'; i.maxLength = 80; i.setAttribute('aria-label', 'Your city'); const m = make('p', 'w-msg', 'Vanta only looks up the city you type.');
      f.append(i); f.addEventListener('submit', async (e) => { e.preventDefault(); m.textContent = 'Looking…'; const r = await api.city(i.value); if (!r || !r.ok) { m.textContent = (r && r.error) || 'That didn’t work.'; m.classList.add('bad'); } });
      c.body.replaceChildren(f, m); return;
    }
    c.h.textContent = S.city.name; const d = await api.weather(); if (c.key !== key) return;
    if (!d || d.error || d.t == null) { c.at = Date.now() - 9 * 60e3; c.body.replaceChildren(make('p', 'w-msg', 'No weather right now.'), other()); return; }
    const [ic, name] = sky(d.code, d.day); const now = make('div', `w-now s-${ic}`); const t = make('div'); const deg = btn('w-deg', '', 'Switch between °C and °F', () => act('unit')); deg.textContent = `${d.t}°`;
    t.append(deg, make('small', '', `${name}${d.feels != null ? ` · feels like ${d.feels}°` : ''}`)); now.append(icon(ic), t);
    const days = make('div', 'w-days'); d.days.slice(1).forEach((x) => { const e = make('div', `s-${sky(x.code, true)[0]}`); e.append(make('span', '', new Date(`${x.date}T12:00`).toLocaleDateString([], { weekday: 'short' })), icon(sky(x.code, true)[0]), make('b', '', `${x.hi}°`), make('small', '', `${x.lo}°`)); days.append(e); });
    c.body.replaceChildren(now, days, other());
  }
  const other = () => { const b = btn('w-link', '', 'Pick another city', () => act('cityClear')); b.textContent = 'Change city'; return b; };
  // ── focus timer ──
  const LEN = 2 * Math.PI * 52;
  function focus(c) {
    if (!c.ring) {
      const dial = make('div', 'w-dial'); dial.innerHTML = '<svg viewBox="0 0 120 120"><defs><linearGradient id="wg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="var(--accent)"/><stop offset="1" stop-color="var(--accent2)"/></linearGradient></defs><circle cx="60" cy="60" r="52"/><circle class="w-arc" cx="60" cy="60" r="52"/></svg>';
      c.ring = dial.querySelector('.w-arc'); c.ring.style.strokeDasharray = LEN; c.time = make('b'); c.sub = make('small'); const mid = make('div', 'w-mid'); mid.append(c.time, c.sub); dial.append(mid);
      c.go = btn('w-go', '', 'Start', () => act(S.focus.until ? 'focusPause' : 'focusStart')); const row = make('div', 'w-row'); row.append(c.go, btn('w-re', 'reset', 'Start over', () => act('focusReset')));
      c.mins = make('div', 'w-mins'); for (const m of [15, 25, 45, 60]) { const b = btn('', '', `${m} minutes`, () => act('focusMins', m)); b.textContent = m; b.dataset.m = m; c.mins.append(b); }
      c.body.append(dial, row, c.mins);
    }
    const f = S.focus; const going = !!f.until;
    if (c.going !== going) { c.going = going; c.go.replaceChildren(icon(going ? 'pause' : 'play'), going ? 'Pause' : 'Start'); }
    c.el.classList.toggle('going', going); c.el.classList.toggle('rest', f.kind === 'break');
    for (const b of c.mins.children) b.classList.toggle('on', Number(b.dataset.m) === f.mins);
    c.h.textContent = f.count ? `Focus · ${f.count} today` : 'Focus'; clock();
  }
  function clock() {
    const c = cards.focus; if (!S || !c || !c.ring || !c.el.isConnected) return;
    const f = S.focus; const full = (f.kind === 'break' ? 5 : f.mins) * 60e3; const ms = f.until ? Math.max(0, f.until - (Date.now() + skew)) : f.left || full; const s = Math.ceil(ms / 1000);
    c.time.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; c.sub.textContent = f.kind === 'break' ? 'break' : f.until ? 'focus' : f.left ? 'paused' : 'ready'; c.ring.style.strokeDashoffset = LEN * (1 - Math.min(1, ms / full));
  }
  setInterval(clock, 500);
  setInterval(() => { if (S && !document.hidden) render(); }, 5 * 60e3); // the weather, on a page that stays open

  const KINDS = [['weather', 'Weather', 'left', weather], ['todo', 'To do', 'left', todo], ['focus', 'Focus', 'right', focus], ['notes', 'Notes', 'right', notes]];
  async function render(which) {
    if (which) on = which;
    S = await api.get(); if (!S) return; skew = S.now - Date.now();
    let any = false;
    for (const [id, title, side, draw] of KINDS) {
      if (!on[id]) { if (cards[id]) { cards[id].el.remove(); delete cards[id]; } continue; }
      any = true; const c = card(id, title, side); if (!c.el.isConnected) (side === 'left' ? left : right).append(c.el); draw(c);
    }
    for (const box of [left, right]) { const order = KINDS.map(([id]) => cards[id] && cards[id].el).filter((e) => e && e.parentElement === box); if (order.some((e, i) => box.children[i] !== e)) box.append(...order); }
    tray.hidden = !any; document.body.classList.toggle('has-widgets', any);
  }
  tray.addEventListener('click', () => document.body.classList.toggle('w-open'));
  document.addEventListener('mousedown', (e) => { if (document.body.classList.contains('w-open') && !e.target.closest('#w-left, #w-right, #w-tray')) document.body.classList.remove('w-open'); });
  window.vantaWidgets = { render };
  api.onChanged(() => render());
})();
