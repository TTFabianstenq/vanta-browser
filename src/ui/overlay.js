/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
const root = document.getElementById('root');
const send = (...a) => window.vanta.send(...a);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let mode = null;
let ctx = null;

const close = () => send('ov:close');
document.addEventListener('keydown', (e) => {
  if (mode === 'menu' && menuKey(e)) return;
  if (e.key === 'Escape') { e.preventDefault(); if (mode === 'perm' && ctx) send('ov:permAnswer', ctx.id, 'dismiss', false); else close(); }
});

window.vanta.on('ov:open', (payload) => {
  mode = payload.mode;
  ctx = payload;
  if (mode === 'palette') renderPalette();
  else if (mode === 'shields') renderShields(payload.data, payload.anchor);
  else if (mode === 'suggest') renderSuggest(payload);
  else if (mode === 'find') renderFind();
  else if (mode === 'prompt') renderPrompt(payload);
  else if (mode === 'pwfill') renderPwFill(payload);
  else if (mode === 'pwsave') renderPwSave(payload);
  else if (mode === 'pwreuse') renderPwReuse(payload);
  else if (mode === 'extensions') renderExtensions(payload.data, payload.anchor);
  else if (mode === 'bookmark') renderBookmark(payload.data, payload.anchor);
  else if (mode === 'profiles') renderProfiles(payload.data, payload.anchor);
  else if (mode === 'menu') renderMenu(payload.data, payload.anchor);
  else if (mode === 'extpopup') renderExtPopup(payload.card);
  else if (mode === 'addapp') renderAddApp(payload.data, payload.anchor);
  else if (mode === 'vpn') renderVpn(payload.data, payload.anchor, true);
  else if (mode === 'perm') renderPerm(payload);
  else if (mode === 'site') renderSite(payload.data, payload.anchor);
  else if (mode === 'feedback') renderFeedback(payload);
  else if (mode === 'downloads') renderDownloads(payload.data, payload.anchor, true);
  else if (mode === 'mixer') renderMixer(payload.data, payload.anchor, true);
  else if (mode === 'boost') renderBoost(payload.data, payload.anchor);
  else if (mode === 'signin') renderSignin(payload);
  else if (mode === 'overview') renderOverview(payload.data);
  else if (mode === 'tabcard') renderTabCard(payload);
});

// ── boost: your own look for this site ──
const BOOST_LOOKS = [
  ['Clean', {}], ['Night', { dark: true }], ['Paper', { tint: '#e8c48a', strength: 55, contrast: 95 }], ['Grape', { dark: true, tint: '#8b5cff', strength: 60 }],
  ['Matrix', { dark: true, tint: '#1eff7a', strength: 100, font: 'mono' }], ['Bubblegum', { tint: '#ff6ec7', strength: 75, font: 'rounded' }], ['Noir', { sat: 0, contrast: 115 }], ['Neon', { dark: true, sat: 190, contrast: 112 }],
];
const BOOST_PLAIN = { on: true, tint: '', strength: 70, dark: false, sat: 100, light: 100, contrast: 100, font: '', size: 100 };
function renderBoost(d, anchor) {
  let b = { ...BOOST_PLAIN, ...d.boost };
  const w = 336;
  const left = Math.max(8, Math.min(anchor.x + anchor.width - w + 6, window.innerWidth - w - 8));
  const top = anchor.y + anchor.height + 8;
  const slide = (k, name, min, max) => `<label class="bo-slide"><span>${name}</span><input class="mx-range" type="range" min="${min}" max="${max}" step="${k === 'size' ? 5 : 1}" data-b="${k}" aria-label="${name}"><b></b></label>`;
  root.innerHTML = `<div class="backdrop"></div>
  <div class="card dlp bo" style="left:${left}px;top:${top}px;width:${w}px;max-height:${Math.max(260, window.innerHeight - top - 12)}px">
    <div class="dl-head"><span class="dl-logo">${icon('wand')}</span><div class="dl-ht"><b>Boost</b><small class="dl-sub">${esc(d.host)}${d.private ? ' · forgotten when Vanta closes' : ''}</small></div><button class="toggle" data-b-on title="Turn this boost on or off" aria-label="Boost on"></button></div>
    <div class="bo-body">
      <div class="bo-looks">${BOOST_LOOKS.map(([name, l], i) => `<button data-look="${i}" title="${name}"><i style="--t:${l.tint || (l.sat === 0 ? '#8b8b8b' : i === 7 ? '#ff2e93' : '#8b9cff')};background:${l.dark ? '#14141b' : l.tint ? `color-mix(in srgb, ${l.tint} 30%, #fff)` : '#fff'};color:${l.dark ? '#fff' : '#22242e'};font-family:${esc((d.fonts.find((f) => f.id === (l.font || '')) || {}).css || 'inherit').replace(/&quot;/g, "'")}">Aa</i><span>${name}</span></button>`).join('')}</div>
      <div class="bo-label">Color</div>
      <div class="bo-wheelrow"><div class="bo-wheel" tabindex="0" role="slider" aria-label="Color"><i></i></div>
        <div class="bo-side">${slide('strength', 'Strength', 10, 100)}<button class="btn bo-none">No color</button><div class="bo-opt" data-dark><span>Flip to dark</span><div class="toggle"></div></div></div></div>
      <div class="bo-label">Font</div>
      <div class="bo-fonts">${d.fonts.map((f) => `<button data-font="${esc(f.id)}" style="font-family:${esc(f.css).replace(/&quot;/g, "'") || 'inherit'}">${esc(f.name)}</button>`).join('')}</div>
      ${slide('size', 'Size', 70, 160)}${slide('light', 'Brightness', 50, 130)}${slide('contrast', 'Contrast', 60, 150)}${slide('sat', 'Color amount', 0, 200)}
      <div class="sh-acts"><button data-act="block">${icon('target')}<span>Hide something</span></button><button data-act="reset">${icon('undo')}<span>Start over</span></button></div>
    </div>
  </div>`;
  const box = root.querySelector('.bo'); const wheel = box.querySelector('.bo-wheel'); const dot = wheel.firstElementChild;
  const hex = (h, s) => { const f = (n) => { const k = (n + h / 60) % 6; return Math.round(255 * (1 - s * Math.max(0, Math.min(k, 4 - k, 1)))).toString(16).padStart(2, '0'); }; return `#${f(5)}${f(3)}${f(1)}`; };
  const polar = (c) => { const [r, g, bl] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255); const max = Math.max(r, g, bl), diff = max - Math.min(r, g, bl); const h = !diff ? 0 : max === r ? ((g - bl) / diff + 6) % 6 : max === g ? (bl - r) / diff + 2 : (r - g) / diff + 4; return [h * 60, max ? diff / max : 0]; };
  const paint = () => {
    box.querySelector('[data-b-on]').classList.toggle('on', b.on); box.classList.toggle('off', !b.on);
    box.querySelectorAll('[data-b]').forEach((r) => { const k = r.dataset.b; r.value = b[k]; r.style.setProperty('--p', `${(b[k] - r.min) / (r.max - r.min) * 100}%`); r.nextElementSibling.textContent = `${b[k]}%`; });
    box.querySelectorAll('[data-font]').forEach((f) => f.classList.toggle('on', f.dataset.font === b.font));
    box.querySelector('[data-dark] .toggle').classList.toggle('on', b.dark); wheel.classList.toggle('none', !b.tint); box.querySelector('.bo-none').disabled = !b.tint;
    box.querySelectorAll('[data-look]').forEach((l) => { const t = { ...BOOST_PLAIN, ...BOOST_LOOKS[l.dataset.look][1] }; l.classList.toggle('on', Object.keys(BOOST_PLAIN).every((k) => k === 'on' || k === 'size' || t[k] === b[k])); });
    if (b.tint) { const [h, s] = polar(b.tint); const a = h * Math.PI / 180; dot.style.left = `${50 + Math.sin(a) * s * 50}%`; dot.style.top = `${50 - Math.cos(a) * s * 50}%`; dot.style.background = b.tint; }
  };
  const set = (p) => { b = { ...b, on: true, ...p }; paint(); send('ov:boost', 'set', b); };
  const pick = (e) => { const r = wheel.getBoundingClientRect(); const x = (e.clientX - r.left) / r.width * 2 - 1, y = (e.clientY - r.top) / r.height * 2 - 1; set({ tint: hex((Math.atan2(x, -y) * 180 / Math.PI + 360) % 360, Math.min(1, Math.hypot(x, y))) }); };
  wheel.addEventListener('pointerdown', (e) => { wheel.setPointerCapture(e.pointerId); wheel.classList.add('drag'); pick(e); });
  wheel.addEventListener('pointermove', (e) => { if (wheel.classList.contains('drag')) pick(e); });
  for (const t of ['pointerup', 'pointercancel']) wheel.addEventListener(t, () => wheel.classList.remove('drag'));
  wheel.addEventListener('keydown', (e) => { const by = { ArrowRight: 8, ArrowUp: 8, ArrowLeft: -8, ArrowDown: -8 }[e.key]; if (!by) return; e.preventDefault(); const [h, s] = b.tint ? polar(b.tint) : [250, 0.7]; set({ tint: hex((h + by + 360) % 360, s) }); });
  box.addEventListener('input', (e) => { const k = e.target.dataset.b; if (k) set({ [k]: Number(e.target.value) }); });
  box.addEventListener('click', (e) => {
    const t = e.target.closest('button, [data-dark]'); if (!t) return;
    if (t.dataset.look) set({ ...BOOST_PLAIN, ...BOOST_LOOKS[t.dataset.look][1], size: b.size });
    else if ('font' in t.dataset) set({ font: t.dataset.font });
    else if ('dark' in t.dataset) set({ dark: !b.dark });
    else if ('bOn' in t.dataset) set({ on: !b.on });
    else if (t.classList.contains('bo-none')) set({ tint: '' });
    else if (t.dataset.act === 'reset') set({ ...BOOST_PLAIN });
    else if (t.dataset.act === 'block') send('ov:boost', 'block');
  });
  root.querySelector('.backdrop').addEventListener('mousedown', close);
  paint();
}

// ── a site that asks for a name and password ──
function renderSignin(d) {
  root.innerHTML = `
    <div class="backdrop dim"></div>
    <form class="card prompt signin">
      <div class="si-head"><span class="dl-logo">${icon('key')}</span><div><b>${esc(d.host)}</b><small>wants you to sign in</small></div></div>
      ${d.again ? '<div class="si-bad">That name or password didn’t work.</div>' : ''}
      ${d.realm ? `<div class="si-realm">The site says: “${esc(d.realm)}”</div>` : ''}
      <input id="si-u" autocomplete="off" spellcheck="false" placeholder="User name" aria-label="User name">
      <input id="si-p" type="password" autocomplete="off" placeholder="Password" aria-label="Password">
      ${d.secure ? '' : `<div class="si-warn">${icon('warn')}<span>This connection isn’t encrypted. Others on your network could read the password.</span></div>`}
      <div class="p-actions"><button type="button" class="btn" id="si-c">Cancel</button><button class="btn primary">Sign in</button></div>
    </form>`;
  root.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); send('ov:signin', document.getElementById('si-u').value, document.getElementById('si-p').value); });
  document.getElementById('si-c').onclick = close;
  setTimeout(() => { const u = document.getElementById('si-u'); if (u) u.focus(); }, 0);
}

