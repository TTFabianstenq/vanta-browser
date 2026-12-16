/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
// Shows an article from a web page as clean text. The article's HTML comes from the website, so it is
// rebuilt here from an allow-list of harmless tags and attributes; nothing else from it is kept.
// (The page's Content-Security-Policy also stops any script from running.)
const $ = (s) => document.querySelector(s);
const api = window.vanta && window.vanta.reader;

const TAGS = new Set(['p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'blockquote', 'pre', 'code', 'kbd', 'samp',
  'em', 'strong', 'b', 'i', 'u', 's', 'del', 'ins', 'mark', 'small', 'sub', 'sup', 'q', 'cite', 'abbr', 'time', 'span', 'div', 'section', 'article',
  'figure', 'figcaption', 'picture', 'img', 'a', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'colgroup', 'col', 'details', 'summary']);
const DROP = new Set(['script', 'style', 'noscript', 'template', 'iframe', 'frame', 'object', 'embed', 'form', 'input', 'button', 'select', 'textarea',
  'link', 'meta', 'base', 'svg', 'math', 'canvas', 'video', 'audio', 'source', 'track', 'portal', 'dialog']);
const ATTRS = { a: ['href', 'title'], img: ['src', 'srcset', 'alt', 'title', 'width', 'height'], td: ['colspan', 'rowspan'], th: ['colspan', 'rowspan', 'scope'],
  time: ['datetime'], abbr: ['title'], blockquote: ['cite'], q: ['cite'], col: ['span'], ol: ['start', 'reversed'] };
const okUrl = (u, img) => {
  try {
    const x = new URL(u);
    if (img) return /^https?:$/.test(x.protocol) || (x.protocol === 'data:' && /^data:image\/(png|jpe?g|gif|webp|avif);/i.test(u));
    return /^(https?|mailto):$/.test(x.protocol);
  } catch { return false; }
};
function clean(html) {
  const src = new DOMParser().parseFromString(String(html), 'text/html'); // inert: nothing here runs or loads
  const frag = document.createDocumentFragment();
  const copy = (node, into) => {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) { into.append(n.data); continue; }
      if (n.nodeType !== 1) continue;
      const tag = n.localName;
      if (DROP.has(tag)) continue;
      if (!TAGS.has(tag)) { copy(n, into); continue; } // unknown wrapper: keep its text
      const el = document.createElement(tag);
      for (const a of ATTRS[tag] || []) {
        const v = n.getAttribute(a);
        if (v == null) continue;
        if (a === 'href' && !okUrl(v)) continue;
        if (a === 'src' && !okUrl(v, true)) continue;
        if (a === 'srcset' && !v.split(',').every((p) => okUrl(p.trim().split(/\s+/)[0], true))) continue;
        el.setAttribute(a, v.slice(0, 4000));
      }
      if (tag === 'a') { el.rel = 'noreferrer noopener'; }
      if (tag === 'img') { el.loading = 'lazy'; el.decoding = 'async'; el.referrerPolicy = 'no-referrer'; }
      copy(n, el);
      into.append(el);
    }
  };
  copy(src.body, frag);
  return frag;
}

let prefs = { theme: 'dark', font: 'sans', size: 19 };
function applyPrefs() {
  document.body.className = `theme-${prefs.theme} font-${prefs.font}`;
  document.documentElement.style.setProperty('--size', `${prefs.size}px`);
  $('#size').textContent = prefs.size;
  document.querySelectorAll('[data-font]').forEach((b) => b.classList.toggle('on', b.dataset.font === prefs.font));
  document.querySelectorAll('[data-theme]').forEach((b) => b.classList.toggle('on', b.dataset.theme === prefs.theme));
}
const save = () => { applyPrefs(); if (api) api.setPrefs(prefs); };
$('#smaller').onclick = () => { prefs.size = Math.max(14, prefs.size - 1); save(); };
$('#bigger').onclick = () => { prefs.size = Math.min(28, prefs.size + 1); save(); };
document.querySelectorAll('[data-font]').forEach((b) => { b.onclick = () => { prefs.font = b.dataset.font; save(); }; });
document.querySelectorAll('[data-theme]').forEach((b) => { b.onclick = () => { prefs.theme = b.dataset.theme; save(); }; });
$('#exit').onclick = () => { if (api) api.exit(); };
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && api) api.exit(); });

(async () => {
  const a = api ? await api.article() : null;
  if (!a) { $('#title').textContent = 'This article is no longer available'; $('#meta').textContent = 'Open the page again and turn on reader view.'; return; }
  prefs = { ...prefs, ...a.prefs };
  applyPrefs();
  let host = '';
  try { host = new URL(a.url).hostname.replace(/^www\./, ''); } catch { /* ignore */ }
  document.title = a.title || 'Reader view';
  $('#site').textContent = a.siteName || host;
  $('#title').textContent = a.title || '';
  const words = Math.max(1, Math.round((a.length || 0) / 5.5));
  const mins = Math.max(1, Math.round(words / 230));
  $('#meta').textContent = [a.byline, `${mins} min read`].filter(Boolean).join(' · ');
  if (a.lang && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(a.lang)) document.documentElement.lang = a.lang;
  if (a.dir === 'rtl') $('#page').dir = 'rtl';
  $('#content').append(clean(a.content));
  if (/^https?:\/\//i.test(a.url)) $('#orig').href = a.url; else $('#orig').remove();
})();
