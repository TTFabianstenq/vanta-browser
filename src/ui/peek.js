/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
// The frame around a link you peek at. The page itself is a real tab that main.js lays on top of #hole.
const $ = (s) => document.querySelector(s);
const act = (a) => window.vanta.send('ov:peek', a);
for (const [id, ic, a] of [['p-back', 'back', 'back'], ['p-reload', 'reload', 'reload'], ['p-copy', 'link', 'copyCleanLink'], ['p-split', 'split', 'split'], ['p-keep', 'expand', 'expand'], ['p-close', 'x', 'close']]) {
  $(`#${id}`).insertAdjacentHTML('afterbegin', icon(ic));
  $(`#${id}`).addEventListener('click', () => act(a));
}
$('#back').addEventListener('mousedown', () => act('close'));
let fav = null;
window.vanta.on('ov:peekState', (s) => {
  const root = document.documentElement.style;
  root.setProperty('--accent', s.theme.a); root.setProperty('--accent2', s.theme.b);
  const f = $('#frame');
  Object.assign(f.style, { left: `${s.rect.x}px`, top: `${s.rect.y}px`, width: `${s.rect.width}px`, height: `${s.rect.height}px` });
  $('#bar').style.height = `${s.bar}px`;
  f.hidden = false;
  f.classList.toggle('loading', s.loading);
  $('#txt b').textContent = s.title;
  $('#txt small').textContent = s.url;
  $('#p-back').hidden = !s.canGoBack;
  $('#blocked').hidden = !s.blocked;
  $('#blocked').innerHTML = s.blocked ? `${icon('shield')}<span>${Number(s.blocked)}</span>` : '';
  const want = s.private ? 'mask' : s.favicon || (s.secure ? 'lock' : 'unlock');
  if (want !== fav) {
    fav = want;
    if (s.favicon && !s.private) { const im = new Image(); im.alt = ''; im.onerror = () => { $('#fav').innerHTML = icon('globe'); }; im.src = s.favicon; $('#fav').replaceChildren(im); } else $('#fav').innerHTML = icon(want);
  }
});
act('ready');