// ── downloads panel (the ↓ button) ──
const DL_KINDS = [
  [/\.(exe|msi|msix|appx|bat|cmd|ps1|com|scr)$/i, 'app', 'App'],
  [/\.(zip|rar|7z|tar|gz|bz2|xz|iso)$/i, 'zip', 'Archive'],
  [/\.(png|jpe?g|gif|webp|avif|bmp|svg|ico|heic)$/i, 'img', 'Image'],
  [/\.(mp4|mkv|webm|mov|avi|m4v)$/i, 'vid', 'Video'],
  [/\.(mp3|wav|flac|ogg|m4a|aac|opus)$/i, 'aud', 'Audio'],
  [/\.(pdf)$/i, 'pdf', 'PDF'],
  [/\.(docx?|xlsx?|pptx?|odt|ods|txt|rtf|csv|md)$/i, 'doc', 'Document'],
];
const dlKind = (name) => { for (const [re, k] of DL_KINDS) if (re.test(name)) return k; return 'file'; };
const dlExt = (name) => { const m = /\.([a-z0-9]{1,5})$/i.exec(name || ''); return m ? m[1].toUpperCase() : ''; };
const dlTime = (s) => (s < 60 ? `${Math.max(1, Math.round(s))} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`);
const dlAgo = (t) => {
  if (!t) return '';
  const m = Math.floor((Date.now() - t) / 60000);
  if (m < 1) return 'Just now';
  if (m < 60) return `${m} min ago`;
  const d = new Date(t);
  return Date.now() - t < 86400000 ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString([], { day: 'numeric', month: 'short' });
};
// What a row says under the name, and its tone.
function dlStatus(d) {
  if (d.state === 'progressing') {
    if (d.paused) return [`Paused · ${fmtSize(d.received) || '0 B'}${d.total ? ` of ${fmtSize(d.total)}` : ''}`, ''];
    const left = d.total && d.speed > 0 ? ` · ${dlTime((d.total - d.received) / d.speed)} left` : '';
    const rate = d.speed > 0 ? ` · ${fmtSize(d.speed)}/s` : '';
    return [`${fmtSize(d.received) || '0 B'}${d.total ? ` of ${fmtSize(d.total)}` : ''}${rate}${left}`, ''];
  }
  if (d.scan === 'threat') return ['Threat found: Vanta deleted it', 'bad'];
  if (d.scan === 'removed') return ['Removed by your antivirus', 'bad'];
  if (d.state === 'cancelled') return ['Cancelled', 'dim'];
  if (d.state === 'interrupted') return ['Failed: the download was interrupted', 'bad'];
  if (d.gone) return ['Moved or deleted', 'dim'];
  if (d.scan === 'scanning') return [`${fmtSize(d.received)} · Checking for threats…`, 'scan'];
  return [`${fmtSize(d.received)}${d.scan === 'clean' ? ' · No threats found' : ''} · ${dlAgo(d.doneAt)}`.replace(/ · $/, ''), d.scan === 'clean' ? 'ok' : ''];
}
const dlPct = (d) => (d.total ? Math.min(100, (d.received / d.total) * 100) : 0);
// The row's shape changes only with these; the rest is patched in place so hover and clicks survive updates.
const dlShape = (d) => `${d.id}|${d.state}|${d.paused}|${d.scan}|${d.gone}|${!!d.total}`;
function dlRowHtml(d) {
  const k = dlKind(d.name);
  const live = d.state === 'progressing';
  const ok = d.state === 'completed' && !d.gone && d.scan !== 'threat' && d.scan !== 'removed';
  const bad = d.scan === 'threat' || d.scan === 'removed' || d.state === 'interrupted';
  const [text, tone] = dlStatus(d);
  const btn = (act, ic, title) => `<button class="dl-b" data-act="${act}" title="${title}">${icon(ic)}</button>`;
  const btns = live
    ? (d.paused ? btn('resume', 'play', 'Resume') : btn('pause', 'pause', 'Pause')) + btn('cancel', 'x', 'Cancel')
    : (ok && d.scan !== 'scanning' ? btn('show', 'folder', 'Show in folder') : '') + btn('remove', 'x', 'Remove from list');
  return `<div class="dl-row${ok && d.scan !== 'scanning' ? ' openable' : ''}${bad ? ' bad' : ''}${d.state === 'cancelled' || d.gone ? ' faded' : ''}" data-id="${d.id}" data-shape="${esc(dlShape(d))}"${ok ? ` title="Open ${esc(d.name)}"` : ''}>
    <span class="dl-ic k-${k}">${bad ? icon('warn') : `<span>${esc(dlExt(d.name) || '?')}</span>`}</span>
    <span class="dl-t"><b>${esc(d.name)}</b><small class="dl-s ${tone}">${tone === 'ok' ? icon('check') : ''}<span>${esc(text)}</span></small>
      ${live ? `<span class="dl-bar${d.total ? '' : ' busy'}${d.paused ? ' paused' : ''}"><i style="width:${dlPct(d)}%"></i></span>` : ''}</span>
    <span class="dl-bs">${btns}</span>
  </div>`;
}
function renderDownloads(d, anchor, fresh) {
  if (!d) return;
  const list = root.querySelector('.dlp .dl-list');
  const shapes = d.items.map(dlShape).join(',');
  if (!fresh && list && list.dataset.shapes === shapes) { // only numbers changed: patch them
    for (const it of d.items) {
      const row = list.querySelector(`.dl-row[data-id="${it.id}"]`);
      if (!row) continue;
      const s = row.querySelector('.dl-s span'); if (s) s.textContent = dlStatus(it)[0];
      const bar = row.querySelector('.dl-bar i'); if (bar) bar.style.width = `${dlPct(it)}%`;
    }
    const sub = root.querySelector('.dl-sub'); if (sub) sub.textContent = dlSummary(d.items);
    return;
  }
  const w = 380;
  const left = Math.max(8, Math.min(anchor.x + anchor.width - w + 6, window.innerWidth - w - 8));
  const top = anchor.y + anchor.height + 8;
  const old = root.querySelector('.dlp .dl-list');
  const scroll = old ? old.scrollTop : 0;
  root.innerHTML = `<div class="backdrop"></div>
  <div class="card dlp${fresh ? '' : ' still'}" style="left:${left}px;top:${top}px;width:${w}px">
    <div class="dl-head"><span class="dl-logo">${icon('download')}</span><div class="dl-ht"><b>Downloads</b><small class="dl-sub">${esc(dlSummary(d.items))}</small></div></div>
    ${d.items.length ? `<div class="dl-list" data-shapes="${esc(shapes)}">${d.items.map(dlRowHtml).join('')}</div>`
      : `<div class="dl-empty">${icon('download')}<span>No downloads yet</span></div>`}
    <div class="extp-foot">
      <button data-act="folder">${icon('folder')}<span>Open Downloads folder</span></button>
      <button data-act="clear"${d.canClear ? '' : ' disabled'}>${icon('broom')}<span>Clear list</span></button>
    </div>
  </div>`;
  const nl = root.querySelector('.dl-list'); if (nl) nl.scrollTop = scroll;
  root.querySelector('.backdrop').addEventListener('mousedown', close);
  root.querySelector('.dlp').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    const row = e.target.closest('.dl-row');
    const id = row ? Number(row.dataset.id) : undefined;
    if (b) { if (!b.disabled) send('ov:dlAction', b.dataset.act, id); return; }
    if (row && row.classList.contains('openable')) send('ov:dlAction', 'open', id);
  });
}
function dlSummary(items) {
  const live = items.filter((x) => x.state === 'progressing');
  if (!live.length) return items.length ? `${items.length} file${items.length === 1 ? '' : 's'}` : 'Nothing here yet';
  const tot = live.reduce((a, x) => a + x.total, 0), rec = live.reduce((a, x) => a + x.received, 0);
  return `${live.every((x) => x.paused) ? 'Paused' : 'Downloading'} ${live.length} file${live.length === 1 ? '' : 's'}${tot && live.every((x) => x.total) ? ` · ${Math.round((rec / tot) * 100)}%` : ''}`;
}

