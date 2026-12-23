/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
// "Block an element": point at anything on a page and hide it for good. Sent into the page's top frame, in a
// world of its own that page scripts can't see. Resolves to a CSS selector, or '' when cancelled.
// NOTE: turned into text and run in the page, so it must be self-contained.
function pickElement(startX, startY, colors) {
  if (window.vantaPicking) return Promise.resolve('');
  window.vantaPicking = true;
  return new Promise((resolve) => {
    const host = document.createElement('div');
    host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;pointer-events:none!important';
    const root = host.attachShadow({ mode: 'closed' });
    const css = new CSSStyleSheet();
    css.replaceSync(`
      .box { position: fixed; border-radius: 6px; background: ${colors.a}40; box-shadow: 0 0 0 2px ${colors.a}, 0 0 0 9999px #0006; transition: all .09s ease-out; pointer-events: none; }
      .box.set { background: ${colors.a}66; box-shadow: 0 0 0 3px ${colors.b}, 0 0 0 9999px #0009; }
      .bar { position: fixed; left: 50%; bottom: 26px; transform: translateX(-50%); display: flex; align-items: center; gap: 8px; padding: 10px 10px 10px 18px; border-radius: 16px; background: #14141bf5; color: #f1f1f6; border: 1px solid #ffffff1f; box-shadow: 0 24px 70px #000a; font: 14px/1.3 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; pointer-events: auto; animation: up .22s cubic-bezier(.2, .9, .3, 1.2); max-width: calc(100vw - 32px); }
      .bar.top { bottom: auto; top: 26px; }
      @keyframes up { from { opacity: 0; transform: translate(-50%, 14px); } }
      .txt { margin-right: 10px; white-space: nowrap; }
      button { font: inherit; color: inherit; height: 34px; padding: 0 14px; border: 0; border-radius: 10px; background: #ffffff17; cursor: pointer; white-space: nowrap; }
      button:hover { background: #ffffff29; } button:disabled { opacity: .35; cursor: default; }
      button:focus-visible { outline: 2px solid ${colors.b}; }
      .go { background: linear-gradient(135deg, ${colors.a}, ${colors.b}); color: #fff; font-weight: 600; }
      .go:hover { filter: brightness(1.1); background: linear-gradient(135deg, ${colors.a}, ${colors.b}); }
      [hidden] { display: none; }`);
    root.adoptedStyleSheets = [css];
    const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
    const box = make('div', 'box'), bar = make('div', 'bar');
    const txt = make('span', 'txt', 'Click what you want gone');
    const less = make('button', '', 'Smaller'), more = make('button', '', 'Bigger'), go = make('button', 'go', 'Hide it'), no = make('button', '', 'Cancel');
    less.hidden = more.hidden = go.hidden = true;
    bar.append(txt, less, more, go, no); root.append(box, bar);
    document.documentElement.append(host);

    let el = null; let set = false; const trail = [];
    const tooBig = (e) => !e || e === document.body || e === document.documentElement;
    const show = () => {
      if (!el || !el.isConnected) { box.hidden = true; return; }
      const r = el.getBoundingClientRect();
      box.hidden = false;
      Object.assign(box.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
      if (set) { more.disabled = tooBig(el.parentElement); less.disabled = !trail.length; }
    };
    const at = (x, y) => { host.style.setProperty('display', 'none', 'important'); const e = document.elementFromPoint(x, y); host.style.removeProperty('display'); return tooBig(e) ? null : e; };
    const ours = (e) => e.composedPath().includes(host);

    // A short selector that still means the same thing next time. Names that look machine-made are skipped.
    const steady = (s) => s.length < 40 && !/\d{3,}|^[a-z]{1,2}\d|[A-Z].*\d.*[A-Z]|--?[a-z0-9]*\d[a-z0-9]{3,}$|^css-|^sc-/.test(s);
    const count = (s) => { try { return document.querySelectorAll(s).length; } catch { return 0; } };
    const own = (e) => {
      const tag = CSS.escape(e.localName);
      if (e.id && steady(e.id) && count(`#${CSS.escape(e.id)}`) === 1) return `#${CSS.escape(e.id)}`;
      const cls = [...e.classList].filter(steady).slice(0, 3).map((c) => `.${CSS.escape(c)}`).join('');
      if (cls) return tag + cls;
      for (const a of ['data-testid', 'aria-label', 'role', 'name']) { const v = e.getAttribute(a); if (v && v.length < 60) return `${tag}[${a}=${JSON.stringify(v)}]`; }
      return tag;
    };
    const selectorFor = (e) => {
      let s = own(e);
      if (count(s) === 1) return s;
      const nth = (x) => { const same = x.parentElement ? [...x.parentElement.children].filter((c) => c.localName === x.localName) : [x]; return same.length > 1 ? `${own(x)}:nth-of-type(${same.indexOf(x) + 1})` : own(x); };
      s = nth(e);
      for (let p = e.parentElement; p && !tooBig(p) && count(s) !== 1; p = p.parentElement) { const o = own(p); s = `${count(`${o} > ${s}`) ? (o[0] === '#' ? o : nth(p)) : o} > ${s}`; if (o[0] === '#') break; }
      return s;
    };

    const events = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'auxclick', 'touchstart', 'touchend'];
    const finish = (value) => {
      for (const t of events) window.removeEventListener(t, eat, true);
      window.removeEventListener('mousemove', move, true); window.removeEventListener('keydown', key, true);
      window.removeEventListener('scroll', show, true); window.removeEventListener('resize', show, true);
      host.remove(); window.vantaPicking = false; resolve(value);
    };
    const choose = (e) => {
      if (!e) return;
      el = e; set = true; trail.length = 0;
      txt.textContent = 'Hide this?'; less.hidden = more.hidden = go.hidden = false;
      box.classList.add('set'); show();
      const r = el.getBoundingClientRect(); bar.classList.toggle('top', r.bottom > innerHeight - 100 && r.top > 110);
    };
    const eat = (e) => {
      if (ours(e)) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (e.type === 'click' && e.isTrusted) choose(at(e.clientX, e.clientY));
    };
    const move = (e) => { if (set || ours(e)) return; el = at(e.clientX, e.clientY); show(); };
    const hide = () => { if (el && set) finish(selectorFor(el)); };
    const bigger = () => { if (set && !tooBig(el.parentElement)) { trail.push(el); el = el.parentElement; show(); } };
    const smaller = () => { if (trail.length) { el = trail.pop(); show(); } };
    const key = (e) => {
      const act = { Escape: () => finish(''), Enter: hide, ArrowUp: bigger, ArrowDown: smaller }[e.key];
      if (!act || !e.isTrusted || (e.key === 'Enter' && ours(e))) return;
      e.preventDefault(); e.stopImmediatePropagation(); act();
    };
    for (const t of events) window.addEventListener(t, eat, { capture: true, passive: false });
    window.addEventListener('mousemove', move, true); window.addEventListener('keydown', key, true);
    window.addEventListener('scroll', show, true); window.addEventListener('resize', show, true);
    more.addEventListener('click', (e) => { if (e.isTrusted) bigger(); });
    less.addEventListener('click', (e) => { if (e.isTrusted) smaller(); });
    go.addEventListener('click', (e) => { if (e.isTrusted) hide(); });
    no.addEventListener('click', (e) => { if (e.isTrusted) finish(''); });
    if (startX >= 0) choose(at(startX, startY)); else show();
  });
}
module.exports = { pickerCode: (x, y, colors) => `(${pickElement.toString()})(${Number(x)}, ${Number(y)}, ${JSON.stringify(colors)})` };
