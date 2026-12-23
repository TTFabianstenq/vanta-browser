/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
const api = window.vanta && window.vanta.settings;
const main = document.getElementById('main');
const nav = document.getElementById('nav');
const qEl = document.getElementById('q');
let S = null;
let pcScanAsked = false; // Settings › VPN asks for one scan of this PC when it's first shown

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const P = {
  general: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  appearance: '<circle cx="13.5" cy="6.5" r="1.2"/><circle cx="17.5" cy="10.5" r="1.2"/><circle cx="8.5" cy="7.5" r="1.2"/><circle cx="6.5" cy="12.5" r="1.2"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.9 0 1.6-.7 1.6-1.6 0-.4-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1 0-.9.7-1.6 1.6-1.6H16c3.1 0 5.6-2.5 5.6-5.6C21.6 6 17.3 2 12 2z"/>',
  privacy: '<path d="M12 3l8 3v6c0 5-3.4 8.2-8 9-4.6-.8-8-4-8-9V6z"/>',
  vpn: '<path d="M12 3l7.5 2.8v5.7c0 4.6-3.2 7.8-7.5 9.5-4.3-1.7-7.5-4.9-7.5-9.5V5.8z"/><circle cx="12" cy="11.5" r="3.6"/><path d="M8.4 11.5h7.2"/>',
  sites: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.6 3.5 5.4 3.5 8.5s-1 5.9-3.5 8.5c-2.5-2.6-3.5-5.4-3.5-8.5s1-5.9 3.5-8.5z"/>',
  downloads: '<path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/>',
  data: '<ellipse cx="12" cy="5.5" rx="7.5" ry="2.5"/><path d="M4.5 5.5v6c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5v-6M4.5 11.5v6c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5v-6"/>',
  keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
  about: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8h.01"/>',
  x: '<path d="M17 7L7 17M7 7l10 10"/>',
  camera: '<path d="M4 8.5A1.5 1.5 0 015.5 7h2l1.4-2h6.2L16.5 7h2A1.5 1.5 0 0120 8.5v9a1.5 1.5 0 01-1.5 1.5h-13A1.5 1.5 0 014 17.5z"/><circle cx="12" cy="12.8" r="3.4"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  apps: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8"/><path d="M16.75 13.5v6.5M13.5 16.75H20"/>',
  user: '<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c.8-3.8 3.9-6 7.5-6s6.7 2.2 7.5 6"/>',
  import: '<path d="M12 3v11M7.5 9.5L12 14l4.5-4.5"/><path d="M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
  shieldCheck: '<path d="M12 3l8 3v6c0 5-3.4 8.2-8 9-4.6-.8-8-4-8-9V6z"/><path d="M8.8 12.2l2.2 2.2 4.4-4.6"/>',
  warn: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17h.01"/>',
  puzzle: '<path d="M10 3.5a2 2 0 0 1 4 0V5h4a1 1 0 0 1 1 1v4h-1.5a2 2 0 0 0 0 4H19v4a1 1 0 0 1-1 1h-4v-1.5a2 2 0 0 0-4 0V19H6a1 1 0 0 1-1-1v-4h1.5a2 2 0 0 0 0-4H5V6a1 1 0 0 1 1-1h4z"/>',
};
const icon = (n) => `<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${P[n]}</svg>`;