// ── sound manager (the speaker button) ──
let mxHold = null; // the slider you're holding: updates leave it alone
const mxSlider = (key, v, label, off) => `<input class="mx-range" type="range" min="0" max="100" step="1" value="${Math.round(v * 100)}" data-key="${key}" style="--p:${Math.round(v * 100)}%" aria-label="${esc(label)}"${off ? ' disabled' : ''}>`;
const mxShape = (d) => JSON.stringify([d.tabs.map((t) => [t.id, t.favicon, t.private, t.canPlay, t.fixed]), d.own.on]);
function mxRow(t) {
  const fav = t.private ? icon('mask') : t.favicon ? `<img src="${esc(t.favicon)}" alt="">` : icon('globe');
  return `<div class="mx-row" data-id="${t.id}">
    <button class="mx-fav" data-act="go" title="Go to this tab">${fav}<span class="mx-eq"><i></i><i></i><i></i></span></button>
    <div class="mx-mid">
      <button class="mx-name" data-act="go" title="Go to this tab"><b></b><small></small></button>
      <div class="mx-vol">${mxSlider(t.id, t.volume, 'Volume of this tab', t.fixed)}<span class="mx-pct"></span></div>
    </div>
    <div class="mx-bs">
      ${t.canPlay ? '<button class="mx-b" data-act="play"></button>' : ''}
      <button class="mx-b" data-act="solo" title="Only this one (again: everyone back)">${icon('focus')}</button>
      <button class="mx-b" data-act="mute"></button>
    </div>
  </div>`;
}
function mxPatch(d) {
  const set = (el, k, v) => { if (el && el[k] !== v) el[k] = v; };
  const ic = (b, name, title) => { if (b && b.dataset.i !== name) { b.dataset.i = name; b.innerHTML = icon(name); } if (b) set(b, 'title', title); };
  const slide = (key, v) => {
    const r = root.querySelector(`.mx-range[data-key="${key}"]`);
    if (!r || mxHold === r) return;
    const n = String(Math.round(v * 100));
    if (r.value !== n) r.value = n;
    r.style.setProperty('--p', `${n}%`);
    const p = r.parentElement.querySelector('.mx-pct'); if (p && !p.dataset.fixed) set(p, 'textContent', `${n}%`);
  };
  const card = root.querySelector('.mixer');
  card.classList.toggle('silent', d.muteAll);
  const live = d.tabs.filter((t) => t.audible).length;
  set(card.querySelector('.dl-sub'), 'textContent', d.muteAll ? 'Everything is muted' : live ? `${live} tab${live === 1 ? '' : 's'} playing` : 'Nothing is playing');
  ic(card.querySelector('[data-act="muteAll"]'), d.muteAll ? 'muted' : 'sound', d.muteAll ? 'Unmute everything' : 'Mute everything');
  card.querySelector('[data-act="muteAll"]').classList.toggle('on', d.muteAll);
  slide('master', d.master);
  for (const t of d.tabs) {
    const row = root.querySelector(`.mx-row[data-id="${t.id}"]`);
    if (!row) continue;
    row.classList.toggle('playing', t.audible);
    row.classList.toggle('muted', t.muted);
    row.classList.toggle('here', t.active);
    set(row.querySelector('.mx-name b'), 'textContent', t.title);
    set(row.querySelector('.mx-name small'), 'textContent', t.sub);
    if (t.fixed) { const p = row.querySelector('.mx-pct'); p.dataset.fixed = '1'; set(p, 'textContent', 'Mute only'); p.title = 'This site makes its sound in a way that can only be muted'; }
    slide(t.id, t.volume);
    ic(row.querySelector('[data-act="play"]'), t.playing ? 'pause' : 'play', t.playing ? 'Pause' : 'Play');
    ic(row.querySelector('[data-act="mute"]'), t.muted ? 'muted' : 'sound', t.muted ? 'Unmute' : 'Mute');
    row.querySelector('[data-act="mute"]').classList.toggle('on', t.muted);
  }
  root.querySelectorAll('.mx-seg button').forEach((b) => b.classList.toggle('on', b.dataset.v === d.own.volume));
}
function renderMixer(d, anchor, fresh) {
  if (!d) return;
  const shape = mxShape(d);
  const old = root.querySelector('.mixer');
  if (!fresh && old && (old.dataset.shape === shape || mxHold)) { mxPatch(d); return; }
  mxHold = null;
  const scroll = old ? old.querySelector('.mx-list') && old.querySelector('.mx-list').scrollTop : 0;
  const w = 392;
  const left = Math.max(8, Math.min(anchor.x + anchor.width - w + 6, window.innerWidth - w - 8));
  root.innerHTML = `<div class="backdrop"></div>
  <div class="card dlp mixer${fresh ? '' : ' still'}" style="left:${left}px;top:${anchor.y + anchor.height + 8}px;width:${w}px">
    <div class="dl-head"><span class="dl-logo">${icon('sound')}</span><div class="dl-ht"><b>Sound manager</b><small class="dl-sub"></small></div></div>
    <div class="mx-master"><button class="mx-b big" data-act="muteAll"></button><span>All tabs</span>${mxSlider('master', d.master, 'Volume of all tabs')}<span class="mx-pct"></span></div>
    ${d.tabs.length ? `<div class="mx-list">${d.tabs.map(mxRow).join('')}</div>`
      : `<div class="dl-empty">${icon('sound')}<span>Tabs that play sound show up here</span></div>`}
    <div class="mx-own"><div><b>Vanta’s own sounds</b><small>Tabs, downloads, VPN</small></div>
      ${d.own.on ? '<div class="mx-seg"><button data-v="quiet">Quiet</button><button data-v="normal">Normal</button><button data-v="loud">Loud</button></div>' : ''}
      <button class="toggle${d.own.on ? ' on' : ''}" data-act="own" role="switch" aria-checked="${d.own.on}" aria-label="Vanta’s own sounds"></button></div>
    <div class="extp-foot"><button data-act="reset">${icon('undo')}<span>Everything back to normal</span></button></div>
  </div>`;
  const card = root.querySelector('.mixer');
  card.dataset.shape = shape;
  card.querySelectorAll('.mx-fav img').forEach((im) => { im.onerror = () => { im.outerHTML = icon('globe'); }; });
  const list = card.querySelector('.mx-list'); if (list) list.scrollTop = scroll || 0;
  root.querySelector('.backdrop').addEventListener('mousedown', close);
  const tell = (r) => {
    const v = Number(r.value) / 100;
    r.style.setProperty('--p', `${r.value}%`);
    const p = r.parentElement.querySelector('.mx-pct'); if (p) p.textContent = `${r.value}%`;
    if (r.dataset.key === 'master') send('ov:mixer', 'master', null, v); else send('ov:mixer', 'volume', Number(r.dataset.key), v);
  };
  card.addEventListener('pointerdown', (e) => { if (e.target.matches('.mx-range')) mxHold = e.target; });
  card.addEventListener('input', (e) => { if (e.target.matches('.mx-range')) tell(e.target); });
  card.addEventListener('wheel', (e) => { // over a slider the wheel changes the volume
    const r = e.target.closest('.mx-range'); if (!r || r.disabled) return;
    e.preventDefault(); r.value = String(Number(r.value) + (e.deltaY < 0 ? 5 : -5)); tell(r);
  }, { passive: false });
  card.addEventListener('click', (e) => {
    const seg = e.target.closest('.mx-seg button');
    if (seg) { send('ov:mixer', 'ownVolume', null, seg.dataset.v); return; }
    const b = e.target.closest('[data-act]'); if (!b) return;
    const row = b.closest('.mx-row');
    send('ov:mixer', b.dataset.act, row ? Number(row.dataset.id) : null);
  });
  mxPatch(d);
}
const mxLet = () => { mxHold = null; };
window.addEventListener('pointerup', mxLet, true);
window.addEventListener('pointercancel', mxLet, true);

// ── extension popup card (the popup page itself is a view placed exactly on top) ──
function renderExtPopup(card) {
  root.innerHTML = '<div class="backdrop"></div><div class="xpop"></div>';
  root.querySelector('.backdrop').addEventListener('mousedown', close);
  placeExtCard(card);
}
function placeExtCard(card) {
  const el = root.querySelector('.xpop');
  if (!el || !card) return;
  Object.assign(el.style, { left: `${card.x}px`, top: `${card.y}px`, width: `${card.width}px`, height: `${card.height}px` });
}

// ── ⋮ main menu ─────────────────────────────────────────
// A stack of panels: the main one under ⋮, then flyouts that open to its left.
let menuPanels = [];
let menuSide = 'left'; // 'right' for menus opened from the apps sidebar
let flyTimer = 0;
function menuRowHtml(it, i, isMain) {
  if (it.type === 'sep') return '<div class="vm-sep"></div>';
  if (it.type === 'zoom') {
    return `<div class="vm-zoom" data-i="${i}"><span class="vm-ic">${icon('search')}</span><span class="vm-l">Zoom</span>
      <span class="vm-zc"><button data-z="out" title="Zoom out (Ctrl+-)">${icon('minus')}</button><button data-z="reset" class="vm-zv" title="Reset to 100%">${it.level}%</button><button data-z="in" title="Zoom in (Ctrl++)">${icon('plus')}</button></span></div>`;
  }
  if (it.type === 'strip') {
    return `<div class="vm-strip">${it.items.map((b) => `<button class="vm-sb" data-pick="${esc(b.id)}" title="${esc(b.label)}${b.accel ? ` (${esc(b.accel)})` : ''}">${icon(b.icon)}</button>`).join('')}</div>`;
  }
  if (it.type === 'header') {
    return `<button class="vm-head" data-head><span class="vm-av${it.pic ? ' pic' : ''}" style="background:${esc(it.color)}">${it.pic ? `<img src="${esc(it.pic)}" alt="">` : esc((it.name || '?').charAt(0).toUpperCase())}</span>
      <span class="vm-hn"><b>${esc(it.name)}</b><small>${it.count > 1 ? 'Switch profile' : 'Add a profile'}</small></span><span class="vm-hgo">${icon('chevron')}</span></button>`;
  }
  const right = it.type === 'sub' ? `${it.hint ? `<span class="vm-hint">${esc(it.hint)}</span>` : ''}<span class="vm-chev">${icon('chevron')}</span>`
    : it.type === 'check' ? `${it.accel && isMain ? `<span class="vm-k">${esc(it.accel)}</span>` : ''}<span class="vm-sw${it.checked ? ' on' : ''}"><i></i></span>`
      : it.accel ? `<span class="vm-k">${esc(it.accel)}</span>` : '';
  const lead = it.swatch ? `<span class="vm-ic"><i class="vm-dot${it.checked ? ' on' : ''}" style="background:${esc(it.swatch)}"></i></span>`
    : it.type === 'radio' ? `<span class="vm-ic vm-radio">${it.checked ? icon('check') : ''}</span>`
    : `<span class="vm-ic">${it.icon ? icon(it.icon) : ''}</span>`;
  return `<button class="vm-row${it.danger ? ' danger' : ''}${it.type === 'radio' && it.checked ? ' sel' : ''}" data-i="${i}"${it.enabled ? '' : ' disabled'}>${lead}<span class="vm-l">${esc(it.label)}</span>${right}</button>`;
}
function openMenuPanel(items, depth, x, y, alignRight) {
  // Close anything at this depth or deeper first.
  while (menuPanels.length > depth) menuPanels.pop().el.remove();
  const el = document.createElement('div');
  el.className = `card vm${depth ? ' fly' : ''}${menuSide === 'right' ? ' rs' : ''}`;
  el.setAttribute('role', 'menu');
  el.innerHTML = items.map((it, i) => menuRowHtml(it, i, depth === 0)).join('');
  root.appendChild(el);
  const w = el.offsetWidth;
  // The main menu always opens right under ⋮ and scrolls if the window is short; flyouts slide up to fit.
  const topLimit = depth || menuSide === 'right' ? 8 : Math.max(8, y);
  el.style.maxHeight = `${window.innerHeight - topLimit - 8}px`;
  const h = el.offsetHeight;
  let left = Math.min(alignRight ? x - w : x, window.innerWidth - w - 8);
  if (left < 8) left = depth ? Math.min(window.innerWidth - w - 8, x + (menuPanels[depth - 1] ? menuPanels[depth - 1].el.offsetWidth : 0)) : 8;
  el.style.left = `${Math.max(8, left)}px`;
  el.style.top = `${depth || menuSide === 'right' ? Math.max(8, Math.min(y, window.innerHeight - h - 8)) : topLimit}px`;
  const panel = { el, items, active: -1, owner: null };
  menuPanels.push(panel);
  el.addEventListener('mousemove', (e) => {
    const row = e.target.closest('.vm-row');
    if (!row) return;
    const i = Number(row.dataset.i);
    if (panel.active === i) return;
    setMenuActive(depth, i);
    clearTimeout(flyTimer);
    flyTimer = setTimeout(() => { if (items[i].type === 'sub') openSub(depth, i); else while (menuPanels.length > depth + 1) menuPanels.pop().el.remove(); }, items[i].type === 'sub' ? 90 : 160);
  });
  el.addEventListener('click', (e) => {
    const z = e.target.closest('[data-z]');
    if (z) { send('ov:menuZoom', z.dataset.z); return; }
    if (e.target.closest('[data-head]')) { send('ov:menuProfiles'); return; }
    const sb = e.target.closest('[data-pick]');
    if (sb) { send('ov:menuPick', sb.dataset.pick); return; }
    const row = e.target.closest('.vm-row');
    if (!row || row.disabled) return;
    activateMenu(depth, Number(row.dataset.i));
  });
  return panel;
}
function setMenuActive(depth, i) {
  const p = menuPanels[depth];
  if (!p) return;
  p.active = i;
  p.el.querySelectorAll('.vm-row').forEach((r) => r.classList.toggle('active', Number(r.dataset.i) === i));
  const row = p.el.querySelector(`.vm-row[data-i="${i}"]`);
  if (row) row.scrollIntoView({ block: 'nearest' });
}
function openSub(depth, i) {
  const p = menuPanels[depth];
  const it = p && p.items[i];
  if (!it || it.type !== 'sub') return null;
  if (menuPanels[depth + 1] && menuPanels[depth + 1].owner === i) return menuPanels[depth + 1];
  const row = p.el.querySelector(`.vm-row[data-i="${i}"]`);
  const pr = p.el.getBoundingClientRect();
  const rr = row.getBoundingClientRect();
  const subItems = it.sub.length ? it.sub : [{ type: 'item', label: 'Empty', enabled: false }];
  const sub = menuSide === 'right' ? openMenuPanel(subItems, depth + 1, pr.right + 4, rr.top - 6, false) : openMenuPanel(subItems, depth + 1, pr.left - 4, rr.top - 6, true);
  sub.owner = i;
  p.el.querySelectorAll('.vm-row').forEach((r) => r.classList.toggle('open', Number(r.dataset.i) === i));
  return sub;
}
function activateMenu(depth, i) {
  const it = menuPanels[depth].items[i];
  if (!it || !it.enabled) return;
  if (it.type === 'sub') { const s = openSub(depth, i); if (s) setMenuActive(depth + 1, firstEnabled(s.items, -1, 1)); return; }
  send('ov:menuPick', it.id);
}
function firstEnabled(items, from, dir) {
  for (let k = 1; k <= items.length; k++) {
    const j = (from + dir * k + items.length * 2) % items.length;
    const it = items[j];
    if (it && (it.type === 'item' || it.type === 'check' || it.type === 'radio' || it.type === 'sub') && it.enabled) return j;
  }
  return -1;
}
function menuKey(e) {
  const depth = menuPanels.length - 1;
  const p = menuPanels[depth];
  if (!p) return false;
  const go = (fn) => { e.preventDefault(); fn(); return true; };
  switch (e.key) {
    case 'ArrowDown': return go(() => setMenuActive(depth, firstEnabled(p.items, p.active, 1)));
    case 'ArrowUp': return go(() => setMenuActive(depth, firstEnabled(p.items, p.active < 0 ? 0 : p.active, -1)));
    case 'ArrowLeft': case 'ArrowRight': {
      const open = (e.key === 'ArrowLeft') === (menuSide === 'left');
      return go(() => {
        if (open) { if (p.active >= 0 && p.items[p.active].type === 'sub') activateMenu(depth, p.active); } else if (depth > 0) menuPanels.pop().el.remove();
      });
    }
    case 'Enter': case ' ': return go(() => { if (p.active >= 0) activateMenu(depth, p.active); });
    case 'Escape': if (depth > 0) return go(() => menuPanels.pop().el.remove()); return false;
    default: return false;
  }
}
function renderMenu(d, anchor) {
  menuPanels = [];
  root.innerHTML = '<div class="backdrop"></div>';
  root.querySelector('.backdrop').addEventListener('mousedown', close);
  menuSide = d.placement === 'rail' ? 'right' : 'left';
  if (menuSide === 'right') openMenuPanel(d.items, 0, anchor.x + anchor.width + 14, anchor.y - 4, false);
  else openMenuPanel(d.items, 0, anchor.x + anchor.width + 2, anchor.y + anchor.height + 6, true);
}

