/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
// Drag to reorder: the thing you grab follows the pointer and the others slide out of its way.
// One piece of code for tabs, apps, bookmarks and the new tab page's shortcuts.
//
// const s = vantaSortable(container, {
//   items: () => [elements in order],
//   axis: 'x' | 'y' | 'grid' (or a function returning one),
//   skip: '.close',                    never start a drag here
//   units: (el) => [[elements], …],    what moves as one when you drag el (a tab group); else every item by itself
//   range: (index) => [first, last],   where this item may go (tabs: pinned ones stay together)
//   into: (el) => bool,                items that others can be dropped into (folders)
//   scroller: () => element,           scrolls when you hold an item at its edge
//   calm: () => bool,                  no animation
//   onDrop: (el, to, from, units in their new order), onInto: (el, target), onEnd: () => {},
// });
// s.active, s.cancel()
window.vantaSortable = (container, o) => {
  const START = 5; // pixels the pointer has to move before it's a drag and not a click
  const MOVE = 190;
  let d = null;
  let settle = null; // finishes the last drop right away when a new drag starts before it's done
  const api = { get active() { return !!(d && d.live) || !!settle; }, cancel: () => { if (settle) settle(); stop(false); } };
  const calm = () => !!(o.calm && o.calm());
  const axis = () => (typeof o.axis === 'function' ? o.axis() : o.axis);

  function begin() {
    if (settle) settle();
    const units = o.units ? o.units(d.el) : o.items().map((el) => [el]);
    const items = units.map((u) => u[0]);
    const from = units.findIndex((u) => u.includes(d.el));
    if (from === -1) { d = null; return false; }
    d.units = units; d.items = items; d.from = d.to = from; d.axis = axis();
    d.scroller = (o.scroller && o.scroller()) || null;
    d.s0 = d.scroller ? { x: d.scroller.scrollLeft, y: d.scroller.scrollTop } : { x: 0, y: 0 };
    d.rects = units.map((u) => {
      const all = u.map((el) => el.getBoundingClientRect());
      const x = Math.min(...all.map((r) => r.left)), y = Math.min(...all.map((r) => r.top));
      return { x, y, w: Math.max(...all.map((r) => r.right)) - x, h: Math.max(...all.map((r) => r.bottom)) - y };
    });
    const [lo, hi] = o.range ? o.range(from) : [0, items.length - 1];
    d.lo = Math.max(0, lo); d.hi = Math.min(items.length - 1, hi);
    d.live = true;
    d.target = null;
    container.classList.add('sorting');
    units[from].forEach((el) => el.classList.add('lifted'));
    try { d.el.setPointerCapture(d.pid); } catch { /* the pointer is already gone */ }
    return true;
  }

  // Where everything would sit with the dragged item at position `to`.
  function slots(to) {
    const order = d.items.map((_, i) => i).filter((i) => i !== d.from);
    order.splice(to, 0, d.from);
    const at = [];
    if (d.axis === 'grid') { order.forEach((i, n) => { at[i] = { x: d.rects[n].x, y: d.rects[n].y }; }); return at; }
    const p = d.axis === 'y' ? 'y' : 'x', z = d.axis === 'y' ? 'h' : 'w';
    const first = d.rects[0], second = d.rects[1];
    const gap = second ? second[p] - (first[p] + first[z]) : 0;
    let pos = first[p];
    for (const i of order) { at[i] = { x: d.rects[i].x, y: d.rects[i].y, [p]: pos }; pos += d.rects[i][z] + gap; }
    return at;
  }

  function place() {
    if (!d || !d.live) return;
    const sx = d.scroller ? d.scroller.scrollLeft - d.s0.x : 0, sy = d.scroller ? d.scroller.scrollTop - d.s0.y : 0;
    const me = d.rects[d.from];
    let dx = d.axis === 'y' ? 0 : d.x - d.x0 + sx, dy = d.axis === 'x' ? 0 : d.y - d.y0 + sy;
    if (d.axis !== 'grid') { // stays in the strip, between the places it may go
      const lo = d.rects[d.lo], hi = d.rects[d.hi];
      if (d.axis === 'x') dx = Math.max(lo.x - me.x, Math.min(hi.x + hi.w - me.w - me.x, dx));
      else dy = Math.max(lo.y - me.y, Math.min(hi.y + hi.h - me.h - me.y, dy));
    }
    d.dx = dx; d.dy = dy;
    d.units[d.from].forEach((el) => { el.style.transform = `translate(${dx}px, ${dy}px)`; });
    const cx = me.x + dx + me.w / 2, cy = me.y + dy + me.h / 2;

    // Over the middle of a folder: into it, nothing moves aside.
    let target = null;
    if (o.into) {
      const px = d.x + sx, py = d.y + sy;
      const i = d.rects.findIndex((r, n) => n !== d.from && o.into(d.items[n]) && px > r.x + r.w * 0.25 && px < r.x + r.w * 0.75 && py > r.y && py < r.y + r.h);
      target = i === -1 ? null : d.items[i];
    }
    if (target !== d.target) {
      if (d.target) d.target.classList.remove('drop-into');
      if (target) target.classList.add('drop-into');
      d.target = target;
    }

    let to = d.from;
    if (!target) {
      if (d.axis === 'grid') {
        let best = Infinity;
        d.rects.forEach((r, i) => {
          if (i < d.lo || i > d.hi) return;
          const far = Math.hypot(r.x + r.w / 2 - cx, r.y + r.h / 2 - cy);
          if (far < best) { best = far; to = i; }
        });
      } else {
        // It changes places once its leading edge passes a neighbour's middle, so wide and narrow items both feel right.
        const p = d.axis === 'y' ? 'y' : 'x', z = d.axis === 'y' ? 'h' : 'w';
        const start = me[p] + (d.axis === 'y' ? dy : dx), end = start + me[z];
        to = d.from;
        for (let i = d.from + 1; i <= d.hi; i++) if (end > d.rects[i][p] + d.rects[i][z] / 2) to = i;
        for (let i = d.from - 1; i >= d.lo; i--) if (start < d.rects[i][p] + d.rects[i][z] / 2) to = i;
      }
    }
    if (to !== d.to) { d.to = to; shift(slots(to)); }
  }
  function shift(at) {
    d.units.forEach((u, i) => {
      if (i === d.from) return;
      const x = at[i].x - d.rects[i].x, y = at[i].y - d.rects[i].y;
      u.forEach((el) => { el.style.transform = x || y ? `translate(${x}px, ${y}px)` : ''; });
    });
  }

  // Holding an item at the edge of a list that scrolls moves the list along.
  function edge() {
    if (!d || !d.live) return;
    d.raf = requestAnimationFrame(edge);
    const s = d.scroller;
    if (!s) return;
    const r = s.getBoundingClientRect();
    const v = d.axis === 'y' ? [d.y - r.top, r.bottom - d.y] : [d.x - r.left, r.right - d.x];
    const by = v[0] < 28 ? -7 : v[1] < 28 ? 7 : 0;
    if (!by) return;
    const k = d.axis === 'y' ? 'scrollTop' : 'scrollLeft';
    const was = s[k]; s[k] += by;
    if (s[k] !== was) place();
  }

  function stop(drop) {
    const g = d;
    if (!g) return;
    d = null;
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', off, true);
    window.removeEventListener('keydown', key, true);
    if (!g.live) return;
    cancelAnimationFrame(g.raf);
    try { g.el.releasePointerCapture(g.pid); } catch { /* already let go */ }
    if (g.target) g.target.classList.remove('drop-into');
    // The click that ends a drag isn't a click.
    const eat = (e) => { e.preventDefault(); e.stopPropagation(); };
    window.addEventListener('click', eat, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', eat, true), 0);

    const into = drop && g.target;
    const to = drop && !into ? g.to : g.from;
    d = g; const at = slots(to); if (!drop || into) shift(at); d = null;
    const mine = g.units[g.from];
    mine.forEach((el) => el.classList.add('settling'));
    const me = g.rects[g.from];
    if (into) { g.el.style.transform = `translate(${g.dx}px, ${g.dy}px) scale(.3)`; g.el.style.opacity = '0'; }
    else mine.forEach((el) => { el.style.transform = `translate(${at[g.from].x - me.x}px, ${at[g.from].y - me.y}px)`; });
    let timer = 0;
    settle = () => {
      clearTimeout(timer); settle = null;
      container.classList.add('snap'); // the real order takes over without a second animation
      container.classList.remove('sorting');
      g.units.flat().forEach((el) => { el.style.transform = ''; });
      g.el.style.opacity = '';
      mine.forEach((el) => el.classList.remove('lifted', 'settling'));
      if (into) { if (o.onInto) o.onInto(g.el, into); }
      else if (to !== g.from && g.el.isConnected) {
        const rest = g.units.filter((u) => u !== mine);
        if (to >= rest.length) rest[rest.length - 1].at(-1).after(...mine); else rest[to][0].before(...mine);
        o.onDrop(g.el, to, g.from, [...rest.slice(0, to), mine, ...rest.slice(to)]);
      }
      void container.offsetWidth;
      container.classList.remove('snap');
      if (o.onEnd) o.onEnd();
    };
    if (calm()) settle(); else timer = setTimeout(settle, MOVE);
  }

  function move(e) {
    if (!d || e.pointerId !== d.pid) return;
    if (!(e.buttons & 1)) { stop(false); return; } // let go somewhere we didn't hear about
    d.x = e.clientX; d.y = e.clientY;
    if (!d.live) {
      if (Math.hypot(d.x - d.x0, d.y - d.y0) < START) return;
      if (!d.el.isConnected || !begin()) { stop(false); return; }
      d.raf = requestAnimationFrame(edge);
    }
    e.preventDefault();
    place();
  }
  const up = (e) => { if (d && e.pointerId === d.pid) stop(true); };
  const off = (e) => { if (d && e.pointerId === d.pid) stop(false); };
  const key = (e) => { if (e.key === 'Escape' && d && d.live) { e.preventDefault(); e.stopPropagation(); stop(false); } };

  container.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || d || (o.skip && e.target.closest(o.skip))) return;
    const el = o.items().find((x) => x.contains(e.target));
    if (!el) return;
    d = { el, pid: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, live: false };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', off, true);
    window.addEventListener('keydown', key, true);
  });
  // Links and pictures would start the browser's own drag, with a ghost image.
  container.addEventListener('dragstart', (e) => e.preventDefault());
  return api;
};