const toggle = (key, label, desc, keywords = '') => ({ type: 'toggle', key, label, desc, keywords });
const select = (key, label, desc, options) => ({ type: 'select', key, label, desc, options });
const custom = (label, desc, html, opts = {}) => ({ type: 'custom', label, desc, html, ...opts });
// A row of segment buttons for a small set of choices.
const seg = (key, label, desc, options) => custom(label, desc, () => `<div class="seg" role="radiogroup">${options.map(([v, l]) => {
  const on = S.settings[key] === v;
  return `<button class="${on ? 'on' : ''}" role="radio" aria-checked="${on}" data-set="${key}" data-value="${v}">${l}</button>`;
}).join('')}</div>`, { keywords: `${label} ${options.map((o) => o[1]).join(' ')}`.toLowerCase() });
const fmt = (n) => Number(n || 0).toLocaleString();
const fmtBytes = (n) => (n >= 1073741824 ? `${(n / 1073741824).toFixed(1)} GB` : n >= 1048576 ? `${Math.round(n / 1048576)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} bytes`);
const ago = (t) => {
  if (!t) return 'never';
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} days ago`;
};
const listsStatus = () => {
  const b = S.blocker;
  if (!b.ready) return 'Not ready yet. Vanta is getting the lists.';
  return `${b.rules ? `${b.rules.toLocaleString()} rules. ` : ''}${b.updatedAt ? `Last checked ${ago(b.updatedAt)}.` : 'Using the lists that came with Vanta.'}${b.error ? ` Some couldn’t be updated (${esc(b.error)}), so Vanta uses its saved copy.` : ''}`;
};
const listHtml = (items, render, emptyText) => (items.length
  ? `<div class="list">${items.map(render).join('')}</div>`
  : `<div class="empty">${emptyText}</div>`);

function sections() {
  const s = S.settings;
  return [
    {
      id: 'general', title: 'General', icon: 'general', lead: 'Startup, search and tabs.',
      groups: [
        { title: 'Default browser', rows: [
          custom('Default browser', S.isDefault ? 'Vanta is your default browser.' : 'Open links from other apps, emails and documents in Vanta.',
            () => (S.isDefault ? '' : '<button class="btn primary" data-action="makeDefault">Make default</button>'), { keywords: 'default browser windows links' }),
        ] },
        ...(S.appShortcuts && S.appShortcuts.available ? [{ title: 'Shortcuts', rows: [
          custom('Desktop shortcut', S.appShortcuts.desktop ? 'Vanta is on your desktop.' : 'Put the Vanta icon back on your desktop, for example if it was deleted.',
            () => `<button class="btn${S.appShortcuts.desktop ? '' : ' primary'}" data-action="desktopShortcut">${S.appShortcuts.desktop ? 'Add again' : 'Add to desktop'}</button>`, { keywords: 'desktop shortcut icon deleted missing restore' }),
          custom('Taskbar', S.appShortcuts.pinned ? 'Vanta is pinned to your taskbar.' : 'Keep Vanta one click away on the taskbar, even when it’s closed.',
            () => (S.appShortcuts.pinned ? '' : '<button class="btn" data-action="pinHowTo">Show me how</button>'), { keywords: 'taskbar pin shortcut start' }),
        ] }] : []),
        { title: 'On startup', rows: [
          { ...select('restoreSession', 'When Vanta opens', s.restoreSession
            ? 'Your tabs from last time come back. Private tabs are never restored.'
            : 'Last time’s tabs are closed — you start with one empty new tab.',
          [['false', 'Open a new tab'], ['true', 'Continue where you left off']]), keywords: 'startup restore session reopen tabs fresh new tab close tabs last time' },
          toggle('confirmClose', 'Warn before closing multiple tabs', 'Ask before the window closes with more than one tab open.'),
        ] },
        { title: 'Search', rows: [
          select('searchEngine', 'Search engine', 'Used by the address bar and the new tab page.', S.engines.map((e) => [e.id, e.name])),
          custom('Bang shortcuts', 'Type one before or after your search to jump straight to that site, e.g. "!w octopus".',
            () => `<div class="bangs">${S.bangs.map((b) => `<span><b>${esc(b.bang)}</b>${esc(b.site)}</span>`).join('')}</div>`, { block: true, keywords: 'bang !g !w !yt' }),
        ] },
        { title: 'Tabs', rows: [
          select('tabSleepMinutes', 'Put background tabs to sleep after', 'Sleeping tabs free their memory and wake up instantly when you click them. Tabs playing audio never sleep.',
            S.sleepChoices.map((m) => [m, m ? (m >= 60 ? `${m / 60} hour${m > 60 ? 's' : ''}` : `${m} minutes`) : 'Never'])),
        ] },
      ],
    },
    {
      id: 'profiles', title: 'Profiles', icon: 'user', lead: 'Keep things separate — like Personal and School. Each profile has its own bookmarks, history, logins, passwords, extensions and settings, and opens in its own window.',
      groups: [
        { title: 'Your profiles', rows: [
          custom('Profiles', '', () => {
            const P = S.profiles;
            const row = (p) => `<div class="item pf">
                <button class="pf-av pf-pick${p.pic ? ' pic' : ''}" style="background:${esc(p.color)}" title="Change picture" data-pf-pic="${esc(p.id)}">${p.pic ? `<img src="${esc(p.pic)}" alt="">` : esc(p.name.charAt(0).toUpperCase())}<span class="pf-cam">${icon('camera')}</span></button>
                <input class="pf-name" data-profile-name="${esc(p.id)}" value="${esc(p.name)}" maxlength="30" spellcheck="false" aria-label="Profile name">
                <span class="pf-colors">${P.colors.map((c) => `<button class="pf-c${c === p.color ? ' on' : ''}" style="background:${esc(c)}" title="Use this color" data-action="profileColor" data-arg="${esc(JSON.stringify({ id: p.id, color: c }))}"></button>`).join('')}</span>
                ${p.current ? '<span class="tag">This window</span>' : `<button class="btn small" data-action="profileOpen" data-arg="${esc(JSON.stringify(p.id))}">Open</button>`}
                ${p.removable ? `<button class="x" title="Delete profile" data-action="profileDelete" data-arg="${esc(JSON.stringify(p.id))}">${icon('x')}</button>` : '<span class="x-spacer"></span>'}
              </div>`;
            return `<div class="list">${P.list.map(row).join('')}</div>
              <form class="pf-add" id="pf-add"><input id="pf-new" maxlength="30" placeholder="New profile name, e.g. School" spellcheck="false"><button class="btn primary" type="submit">Add profile</button></form>`;
          }, { block: true, keywords: 'profile account person switch work school family' }),
        ] },
      ],
    },
    {
      id: 'apps', title: 'Apps & workspaces', icon: 'apps', lead: 'Keep your web apps one click away in the sidebar, each with its own sign-in if you like, and split your tabs into workspaces.',
      groups: [
        { title: 'Sidebar', rows: [
          toggle('appRail', 'Apps sidebar', 'A slim bar on the left with your workspace, your apps and Do not disturb. Shortcut: Ctrl+Shift+E.', 'rail dock shift'),
          toggle('dnd', 'Do not disturb', 'Pause notifications from every website and app. Unread counts still show.', 'notifications quiet mute silence'),
        ] },
        { title: 'Your apps', rows: [
          custom('Apps', '', () => {
            const sw = (a, key, label) => `<button class="switch small${a[key] ? ' on' : ''}" role="switch" aria-checked="${!!a[key]}" title="${esc(label)}" data-action="appSet" data-arg="${esc(JSON.stringify({ id: a.id, key, value: !a[key] }))}"></button>`;
            const row = (a) => `<div class="item app-row">
                <span class="app-av" style="background:${esc(a.color)}">${esc(a.name.charAt(0).toUpperCase())}</span>
                <span class="app-main"><input class="pf-name" data-app-name="${esc(a.id)}" value="${esc(a.name)}" maxlength="30" spellcheck="false" aria-label="App name"><small>${esc(a.url)}${a.separate ? ' · <b>separate account</b>' : ''}</small></span>
                <label class="app-sw">${sw(a, 'notify', 'Notifications')}<span>Alerts</span></label>
                <label class="app-sw">${sw(a, 'badge', 'Unread badge')}<span>Badge</span></label>
                <label class="app-sw">${sw(a, 'keepAlive', 'Keep running in the background')}<span>Always on</span></label>
                <button class="x" title="Remove from sidebar" data-action="appRemove" data-arg="${esc(JSON.stringify(a.id))}">${icon('x')}</button>
              </div>`;
            return `${S.apps.length ? `<div class="list">${S.apps.map(row).join('')}</div>` : '<p class="muted">No apps yet. Add Gmail, WhatsApp, Discord, Spotify or any site. Add the same one twice with “separate account” to use two accounts side by side.</p>'}
              <div class="btns"><button class="btn primary" data-action="addApp">${icon('plus')} Add an app</button></div>`;
          }, { block: true, keywords: 'apps gmail whatsapp discord slack spotify accounts multiple sign in badge unread' }),
        ] },
        { title: 'Workspaces', rows: [
          custom('Workspaces', 'Each workspace has its own set of tabs. Switch with the button at the top of the sidebar, the ⋮ menu, or Ctrl+Shift+1…9.', () => {
            const row = (w, i) => `<div class="item pf">
                <span class="pf-av ws-av" style="background:${esc(w.color)}">${esc(w.icon)}</span>
                <input class="pf-name" data-ws-name="${esc(w.id)}" value="${esc(w.name)}" maxlength="30" spellcheck="false" aria-label="Workspace name">
                <span class="tag${w.active ? '' : ' no'}">${w.active ? 'Current' : `${w.tabs} tab${w.tabs === 1 ? '' : 's'}`}</span>
                <span class="muted ws-key">${i < 9 ? `Ctrl+Shift+${i + 1}` : ''}</span>
                ${S.workspaces.length > 1 ? `<button class="x" title="Delete workspace (its tabs move to another one)" data-action="wsDelete" data-arg="${esc(JSON.stringify(w.id))}">${icon('x')}</button>` : '<span class="x-spacer"></span>'}
              </div>`;
            return `<div class="list">${S.workspaces.map(row).join('')}</div>
              <div class="btns"><button class="btn" data-action="wsAdd">${icon('plus')} New workspace</button></div>`;
          }, { block: true, keywords: 'workspace spaces tabs groups work school' }),
        ] },
      ],
    },
    {
      id: 'appearance', title: 'Appearance', icon: 'appearance', lead: 'Make Vanta yours. Every change shows up instantly.',
      groups: [
        ...(S.season ? [{ title: S.season.name, rows: [custom('Christmas looks', `Wallpapers, themes and accent colors for the holidays, here until ${S.season.until}. After that your own look comes back by itself.`, () => (S.season.on ? '<button class="btn" data-action="seasonBack">Back to my old look</button>' : '<button class="btn primary" data-action="seasonOn">Dress up Vanta</button>'), { keywords: 'christmas xmas holiday winter santa season festive' })] }] : []),
        { title: 'Theme', rows: [
          toggle('themeSync', 'Follow Windows', 'A light theme when Windows is light, a dark one when it’s dark. Pick one of each below.', 'light dark mode automatic system day night'),
          custom('Theme', 'The colors behind everything: tabs, toolbar, menus and Vanta’s own pages.', () => [['Light', (t) => !t.season && t.light], ['Dark', (t) => !t.season && !t.light], ...(S.season ? [[`${S.season.name}, until ${S.season.until}`, (t) => t.season]] : [])].map(([kind, fits]) => `<div class="theme-kind">${kind}</div><div class="theme-grid">${S.themes.filter(fits).map((t) => ({ ...t, on: s.themeSync ? t.id === (t.light ? s.themeDay : s.themeNight) : t.id === s.themeBase })).map((t) => `
              <button class="theme-card${t.on ? ' on' : ''}" data-set="themeBase" data-value="${esc(t.id)}" aria-pressed="${t.on}">
                <span class="tc-prev" style="background:${esc(t.bg)}"><span class="tc-bar" style="background:${esc(t.bg3)};border-color:${esc(t.line)}"><i style="background:var(--grad)"></i></span><span class="tc-line" style="background:${esc(t.line)}"></span><span class="tc-line short" style="background:${esc(t.line)}"></span></span>
                <span class="tc-name">${esc(t.name)}</span>
              </button>`).join('')}</div>`).join(''), { block: true, keywords: 'theme light white dark black oled nord slate paper sky blossom daylight colors background' }),
          custom('Accent color', 'Used for highlights, the active tab, switches and the shield.', () => {
            const sw = S.accents.map((a) => a.id === 'custom'
              ? `<button class="swatch${s.accent === 'custom' ? ' on' : ''}" data-set="accent" data-value="custom" title="Pick your own colors"><i style="background:conic-gradient(#ff4d4d,#ffd84d,#4dff88,#4dd2ff,#8b6cff,#ff4dd2,#ff4d4d)"></i>Custom</button>`
              : `<button class="swatch${s.accent === a.id ? ' on' : ''}" data-set="accent" data-value="${esc(a.id)}" title="${esc(a.name)}"><i style="background:linear-gradient(135deg,${a.a},${a.b})"></i>${esc(a.name)}</button>`).join('');
            const pick = s.accent === 'custom' ? `<div class="color-picks">
                <label><input type="color" data-color="accentA" value="${esc(s.accentA)}"><span>Main color</span><code>${esc(s.accentA)}</code></label>
                <label><input type="color" data-color="accentB" value="${esc(s.accentB)}"><span>Second color</span><code>${esc(s.accentB)}</code></label>
              </div>` : '';
            return `<div class="swatches">${sw}</div>${pick}`;
          }, { block: true, keywords: 'theme colour color accent custom picker' }),
        ] },
        { title: 'Shape & size', rows: [
          seg('density', 'Density', 'How tall the tabs, toolbar and buttons are.', [['compact', 'Compact'], ['normal', 'Normal'], ['comfy', 'Roomy']]),
          seg('tabStyle', 'Tab style', '', [['soft', 'Soft'], ['pill', 'Pill'], ['line', 'Underline']]),
          seg('corners', 'Corners', 'For tabs, buttons, menus and cards.', [['sharp', 'Sharp'], ['normal', 'Rounded'], ['round', 'Extra round']]),
          seg('uiScale', 'Interface size', 'Makes Vanta’s own interface bigger or smaller. Websites have their own zoom (Ctrl + / Ctrl −).', [[90, '90%'], [100, '100%'], [110, '110%'], [125, '125%']]),
        ] },
        { title: 'Toolbar buttons', rows: [
          custom('Show in the toolbar', 'Hidden buttons still work from the ⋮ menu and their shortcuts.', () => {
            const items = [['tbReload', 'Reload'], ['tbForward', 'Forward'], ['tbShields', 'Shields'], ['tbStar', 'Bookmark star'], ['tbExtensions', 'Extensions'], ['tbOverview', 'All tabs'], ['tbSplit', 'Split view'], ['tbSound', 'Sound manager'], ['tbBoost', 'Boost'], ['tbVpn', 'VPN'], ['tbPalette', 'Command palette']];
            return `<div class="chips">${items.map(([k, l]) => `<button class="chip${s[k] ? ' on' : ''}" data-toggle="${k}" aria-pressed="${!!s[k]}">${s[k] ? icon('check') : ''}${esc(l)}</button>`).join('')}</div>`;
          }, { block: true, keywords: 'toolbar buttons hide show reload forward star extensions split palette shields' }),
        ] },
        { title: 'Font', rows: [
          custom('Interface font', 'Used for tabs, the address bar, menus, the new tab page and these settings. Websites keep their own fonts.', () => {
            const card = (f, removable) => `<div class="font-card${s.uiFont === f.id ? ' on' : ''}">
                <button class="fc-pick" data-set="uiFont" data-value="${esc(f.id)}" title="Use ${esc(f.name)}" aria-pressed="${s.uiFont === f.id}">
                  <span class="fc-aa keep-font" style="font-family:${esc(f.stack)}">Aa</span>
                  <span class="fc-name">${esc(f.name)}</span>${f.note || removable ? `<span class="fc-note">${removable ? 'Uploaded' : esc(f.note)}</span>` : ''}
                </button>${removable ? `<button class="x fc-rm" title="Remove this font" data-action="removeFont" data-arg="${esc(JSON.stringify(f.id))}">${icon('x')}</button>` : ''}
              </div>`;
            const cur = [...S.customFonts, ...S.fonts].find((f) => f.id === s.uiFont) || S.fonts[0];
            return `<div class="font-sample keep-font" style="font-family:${esc(cur.stack)}">The quick brown fox jumps over the lazy dog — 0123456789</div>
              <div class="font-grid">
                <button class="font-card upload" data-action="uploadFont" title="Upload a .ttf, .otf, .woff or .woff2 file"><span class="fc-aa">${icon('plus')}</span><span class="fc-name">Upload font…</span><span class="fc-note">.ttf .otf .woff</span></button>
                ${S.customFonts.map((f) => card(f, true)).join('')}
                ${S.fonts.map((f) => card(f, false)).join('')}
              </div>`;
          }, { block: true, keywords: 'font typeface text custom upload ttf otf woff typography' }),
        ] },
        { title: 'Motion and sound', rows: [
          toggle('motion', 'Animations', 'Tabs slide, menus spring open, and the new tab page comes together. Turn off for no movement.', 'animation motion reduce effects'),
          toggle('sounds', 'Sounds', 'Soft sounds when tabs open and close, downloads finish or the VPN connects. Silent while something is playing and in do not disturb.', 'sound audio effects mute'),
          ...(s.sounds ? [seg('soundVolume', 'Sound volume', 'You hear a sample when you choose.', [['quiet', 'Quiet'], ['normal', 'Normal'], ['loud', 'Loud']])] : []),
        ] },
        { title: 'Layout', rows: [
          seg('pageFrame', 'Web pages', 'Floating gives pages round corners and a small margin. Edge to edge uses every pixel.', [['floating', 'Floating'], ['edge', 'Edge to edge']]),
          toggle('siteTint', 'Color from the website', 'The light behind your tabs takes on the site’s own color.', 'tint theme color glow'),
          toggle('verticalTabs', 'Vertical tabs', 'Show tabs in a sidebar instead of across the top. Shortcut: Ctrl+Shift+S.', 'sidebar'),
          toggle('bookmarksBar', 'Show bookmarks bar', 'Shortcut: Ctrl+Shift+B.'),
        ] },
        { title: 'Tabs and links', rows: [
          toggle('tabPreviews', 'Tab previews', 'Point at a tab to see a small picture of its page. The pictures stay in memory only, and private tabs never get one.', 'hover card thumbnail preview'),
          toggle('peek', 'Peek at links', 'Shift+click a link to look at it in a floating window. Esc closes it, or keep it as a tab.', 'peek glance link preview shift click popup'),
        ] },
        { title: 'New tab page', rows: [
          custom('Wallpaper', '', () => {
            const W = [...(S.season ? window.vantaWall.seasonal.map((w) => ({ ...w, note: `Until ${S.season.until}` })) : []), ...window.vantaWall.list].map((w) => [w.id, w.name, w.note ? w.note : w.a ? '' : w.id === 'solid' ? 'Any color' : 'Your theme colors']);
            const cards = W.map(([id, name, note]) => `<button class="wall-card w-${id}${s.ntpWallpaper === id ? ' on' : ''}" data-set="ntpWallpaper" data-value="${id}"><span class="wc-prev" data-shot="${id}"></span><span class="wc-name">${name}</span>${note ? `<span class="wc-note">${note}</span>` : ''}</button>`).join('');
            const img = S.hasWallpaper
              ? `<div class="wall-card w-image${s.ntpWallpaper === 'image' ? ' on' : ''}"><button class="wc-use" data-set="ntpWallpaper" data-value="image"><span class="wc-prev">${icon('appearance')}</span><span class="wc-name">Your image</span></button>
                  <span class="wc-btns"><button class="btn small" data-action="uploadWallpaper">Change</button><button class="btn small" data-action="removeWallpaper">Remove</button></span></div>`
              : `<button class="wall-card upload" data-action="uploadWallpaper"><span class="wc-prev">${icon('plus')}</span><span class="wc-name">Upload image…</span><span class="wc-note">JPG, PNG, WebP, GIF</span></button>`;
            return `<div class="wall-grid">${cards}${img}</div>`;
          }, { block: true, keywords: 'wallpaper background image photo picture gradient aurora' }),
          ...(S.settings.ntpWallpaper === 'image' ? [] : [custom('Wallpaper colors', 'Make this wallpaper your own. Every wallpaper remembers its colors.', () => `<div class="wc-side"><span class="wc-big" data-shot="${S.settings.ntpWallpaper}"></span>${window.vantaColors.html(S.settings.ntpWallpaper, S.settings.ntpWallColors[S.settings.ntpWallpaper], S.theme, S.themeBg)}</div>`, { block: true, keywords: 'wallpaper color hue brightness speed tint recolor' })]),
          seg('ntpDim', 'Darken wallpaper', 'Makes text easier to read on bright images.', [[0, 'Off'], [20, 'Light'], [40, 'Medium'], [60, 'Strong']]),
          custom('Your name', 'Shown in the greeting: “Good evening, Sam”. Leave empty for no name.',
            () => `<input class="text-in" data-text="ntpName" maxlength="30" placeholder="Your name" value="${esc(s.ntpName)}" spellcheck="false">`, { keywords: 'name greeting personal' }),
          toggle('ntpClock', 'Clock', ''),
          toggle('ntpClock24', '24-hour clock', 'Show 21:06 instead of 9:06 PM.', 'time format military'),
          toggle('ntpGreeting', 'Greeting', '“Good evening” before the date.'),
          toggle('ntpSearch', 'Search box', ''),
          toggle('ntpTopSites', 'Shortcuts', 'The shortcuts you add to the new tab page.', 'top sites shortcuts most visited'),
          toggle('ntpWeather', 'Weather widget', 'For a city you type in. Vanta never works out where you are. From Open-Meteo.', 'forecast temperature'),
          toggle('ntpTodo', 'To-do widget', '', 'tasks list'),
          toggle('ntpFocus', 'Focus timer widget', 'Counts down while you work, then tells you to take a break.', 'pomodoro timer'),
          toggle('ntpNotes', 'Notes widget', 'Kept on this PC only.', 'notepad'),
          toggle('ntpStats', 'Privacy stats', 'How many trackers Vanta has blocked for you.'),
          toggle('ntpTips', 'Tips', 'A keyboard tip under the stats.'),
          toggle('ntpAurora', 'Animate the wallpaper', 'Turn off to keep it still.', 'animation motion aurora live'),
        ] },
        { title: 'Advanced', rows: [
          seg('devtoolsTheme', 'Developer tools theme', 'Colors of the developer tools (F12). System follows Windows.', [['dark', 'Dark'], ['light', 'Light'], ['system', 'System']]),
      custom('Custom CSS', 'For power users: your own CSS, applied to Vanta’s interface, menus and its own pages (not to websites). Example: <code>.tab { font-weight: 600 }</code>', () => `
              <textarea class="css-in mono" id="custom-css" spellcheck="false" placeholder="/* e.g. make the address bar taller */&#10;#omnibox { height: 40px; }">${esc(s.customCss)}</textarea>
              <div class="btns"><button class="btn primary" id="css-save">Apply CSS</button><button class="btn" id="css-clear">Clear</button></div>`, { block: true, keywords: 'css custom style code advanced theme hack' }),
          custom('Reset look', 'Put theme, colors, font, layout, toolbar, new tab page and custom CSS back to how Vanta came. Nothing else changes.',
            () => '<button class="btn" data-action="resetLook">Reset look</button>', { keywords: 'reset default appearance' }),
        ] },
        { title: 'YouTube', rows: [
          toggle('ytTools', 'YouTube tools', 'A Vanta button in the player: any speed, louder sound, loop, save a picture. The ad blocker works without it.', 'youtube speed volume loop'),
          toggle('ytSkipSponsor', 'Skip sponsors in videos', `Jumps over the ads YouTubers read out themselves. Viewers mark them on SponsorBlock, a separate free service: Vanta sends it a scrambled piece of the video’s ID that thousands of videos share, so it can’t tell which one you’re watching.${S.stats && S.stats.skipped ? ` Skipped so far: ${S.stats.skipped < 90 ? `${S.stats.skipped} seconds` : `${Math.round(S.stats.skipped / 60)} minutes`}.` : ''}`, 'sponsorblock sponsor skip'),
          toggle('ytSkipSelfpromo', 'Skip self-promotion', 'Merch, their other channels and so on. Uses SponsorBlock too.', 'sponsorblock merch'),
          toggle('ytSkipInteraction', 'Skip “like and subscribe”', 'Uses SponsorBlock too.', 'sponsorblock reminder'),
          toggle('ytSkipIntro', 'Skip intros', 'Uses SponsorBlock too.', 'sponsorblock'),
          toggle('ytSkipOutro', 'Skip end cards', 'Uses SponsorBlock too.', 'sponsorblock credits'),
          toggle('ytHideShorts', 'Hide Shorts', '', 'youtube shorts'),
          toggle('ytHideRecs', 'Hide suggested videos', 'No homepage feed, no list beside the video.', 'youtube recommendations'),
          seg('ytSpeed', 'Usual speed', 'Every video starts at this speed.', [[1, '1×'], [1.25, '1.25×'], [1.5, '1.5×'], [1.75, '1.75×'], [2, '2×']]),
        ] },
        { title: 'Websites', rows: [
          custom('Your boosts', 'Sites you gave your own colors, font or size. Make one with the wand in the address bar, or Alt+B.', () => listHtml(S.boosts, (h) => `<div class="item"><span><b>${esc(h.host)}</b>${h.on ? '' : ' (off)'}</span><button class="x" title="Remove this boost" data-action="boostRemove" data-arg="${esc(h.host)}">${icon('x')}</button></div>`, 'Nothing yet.'), { block: true, keywords: 'boost restyle color dark font site theme' }),
          toggle('forceDark', 'Dark mode for every website', 'Chromium turns light pages dark automatically. Needs a restart.', 'night theme invert'),
        ] },
      ],
    },
    {
      id: 'safety', title: 'Safety check', icon: 'shieldCheck', lead: 'Checks the things that matter most for your security, in one go: updates, passwords, extensions, site permissions, protections, antivirus and Windows Hello.',
      groups: [
        { rows: [custom('Safety check', SC.result ? `Last run ${ago(SC.result.at)}.` : '', safetyHtml, { block: true, keywords: 'safety check security audit scan passwords breach extensions update hello' })] },
      ],
    },
    {
      id: 'privacy', title: 'Privacy & Shields', icon: 'privacy', lead: 'Changes apply right away and open web pages reload.',
      groups: [
        { title: 'Hide your browsing from your ISP', rows: [
          select('secureDns', 'Secure DNS', 'Encrypts the lookup of every site name, so your ISP can’t log which sites you visit. Your ISP can still see the server addresses you connect to.',
            S.dnsProviders.map((p) => [p.id, p.name])),
        ] },
        { title: 'Shields', rows: [
          toggle('adblock', 'Block ads and trackers', 'Ads, trackers and empty ad boxes, on the page and inside embedded players. Pick the lists under “Ad blocker lists” below.', 'adblock ublock'),
          toggle('youtubeShield', 'YouTube ad shield', 'Removes ads from YouTube videos before the player sees them, skips any that slip through, and removes the "ad blockers are not allowed" pop-up.', 'youtube yt ads skip anti adblock detection'),
          toggle('annoyances', 'Block annoyances and cookie banners', 'Cookie pop-ups, newsletter nags, “open in app” banners and chat bubbles.', 'cookie consent gdpr popups'),
          toggle('blockPopups', 'Block pop-up ads', 'Stops ad windows and tabs that sites open when you click something. Sign-in windows still work.', 'popup popunder window'),
          toggle('uncloakTrackers', 'Block disguised trackers', 'Some sites hide a tracking company behind one of their own addresses (like metrics.shop.com). Vanta looks up where those addresses really lead, using your secure DNS, and blocks the trackers.', 'cname cloaking uncloak first party'),
          toggle('fingerprint', 'Randomize fingerprints', 'Adds tiny noise to what sites can read from drawn text and sound, different for every site. Off by default, because some sites then think you’re a bot. Known fingerprinting scripts are blocked either way.', 'farbling canvas webgl bot suspicious'),
          toggle('block3pCookies', 'Block third-party cookies', 'Stops embedded trackers from following you across sites.', 'cookies'),
          toggle('httpsOnly', 'HTTPS-Only mode', 'Always use an encrypted connection; warns you before falling back to HTTP.', 'ssl secure'),
          toggle('stripParams', 'Remove tracking parameters', 'Strips utm_, fbclid, gclid and similar from links you open.', 'utm fbclid'),
          toggle('gpc', 'Send Global Privacy Control', 'Tells sites not to sell or share your data (legally binding in some places).', 'dnt do not track'),
        ] },
        { title: 'Ad blocker lists', rows: [
          custom('Status', listsStatus(), () => `<button class="btn" data-action="updateFilters"${S.blocker.busy ? ' disabled' : ''}>${S.blocker.busy ? 'Updating…' : 'Update now'}</button>`, { keywords: 'filter lists easylist adblock update rules' }),
          custom('Lists', 'Lists for your Windows languages are on by themselves. Turn on others if you visit sites in those languages.', () => [['ads', 'Ads'], ['trackers', 'Trackers'], ['annoy', 'Annoyances'], ['region', 'Languages']].map(([g, name]) => `<div class="fl-kind">${name}</div><div class="fl-chips">${S.filterLists.filter((l) => l.group === g).map((l) => `<button class="fl-chip${l.on ? ' on' : ''}" aria-pressed="${l.on}" data-action="filterToggle" data-arg="${esc(JSON.stringify({ id: l.id, on: !l.on }))}">${icon(l.on ? 'check' : 'plus')}${esc(l.name)}</button>`).join('')}</div>`).join(''), { block: true, keywords: 'filter lists easylist easyprivacy ublock adguard language region german french spanish cookie' }),
          custom('Add a list', 'Paste the link of any ad block list (uBlock or Adblock Plus format).', () => `<div class="fl-add"><input class="text-in" id="fl-url" placeholder="https://…" spellcheck="false" autocomplete="off"><button class="btn" id="fl-add">Add</button></div>
              ${S.filters.custom.length ? `<div class="list">${S.filters.custom.map((c) => `<div class="item"><span title="${esc(c.url)}">${esc(c.name)}</span><button class="x" title="Remove this list" data-action="filterRemove" data-arg="${esc(JSON.stringify(c.id))}">${icon('x')}</button></div>`).join('')}</div>` : ''}`, { block: true, keywords: 'custom filter list url add subscribe' }),
          custom('Things you hid', 'Hidden with “Block element…” (right-click a page, or use the shield).', () => listHtml(S.hiddenParts, (h) => `<div class="item"><span><b>${esc(h.host)}</b> <code>${esc(h.sel.length > 70 ? h.sel.slice(0, 70) + '…' : h.sel)}</code></span><button class="x" title="Show it again" data-action="unhidePart" data-arg="${esc(JSON.stringify(h))}">${icon('x')}</button></div>`, 'Nothing yet.'), { block: true, keywords: 'element picker zapper hide block cosmetic' }),
          custom('My own rules', 'For power users: one rule per line, like <code>||ads.example.com^</code> or <code>example.com##.banner</code>.', () => `<textarea class="css-in mono" id="fl-mine" spellcheck="false" placeholder="||ads.example.com^">${esc(S.filters.mine)}</textarea>
              <div class="btns"><button class="btn primary" id="fl-save">Save rules</button></div>`, { block: true, keywords: 'custom rules filters my own ublock syntax' }),
        ] },
        { title: 'Safety', rows: [
          toggle('safeBrowsing', 'Warn about dangerous sites', 'Blocks known malware and scam (phishing) sites and downloads from them, using public lists (URLhaus, Phishing Army) that Vanta downloads and checks on your PC. The sites you visit aren’t sent anywhere.', 'safe browsing phishing malware scam'),
          custom('Dangerous-site lists', !S.safety.lists.size ? (S.safety.lists.updating ? 'Downloading…' : 'Not downloaded yet.') : `${S.safety.lists.size.toLocaleString()} known dangerous sites · updated ${ago(S.safety.lists.updatedAt)}. Vanta refreshes them twice a day.${S.safety.lists.error ? ` Last problem: ${S.safety.lists.error}` : ''}`,
            () => '<button class="btn" data-action="updateThreatLists">Update now</button>', { keywords: 'urlhaus phishing army update' }),
          toggle('lookalikeWarn', 'Warn about lookalike sites', 'Warns before opening addresses made to look like a well-known site or one you use, like paypa1.com or аpple.com written with a Cyrillic “а”. Checked on your PC.', 'lookalike typosquat homograph idn punycode phishing fake'),
          toggle('lockPrivate', 'Lock private tabs', 'After Vanta has been in the background for a minute, minimized, or Windows locks, your private tabs are hidden until you unlock them with Windows Hello (PIN, face or fingerprint).', 'private incognito lock windows hello pin'),
          toggle('scanDownloads', 'Check downloads with your antivirus', !S.safety.av.checked ? 'Checking which antivirus you use…' : S.safety.av.defender ? 'Windows Defender scans every finished download. Files with a threat are deleted.' : S.safety.av.other ? `Your antivirus, ${S.safety.av.other}, checks files as they’re saved. Vanta tells you if it removes a download.` : 'No antivirus found. Turn on Windows Defender in Windows Security to scan downloads.', 'antivirus defender scan virus'),
        ] },
        { title: 'Passwords', rows: [
          custom('Password manager', 'Encrypted with your Windows account. Import from Chrome, Edge, Brave or Firefox.', () => '<button class="btn" data-action="openPasswords">Manage passwords</button>', { keywords: 'passwords logins vault import csv' }),
          toggle('autofillPasswords', 'Fill passwords automatically', 'Shows your saved accounts when you click a sign-in field.', 'autofill login'),
          toggle('offerSavePasswords', 'Offer to save passwords', 'Asks after you sign in. Never in private tabs.', 'login'),
          toggle('breachAlerts', 'Warn about breached passwords', 'Checks your saved passwords against Have I Been Pwned’s list of leaked passwords. Only the first 5 characters of a scrambled (hashed) form of each password are sent, never the password itself.', 'pwned breach leak hibp have i been pwned'),
          toggle('pwReuseWarn', 'Warn when I type a saved password on another site', 'Often a sign of a fake sign-in page. Checked on your PC.', 'phishing password alert reuse'),
        ] },
        { title: 'Content', rows: [
          toggle('blockAutoplay', 'Block autoplay with sound', 'Videos wait until you interact with the page. Applies to new tabs.', 'video audio'),
          toggle('spellcheck', 'Check spelling while typing', 'Uses Windows\' built-in spellchecker, on your device.'),
        ] },
        { title: 'Cookies and site data', rows: [
          select('forgetMode', 'Forget sites when you close them', 'Deletes a site’s cookies and data shortly after its last tab closes, so you’re signed out and it can’t recognize you next time. Pick sites from the lock icon in the address bar.',
            [['off', 'Off'], ['chosen', 'Only sites I choose'], ['all', 'All sites, except ones I keep']]),
          ...(S.settings.forgetMode === 'off' ? [] : [custom(S.settings.forgetMode === 'all' ? 'Sites you keep' : 'Sites you forget', S.settings.forgetMode === 'all' ? 'These keep their cookies. Every other site is forgotten when closed.' : 'These are forgotten when you close them.',
            () => listHtml(S.settings.forgetMode === 'all' ? S.forget.keepSites : S.forget.forgetSites, (s) => `<div class="item"><span>${esc(s)}</span><button class="x" title="Remove" data-action="forgetListRemove" data-arg="${esc(JSON.stringify(s))}">${icon('x')}</button></div>`, S.settings.forgetMode === 'all' ? 'None yet. Open a site, click the lock icon and turn off “Forget this site”.' : 'None yet. Open a site, click the lock icon and turn on “Forget this site”.'), { block: true, keywords: 'cookies forget logout' })]),
        ] },
        { title: 'When Vanta closes', rows: [
          toggle('clearOnExit', 'Clear cookies and site data', 'You will be signed out of sites every time you quit.', 'logout'),
          toggle('clearHistoryOnExit', 'Clear browsing history', 'History is wiped on quit. Bookmarks are kept.'),
        ] },
      ],
    },
    {
      id: 'vpn', title: 'VPN', icon: 'vpn', lead: 'Send your browsing through a server from your VPN provider, so websites see that server’s address and location instead of yours. Only Vanta uses it, other apps on your PC don’t. Every tab uses it, private tabs and apps included.',
      groups: [
        { title: 'Status', rows: [
          custom('VPN', (() => {
            const v = S.vpn;
            if (!v.servers.length) return 'Add a server from your VPN provider below to get started.';
            if (!v.on) return 'Off. Sites see your own address.';
            if (v.state === 'error') return `Not working: ${esc(v.error)} Pages won’t load until it works again or you turn it off, so your real address is never exposed.`;
            return `On: browsing through ${esc(v.server)}. If the server stops working, pages stop loading instead of going around it.`;
          })(), () => (S.vpn.servers.length ? `<button class="switch${S.vpn.on ? ' on' : ''}" role="switch" aria-checked="${S.vpn.on}" data-action="vpnToggle" title="Turn the VPN ${S.vpn.on ? 'off' : 'on'}"></button>` : ''), { keywords: 'vpn proxy on off ip address location hide' }),
        ] },
        { title: 'On this PC', rows: [
          custom('VPN apps on this PC', (() => {
            const pc = S.vpn.pc || { vpns: [], proxies: [] };
            if (!pc.scanned) {
              if (!pcScanAsked) { pcScanAsked = true; api.action('vpnScan').then(refresh); }
              return 'Looking for VPN and proxy apps on this PC…';
            }
            const parts = pc.vpns.map((v) => `<b>${esc(v.app)} is on.</b> It sends your whole PC through it, Vanta included, so there’s nothing to add here.`);
            if (!parts.length && !(pc.apps || []).length && !pc.proxies.length) parts.push('No VPN app found on this PC. A VPN app like Mullvad, NordVPN or Proton VPN covers your whole PC, Vanta included, and shows up here so you can turn it on. Vanta also looks for proxy apps like Tor Browser that it can use.');
            else if (!parts.length) parts.push('No VPN app is on right now.');
            return parts.join(' ');
          })(), () => `<button class="btn small" data-action="vpnScan">Scan again</button>`, { keywords: 'vpn scan detect find malwarebytes nordvpn proton tor proxy app pc computer' }),
          ...((S.vpn.pc && S.vpn.pc.apps) || []).map((a) => custom(a.name,
            a.busy ? (a.busy === 'on' ? 'Connecting…' : 'Disconnecting…') : a.on ? 'On. Your whole PC goes through it, Vanta included.' : a.canToggle ? 'Off. Turn it on here, or in the app.' : 'Off. Turn it on in the app; Vanta notices when it connects.',
            () => (a.canToggle
              ? `<button class="switch${(a.busy ? a.busy === 'on' : a.on) ? ' on' : ''}" role="switch" aria-checked="${a.on}" title="Turn ${esc(a.name)} ${a.on ? 'off' : 'on'}" data-action="vpnApp" data-arg="${esc(JSON.stringify({ id: a.id, action: a.on ? 'off' : 'on' }))}" ${a.busy ? 'disabled' : ''}></button>`
              : `<button class="btn small" data-action="vpnApp" data-arg="${esc(JSON.stringify({ id: a.id, action: 'open' }))}">${a.on ? 'Open app' : 'Turn on'}</button>`),
            { keywords: 'vpn app malwarebytes nordvpn mullvad proton warp turn on off' })),
          ...((S.vpn.pc && S.vpn.pc.proxies) || []).map((p) => custom(p.app, `${esc(p.type.toUpperCase())} proxy running on this PC at ${esc(p.host)}:${esc(p.port)}. Use it as Vanta’s VPN.`,
            () => `<button class="btn small primary" data-action="vpnAddLocal" data-arg="${esc(JSON.stringify(p.port))}">Use</button>`, { keywords: 'vpn proxy tor socks5 local' })),
        ] },
        { title: 'Your servers', rows: [
          custom('Servers', '', () => {
            const v = S.vpn;
            const row = (x) => {
              const inUse = v.on && v.current === x.id;
              return `<div class="item vpn-row">
                <span class="vpn-main"><b>${esc(x.name)}</b><small>${esc(x.type.toUpperCase())} · ${esc(x.host)}:${esc(x.port)}${x.user ? ` · signs in as ${esc(x.user)}` : ''}</small></span>
                ${inUse ? `<span class="tag${v.state === 'error' ? ' no' : ''}">${v.state === 'error' ? 'Not working' : 'In use'}</span>` : `<button class="btn small" data-action="vpnUse" data-arg="${esc(JSON.stringify(x.id))}">Use</button>`}
                <button class="x" title="Remove this server" data-action="vpnRemove" data-arg="${esc(JSON.stringify(x.id))}">${icon('x')}</button>
              </div>`;
            };
            return `${v.servers.length ? `<div class="list">${v.servers.map(row).join('')}</div><p class="muted vpn-help">Switch servers from the VPN button in the toolbar.</p>` : ''}
              <form class="vpn-add" id="vpn-add" autocomplete="off">
                <div class="vpn-grid">
                  <label>Name<input id="vpn-name" maxlength="40" placeholder="e.g. Netherlands" spellcheck="false"></label>
                  <label>Type<select id="vpn-type"><option value="https">HTTPS (encrypted)</option><option value="socks5">SOCKS5</option><option value="http">HTTP</option></select></label>
                  <label class="wide">Server address<input id="vpn-host" maxlength="253" placeholder="nl1.your-vpn-provider.com" spellcheck="false" required></label>
                  <label>Port<input id="vpn-port" maxlength="5" inputmode="numeric" placeholder="e.g. 1080" required></label>
                  <label>Username<input id="vpn-user" maxlength="255" spellcheck="false"></label>
                  <label>Password<input id="vpn-pass" type="password" maxlength="255" autocomplete="new-password"></label>
                </div>
                <div class="btns"><button class="btn primary" type="submit" id="vpn-submit">${icon('plus')} Add and turn on</button></div>
              </form>
              <p class="muted vpn-help">Look in your VPN provider’s help pages or account for “SOCKS5 proxy” or “HTTPS proxy” details: a server address, a port, and often a separate username and password (not always your account login). Not every provider offers these, and some only allow them while their own app is connected. HTTPS is the most private type: the connection to the server is encrypted. With SOCKS5 or HTTP, your network can still see which sites you visit, though not what’s on secure pages. The password is stored encrypted on this PC.</p>`;
          }, { block: true, keywords: 'vpn proxy server socks5 https http add location country' }),
        ] },
      ],
    },
    {
      id: 'sites', title: 'Site exceptions', icon: 'sites', lead: 'Everything you\'ve allowed or switched off for individual sites.',
      groups: [
        { rows: [
          custom('Shields turned off', 'Sites where blocking and fingerprint protection are disabled.',
            () => listHtml(S.shieldsDown, (h) => `<div class="item"><span>${esc(h)}</span><button class="x" title="Turn shields back on" data-action="removeShieldsDown" data-arg="${esc(JSON.stringify(h))}">${icon('x')}</button></div>`, 'None — shields are up everywhere.'), { block: true, keywords: 'allowlist whitelist' }),
          custom('Permissions', 'Camera, microphone, location and more. Remembered until Vanta restarts.',
            () => listHtml(S.permissions, (p) => `<div class="item"><span>${esc(p.origin)} · ${esc(p.permission)}</span><span class="tag${p.allowed ? '' : ' no'}" style="flex:none">${p.allowed ? 'Allowed' : 'Blocked'}</span><button class="x" title="Forget" data-action="removePermission" data-arg="${esc(JSON.stringify(p.key))}">${icon('x')}</button></div>`, 'No saved permission decisions. When a site asks for your camera, location, notifications or to download files, your remembered answers show here.'), { block: true, keywords: 'camera microphone location notifications downloads permissions allow block' }),
          custom('Insecure HTTP allowed', 'Sites you chose to open without encryption this session.',
            () => listHtml(S.httpExceptions, (h) => `<div class="item"><span>${esc(h)}</span><button class="x" title="Remove" data-action="removeHttpException" data-arg="${esc(JSON.stringify(h))}">${icon('x')}</button></div>`, 'None.'), { block: true, keywords: 'https exceptions' }),
          custom('JavaScript turned off', 'Sites where scripts can’t run. Change it from the lock icon in the address bar.',
            () => listHtml(S.exceptions.jsBlocked, (h) => `<div class="item"><span>${esc(h)}</span><button class="x" title="Allow JavaScript again" data-action="exceptionRemove" data-arg="${esc(JSON.stringify({ list: 'jsBlocked', value: h }))}">${icon('x')}</button></div>`, 'None. JavaScript runs everywhere.'), { block: true, keywords: 'javascript scripts js disable noscript' }),
          custom('Lookalike sites you opened anyway', 'Vanta doesn’t warn about these any more.',
            () => listHtml(S.exceptions.lookalikeOk, (h) => `<div class="item"><span>${esc(h)}</span><button class="x" title="Warn again" data-action="exceptionRemove" data-arg="${esc(JSON.stringify({ list: 'lookalikeOk', value: h }))}">${icon('x')}</button></div>`, 'None.'), { block: true, keywords: 'lookalike phishing warning' }),
          custom('Password warnings turned off', 'Sites where you said typing a password saved for another site is fine.',
            () => listHtml(S.exceptions.pwReuseOk, (h) => `<div class="item"><span>${esc(h)}</span><button class="x" title="Warn again" data-action="exceptionRemove" data-arg="${esc(JSON.stringify({ list: 'pwReuseOk', value: h }))}">${icon('x')}</button></div>`, 'None.'), { block: true, keywords: 'password reuse warning' }),
        ] },
      ],
    },
    {
      id: 'extensions', title: 'Extensions', icon: 'puzzle', lead: 'Chrome extensions, from the Chrome Web Store or your own PC. They run in normal tabs only, never in private tabs.',
      groups: [
        { rows: [
          custom('Get extensions', 'Open the Chrome Web Store and click "Add to Chrome". Vanta shows you what each extension can access before installing it.',
            () => '<button class="btn primary" data-action="openWebStore">Open Chrome Web Store</button>', { keywords: 'add install store ublock dark reader bitwarden' }),
          custom('Add your own extension', 'For extensions that aren’t on the Chrome Web Store: an unpacked folder (the one with manifest.json in it), or a .crx or .zip file. Only add extensions you trust.',
            () => '<span class="btn-row"><button class="btn" data-action="extImportFolder">Load folder…</button><button class="btn" data-action="extImportFile">Load .crx or .zip…</button></span>',
            { keywords: 'import unpacked crx zip developer custom load sideload manual own extension folder' }),
          custom('Installed', S.extensions.length ? `${S.extensions.length} installed` : '',
            () => `${S.extensions.some((x) => !x.local) ? '<div class="btns ext-top"><button class="btn small" data-action="extCheckUpdates">Check for updates</button></div>' : ''}${listHtml(S.extensions, (x) => `<div class="item ext${x.enabled ? '' : ' off'}">
              ${x.icon ? `<img class="ext-icon" src="${esc(x.icon)}" alt="">` : `<span class="ext-icon ext-noicon">${icon('puzzle')}</span>`}
              <span class="ext-name"><b>${esc(x.name)}${x.everySite ? ' <span class="tag warn" title="It can read and change everything on every website you visit">Every site</span>' : ''}</b><small>${esc(x.version)}${x.local ? ' · from your PC' : ''}${x.enabled ? '' : ' · turned off'}</small>
                ${x.enabled ? `<small class="ext-perms">${x.perms && x.perms.length ? `Can: ${esc(x.perms.join(' · '))}` : 'Asks for no special access.'}</small>` : ''}</span>
              ${!x.local ? `<button class="btn small ghost" title="Its page on the Chrome Web Store" data-action="extStorePage" data-arg="${esc(JSON.stringify(x.id))}">Details</button>` : ''}
              ${x.options ? `<button class="btn small" data-action="extOptions" data-arg="${esc(JSON.stringify(x.id))}">Options</button>` : ''}
              <button class="switch${x.enabled ? ' on' : ''}" role="switch" aria-checked="${x.enabled}" title="${x.enabled ? 'Turn off' : 'Turn on'}" data-action="extToggle" data-arg="${esc(JSON.stringify(x.id))}"></button>
              <button class="x" title="Remove" data-action="extRemove" data-arg="${esc(JSON.stringify(x.id))}">${icon('x')}</button>
            </div>`, 'No extensions yet.')}`, { block: true, keywords: 'extensions addons plugins update permissions access' }),
          custom('Keyboard shortcuts', 'Shortcuts your extensions offer. Click one to change it, then press the keys (Ctrl or Alt plus a letter, number or arrow key).',
            () => listHtml(S.extShortcuts || [], (c) => `<div class="item ext-sc">
              <span class="ext-name"><b>${esc(c.ext)}</b><small>${esc(c.desc)}${c.conflict ? ` · <span class="bad">${esc(c.conflict)}</span>` : ''}</small></span>
              <button class="btn small sc-key${c.key ? '' : ' empty'}" data-sc-id="${esc(c.id)}" data-sc-name="${esc(c.name)}">${c.key ? esc(c.key) : 'Not set'}</button>
              ${c.key ? `<button class="x" title="Remove shortcut" data-action="extShortcutSet" data-arg="${esc(JSON.stringify({ id: c.id, name: c.name, key: '' }))}">${icon('x')}</button>` : '<span class="x-spacer"></span>'}
            </div>`, 'None of your extensions have keyboard shortcuts.'), { block: true, keywords: 'extensions shortcuts keyboard hotkey commands keys' }),
        ] },
      ],
    },
    {
      id: 'downloads', title: 'Downloads', icon: 'downloads', lead: 'Programs and scripts (.exe, .bat, .ps1…) always ask before saving.',
      groups: [
        { rows: [
          custom('Location', `<span class="mono">${esc(S.downloads.dir)}</span>`,
            () => `<div class="btns"><button class="btn" data-action="chooseDownloadDir">Change…</button>${S.downloads.custom ? '<button class="btn" data-action="resetDownloadDir">Use default</button>' : ''}<button class="btn" data-action="openDownloads">Open</button></div>`, { keywords: 'folder path' }),
          toggle('askWhereToSave', 'Ask where to save every file', 'Show a Save dialog for every download.'),
        ] },
      ],
    },
    {
      id: 'import', title: 'Import from another browser', nav: 'Import data', icon: 'import', lead: 'Bring your bookmarks and history over. Everything is read on this PC and never leaves it.',
      groups: [
        { rows: [
          custom('Import from', '', importPanel, { block: true, keywords: 'chrome edge brave firefox opera vivaldi bookmarks history switch migrate' }),
          custom('Bookmarks file', 'Exported bookmarks from any browser (Safari, Firefox, another PC…) as an .html file.',
            () => '<button class="btn" id="imp-html">Choose file…</button>', { keywords: 'html export safari' }),
        ] },
      ],
    },
    {
      id: 'data', title: 'Bookmarks & data', icon: 'data', lead: `${fmt(S.counts.bookmarks)} bookmarks · ${fmt(S.counts.history)} pages in history.`,
      groups: [
        { title: 'Bookmarks', rows: [
          custom('Export bookmarks', 'Saves an HTML file that any browser can import.', () => '<button class="btn" data-action="exportBookmarks">Export…</button>', { keywords: 'backup' }),
        ] },
        { title: 'Your data', rows: [
          custom('Export my data', 'Saves a folder with everything Vanta keeps about you in this profile: settings, bookmarks, history, open tabs, site permissions, VPN servers and more, in files you can open. Saved passwords only if you choose.',
            () => '<button class="btn" data-action="exportAllData">Export…</button>', { keywords: 'export download copy backup gdpr data portability takeout' }),
          custom('Delete all my data', 'Deletes everything Vanta keeps on this PC: bookmarks, history, passwords, cookies, extensions and settings. Vanta restarts to finish. This can’t be undone.',
            () => '<button class="btn danger" data-action="deleteAllData">Delete…</button>', { keywords: 'delete erase wipe remove forget reset all data gdpr account' }),
          custom('Privacy policy', 'What Vanta collects (nothing about your browsing), what it connects to, and your rights.',
            () => '<button class="btn" data-action="openPrivacy">Read it</button>', { keywords: 'privacy policy gdpr legal data rights' }),
        ] },
        { title: 'Free up space', rows: [
          custom('Clear Bloat', `Frees space taken by cached files Vanta can download again, like images, scripts and sites’ offline copies. Your tabs, logins, history, passwords, bookmarks and settings stay. ${S.bloat && typeof S.bloat.bytes === 'number' ? `Using ${fmtBytes(S.bloat.bytes)} right now.` : 'Measuring…'}`,
            () => '<button class="btn primary" data-action="clearBloat">Clear Bloat</button>', { keywords: 'clear bloat cache space disk appdata storage clean free up size' }),
        ] },
        { title: 'Clear browsing data', rows: [
          custom('Choose what to clear', 'From the beginning of time. Bookmarks and settings are never touched.',
            () => `<div class="checks">
              <label class="check"><input type="checkbox" id="c-history" checked> Browsing history</label>
              <label class="check"><input type="checkbox" id="c-cookies"> Cookies &amp; site data</label>
              <label class="check"><input type="checkbox" id="c-cache" checked> Cached images &amp; files</label>
              <label class="check"><input type="checkbox" id="c-downloads"> Download list</label>
            </div><button class="btn danger" id="clear-btn">Clear data…</button>`, { block: true, keywords: 'delete history cookies cache wipe' }),
        ] },
      ],
    },
    {
      id: 'shortcuts', title: 'Keyboard shortcuts', icon: 'keyboard', lead: '',
      groups: [
        { rows: [
          custom('Shortcuts', '', () => `<table class="kbd">${[
            ['Command palette', 'Ctrl K'], ['Settings', 'Ctrl ,'], ['New tab', 'Ctrl T'], ['New private tab', 'Ctrl Shift N'],
            ['Close tab', 'Ctrl W'], ['Reopen closed tab', 'Ctrl Shift T'], ['Next / previous tab', 'Ctrl Tab'], ['Go to tab 1–9', 'Ctrl 1…9'],
            ['Focus address bar', 'Ctrl L'], ['Find in page', 'Ctrl F'], ['Bookmark page', 'Ctrl D'], ['Bookmarks bar', 'Ctrl Shift B'],
            ['All tabs', 'Ctrl Shift A'], ['Put tab in a group', 'Ctrl Shift G'], ['Peek at a link', 'Shift click'], ['Split view', 'Ctrl \\'], ['Vertical tabs', 'Ctrl Shift S'], ['Focus mode', 'Ctrl Shift F'], ['Copy clean link', 'Ctrl Shift C'],
            ['Zoom in / out / reset', 'Ctrl + − 0'], ['Back / forward', 'Alt ← →'], ['Reload / hard reload', 'Ctrl R / Ctrl Shift R'], ['Developer tools', 'F12'], ['Switch workspace 1–9', 'Ctrl Shift 1…9'],
          ].map(([a, k]) => `<tr><td>${esc(a)}</td><td>${k.split(' ').map((x) => (x === '/' ? ' / ' : `<kbd>${esc(x)}</kbd>`)).join('')}</td></tr>`).join('')}</table>`, { block: true, keywords: 'hotkeys keys' }),
        ] },
      ],
    },
    {
      id: 'about', title: 'About Vanta', icon: 'about', lead: 'A fast, private browser.',
      groups: [
        { rows: [
          custom('Your privacy, so far', '', () => `<div class="stats">
            <div class="stat"><b>${fmt(S.stats.blocked)}</b><span>ads &amp; trackers blocked</span></div>
            <div class="stat"><b>${fmt(S.stats.upgraded)}</b><span>upgraded to HTTPS</span></div>
            <div class="stat"><b>${fmt(S.stats.paramsStripped)}</b><span>links cleaned</span></div>
            <div class="stat"><b>${fmt(S.stats.cookiesBlocked)}</b><span>3rd-party cookies blocked</span></div>
          </div>`, { block: true, keywords: 'statistics' }),
          custom('Support Vanta', 'Vanta is free, has no ads and doesn’t sell your data. If you like it, you can buy the people who make it a coffee on Ko-fi. It’s completely optional.',
            () => '<div class="btns"><button class="btn primary" data-action="openSupport">Support on Ko-fi</button></div>', { keywords: 'donate donation support kofi ko-fi tip money coffee' }),
          custom('Privacy policy', 'Vanta collects none of your data. Read exactly what it stores on your PC, what it connects to, and how to export or delete it.',
            () => '<button class="btn" data-action="openPrivacy">Read it</button>', { keywords: 'privacy policy gdpr legal data' }),
          custom('Version', `<span class="mono">Vanta Early Beta · Chromium ${esc(S.versions.chrome)} · Electron ${esc(S.versions.electron)} · Node ${esc(S.versions.node)}</span>`, () => ''),
          custom('Copyright & license', 'Copyright © 2026 The Vanta Authors. Vanta is free, open-source software under the MIT License: anyone can read, check and change its code. Built on Chromium and Electron, which have their own open-source licenses (in Vanta’s install folder).',
            () => `<div class="btns">${S.license ? '<button class="btn" id="show-license">View license</button>' : ''}<button class="btn" data-action="openThirdParty">Other licenses</button></div>`, { keywords: 'license mit copyright open source legal' }),
          ...(S.license ? [custom('', '', () => `<pre class="license-text" id="license-text" hidden>${esc(S.license)}</pre>`, { block: true })] : []),          custom('Updates', updateText(), updateButton, { keywords: 'update upgrade new version automatic' }),
          toggle('autoUpdate', 'Update Vanta automatically', 'Checks for new versions every few hours, downloads them in the background and installs them the next time Vanta closes.', 'update'),
          custom('Reset', 'Statistics, or every setting back to its default (bookmarks and history are kept).',
            () => '<div class="btns"><button class="btn" data-action="resetStats">Reset stats</button><button class="btn danger" data-action="resetSettings">Reset settings…</button></div>', { keywords: 'defaults' }),
        ] },
      ],
    },
  ];
}

// ── Profile picture editor ──
// Pick a picture, drag it and zoom to frame it in the circle, then save. The crop happens here (any format
// Chromium can show works: JPG, PNG, WebP, GIF…); Vanta saves a 256×256 PNG.
const PE = { el: null, id: '', img: null, scale: 1, min: 1, x: 0, y: 0, drag: null };
const PE_SIZE = 240;
function openPicEditor(id) {
  const p = (S.profiles.list || []).find((x) => x.id === id);
  if (!p) return;
  closePicEditor();
  PE.id = id; PE.img = null;
  const el = document.createElement('div');
  el.className = 'pfe-back';
  el.innerHTML = `<div class="pfe" role="dialog" aria-label="Profile picture">
    <h3>Picture for ${esc(p.name)}</h3>
    <div class="pfe-stage" id="pfe-stage">
      ${p.pic ? `<img class="pfe-cur" src="${esc(p.pic)}" alt="">` : `<span class="pfe-empty" style="background:${esc(p.color)}">${esc(p.name.charAt(0).toUpperCase())}</span>`}
      <canvas id="pfe-canvas" width="${PE_SIZE * 2}" height="${PE_SIZE * 2}" hidden></canvas>
    </div>
    <div class="pfe-zoom" id="pfe-zoom" hidden>${icon('minus')}<input type="range" id="pfe-range" min="1" max="4" step="0.01" value="1" aria-label="Zoom">${icon('plus')}</div>
    <p class="pfe-hint" id="pfe-hint">${p.pic ? 'Choose a new picture, or remove this one.' : 'Choose a picture from your PC.'}</p>
    <div class="pfe-btns">
      <button class="btn" id="pfe-choose">Choose picture…</button>
      ${p.pic ? '<button class="btn" id="pfe-remove">Remove</button>' : ''}
      <span class="pfe-sp"></span>
      <button class="btn" id="pfe-cancel">Cancel</button>
      <button class="btn primary" id="pfe-save" hidden>Save</button>
    </div>
    <input type="file" id="pfe-file" accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif" hidden>
  </div>`;
  document.body.append(el);
  PE.el = el;
  const $e = (s) => el.querySelector(s);
  $e('#pfe-cancel').onclick = closePicEditor;
  el.addEventListener('mousedown', (ev) => { if (ev.target === el) closePicEditor(); });
  $e('#pfe-choose').onclick = () => $e('#pfe-file').click();
  if ($e('#pfe-remove')) $e('#pfe-remove').onclick = async () => { await api.action('profilePictureRemove', id); closePicEditor(); toast('Picture removed'); await refresh(); };
  $e('#pfe-file').onchange = () => { const f = $e('#pfe-file').files[0]; if (f) loadPicFile(f); };
  $e('#pfe-range').oninput = (ev) => { zoomPic(Number(ev.target.value)); };
  $e('#pfe-save').onclick = savePic;
  const cv = $e('#pfe-canvas');
  cv.addEventListener('pointerdown', (ev) => { if (!PE.img) return; cv.setPointerCapture(ev.pointerId); PE.drag = { x: ev.clientX, y: ev.clientY, ox: PE.x, oy: PE.y }; });
  cv.addEventListener('pointermove', (ev) => { if (!PE.drag) return; PE.x = PE.drag.ox + (ev.clientX - PE.drag.x); PE.y = PE.drag.oy + (ev.clientY - PE.drag.y); drawPic(); });
  cv.addEventListener('pointerup', () => { PE.drag = null; });
  cv.addEventListener('wheel', (ev) => { if (!PE.img) return; ev.preventDefault(); const r = $e('#pfe-range'); r.value = Math.min(4, Math.max(1, Number(r.value) - ev.deltaY / 500)); zoomPic(Number(r.value)); }, { passive: false });
  if (!p.pic) $e('#pfe-file').click();
}
function closePicEditor() { if (PE.el) PE.el.remove(); PE.el = null; PE.img = null; PE.drag = null; }
document.addEventListener('keydown', (e) => { if (PE.el && e.key === 'Escape') closePicEditor(); });
function loadPicFile(f) {
  if (f.size > 25 * 1024 * 1024) { toast('That picture is too big (over 25 MB).'); return; }
  const rd = new FileReader();
  rd.onload = () => {
    const img = new Image();
    img.onload = () => {
      if (!PE.el) return;
      PE.img = img;
      PE.min = PE_SIZE / Math.min(img.naturalWidth, img.naturalHeight); // the picture always covers the circle
      PE.scale = PE.min; PE.x = 0; PE.y = 0;
      const $e = (s) => PE.el.querySelector(s);
      const cur = $e('.pfe-cur, .pfe-empty'); if (cur) cur.remove();
      $e('#pfe-canvas').hidden = false; $e('#pfe-zoom').hidden = false; $e('#pfe-save').hidden = false;
      $e('#pfe-range').value = 1;
      $e('#pfe-choose').textContent = 'Choose another…'; const rm = $e('#pfe-remove'); if (rm) rm.remove();
      $e('#pfe-hint').textContent = 'Drag to move it. Zoom with the slider or your mouse wheel.';
      drawPic();
    };
    img.onerror = () => toast('That file isn’t a picture Vanta can open.');
    img.src = rd.result;
  };
  rd.readAsDataURL(f);
}
function zoomPic(z) { if (!PE.img) return; const old = PE.scale; PE.scale = PE.min * z; PE.x *= PE.scale / old; PE.y *= PE.scale / old; drawPic(); }
// Keep the picture covering the whole circle.
function clampPic() {
  const w = PE.img.naturalWidth * PE.scale, h = PE.img.naturalHeight * PE.scale;
  const mx = Math.max(0, (w - PE_SIZE) / 2), my = Math.max(0, (h - PE_SIZE) / 2);
  PE.x = Math.max(-mx, Math.min(mx, PE.x)); PE.y = Math.max(-my, Math.min(my, PE.y));
}
function paintPic(ctx, size) {
  const k = size / PE_SIZE;
  const w = PE.img.naturalWidth * PE.scale * k, h = PE.img.naturalHeight * PE.scale * k;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(PE.img, size / 2 - w / 2 + PE.x * k, size / 2 - h / 2 + PE.y * k, w, h);
}
function drawPic() {
  if (!PE.el || !PE.img) return;
  clampPic();
  const cv = PE.el.querySelector('#pfe-canvas'); const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, cv.width, cv.height);
  paintPic(ctx, cv.width);
}
async function savePic() {
  if (!PE.img) return;
  const out = document.createElement('canvas'); out.width = out.height = 256;
  paintPic(out.getContext('2d'), 256);
  const btn = PE.el.querySelector('#pfe-save'); btn.disabled = true;
  const r = await api.action('profilePicture', { id: PE.id, data: out.toDataURL('image/png') });
  if (r && r.ok) { closePicEditor(); toast('Picture saved'); await refresh(); }
  else { btn.disabled = false; toast((r && r.error) || 'Couldn’t save that picture'); }
}

// ── Recording an extension shortcut ──
// While recording, Vanta's own shortcuts pause (for 15 s at most) so the keys reach this page.
const REC = { btn: null, timer: null };
function startShortcutRecording(btn) {
  if (REC.btn) stopShortcutRecording();
  REC.btn = btn; btn.classList.add('recording'); btn.dataset.was = btn.textContent; btn.textContent = 'Press keys…';
  api.action('extShortcutRecord', true);
  REC.timer = setTimeout(stopShortcutRecording, 15000);
}
function stopShortcutRecording() {
  const b = REC.btn; REC.btn = null; clearTimeout(REC.timer);
  if (b && b.isConnected) { b.classList.remove('recording'); b.textContent = b.dataset.was || 'Not set'; }
  api.action('extShortcutRecord', false);
}
const SC_KEYS = { Comma: 'Comma', Period: 'Period', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Space: 'Space', Insert: 'Insert', Delete: 'Delete', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right' };
document.addEventListener('keydown', async (e) => {
  if (!REC.btn) return;
  e.preventDefault(); e.stopPropagation();
  if (e.key === 'Escape') { stopShortcutRecording(); return; }
  const k = /^Key[A-Z]$/.test(e.code) ? e.code.slice(3) : /^Digit\d$/.test(e.code) ? e.code.slice(5) : SC_KEYS[e.code];
  if (!k) return; // just a modifier so far
  const key = [e.ctrlKey || e.metaKey ? 'Ctrl' : '', e.altKey ? 'Alt' : '', e.shiftKey ? 'Shift' : '', k].filter(Boolean).join('+');
  const b = REC.btn; REC.btn = null; clearTimeout(REC.timer);
  const r = await api.action('extShortcutSet', { id: b.dataset.scId, name: b.dataset.scName, key });
  if (r && r.ok) toast(`Shortcut set to ${key}`); else { toast((r && r.error) || 'Couldn’t set that shortcut'); api.action('extShortcutRecord', false); }
  await refresh();
}, true);

// ── Safety check ──
const SC = { running: false, result: null };
function safetyHtml() {
  const btn = `<div class="btns"><button class="btn primary" id="sc-run"${SC.running ? ' disabled' : ''}>${SC.running ? 'Checking…' : SC.result ? 'Check again' : 'Run safety check'}</button></div>`;
  if (!SC.result) return `${btn}${SC.running ? '<p class="muted">This takes a few seconds. Password checks send only the first 5 characters of each password’s hash.</p>' : ''}`;
  const ic = { ok: 'check', info: 'about', warn: 'warn', bad: 'warn' };
  return `<div class="sc-list">${SC.result.items.map((i) => {
    const a = i.action;
    const act = !a ? '' : a.goto ? `<button class="btn small" data-goto="${esc(a.goto)}">${esc(a.label)}</button>`
      : `<button class="btn small${i.status === 'bad' ? ' primary' : ''}" data-action="${esc(a.action)}"${a.arg ? ` data-arg="${esc(JSON.stringify(a.arg))}"` : ''} data-sc="1">${esc(a.label)}</button>`;
    return `<div class="sc-item ${esc(i.status)}"><span class="sc-ic">${icon(ic[i.status] || 'about')}</span><span class="sc-t"><b>${esc(i.title)}</b><small>${esc(i.desc)}</small></span>${act}</div>`;
  }).join('')}</div>${btn}`;
}
async function runSafetyCheck() {
  if (SC.running) return;
  SC.running = true; render();
  try { SC.result = await api.action('safetyCheck'); } catch { toast('Safety check didn’t finish'); }
  SC.running = false; render();
}

function updateText() {
  const u = S.update || {};
  if (!u.available) return 'Automatic updates work in the installed version of Vanta.';
  const ago = u.checkedAt ? ` Last checked ${new Date(u.checkedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.` : '';
  switch (u.status) {
    case 'checking': return 'Checking for updates…';
    case 'downloading': return 'Downloading a Vanta update…';
    case 'ready': return 'A Vanta update is ready. Restart to finish updating.';
    case 'latest': return `You have the latest version.${ago}`;
    case 'error': return `Couldn’t check for updates (${esc(u.error || 'no connection')}).${ago}`;
    default: return 'Vanta checks for updates shortly after it starts.';
  }
}
function updateButton() {
  const u = S.update || {};
  if (!u.available) return '';
  if (u.status === 'ready') return '<button class="btn primary" data-action="installUpdate">Restart to update</button>';
  const busy = u.status === 'checking' || u.status === 'downloading';
  return `<button class="btn" data-action="checkUpdates"${busy ? ' disabled' : ''}>Check for updates</button>`;
}

function rowHtml(r) {
  const s = S.settings;
  let control = '';
  if (r.type === 'toggle') control = `<button class="switch" role="switch" aria-checked="${!!s[r.key]}" aria-label="${esc(r.label)}" data-toggle="${r.key}"></button>`;
  else if (r.type === 'select') control = `<select data-select="${r.key}" aria-label="${esc(r.label)}">${r.options.map(([v, l]) => `<option value="${esc(v)}"${String(s[r.key]) === String(v) ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  else control = r.html();
  const desc = r.desc ? `<div class="desc">${r.type === 'custom' ? r.desc : esc(r.desc)}</div>` : '';
  if (r.block) return `<div class="row block" data-search="${esc(`${r.label} ${r.desc || ''} ${r.keywords || ''}`.toLowerCase())}"><div class="txt"><div class="label">${esc(r.label)}</div>${desc}</div>${control}</div>`;
  return `<div class="row" data-search="${esc(`${r.label} ${r.desc || ''} ${r.keywords || ''}`.toLowerCase())}"><div class="txt"><div class="label">${esc(r.label)}</div>${desc}</div>${control}</div>`;
}

function render() {
  const keepScroll = main.scrollTop;
  const secs = sections();
  nav.innerHTML = secs.map((x) => `<a href="#${x.id}" data-nav="${x.id}">${icon(x.icon)}${esc(x.nav || x.title)}</a>`).join('');
  main.innerHTML = secs.map((x) => `
    <section id="${x.id}">
      <h2>${icon(x.icon)}${esc(x.title)}</h2>
      ${x.lead ? `<p class="lead">${esc(x.lead)}</p>` : ''}
      ${x.groups.map((g) => `<div class="group">${g.title ? `<div class="group-title">${esc(g.title)}</div>` : ''}${g.rows.map((r) => rowHtml({ ...r, keywords: `${r.keywords || ''} ${x.title} ${g.title || ''}` })).join('')}</div>`).join('')}
    </section>`).join('') + '<div class="no-results" hidden>No settings match your search.</div>';
  if (REC.btn) { // a redraw while recording a shortcut: keep showing it on the new button
    const b = main.querySelector(`.sc-key[data-sc-id="${CSS.escape(REC.btn.dataset.scId)}"][data-sc-name="${CSS.escape(REC.btn.dataset.scName)}"]`);
    if (b) { b.dataset.was = REC.btn.dataset.was; b.classList.add('recording'); b.textContent = 'Press keys…'; REC.btn = b; }
  }
  document.documentElement.style.setProperty('--accent', S.theme.a);
  document.documentElement.style.setProperty('--accent2', S.theme.b);
  document.getElementById('side-foot').textContent = 'Vanta Early Beta';
  applySearch();
  main.scrollTop = keepScroll;
  spy();
  paintWalls();
}

function applySearch() {
  const q = qEl.value.trim().toLowerCase();
  let any = false;
  for (const sec of main.querySelectorAll('section')) {
    let secHit = false;
    for (const g of sec.querySelectorAll('.group')) {
      let gHit = false;
      for (const r of g.querySelectorAll('.row')) {
        const hit = !q || r.dataset.search.includes(q);
        r.hidden = !hit; r.classList.toggle('match', !!q && hit);
        gHit = gHit || hit;
      }
      g.hidden = !gHit; secHit = secHit || gHit;
    }
    sec.hidden = !secHit; any = any || secHit;
  }
  main.querySelector('.no-results').hidden = any;
}
qEl.addEventListener('input', () => { applySearch(); main.scrollTop = 0; spy(); });

function spy() {
  let current = '';
  for (const sec of main.querySelectorAll('section:not([hidden])')) if (sec.offsetTop - main.scrollTop < 140) current = sec.id;
  if (!current) { const f = main.querySelector('section:not([hidden])'); current = f ? f.id : ''; }
  nav.querySelectorAll('a').forEach((a) => a.classList.toggle('active', a.dataset.nav === current));
}
main.addEventListener('scroll', spy);

let toastTimer;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2200);
}

async function refresh() { S = await api.get(); render(); }
const paintWalls = (all) => window.vantaColors.paint(main, { all: all || S.settings.ntpWallColors, theme: S.theme, base: S.themeBg, light: S.themeLight });
if (api) window.vantaColors.bind(main, {
  onLive: (id, c) => paintWalls({ ...S.settings.ntpWallColors, [id]: c }),
  onSave: async (id, colors) => { await api.action('wallColors', { id, colors }); await refresh(); },
});

// ── Import wizard (state lives here so re-renders keep your choices) ──
const IMP = { sources: null, sel: '', preview: null, loading: false, bookmarks: true, history: true, busy: false, result: null };
const BROWSER_COLORS = { 'Google Chrome': '#4285f4', 'Microsoft Edge': '#0ea5e9', Brave: '#fb542b', Firefox: '#ff7139', Opera: '#ff1b2d', 'Opera GX': '#fa1e4e', Vivaldi: '#ef3939', Chromium: '#6b8afd' };
function importPanel() {
  if (!IMP.sources) return '<div class="empty">Looking for browsers on this PC…</div>';
  if (!IMP.sources.length) return '<div class="empty">No other browsers found. You can still import an exported bookmarks file below.</div>';
  const src = IMP.sources.find((s) => s.id === IMP.sel);
  const p = IMP.preview;
  const count = (n) => (IMP.loading ? '…' : n == null ? '—' : fmt(n));
  const histNote = p && p.error === 'in-use' ? `<div class="imp-warn">Close ${esc(src.browser)} to import history — it keeps that file locked while open.</div>` : '';
  const can = src && !IMP.busy && (IMP.bookmarks || IMP.history);
  return `<div class="imp">
    <div class="imp-sources">${IMP.sources.map((s) => `<button class="imp-src${s.id === IMP.sel ? ' on' : ''}" data-imp-src="${esc(s.id)}" aria-label="${esc(s.label)}" aria-pressed="${s.id === IMP.sel}">
      <i style="background:${BROWSER_COLORS[s.browser] || '#8b6cff'}">${esc(s.browser.replace(/^(Google|Microsoft) /, '').charAt(0))}</i>
      <span><b>${esc(s.browser)}</b>${s.label !== s.browser ? `<small>${esc(s.label.slice(s.browser.length + 3))}</small>` : ''}</span></button>`).join('')}</div>
    ${src ? `<div class="checks imp-checks">
      <label class="check"><input type="checkbox" id="imp-bm" ${IMP.bookmarks ? 'checked' : ''}> Bookmarks <span class="muted">${count(p && p.bookmarks)}</span></label>
      <label class="check"><input type="checkbox" id="imp-hist" ${IMP.history ? 'checked' : ''}> History <span class="muted">${count(p && p.history)}</span></label>
    </div>${histNote}
    <div class="btns"><button class="btn primary" id="imp-run" ${can ? '' : 'disabled'}>${IMP.busy ? 'Importing…' : 'Import'}</button></div>` : '<div class="empty">Pick a browser above.</div>'}
    ${IMP.result ? `<div class="imp-result ${IMP.result.ok ? 'ok' : 'bad'}">${esc(IMP.result.message)}</div>` : ''}
    <div class="imp-note">Passwords and cookies can’t be brought over: Chrome and Edge lock them so only they can read them. Sign in to sites again, or use your password manager.</div>
  </div>`;
}
async function loadImportSources() {
  IMP.sources = await api.action('importSources');
  if (!IMP.sel && IMP.sources.length) await selectSource(IMP.sources[0].id); else render();
}
async function selectSource(id) {
  IMP.sel = id; IMP.preview = null; IMP.loading = true; IMP.result = null;
  render();
  const p = await api.action('importPreview', id);
  if (IMP.sel !== id) return;
  IMP.preview = p; IMP.loading = false;
  if (p && p.bookmarks === 0) IMP.bookmarks = false; else IMP.bookmarks = true;
  IMP.history = !!(p && p.history);
  render();
}
async function set(key, value) {
  const ok = await api.set(key, value);
  if (!ok) toast('That value isn’t allowed');
  await refresh();
}
const ACTION_TOASTS = {
  vpnRemove: 'Server removed', desktopShortcut: 'Vanta is on your desktop', vpnScan: 'Scan finished',
  safetyFixShields: 'Protections turned back on', safetyEnable: 'Automatic updates are on', exceptionRemove: 'Removed',
  removeShieldsDown: 'Shields are back up for that site', clearPermissions: 'Permissions forgotten', removePermission: 'Permission forgotten',
  resetStats: 'Stats reset', resetSettings: 'Settings reset to defaults', exportBookmarks: 'Bookmarks exported', chooseDownloadDir: 'Download folder changed',
  resetDownloadDir: 'Using the default Downloads folder', clearData: 'Browsing data cleared', importBookmarks: 'Import finished',
};

// Profiles: rename on change, add from the little form.
main.addEventListener('change', async (e) => {
  const an = e.target.closest('[data-app-name]');
  if (an) { if (an.value.trim()) { await api.action('appSet', { id: an.dataset.appName, key: 'name', value: an.value }); toast('App renamed'); } await refresh(); return; }
  const wn = e.target.closest('[data-ws-name]');
  if (wn) { if (wn.value.trim()) { await api.action('wsRename', { id: wn.dataset.wsName, name: wn.value }); toast('Workspace renamed'); } await refresh(); return; }
  const inp = e.target.closest('[data-profile-name]');
  if (!inp) return;
  const name = inp.value.trim();
  if (!name) { await refresh(); return; }
  await api.action('profileRename', { id: inp.dataset.profileName, name });
  toast('Profile renamed');
  await refresh();
});
main.addEventListener('submit', async (e) => {
  if (e.target.id === 'vpn-add') {
    e.preventDefault();
    const v = (id) => document.getElementById(id).value;
    const btn = document.getElementById('vpn-submit');
    btn.disabled = true; btn.textContent = 'Checking the server…';
    const r = await api.action('vpnAdd', { name: v('vpn-name'), type: v('vpn-type'), host: v('vpn-host'), port: v('vpn-port').trim(), user: v('vpn-user'), pass: v('vpn-pass'), use: true });
    if (r && r.ok) { toast('Server added. The VPN is on.'); await refresh(); return; }
    toast((r && r.error) || 'Couldn’t add that server');
    btn.disabled = false; btn.innerHTML = `${icon('plus')} Add and turn on`;
    return;
  }
  if (e.target.id !== 'pf-add') return;
  e.preventDefault();
  const inp = document.getElementById('pf-new');
  const r = await api.action('profileAdd', inp.value);
  if (r && r.ok) toast(`Created “${inp.value.trim()}” — it’s opening in a new window`);
  else toast((r && r.error) || 'Couldn’t add that profile');
  await refresh();
});
// Color pickers (custom accent) apply as you drag; text fields on change.
let colorTimer = 0;
main.addEventListener('input', (e) => {
  const c = e.target.closest('[data-color]');
  if (!c) return;
  const code = c.parentElement.querySelector('code');
  if (code) code.textContent = c.value;
  clearTimeout(colorTimer);
  colorTimer = setTimeout(() => api.set(c.dataset.color, c.value), 120);
});
main.addEventListener('change', async (e) => {
  const c = e.target.closest('[data-color]');
  if (c) { clearTimeout(colorTimer); await set(c.dataset.color, c.value); return; }
  const t = e.target.closest('[data-text]');
  if (t) { await set(t.dataset.text, t.value.trim()); toast('Saved'); }
});
main.addEventListener('click', async (e) => {
  const tg = e.target.closest('[data-toggle]');
  if (tg) { const k = tg.dataset.toggle; await set(k, !S.settings[k]); return; }
  const sw = e.target.closest('[data-set]');
  if (sw) {
    const k = sw.dataset.set;
    const v = typeof S.settings[k] === 'number' ? Number(sw.dataset.value) : sw.dataset.value;
    await set(k, v);
    return;
  }
  if (e.target.id === 'sc-run') { await runSafetyCheck(); return; }
  const pfPic = e.target.closest('[data-pf-pic]');
  if (pfPic) { openPicEditor(pfPic.dataset.pfPic); return; }
  const scKey = e.target.closest('.sc-key');
  if (scKey) { startShortcutRecording(scKey); return; }
  if (REC.btn) stopShortcutRecording();
  const go = e.target.closest('[data-goto]');
  if (go) { const sec = document.getElementById(go.dataset.goto); if (sec) main.scrollTo({ top: sec.offsetTop - 24, behavior: 'smooth' }); return; }
  if (e.target.id === 'css-save') { await set('customCss', document.getElementById('custom-css').value); toast('Custom CSS applied'); return; }
  if (e.target.id === 'show-license') { const l = document.getElementById('license-text'); l.hidden = !l.hidden; e.target.textContent = l.hidden ? 'View license' : 'Hide license'; return; }
  if (e.target.id === 'css-clear') { await set('customCss', ''); toast('Custom CSS cleared'); return; }
  if (e.target.id === 'fl-add') {
    e.target.disabled = true; e.target.textContent = 'Checking…';
    const r = await api.action('filterAdd', document.getElementById('fl-url').value);
    toast(r && r.ok ? 'List added' : (r && r.error) || 'Couldn’t add that list');
    if (r && r.ok) await refresh(); else { e.target.disabled = false; e.target.textContent = 'Add'; }
    return;
  }
  if (e.target.id === 'fl-save') { await api.action('filterMine', document.getElementById('fl-mine').value); toast('Rules saved'); await refresh(); return; }
  const act = e.target.closest('[data-action]');
  if (act) {
    const name = act.dataset.action;
    const arg = act.dataset.arg ? JSON.parse(act.dataset.arg) : undefined;
    act.disabled = true;
    if (name === 'clearBloat') act.textContent = 'Clearing…';
    if (name === 'updateFilters' || name === 'extCheckUpdates') act.textContent = name === 'extCheckUpdates' ? 'Checking…' : 'Updating…';
    const r = await api.action(name, arg);
    if (name === 'updateFilters') toast(r && r.ok ? 'Filter lists updated' : `Update failed${r && r.error ? `: ${r.error}` : ''}`);
    else if (name === 'uploadFont') { if (r && r.ok) toast(`Now using “${r.name}”`); else if (r && r.error) toast(r.error); }
    else if (name === 'clearBloat') toast(r && r.ok ? (r.freed >= 1048576 ? `Cleared ${fmtBytes(r.freed)} of bloat` : 'Already clean. Nothing to clear.') : 'Couldn’t clear everything. Try again.');
    else if (name === 'removeFont') { if (r) toast('Font removed'); }
    else if (name === 'vpnApp') { if (r && r.error) toast(r.error); }
    else if (name === 'vpnAddLocal') toast(r && r.ok ? 'Added. The VPN is on.' : (r && r.error) || 'Couldn’t add it');
    else if (name === 'uploadWallpaper' && r && r.ok) toast('Wallpaper set');
    else if ((name === 'extImportFolder' || name === 'extImportFile') && r && r.ok) toast(`Added “${r.name}”`);
    else if (name === 'removeWallpaper' && r) toast('Wallpaper removed');
    else if (name === 'resetLook' && r) toast('Look reset to default');
    else if (name === 'profileOpen' && r) toast('Opening that profile in its own window…');
    else if (name === 'profileDelete' && r && r.ok) toast('Profile deleted');
    else if (name === 'exportAllData' && r && r.ok) toast(r.passwords ? 'Your data was exported, with your passwords. Keep that folder safe.' : r.passwordsFailed ? 'Your data was exported, but your saved passwords couldn’t be opened, so they aren’t in it.' : 'Your data was exported');
    else if (name === 'deleteAllData' && r && r.ok) toast('Restarting Vanta to delete your data…');
    else if (name === 'extCheckUpdates') { act.textContent = 'Check for updates'; if (r) toast(r.error || r.message); }
    else if (r && r.error) toast(r.error);
    else if (r && ACTION_TOASTS[name]) toast(ACTION_TOASTS[name]);
    await refresh();
    if (act.dataset.sc && !['installUpdate', 'openPasswords', 'openHelloSettings', 'openWindowsSecurity'].includes(name)) await runSafetyCheck(); // show the fix took
    return;
  }
  const srcBtn = e.target.closest('[data-imp-src]');
  if (srcBtn) { if (!IMP.busy) await selectSource(srcBtn.dataset.impSrc); return; }
  if (e.target.id === 'imp-run' && !IMP.busy) {
    IMP.busy = true; IMP.result = null; render();
    let r;
    try { r = await api.action('importRun', { sourceId: IMP.sel, bookmarks: IMP.bookmarks, history: IMP.history }); } catch (err) { r = { ok: false, message: `Import failed: ${err.message}` }; }
    IMP.busy = false; IMP.result = r || { ok: false, message: 'Import failed' };
    toast(IMP.result.message);
    await refresh();
    return;
  }
  if (e.target.id === 'imp-html') {
    const r = await api.action('importHtml');
    if (r) { IMP.result = r; toast(r.message); }
    await refresh();
    return;
  }
  if (e.target.id === 'clear-btn') {
    const v = (id) => document.getElementById(id).checked;
    const r = await api.action('clearData', { history: v('c-history'), cookies: v('c-cookies'), cache: v('c-cache'), downloads: v('c-downloads') });
    if (r) toast(ACTION_TOASTS.clearData);
    await refresh();
  }
});
main.addEventListener('change', async (e) => {
  if (e.target.id === 'imp-bm') { IMP.bookmarks = e.target.checked; render(); return; }
  if (e.target.id === 'imp-hist') { IMP.history = e.target.checked; render(); return; }
  const sel = e.target.closest('[data-select]');
  if (!sel) return;
  const key = sel.dataset.select;
  const cur = typeof S.settings[key];
  await set(key, cur === 'number' ? Number(sel.value) : cur === 'boolean' ? sel.value === 'true' : sel.value);
});
nav.addEventListener('click', (e) => {
  const a = e.target.closest('a');
  if (!a) return;
  e.preventDefault();
  qEl.value = ''; applySearch();
  const sec = document.getElementById(a.dataset.nav);
  if (sec) main.scrollTo({ top: sec.offsetTop - 24, behavior: 'smooth' });
});
document.addEventListener('keydown', (e) => {
  if (e.key === '/' && document.activeElement !== qEl) { e.preventDefault(); qEl.focus(); }
  if (e.key === 'Escape' && document.activeElement === qEl) { qEl.value = ''; applySearch(); qEl.blur(); }
});

(async () => {
  if (!api) { main.innerHTML = '<div class="no-results">Settings can only be opened from Vanta.</div>'; return; }
  await refresh();
  window.vanta.onSettingsChanged(() => refresh());
  const target = location.hash.slice(1);
  if (target) { const sec = document.getElementById(target); if (sec) main.scrollTop = sec.offsetTop - 24; spy(); }
  loadImportSources();
})();