// ── "Add an app" panel (opened from the apps sidebar) ──
function renderAddApp(d, anchor) {
  const w = 420;
  root.innerHTML = `<div class="backdrop"></div><div class="card addapp" style="width:${w}px">
    <div class="aa-head">Add an app</div>
    <div class="aa-sub">Apps live in the sidebar, keep running for notifications and unread counts, and can use their own sign-in.</div>
    <div class="aa-grid">${d.presets.map((p, i) => `<button class="aa-item" data-i="${i}" title="${esc(p.url)}"><span class="aa-ic" style="background:${esc(p.color)}">${esc(p.name.charAt(0))}</span><span class="aa-n">${esc(p.name)}</span>${p.added ? `<span class="aa-added" title="Already in your sidebar">${icon('check')}</span>` : ''}</button>`).join('')}</div>
    <div class="aa-or">Or any website</div>
    <div class="aa-custom"><input id="aa-name" placeholder="Name" maxlength="30" spellcheck="false"><input id="aa-url" placeholder="Address, like mail.google.com" spellcheck="false"><button id="aa-add" class="aa-btn">Add</button></div>
    <label class="aa-sep"><input type="checkbox" id="aa-separate"><span><b>Use a separate account</b><small>Sign in with a different account than your normal tabs, e.g. a second Gmail.</small></span></label>
    <div class="aa-err" hidden></div>
  </div>`;
  const card = root.querySelector('.addapp');
  root.querySelector('.backdrop').addEventListener('mousedown', close);
  const h = card.offsetHeight;
  card.style.left = `${Math.max(8, Math.min(anchor.x + anchor.width + 18, window.innerWidth - w - 8))}px`;
  card.style.top = `${Math.max(8, Math.min(anchor.y - 60, window.innerHeight - h - 8))}px`;
  const separate = () => card.querySelector('#aa-separate').checked;
  card.querySelectorAll('.aa-item').forEach((b) => b.addEventListener('click', () => send('ov:addApp', { preset: Number(b.dataset.i), separate: separate() })));
  const add = () => send('ov:addApp', { name: card.querySelector('#aa-name').value, url: card.querySelector('#aa-url').value, separate: separate() });
  card.querySelector('#aa-add').addEventListener('click', add);
  card.querySelector('#aa-url').addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
  card.querySelector('#aa-name').focus();
}
window.vanta.on('ov:addAppError', (msg) => {
  const el = root.querySelector('.aa-err');
  if (el) { el.textContent = msg; el.hidden = false; }
});
window.vanta.on('ov:menuZoomLevel', (level) => {
  const v = root.querySelector('.vm-zv');
  if (v) v.textContent = `${level}%`;
});

// ── profile switcher ────────────────────────────────────
function renderProfiles(d, anchor) {
  const w = 280;
  const left = Math.max(8, Math.min(anchor.x + anchor.width - w, window.innerWidth - w - 8));
  const top = anchor.y + anchor.height + 8;
  const av = (p) => `<span class="pf-av${p.pic ? ' pic' : ''}" style="background:${esc(p.color)}">${p.pic ? `<img src="${esc(p.pic)}" alt="">` : esc((p.name || '?').charAt(0).toUpperCase())}</span>`;
  const me = d.list.find((p) => p.current) || d.list[0];
  const others = d.list.filter((p) => !p.current);
  root.innerHTML = `
    <div class="backdrop"></div>
    <div class="card pfp" style="left:${left}px;top:${top}px;width:${w}px">
      <div class="pf-me">${av(me)}<div><b>${esc(me.name)}</b><small>This window</small></div></div>
      ${others.length ? `<div class="pf-list">${others.map((p) => `<button class="pf-row" data-id="${esc(p.id)}">${av(p)}<span>${esc(p.name)}</span></button>`).join('')}</div>` : ''}
      <div class="extp-foot">
        <button data-add>${icon('plus')}<span>Add profile</span></button>
        <button data-manage>${icon('sliders')}<span>Manage</span></button>
      </div>
    </div>`;
  root.querySelector('.backdrop').addEventListener('mousedown', close);
  root.querySelectorAll('.pf-row').forEach((b) => b.addEventListener('click', () => send('ov:profileOpen', b.dataset.id)));
  root.querySelector('[data-add]').addEventListener('click', () => send('ov:profileManage'));
  root.querySelector('[data-manage]').addEventListener('click', () => send('ov:profileManage'));
}

// ── "Bookmark added" bubble under the ☆ ──────────────────────
function renderBookmark(d, anchor) {
  const w = 330;
  const left = Math.max(8, Math.min(anchor.x + anchor.width - w + 10, window.innerWidth - w - 8));
  const top = anchor.y + anchor.height + 10;
  root.innerHTML = `
    <div class="backdrop"></div>
    <div class="card bmb" style="left:${left}px;top:${top}px;width:${w}px" role="dialog" aria-label="${d.added ? 'Bookmark added' : 'Edit bookmark'}">
      <div class="bmb-head">${icon('star')}<span>${d.added ? 'Bookmark added' : 'Edit bookmark'}</span></div>
      <label class="bmb-field"><span>Name</span><input id="bmb-name" spellcheck="false"></label>
      <label class="bmb-field"><span>Folder</span><select id="bmb-folder"></select></label>
      <div class="bmb-btns"><button class="bmb-remove">Remove</button><button class="bmb-done">Done</button></div>
    </div>`;
  const name = root.querySelector('#bmb-name');
  const folder = root.querySelector('#bmb-folder');
  name.value = d.title || '';
  for (const f of d.folders) folder.add(new Option(f.name.replace(/ /g, ' '), f.id, false, f.id === d.folder));
  const save = () => send('ov:bmSave', d.id, name.value, folder.value);
  root.querySelector('.bmb-done').addEventListener('click', save);
  root.querySelector('.bmb-remove').addEventListener('click', () => send('ov:bmRemove', d.id));
  // Clicking away keeps the bookmark and any edits, like Chrome.
  root.querySelector('.backdrop').addEventListener('mousedown', save);
  root.querySelector('.bmb').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); save(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  });
  name.focus();
  name.select();
}

