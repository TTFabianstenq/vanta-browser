/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
const ask = window.vanta && window.vanta.passwords;
const pw = ask && ((name, arg) => ask(name, arg).catch((e) => { toast(String(e.message || e).replace(/^Error invoking remote method '[^']*': (Error: )?/, '')); throw e; }));
const $ = (s) => document.querySelector(s);
const content = $('#content');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const P = {
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6A17 17 0 0 0 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M10.8 12.2L20 3M16 7l3 3M14 9l2 2"/>',
  dice: '<rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="9" cy="9" r="1"/><circle cx="15" cy="15" r="1"/><circle cx="15" cy="9" r="1"/><circle cx="9" cy="15" r="1"/>',
};
const icon = (n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${P[n]}</svg>`;
const HUES = [262, 200, 330, 160, 30, 220, 290, 180, 0, 120];
const hue = (s) => HUES[[...s].reduce((a, c) => a + c.charCodeAt(0), 0) % HUES.length];

let D = null;
let filter = '';
let health = '';
let breachBusy = false;
const agoText = (t) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} days ago`;
};
const revealed = new Map(); // id -> password (cleared after 30 s)

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
}

const HOWTO = [
  ['Google Chrome', '#4285f4', 'chrome://password-manager/settings', 'Click <b>Export passwords</b>, then <b>Download file</b>.'],
  ['Microsoft Edge', '#0ea5e9', 'edge://wallet/passwords', 'Open the <b>⋯</b> menu next to “Saved passwords” and choose <b>Export passwords</b>.'],
  ['Brave', '#fb542b', 'brave://password-manager/settings', 'Click <b>Export passwords</b>, then <b>Download file</b>.'],
  ['Firefox', '#ff7139', 'about:logins', 'Open the <b>⋯</b> menu (top right) and choose <b>Export passwords</b>.'],
];
const howtoHtml = () => `<div class="howto">${HOWTO.map(([name, color, addr, step]) => `<div class="how">
  <b><i style="background:${color}">${esc(name.replace(/^(Google|Microsoft) /, '').charAt(0))}</i>${esc(name)}</b>
  <ol><li>In ${esc(name)}, go to <code>${esc(addr)}</code></li><li>${step}</li><li>Come back here and click <b>Import…</b></li></ol></div>`).join('')}</div>
  <div class="warnbox">The exported file holds your passwords as plain text. After importing, Vanta offers to delete it for you.</div>`;

function render() {
  const all = D.entries;
  $('#count').textContent = `${all.length} saved`;
  if (D.error) { content.innerHTML = `<div class="warnbox">${esc(D.error)} The old file was kept next to the new one.</div>`; return; }
  if (!D.available) { content.innerHTML = '<div class="warnbox">Encryption isn’t available on this system, so Vanta can’t store passwords safely.</div>'; return; }
  const weak = all.filter((e) => e.weak).length;
  const reused = all.filter((e) => e.reused).length;
  const breached = all.filter((e) => e.breached).length;
  const B = D.breach || {};
  const checking = B.running || breachBusy;
  const breachNote = checking ? 'Checking your passwords against known data breaches…'
    : !B.checkedAt ? 'Not checked against data breaches yet.'
      : `Checked against data breaches ${agoText(B.checkedAt)}${B.unchecked ? ` · ${B.unchecked} new or changed since` : ''}.`;
  const q = filter.toLowerCase();
  const list = all.filter((e) => (!q || `${e.host} ${e.username} ${e.note}`.toLowerCase().includes(q)) && (!health || e[health]));

  const settingsGroup = `<div class="group"><div class="group-title">Settings</div>
    <div class="row"><div class="txt"><div class="label">Fill passwords automatically</div><div class="desc">Shows your saved accounts when you click a sign-in field. Nothing is filled until you pick one.</div></div>
      <button class="switch" role="switch" aria-checked="${D.autofill}" data-setting="autofillPasswords" aria-label="Fill passwords automatically"></button></div>
    <div class="row"><div class="txt"><div class="label">Offer to save passwords</div><div class="desc">Asks after you sign in. Never in private tabs.</div></div>
      <button class="switch" role="switch" aria-checked="${D.offerSave}" data-setting="offerSavePasswords" aria-label="Offer to save passwords"></button></div>
    <div class="row"><div class="txt"><div class="label">Warn about breached passwords</div><div class="desc">Checks new passwords, and all of them about once a week, against Have I Been Pwned’s list of leaked passwords. Only the first 5 characters of a scrambled (hashed) form of each password are sent, never the password itself.</div></div>
      <button class="switch" role="switch" aria-checked="${!!B.auto}" data-setting="breachAlerts" aria-label="Warn about breached passwords"></button></div>
    <div class="row"><div class="txt"><div class="label">Warn when I type a saved password on another site</div><div class="desc">If you type a password you saved for one site into a different one, Vanta warns you. That’s often a sign of a fake sign-in page.</div></div>
      <button class="switch" role="switch" aria-checked="${!!D.reuseWarn}" data-setting="pwReuseWarn" aria-label="Warn when I type a saved password on another site"></button></div>
    ${D.never.length ? `<div class="row block"><div class="txt"><div class="label">Never save on</div></div><div class="list">${D.never.map((o) => `<div class="item"><span>${esc(o.replace(/^https?:\/\//, ''))}</span><button class="x" data-never="${esc(o)}" title="Remove">✕</button></div>`).join('')}</div></div>` : ''}
    <div class="row"><div class="txt"><div class="label">Export passwords</div><div class="desc">A .csv file other browsers and password managers can import.</div></div><button class="btn" id="b-export">Export…</button></div>
    ${all.length ? '<div class="row"><div class="txt"><div class="label">Delete all saved passwords</div></div><button class="btn danger" id="b-wipe">Delete all…</button></div>' : ''}
  </div>`;

  if (!all.length) {
    content.innerHTML = `<div class="group"><div class="empty-state">
      <div class="big">${icon('key')}</div><h2>No saved passwords yet</h2>
      <p>Bring them over from your old browser, or let Vanta save them as you sign in. They’re encrypted with your Windows account and never leave this PC.</p>
      <div class="btns" style="justify-content:center"><button class="btn primary" id="b-import2">Import passwords file…</button></div></div>
      <div style="padding:6px 18px 18px">${howtoHtml()}</div></div>${settingsGroup}`;
    return;
  }

  content.innerHTML = `
    <div class="health">
      ${B.checkedAt ? `<span class="chip ${breached ? 'bad' : 'good'}${health === 'breached' ? ' on' : ''}" data-health="breached"><b>${breached}</b> in data breaches</span>` : ''}
      <span class="chip ${weak ? 'warn' : 'good'}${health === 'weak' ? ' on' : ''}" data-health="weak"><b>${weak}</b> weak</span>
      <span class="chip ${reused ? 'warn' : 'good'}${health === 'reused' ? ' on' : ''}" data-health="reused"><b>${reused}</b> reused</span>
      ${health ? '<span class="chip" data-health="">Show all</span>' : ''}
      <span class="breach-note">${esc(breachNote)}</span>
      <button class="btn small" id="b-breach"${checking ? ' disabled' : ''}>${checking ? 'Checking…' : 'Check now'}</button>
    </div>
    ${breached && health !== 'breached' ? `<div class="breachbox">${breached === 1 ? 'One of your passwords has' : `${breached} of your passwords have`} appeared in a data breach, so attackers may try ${breached === 1 ? 'it' : 'them'}. Change ${breached === 1 ? 'it' : 'them'} on ${breached === 1 ? 'that site' : 'those sites'}, using a new password for each. <a href="#" data-health="breached">Show ${breached === 1 ? 'it' : 'them'}</a></div>` : ''}
    <div class="group pw-list">${list.length ? list.map((e) => {
    const shown = revealed.get(e.id);
    return `<div class="item" data-id="${esc(e.id)}">
      <div class="fav" style="background:hsl(${hue(e.site)} 55% 38%)">${esc(e.site.charAt(0).toUpperCase())}</div>
      <div class="site"><b>${esc(e.host)}</b>${e.note ? `<small>${esc(e.note)}</small>` : ''}</div>
      <div class="user">${e.username ? esc(e.username) : '<small>(no username)</small>'}</div>
      <div class="secret">${shown != null ? esc(shown) : `<span class="dots">${'•'.repeat(Math.min(e.length, 12))}</span>`}${e.breached ? `<span class="tag breached" title="Seen ${Number(e.breached).toLocaleString()} time${e.breached === 1 ? '' : 's'} in data breaches">breached</span>` : ''}${e.weak ? '<span class="tag weak">weak</span>' : ''}${e.reused ? '<span class="tag reused">reused</span>' : ''}</div>
      <div class="acts">
        <button class="ib" data-act="reveal" title="${shown != null ? 'Hide' : 'Show'} password">${icon(shown != null ? 'eyeOff' : 'eye')}</button>
        <button class="ib" data-act="copyUsername" title="Copy username">${icon('user')}</button>
        <button class="ib" data-act="copyPassword" title="Copy password">${icon('copy')}</button>
        <button class="ib" data-act="edit" title="Edit">${icon('edit')}</button>
        <button class="ib danger" data-act="remove" title="Delete">${icon('trash')}</button>
      </div></div>`;
  }).join('') : '<div class="empty" style="padding:18px">No passwords match.</div>'}</div>
    <details class="group" style="padding:14px 18px"><summary style="cursor:pointer;color:var(--muted)">How to import passwords from another browser</summary><div style="margin-top:12px">${howtoHtml()}</div></details>
    ${settingsGroup}`;
}

async function refresh() { D = await pw('list'); render(); }

function openEditor(entry) {
  const m = $('#modal');
  m.innerHTML = `<div class="dialog" role="dialog" aria-modal="true">
    <h3>${entry ? 'Edit password' : 'Add password'}</h3>
    <label class="field">Website<input id="e-origin" placeholder="https://example.com" spellcheck="false"></label>
    <label class="field">Username<input id="e-user" spellcheck="false" autocomplete="off"></label>
    <label class="field">Password<div class="pwrow"><input id="e-pass" type="password" autocomplete="new-password" spellcheck="false" placeholder="${entry ? 'Leave empty to keep the current password' : ''}">
      <button class="ib" id="e-show" title="Show">${icon('eye')}</button><button class="ib" id="e-gen" title="Generate a strong password">${icon('dice')}</button></div></label>
    <label class="field">Note<textarea id="e-note" maxlength="2000"></textarea></label>
    <div class="err" id="e-err"></div>
    <div class="btns"><button class="btn" id="e-cancel">Cancel</button><button class="btn primary" id="e-save">Save</button></div>
  </div>`;
  m.hidden = false;
  $('#e-origin').value = entry ? entry.origin : '';
  $('#e-user').value = entry ? entry.username : '';
  $('#e-note').value = entry ? entry.note || '' : '';
  const close = () => { m.hidden = true; m.innerHTML = ''; };
  $('#e-cancel').onclick = close;
  m.onmousedown = (e) => { if (e.target === m) close(); };
  $('#e-show').onclick = () => { const i = $('#e-pass'); i.type = i.type === 'password' ? 'text' : 'password'; };
  $('#e-gen').onclick = async () => { const i = $('#e-pass'); i.value = await pw('generate', 20); i.type = 'text'; };
  $('#e-save').onclick = async () => {
    let origin = $('#e-origin').value.trim();
    if (origin && !/^https?:\/\//i.test(origin)) origin = `https://${origin}`;
    const r = await pw('save', { id: entry ? entry.id : null, origin, username: $('#e-user').value, password: $('#e-pass').value, note: $('#e-note').value });
    if (!r || !r.ok) { $('#e-err').textContent = (r && r.message) || 'Couldn’t save'; return; }
    close(); toast('Saved'); revealed.delete(entry && entry.id); await refresh();
  };
  setTimeout(() => (entry ? $('#e-pass') : $('#e-origin')).focus(), 0);
}

async function doImport() {
  const r = await pw('import');
  if (!r) return;
  toast(r.message);
  await refresh();
}

document.addEventListener('click', async (e) => {
  const t = e.target;
  if (t.closest('#b-add')) return openEditor(null);
  if (t.closest('#b-import') || t.closest('#b-import2')) return doImport();
  if (t.closest('#b-export')) { const r = await pw('export'); if (r === true) toast('Passwords exported'); else if (r && r.error) toast(r.error); return; }
  if (t.closest('#b-breach')) {
    breachBusy = true; render();
    const r = await pw('checkBreaches');
    breachBusy = false;
    if (!r || !r.ok) toast((r && r.error) || 'Couldn’t check right now');
    else toast(r.breached ? `${r.breached} password${r.breached === 1 ? '' : 's'} found in data breaches` : 'None of your passwords are in known data breaches');
    await refresh(); return;
  }
  if (t.closest('#b-wipe')) { if (await pw('removeAll')) { toast('All passwords deleted'); revealed.clear(); await refresh(); } return; }
  const sw = t.closest('[data-setting]');
  if (sw) { await pw('setting', { key: sw.dataset.setting, value: sw.getAttribute('aria-checked') !== 'true' }); await refresh(); return; }
  const nv = t.closest('[data-never]');
  if (nv) { await pw('removeNever', nv.dataset.never); await refresh(); return; }
  const hc = t.closest('[data-health]');
  if (hc) { e.preventDefault(); health = health === hc.dataset.health ? '' : hc.dataset.health; render(); return; }
  const act = t.closest('[data-act]');
  if (!act) return;
  const id = act.closest('[data-id]').dataset.id;
  const entry = D.entries.find((x) => x.id === id);
  switch (act.dataset.act) {
    case 'reveal':
      if (revealed.has(id)) { revealed.delete(id); render(); break; }
      act.disabled = true;
      { const p = await pw('reveal', id); act.disabled = false;
        if (p == null) { toast('Not verified — password stays hidden'); break; }
        revealed.set(id, p); render();
        setTimeout(() => { if (revealed.delete(id)) render(); }, 30000); }
      break;
    case 'copyUsername': if (await pw('copyUsername', id)) toast('Username copied'); break;
    case 'copyPassword': if (await pw('copyPassword', id)) toast('Password copied · clipboard clears in 30 s'); else toast('Not verified — nothing copied'); break;
    case 'edit': openEditor(entry); break;
    case 'remove':
      if (!confirm(`Delete the saved password for ${entry.username || 'this account'} on ${entry.host}?`)) break;
      await pw('remove', id); revealed.delete(id); toast('Deleted'); await refresh(); break;
    default:
  }
});
$('#q').addEventListener('input', (e) => { filter = e.target.value; render(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#modal').hidden) { $('#modal').hidden = true; $('#modal').innerHTML = ''; } });

(async () => {
  if (!pw) { content.innerHTML = '<div class="empty">Passwords can only be opened from Vanta.</div>'; return; }
  try {
    const s = await window.vanta.stats();
    if (s && s.theme) { document.documentElement.style.setProperty('--accent', s.theme.a); document.documentElement.style.setProperty('--accent2', s.theme.b); }
  } catch { /* default colours */ }
  await refresh();
  window.vanta.onSettingsChanged(() => refresh());
})();