// ── password manager: account picker under a login field ─────────
function renderPwFill({ items, host }) {
  root.innerHTML = `<div class="card pwfill">
    ${items.map((it, i) => (it.generate
    ? `<button class="row pw-row" data-i="${i}"><span class="ic gen">${icon('sparkle')}</span><span class="t"><b>Use a strong password</b><small>Vanta creates and saves it for you</small></span></button>`
    : `<button class="row pw-row" data-i="${i}"><span class="ic">${icon('key')}</span><span class="t"><b>${esc(it.username || '(no username)')}</b><small>${esc(it.site || host)} · ••••••••</small></span></button>`)).join('')}
    <button class="pw-manage">${icon('key')}Manage passwords</button>
  </div>`;
  root.querySelectorAll('.pw-row').forEach((b) => b.addEventListener('mousedown', (e) => { e.preventDefault(); send('ov:pwPick', Number(b.dataset.i)); }));
  root.querySelector('.pw-manage').addEventListener('mousedown', (e) => { e.preventDefault(); send('ov:pwManage'); });
}
// ── password manager: "save password?" card ─────────
function renderPwSave({ host, username, length, update, generated }) {
  root.innerHTML = `<div class="card pwsave">
    <div class="pws-head"><span class="pws-ic">${icon('key')}</span><div><b>${update ? 'Update' : 'Save'} password?</b><small>${esc(host)}</small></div><button class="pws-x" title="Not now">${icon('x')}</button></div>
    <label class="pws-field"><span>Username</span><input id="pws-user" spellcheck="false" placeholder="(none)"></label>
    <div class="pws-field"><span>Password</span><div class="pws-dots">${'•'.repeat(Math.min(length || 8, 24))}${generated ? '<em>strong, made by Vanta</em>' : ''}</div></div>
    <div class="pws-actions">
      ${update ? '' : '<button class="btn" id="pws-never">Never for this site</button>'}
      <button class="btn primary" id="pws-save">${update ? 'Update' : 'Save'}</button>
    </div>
  </div>`;
  const user = document.getElementById('pws-user');
  user.value = username || '';
  document.getElementById('pws-save').onclick = () => send('ov:pwSave', 'save', user.value);
  const never = document.getElementById('pws-never');
  if (never) never.onclick = () => send('ov:pwSave', 'never');
  root.querySelector('.pws-x').onclick = () => send('ov:pwSave', 'dismiss');
  user.addEventListener('keydown', (e) => { if (e.key === 'Enter') send('ov:pwSave', 'save', user.value); });
}

// ── "you typed a saved password on another site" ─────────
function renderPwReuse({ host, sites, more, lookalike }) {
  const list = `${sites.map((s) => `<b>${esc(s)}</b>`).join(', ')}${more ? ` and ${more} more` : ''}`;
  const first = sites[0] || '';
  root.innerHTML = `<div class="card pwsave pwreuse">
    <div class="pws-head"><span class="pws-ic warn">${icon('warn')}</span><div><b>Is this the real site?</b><small>${esc(host)}</small></div><button class="pws-x" title="Close">${icon('x')}</button></div>
    <p class="pwr-text">You just typed the password you saved for ${list} on <b>${esc(host)}</b>.${lookalike ? ' This address looks like an imitation of a well-known site.' : ''}</p>
    <p class="pwr-text dim">If this isn’t ${esc(first)}, it may be a fake sign-in page: change your ${esc(first)} password now. If you use the same password here on purpose, it’s fine.</p>
    <div class="pws-actions">
      <button class="btn" id="pwr-fine">This site is fine</button>
      <button class="btn primary" id="pwr-change">Change password on ${esc(first)}</button>
    </div>
  </div>`;
  document.getElementById('pwr-fine').onclick = () => send('ov:pwReuse', 'fine');
  document.getElementById('pwr-change').onclick = () => send('ov:pwReuse', 'change');
  root.querySelector('.pws-x').onclick = () => send('ov:pwReuse', 'dismiss');
}

// ── send feedback ──
const FB_HINT = { bug: 'What happened, and what did you expect? Steps to make it happen again help a lot.', idea: 'What would you like Vanta to do?', other: 'Tell us anything.' };
function renderFeedback({ info }) {
  let kind = 'bug';
  root.innerHTML = `<div class="backdrop dim"></div>
  <div class="card fb">
    <div class="fb-head"><span class="fb-ic">${icon('chat')}</span><div><b>Send feedback</b><small>Vanta is in early beta. Tell us what’s broken or what you’d like.</small></div><button class="fb-x" title="Close (Esc)">${icon('x')}</button></div>
    <div class="fb-kinds">${[['bug', 'Something’s broken'], ['idea', 'Idea'], ['other', 'Other']].map(([k, l]) => `<button data-k="${k}" class="${k === kind ? 'on' : ''}">${l}</button>`).join('')}</div>
    <textarea id="fb-msg" maxlength="5000" placeholder="${FB_HINT.bug}"></textarea>
    <input id="fb-email" type="email" maxlength="200" spellcheck="false" placeholder="Your email (optional, only if you’d like a reply)">
    <label class="fb-info"><input type="checkbox" id="fb-info" checked><span class="ask-box">${icon('check')}</span>Include which Vanta build and Windows version you have</label>
    <p class="fb-priv">Only what you see here is sent. Nothing about your browsing, tabs or history. It’s kept for 90 days, then deleted. To have feedback you sent deleted sooner, send another message asking, with the same email.</p>
    <div class="fb-foot"><span class="fb-status" id="fb-status"></span><button class="btn" id="fb-cancel">Cancel</button><button class="btn primary" id="fb-send">Send</button></div>
  </div>`;
  const msg = document.getElementById('fb-msg');
  const st = document.getElementById('fb-status');
  const sendBtn = document.getElementById('fb-send');
  setTimeout(() => msg.focus(), 30);
  root.querySelector('.backdrop').addEventListener('mousedown', () => { if (!msg.value.trim()) close(); });
  root.querySelector('.fb-x').onclick = close;
  document.getElementById('fb-cancel').onclick = close;
  root.querySelectorAll('.fb-kinds button').forEach((b) => { b.onclick = () => {
    kind = b.dataset.k; msg.placeholder = FB_HINT[kind];
    root.querySelectorAll('.fb-kinds button').forEach((x) => x.classList.toggle('on', x === b)); msg.focus();
  }; });
  const submit = () => {
    if (sendBtn.disabled) return;
    sendBtn.disabled = true; st.className = 'fb-status'; st.textContent = 'Sending…';
    send('ov:feedbackSend', { kind, message: msg.value, email: document.getElementById('fb-email').value, includeInfo: document.getElementById('fb-info').checked });
  };
  sendBtn.onclick = submit;
  msg.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.ctrlKey) { e.preventDefault(); submit(); } });
}
window.vanta.on('ov:feedbackResult', (r) => {
  if (mode !== 'feedback') return;
  const st = document.getElementById('fb-status'); const btn = document.getElementById('fb-send');
  if (!st || !btn) return;
  if (r && r.ok) {
    root.querySelector('.fb').innerHTML = `<div class="fb-done"><span class="fb-ic big">${icon('check')}</span><b>Thanks! Your feedback was sent.</b><small>It really helps while Vanta is in early beta.</small></div>`;
    setTimeout(() => { if (mode === 'feedback') close(); }, 1800);
  } else { st.className = 'fb-status err'; st.textContent = (r && r.error) || 'Couldn’t send it.'; btn.disabled = false; }
});

// ── site controls (the lock icon) ──
function renderSite(d, anchor) {
  if (!d) return;
  const w = 360;
  const left = Math.max(8, Math.min((anchor ? anchor.x : 8) - 10, window.innerWidth - w - 8));
  const top = anchor ? anchor.y + anchor.height + 8 : 60;
  const seg = (p) => `<div class="st-seg" data-perm="${esc(p.id)}">${(p.noAsk ? ['allow', 'block'] : ['ask', 'allow', 'block']).map((v) => `<button data-v="${v}" class="${p.value === v ? 'on ' + v : ''}">${v === 'ask' ? 'Ask' : v === 'allow' ? 'Allow' : 'Block'}</button>`).join('')}</div>`;
  const f = d.forget;
  root.innerHTML = `<div class="backdrop"></div>
  <div class="card stp" style="left:${left}px;top:${top}px;width:${w}px">
    <div class="st-head">
      <span class="st-lock${d.secure ? '' : ' bad'}">${icon(d.secure ? 'lock' : 'unlock')}</span>
      <div class="st-t"><b>${esc(d.host)}</b><small class="${d.secure ? 'ok' : 'bad'}">${d.secure ? 'Connection is secure' : 'Not secure: others on your network can see this page'}</small></div>
    </div>
    ${d.danger ? `<div class="st-danger">${icon('warn')}<span>This site is known for ${d.danger === 'phishing' ? 'scams that steal passwords or payment details' : 'spreading malware'}. You chose to open it anyway.</span></div>` : ''}
    <div class="st-label">Permissions${d.private ? ' <small>private tabs: until you close them</small>' : ''}</div>
    <div class="st-perms">${d.perms.map((p) => `<div class="st-row"><span class="st-ic">${icon(p.icon)}</span><span class="st-name">${esc(p.label)}</span>${seg(p)}</div>`).join('')}</div>
    ${f.available ? `<div class="st-label">Cookies and site data</div>
    <div class="st-row st-forget"><span class="st-ic">${icon('cookie')}</span><span class="st-name">Forget this site when I close it<small>Signs you out and deletes its cookies shortly after its last tab closes</small></span><div class="toggle${f.on ? ' on' : ''}" id="st-forget" role="switch" aria-checked="${f.on}"></div></div>
    <button class="st-clear" id="st-clear">${icon('broom')}<span>Clear cookies and site data now</span></button>`
    : `<div class="st-note">${d.private ? 'Private tabs forget everything when you close them.' : 'This app keeps its own cookies, separate from your tabs.'}</div>`}
    ${d.changed ? `<div class="st-reload"><span>Reload the page to apply your changes.</span><button class="btn primary" id="st-reload">Reload</button></div>` : ''}
    <button class="st-more" id="st-more">${icon('sliders')}<span>All site permissions</span></button>
  </div>`;
  root.querySelector('.backdrop').addEventListener('mousedown', close);
  root.querySelectorAll('.st-seg button').forEach((b) => b.addEventListener('click', () => send('ov:sitePerm', b.parentElement.dataset.perm, b.dataset.v)));
  const fg = document.getElementById('st-forget'); if (fg) fg.onclick = () => send('ov:siteForget', !f.on);
  const cl = document.getElementById('st-clear'); if (cl) cl.onclick = () => send('ov:siteClear');
  const rl = document.getElementById('st-reload'); if (rl) rl.onclick = () => send('ov:siteReload');
  document.getElementById('st-more').onclick = () => send('ov:siteSettings');
}

// ── "Allow / Block": a site wants a permission or to download a file ──
const fmtSize = (b) => (!b ? '' : b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(0)} KB` : b < 1073741824 ? `${(b / 1048576).toFixed(1)} MB` : `${(b / 1073741824).toFixed(2)} GB`);
function renderPerm(p) {
  const dl = p.kind === 'download';
  const remember = !p.canRemember ? ''
    : `<label class="ask-rem"><input type="checkbox" id="ask-rem" checked><span class="ask-box">${icon('check')}</span>${dl ? 'Always for this site' : 'Remember for this site'}${p.privateTab ? '<small>until you close private tabs</small>' : ''}</label>`;
  const body = dl
    ? `<div class="ask-file${p.danger ? ' danger' : ''}"><span class="ask-fic">${icon(p.danger ? 'warn' : 'file')}</span><span class="ask-fname" title="${esc(p.file)}">${esc(p.file)}</span><small>${esc(fmtSize(p.size))}</small></div>
       ${p.danger ? '<p class="ask-warn">This kind of file can run programs on your PC. Only allow it if you trust this site and expected this file.</p>' : ''}`
    : `<div class="ask-what"><span>${esc(p.text)}</span></div>`;
  root.innerHTML = `<div class="card ask${p.danger ? ' danger' : ''}">
    <div class="ask-head"><span class="ask-ic">${icon(p.icon)}</span>
      <div class="ask-t"><b>${esc(p.host)}</b><small>${dl ? 'wants to download a file' : 'wants to'}</small></div>
      ${p.more ? `<span class="ask-more" title="More questions from sites are waiting">+${p.more}</span>` : ''}
      <button class="ask-x" title="Not now (Esc)">${icon('x')}</button></div>
    ${body}
    <div class="ask-foot">${remember}<span class="ask-btns"><button class="btn" id="ask-block">Block</button><button class="btn primary" id="ask-allow" disabled>${dl ? 'Download' : 'Allow'}</button></span></div>
  </div>`;
  const rem = () => { const c = document.getElementById('ask-rem'); return !!(c && c.checked); };
  const allow = document.getElementById('ask-allow');
  // Briefly locked, so a click meant for the page can't land on "Allow" by accident.
  setTimeout(() => { allow.disabled = false; }, 650);
  allow.onclick = () => send('ov:permAnswer', p.id, 'allow', rem());
  document.getElementById('ask-block').onclick = () => send('ov:permAnswer', p.id, 'block', rem());
  root.querySelector('.ask-x').onclick = () => send('ov:permAnswer', p.id, 'dismiss', false);
}

// ── text prompt (rename bookmark, new folder…) ──────────────────
function renderPrompt({ title, value, placeholder }) {
  root.innerHTML = `
    <div class="backdrop dim"></div>
    <div class="card prompt">
      <div class="p-title">${esc(title)}</div>
      <input id="pv" spellcheck="false" placeholder="${esc(placeholder || '')}">
      <div class="p-actions"><button id="pc" class="btn">Cancel</button><button id="po" class="btn primary">Save</button></div>
    </div>`;
  const input = document.getElementById('pv');
  input.value = value || '';
  const ok = () => send('ov:promptResult', input.value);
  root.querySelector('.backdrop').addEventListener('mousedown', close);
  document.getElementById('pc').onclick = close;
  document.getElementById('po').onclick = ok;
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
  setTimeout(() => { input.focus(); input.select(); }, 0);
}
window.vanta.on('ov:theme', (t) => {
  document.documentElement.style.setProperty('--accent', t.a);
  document.documentElement.style.setProperty('--accent2', t.b);
});
window.vanta.on('ov:closed',() => { mode = null; root.innerHTML = ''; });
window.vanta.on('ov:update', (d) => { if (mode === 'site' && d) renderSite(d, ctx && ctx.anchor); });
window.vanta.on('ov:update', (data) => {
  if (mode === 'shields') renderShields(data, ctx.anchor);
  else if (mode === 'extensions') renderExtensions(data, ctx.anchor);
  else if (mode === 'profiles') renderProfiles(data, ctx.anchor);
  else if (mode === 'vpn') renderVpn(data, ctx.anchor, false);
  else if (mode === 'downloads') renderDownloads(data, ctx.anchor, false);
  else if (mode === 'mixer') renderMixer(data, ctx.anchor, false);
  else if (mode === 'extpopup') placeExtCard(data.card);
});
window.vanta.on('ov:suggest', (s) => { if (mode === 'suggest') renderSuggest(s); });

// ── command palette ───────────────────────────────────────
function score(hay, q) {
  if (!q) return 1;
  hay = hay.toLowerCase();
  const i = hay.indexOf(q);
  if (i === 0) return 120;
  if (i > 0) return 100 - Math.min(i, 60) / 2;
  const words = q.split(/\s+/).filter(Boolean);
  if (words.length > 1 && words.every((w) => hay.includes(w))) return 60;
  // initials / subsequence ("vt" → vertical tabs)
  let j = 0;
  for (const ch of hay) if (ch === q[j]) j++;
  return j === q.length ? 20 : 0;
}
function highlight(text, q) {
  const t = esc(text);
  if (!q || q.length < 2) return t;
  const i = String(text).toLowerCase().indexOf(q);
  if (i < 0) return t;
  return esc(text.slice(0, i)) + '<mark>' + esc(text.slice(i, i + q.length)) + '</mark>' + esc(text.slice(i + q.length));
}

function paletteResults(raw) {
  const q0 = raw.trim().toLowerCase();
  const cmdOnly = q0.startsWith('>');
  const q = cmdOnly ? q0.slice(1).trim() : q0;
  const groups = [];
  const top = (arr, n) => arr.filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, n);

  if (!cmdOnly && q) {
    groups.push({ name: '', items: [{ icon: 'arrow', t: raw.trim(), sub: 'Search or go to · Alt+Enter opens in a new tab', action: { type: 'text', text: raw.trim() }, s: 1 }] });
  }
  if (!cmdOnly) {
    const tabs = top(ctx.tabs.map((t) => ({ icon: t.private ? 'mask' : 'tab', t: t.title, sub: t.url || 'New tab', action: { type: 'tab', id: t.id }, s: score(`${t.title} ${t.url}`, q) + (t.id === ctx.activeId ? -5 : 0) })), q ? 5 : 6);
    if (tabs.length) groups.push({ name: 'Open tabs', items: tabs });
  }
  const cmds = top(ctx.commands.map((c) => ({ icon: c.icon, t: c.label, hint: c.hint, action: { type: 'cmd', id: c.id }, s: Math.max(score(c.label, q), score(c.keywords || '', q) * 0.8) })), cmdOnly ? 50 : q ? 6 : 8);
  if (cmds.length) groups.push({ name: 'Commands', items: cmds });
  if (!cmdOnly && q) {
    const bms = top(ctx.bookmarks.map((b) => ({ icon: 'star', t: b.title || b.url, sub: b.url, action: { type: 'url', url: b.url }, s: score(`${b.title} ${b.url}`, q) })), 4);
    if (bms.length) groups.push({ name: 'Bookmarks', items: bms });
    const hist = top(ctx.history.map((h, i) => ({ icon: 'clock', t: h.title || h.url, sub: h.url, action: { type: 'url', url: h.url }, s: score(`${h.title} ${h.url}`, q) - i / 100 })), 6);
    if (hist.length) groups.push({ name: 'History', items: hist });
  }
  return groups;
}

function renderPalette() {
  root.innerHTML = `
    <div class="backdrop dim"></div>
    <div class="card palette">
      <div class="head">${icon('command')}<input id="pq" placeholder="Search tabs, history, bookmarks, or type > for commands"><span class="kbd">Esc</span></div>
      <div class="list" id="pl"></div>
      <div class="foot"><span>↑↓ navigate</span><span>Enter open</span><span>Alt+Enter new tab</span><span>&gt; commands only</span></div>
    </div>`;
  root.querySelector('.backdrop').addEventListener('mousedown', close);
  const input = document.getElementById('pq');
  const list = document.getElementById('pl');
  let flat = [];
  let sel = 0;
  const draw = () => {
    const groups = paletteResults(input.value);
    flat = groups.flatMap((g) => g.items);
    sel = Math.min(sel, Math.max(0, flat.length - 1));
    const q = input.value.trim().toLowerCase().replace(/^>\s*/, '');
    let idx = 0;
    list.innerHTML = flat.length ? groups.map((g) => `${g.name ? `<div class="section">${esc(g.name)}</div>` : ''}${g.items.map((it) => {
      const i = idx++;
      return `<div class="row${i === sel ? ' sel' : ''}" data-i="${i}"><span class="ic">${icon(it.icon)}</span><span class="txt"><div class="t">${highlight(it.t, q)}</div>${it.sub ? `<div class="s">${highlight(it.sub, q)}</div>` : ''}</span>${it.hint ? `<span class="kbd">${esc(it.hint)}</span>` : ''}</div>`;
    }).join('')}`).join('') : '<div class="empty">Nothing found</div>';
    const s = list.querySelector('.row.sel');
    if (s) s.scrollIntoView({ block: 'nearest' });
  };
  const go = (i, newTab) => {
    const it = flat[i];
    if (!it) return;
    if (newTab && (it.action.type === 'text' || it.action.type === 'url')) send('ov:action', { type: 'newTabUrl', text: it.action.text || it.action.url });
    else send('ov:action', it.action);
  };
  input.addEventListener('input', () => { sel = 0; draw(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = (sel + 1) % Math.max(1, flat.length); draw(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = (sel - 1 + flat.length) % Math.max(1, flat.length); draw(); }
    else if (e.key === 'Enter') { e.preventDefault(); go(sel, e.altKey); }
  });
  list.addEventListener('mousemove', (e) => {
    const r = e.target.closest('.row');
    if (r && +r.dataset.i !== sel) { sel = +r.dataset.i; list.querySelectorAll('.row').forEach((x) => x.classList.toggle('sel', +x.dataset.i === sel)); }
  });
  list.addEventListener('mousedown', (e) => { const r = e.target.closest('.row'); if (r) { e.preventDefault(); go(+r.dataset.i, e.button === 1); } });
  input.value = ctx.initial || '';
  draw();
  setTimeout(() => input.focus(), 0);
}

// ── omnibox suggestions ───────────────────────────────────
const KIND_ICON = { search: 'search', url: 'globe', tab: 'arrow', bookmark: 'star', history: 'clock' };
function renderSuggest({ items, selected }) {
  root.innerHTML = `<div class="card suggest">${items.map((it, i) => `
    <div class="row${i === selected ? ' sel' : ''}" data-i="${i}">
      <span class="ic">${icon(KIND_ICON[it.kind])}</span>
      <span class="txt"><div class="t">${esc(it.title)}</div><div class="s">${it.kind === 'tab' ? 'Switch to tab · ' : ''}${esc(it.sub)}</div></span>
    </div>`).join('')}</div>`;
  root.querySelectorAll('.row').forEach((r) => r.addEventListener('mousedown', (e) => { e.preventDefault(); send('ov:pickSuggestion', +r.dataset.i); }));
}

// ── shields panel ───────────────────────────────────────
const fmt = (n) => Number(n || 0).toLocaleString();
function timeSaved(blocked) {
  const secs = Math.round(blocked * 0.05); // ~50ms per blocked request (estimate)
  if (secs < 60) return `${secs}s`;
  if (secs < 3600) return `${Math.round(secs / 60)}m`;
  return `${(secs / 3600).toFixed(1)}h`;
}
function renderShields(d, anchor) {
  const left = Math.max(8, Math.min(anchor.x - 8, window.innerWidth - 358));
  const top = anchor.y + anchor.height + 8;
  const opt = (key, ic, label) => `<div class="opt" data-k="${key}">${icon(ic)}<span>${label}</span><div class="toggle${d.settings[key] ? ' on' : ''}"></div></div>`;
  const up = d.shieldsUp && d.settings.adblock;
  root.innerHTML = `
    <div class="backdrop"></div>
    <div class="card shields" style="left:${left}px;top:${top}px">
      <div class="sh-head">
        <div class="sh-logo${up ? '' : ' off'}">${icon(up ? 'shield' : 'shieldOff')}</div>
        <div style="flex:1;min-width:0">
          <div class="sh-host">${esc(d.web ? d.host : 'Vanta page')}</div>
          <div class="sh-state">${d.web ? `Shields are <b class="${d.shieldsUp ? '' : 'off'}">${d.shieldsUp ? 'UP' : 'DOWN'}</b> for this site` : 'Shields don’t apply here'}</div>
        </div>
        ${d.web ? `<div class="toggle${d.shieldsUp ? ' on' : ''}" id="site-toggle" title="Toggle shields for this site (reloads)"></div>` : ''}
      </div>
      ${d.web ? `<div class="sh-body">
        <div class="big"><span class="n">${fmt(d.blocked)}</span><span class="l">ads &amp; trackers blocked on this page</span></div>
        ${d.popups || d.hidden ? `<div class="sh-chips">${d.popups ? `<span class="sh-chip">${icon('expand')}${d.popups} pop-up${d.popups === 1 ? '' : 's'} stopped</span>` : ''}${d.hidden ? `<button class="sh-chip" id="sh-unhide" title="Show them again on this site">${icon('x')}${d.hidden} hidden by you · undo</button>` : ''}</div>` : ''}
        ${!d.blockerReady ? '<div class="domains"><div><span>Downloading filter lists…</span></div></div>' : ''}
        ${d.domains.length ? `<div class="domains">${d.domains.map(([h, n]) => `<div><span>${esc(h)}</span><span>${n}</span></div>`).join('')}</div>` : ''}
        <div class="sh-acts"><button id="sh-pick" ${up ? '' : 'disabled'} title="Point at anything on the page to hide it for good">${icon('target')}<span>Block an element</span></button><button id="sh-broken" title="${d.shieldsUp ? 'Turns shields off here and reloads the page' : 'Turns shields back on and reloads the page'}">${icon(d.shieldsUp ? 'shieldOff' : 'shield')}<span>${d.shieldsUp ? 'Site looks broken?' : 'Turn shields back on'}</span></button></div>
      </div>` : ''}
      <div class="sh-section">
        <div class="sh-label">Protections (all sites)</div>
        ${opt('adblock', 'shield', 'Block ads &amp; trackers')}
        ${opt('blockPopups', 'expand', 'Block pop-up ads')}
        ${opt('annoyances', 'cookie', 'Hide cookie banners and nags')}
        ${opt('httpsOnly', 'lock', 'HTTPS-Only mode')}
        ${opt('block3pCookies', 'cookie', 'Block third-party cookies')}
        ${opt('stripParams', 'link', 'Strip tracking parameters')}
        ${opt('gpc', 'shield', 'Send Global Privacy Control')}
        ${opt('fingerprint', 'mask', 'Randomize fingerprints')}
      </div>
      <div class="sh-foot">
        <div><b>${fmt(d.stats.blocked)}</b>blocked</div>
        <div><b>${fmt(d.stats.upgraded)}</b>upgraded to HTTPS</div>
        <div><b>~${timeSaved(d.stats.blocked)}</b>time saved</div>
      </div>
    </div>`;
  root.querySelector('.backdrop').addEventListener('mousedown', close);
  const st = document.getElementById('site-toggle');
  if (st) st.addEventListener('click', () => send('ov:siteShields'));
  const on = (id, fn) => { const b = document.getElementById(id); if (b) b.addEventListener('click', fn); };
  on('sh-pick', () => send('ov:blockElement'));
  on('sh-broken', () => send('ov:siteShields'));
  on('sh-unhide', () => send('ov:unhideParts'));
  root.querySelectorAll('.opt').forEach((o) => o.addEventListener('click', () => send('ov:setSetting', o.dataset.k, !d.settings[o.dataset.k])));
}

// ── extensions (puzzle) menu ───────────────────────────
function renderExtensions(d, anchor) {
  const w = 340;
  const left = Math.max(8, Math.min(anchor.x + anchor.width - w, window.innerWidth - w - 8));
  const top = anchor.y + anchor.height + 8;
  const items = d.items || [];
  const row = (x) => {
    const canOpen = x.enabled && (x.action || x.options);
    const pic = x.icon ? `<img src="${esc(x.icon)}" alt="">` : `<span class="extp-letter">${esc((x.name || '?').charAt(0).toUpperCase())}</span>`;
    return `<div class="extp-row${x.enabled ? '' : ' off'}" data-id="${esc(x.id)}">
      <button class="extp-open" ${canOpen ? '' : 'disabled'} title="${x.enabled ? (x.action ? 'Open' : x.options ? 'Open options' : '') : 'Turned off'}">${pic}
        <span class="extp-name">${esc(x.name)}${x.enabled ? '' : '<small>Off</small>'}</span></button>
      <button class="extp-pin${x.pinned ? ' on' : ''}" ${x.enabled && x.action ? '' : 'disabled'} title="${x.pinned ? 'Unpin from toolbar' : 'Pin to toolbar'}">${icon('pin')}</button>
      <div class="toggle${x.enabled ? ' on' : ''}" role="switch" aria-checked="${x.enabled}" title="${x.enabled ? 'Turn off' : 'Turn on'}"></div>
    </div>`;
  };
  root.innerHTML = `
    <div class="backdrop"></div>
    <div class="card extp" style="left:${left}px;top:${top}px;width:${w}px">
      <div class="extp-head">${icon('puzzle')}<span>Extensions</span><small>${items.length ? `${items.filter((x) => x.enabled).length} of ${items.length} on` : ''}</small></div>
      ${items.length ? `<div class="extp-list">${items.map(row).join('')}</div>`
        : '<div class="extp-empty">No extensions yet.<br>Add some from the Chrome Web Store.</div>'}
      <div class="extp-foot">
        <button data-store>${icon('plus')}<span>Get extensions</span></button>
        <button data-manage>${icon('sliders')}<span>Manage extensions</span></button>
      </div>
    </div>`;
  root.querySelector('.backdrop').addEventListener('mousedown', close);
  root.querySelector('[data-store]').addEventListener('click', () => send('ov:extStore'));
  root.querySelector('[data-manage]').addEventListener('click', () => send('ov:extManage'));
  root.querySelectorAll('.extp-row').forEach((el) => {
    const x = items.find((i) => i.id === el.dataset.id);
    el.querySelector('.toggle').addEventListener('click', () => send('ov:extToggle', x.id));
    el.querySelector('.extp-pin').addEventListener('click', () => send('ov:extPin', x.id));
    el.querySelector('.extp-open').addEventListener('click', async () => {
      if (!x.action) { send('ov:extOptions', x.id); return; }
      // Close the menu first: the extension's popup closes itself if it loses focus.
      let tabId = -1;
      try { const st = await window.vanta.ext.state(); if (st.activeTabId != null) tabId = st.activeTabId; } catch { /* ignore */ }
      close();
      setTimeout(() => { window.vanta.ext.activate({ eventType: 'click', extensionId: x.id, tabId, anchorRect: anchor }).catch(() => {}); }, 60);
    });
  });
}

// ── find in page ───────────────────────────────────────
let findText = '';
function renderFind() {
  root.innerHTML = `
    <div class="card find">
      <input id="fq" placeholder="Find in page">
      <span class="count" id="fc"></span>
      <button id="fp" title="Previous (Shift+Enter)">${icon('back', 'rot90')}</button>
      <button id="fn" title="Next (Enter)">${icon('back', 'rotm90')}</button>
      <button id="fx" title="Close (Esc)">${icon('x')}</button>
    </div>`;
  const input = document.getElementById('fq');
  input.value = findText;
  const find = (forward, newSearch) => { findText = input.value; send('ov:find', { text: input.value, forward, newSearch }); };
  input.addEventListener('input', () => find(true, true));
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); find(!e.shiftKey, false); } });
  document.getElementById('fp').onclick = () => find(false, false);
  document.getElementById('fn').onclick = () => find(true, false);
  document.getElementById('fx').onclick = close;
  setTimeout(() => { input.focus(); input.select(); if (input.value) find(true, true); }, 0);
}
window.vanta.on('ov:findResult', ({ active, total }) => {
  const c = document.getElementById('fc');
  if (!c) return;
  const has = document.getElementById('fq').value;
  c.textContent = has ? `${active}/${total}` : '';
  c.classList.toggle('none', !!has && total === 0);
});

// ── VPN panel: on/off, country and city with latency, and the IP sites see ──
const vp = { q: '', open: new Set(), sort: 'az', showIp: false, data: null };
const vpMs = (ms) => (ms === undefined ? '<span class="vp-ms wait">…</span>'
  : ms === null ? '<span class="vp-ms none" title="Can’t reach this server">—</span>'
  : `<span class="vp-ms ${ms < 80 ? 'good' : ms < 180 ? 'ok' : 'slow'}">${ms} ms</span>`);
const vpBest = (list) => { const v = list.map((s) => s.latency).filter((m) => typeof m === 'number'); return v.length ? Math.min(...v) : (list.every((s) => s.latency === null) ? null : undefined); };
const vpCode = (cc) => `<span class="vp-cc">${esc((cc || '').toUpperCase() || '··')}</span>`;
function renderVpn(d, anchor, fresh) {
  vp.data = d;
  if (fresh) {
    vp.q = ''; vp.showIp = false; vp.open = new Set();
    const cur = d.servers.find((s) => s.id === d.current);
    if (cur && cur.country) vp.open.add(cur.country);
    const w = 340;
    const left = Math.max(8, Math.min(anchor.x + anchor.width - w, window.innerWidth - w - 8));
    const top = anchor.y + anchor.height + 8;
    root.innerHTML = `<div class="backdrop"></div>
      <div class="card vpp" style="left:${left}px;top:${top}px;width:${w}px;max-height:${Math.max(260, window.innerHeight - top - 12)}px">
        <div class="vp-head"></div>
        <div class="vp-ip"></div>
        <div class="vp-pc"></div>
        <div class="vp-tools"><label class="vp-search">${icon('search')}<input placeholder="Search country or city" spellcheck="false"></label>
          <button class="vp-sort" title="Sort">A–Z</button></div>
        <div class="vp-list"></div>
        <div class="extp-foot"><button data-ping>${icon('reload')}<span>Check speed</span></button><button data-settings>${icon('sliders')}<span>VPN settings</span></button></div>
      </div>`;
    root.querySelector('.backdrop').addEventListener('mousedown', close);
    const input = root.querySelector('.vp-search input');
    input.addEventListener('input', () => { vp.q = input.value.trim().toLowerCase(); vpList(); });
    root.querySelector('.vp-sort').addEventListener('click', (e) => { vp.sort = vp.sort === 'az' ? 'fast' : 'az'; e.currentTarget.textContent = vp.sort === 'az' ? 'A–Z' : 'Fastest'; vpList(); });
    root.querySelector('[data-ping]').addEventListener('click', () => send('ov:vpnPing'));
    root.querySelector('[data-settings]').addEventListener('click', () => send('ov:vpnSettings'));
    root.querySelector('.vpp').addEventListener('click', (e) => {
      const t = e.target.closest('[data-use],[data-country],[data-toggle],[data-eye],[data-add-own],[data-add-local],[data-app-id]');
      if (!t) return;
      if (t.dataset.appId) { if (!t.disabled) { t.disabled = true; send('ov:vpnApp', t.dataset.appId, t.dataset.appAct); } }
      else if (t.dataset.addLocal) { t.disabled = true; t.textContent = 'Adding…'; send('ov:vpnAddLocal', Number(t.dataset.addLocal)); }
      else if (t.dataset.use) send('ov:vpnUse', t.dataset.use);
      else if (t.dataset.country) { const c = t.dataset.country; if (vp.open.has(c)) vp.open.delete(c); else vp.open.add(c); vpList(); }
      else if ('toggle' in t.dataset) send('ov:vpnToggle');
      else if ('eye' in t.dataset) { vp.showIp = !vp.showIp; vpIp(); }
      else if ('addOwn' in t.dataset) send('ov:vpnSettings');
    });
    if (d.servers.length) input.focus();
  }
  vpHead(); vpIp(); vpPc(); vpList();
}
// VPN apps already on (they cover Vanta too) and proxy apps on this PC that can be added in one click.
function vpPc() {
  const el = root.querySelector('.vp-pc');
  const pc = vp.data.pc || { vpns: [], proxies: [] };
  let html = pc.vpns.map((v) => `<div class="vp-pcvpn">${icon('check')}<span><b>${esc(v.app)} is on</b>Your whole PC goes through it, Vanta included, so there’s nothing to set up here.${vp.data.on ? ' Vanta’s own VPN adds a second hop on top, which is slower.' : ''}</span></div>`).join('');
  // VPN apps installed on this PC: a real switch where the app allows it, otherwise a button that opens it.
  const apps = pc.apps || [];
  if (apps.length) {
    html += `<div class="vp-group" style="padding:4px 2px 0">VPN apps</div>${apps.map((a) => {
      const state = a.busy ? (a.busy === 'on' ? 'Connecting…' : 'Disconnecting…') : a.on ? 'On · covers your whole PC' : 'Off';
      const ctl = a.canToggle
        ? `<button class="vp-switch${(a.busy ? a.busy === 'on' : a.on) ? ' on' : ''}${a.busy ? ' busy' : ''}" role="switch" aria-checked="${a.on}" title="Turn ${esc(a.name)} ${a.on ? 'off' : 'on'}" data-app-id="${esc(a.id)}" data-app-act="${a.on ? 'off' : 'on'}" ${a.busy ? 'disabled' : ''}></button>`
        : `<button class="vp-btn" data-app-id="${esc(a.id)}" data-app-act="open" title="Turn it ${a.on ? 'off' : 'on'} in ${esc(a.name)}">${a.on ? 'Open app' : 'Turn on'}</button>`;
      return `<div class="vp-pcproxy vp-pcapp${a.on ? ' on' : ''}"><span class="vp-name">${esc(a.name)}<small>${state}</small></span>${ctl}</div>`;
    }).join('')}`;
  }
  if (pc.proxies.length) {
    html += `<div class="vp-group" style="padding:4px 2px 0">Found on this PC</div>${pc.proxies.map((p) => `<div class="vp-pcproxy"><span class="vp-name">${esc(p.app)}<small>${esc(p.type.toUpperCase())} · ${esc(p.host)}:${esc(p.port)}</small></span><button class="vp-btn primary" data-add-local="${esc(p.port)}">Use</button></div>`).join('')}`;
  }
  if (!html && pc.scanned && !vp.data.servers.length) html = '<div class="vp-pcnone">No VPN app found on this PC. A VPN app like Mullvad, NordVPN or Proton VPN covers your whole PC, Vanta included, and shows up here so you can turn it on.</div>';
  el.hidden = !html;
  el.innerHTML = html;
}
function vpHead() {
  const d = vp.data;
  const cur = d.servers.find((s) => s.id === d.current);
  const place = cur ? [cur.city, cur.country].filter(Boolean).join(', ') || cur.name : '';
  const unreachable = d.on && d.state !== 'error' && cur && cur.latency === null;
  const pcVpn = !d.on && d.pc && d.pc.vpns.length ? d.pc.vpns[0].app : '';
  const tone = d.on ? (d.state === 'error' || unreachable ? 'err' : 'on') : pcVpn ? 'on' : '';
  const status = pcVpn ? `Protected by ${pcVpn}`
    : !d.servers.length ? 'No servers yet'
    : !d.on ? 'Off. Sites see your own address.'
    : d.state === 'error' ? `Not working: ${d.error}`
    : cur && cur.latency === null ? `Can’t reach ${place}.`
    : cur && cur.latency === undefined ? `Checking ${place}…`
    : `Connected · ${place}${cur && typeof cur.latency === 'number' ? ` · ${cur.latency} ms` : ''}`;
  root.querySelector('.vp-head').innerHTML = `
    <span class="vp-logo ${tone}">${icon('vpn')}</span>
    <span class="vp-title"><b>VPN</b><small class="${tone}">${esc(status)}</small></span>
    ${d.servers.length ? `<button class="vp-switch${d.on ? ' on' : ''}" role="switch" aria-checked="${d.on}" title="Turn the VPN ${d.on ? 'off' : 'on'}" data-toggle></button>` : ''}`;
}
function vpIp() {
  const el = root.querySelector('.vp-ip');
  const ip = vp.data.ip || {};
  const pcVpn = !!(vp.data.pc && vp.data.pc.vpns.length);
  if (!vp.data.servers.length && !pcVpn) { el.hidden = true; return; }
  el.hidden = false;
  const label = vp.data.on || pcVpn ? 'Your IP (as sites see it)' : 'Your real IP';
  const value = ip.loading ? '<span class="vp-dim">Checking…</span>'
    : ip.error ? `<span class="vp-dim">${esc(ip.error)}</span>`
    : vp.showIp ? `<span class="vp-addr">${esc(ip.ip)}</span>${ip.place ? `<small>${esc(ip.place)}</small>` : ''}`
    : `<span class="vp-addr hidden">${'•'.repeat(Math.min(15, (ip.ip || '').length || 12))}</span>${ip.place ? '<small>•••••••</small>' : ''}`;
  el.innerHTML = `<span class="vp-ipl"><small>${label}</small><span class="vp-ipv">${value}</span></span>
    <button class="vp-eye" data-eye title="${vp.showIp ? 'Hide' : 'Show'} IP address">${icon(vp.showIp ? 'eyeOff' : 'eye')}</button>`;
}
function vpList() {
  const d = vp.data;
  const list = root.querySelector('.vp-list');
  const keep = list.scrollTop;
  if (!d.servers.length) {
    const covered = d.pc && d.pc.vpns.length;
    list.innerHTML = `<div class="vp-empty"><b>${covered ? 'Want a separate VPN just for Vanta?' : 'Set up your VPN'}</b><p>Add a proxy server from your VPN provider (HTTPS, SOCKS5 or HTTP).</p>
      <div class="vp-btns"><button class="vp-btn primary" data-add-own>Add a server</button></div></div>`;
    return;
  }
  const q = vp.q;
  const match = (s) => !q || `${s.city} ${s.country} ${s.name}`.toLowerCase().includes(q);
  const row = (s, cls = '') => `<button class="vp-row ${cls}${d.on && s.id === d.current ? ' cur' : ''}" data-use="${esc(s.id)}">
      <span class="vp-name">${esc(s.label || s.city || s.name)}</span>${vpMs(s.latency)}${d.on && s.id === d.current ? `<span class="vp-tick">${icon('check')}</span>` : '<span class="vp-tick"></span>'}</button>`;
  const placed = d.servers.filter((s) => s.country);
  const own = d.servers.filter((s) => !s.country && match(s));
  const groups = new Map();
  for (const s of placed) if (match(s)) { const k = s.country || 'Other'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(s); }
  let countries = [...groups.entries()].map(([country, cities]) => ({ country, cc: cities[0].cc, cities: cities.sort((a, b) => a.city.localeCompare(b.city)), best: vpBest(cities) }));
  const rank = (m) => (typeof m === 'number' ? m : m === undefined ? 1e6 : 1e7);
  countries.sort(vp.sort === 'fast' ? (a, b) => rank(a.best) - rank(b.best) || a.country.localeCompare(b.country) : (a, b) => a.country.localeCompare(b.country));
  let html = '';
  for (const c of countries) {
    const open = q || vp.open.has(c.country);
    if (c.cities.length === 1) {
      const s = c.cities[0];
      html += `<button class="vp-row vp-country${d.on && s.id === d.current ? ' cur' : ''}" data-use="${esc(s.id)}">${vpCode(c.cc)}<span class="vp-name">${esc(c.country)}<small>${esc(s.city)}</small></span>${vpMs(s.latency)}${d.on && s.id === d.current ? `<span class="vp-tick">${icon('check')}</span>` : '<span class="vp-tick"></span>'}</button>`;
    } else {
      const has = d.on && c.cities.some((s) => s.id === d.current);
      html += `<button class="vp-row vp-country${has ? ' has' : ''}" data-country="${esc(c.country)}">${vpCode(c.cc)}<span class="vp-name">${esc(c.country)}<small>${c.cities.length} cities</small></span>${vpMs(c.best)}<span class="vp-chev${open ? ' open' : ''}">${icon('chevron')}</span></button>`;
      if (open) html += `<div class="vp-cities">${c.cities.map((s) => row(s, 'city')).join('')}</div>`;
    }
  }
  if (own.length) html += `<div class="vp-group">Your servers</div>${own.map((s) => row({ ...s, label: s.name })).join('')}`;
  if (!html || (!countries.length && !own.length && q)) html += `<div class="vp-dim vp-none">Nothing matches “${esc(vp.q)}”.</div>`;
  list.innerHTML = html;
  list.scrollTop = keep;
}