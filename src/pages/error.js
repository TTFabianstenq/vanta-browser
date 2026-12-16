/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
const p = new URLSearchParams(location.search);
const code = p.get('code') || '';
const desc = p.get('desc') || '';
const url = p.get('url') || '';
const $ = (s) => document.querySelector(s);
let host = url;
try { host = new URL(url).host; } catch { /* ignore */ }

$('#url').textContent = url;
$('#code').textContent = desc ? `${desc} (${code})` : code;

const danger = p.get('danger');
const target = (p.get('target') || '').replace(/[^a-z0-9.-]/gi, '');
if (danger === 'lookalike' && target) {
  document.body.classList.add('danger');
  document.title = 'Check the address';
  $('.glyph').textContent = '⚠';
  $('#title').textContent = `Did you mean ${target}?`;
  $('#msg').textContent = `${host} looks a lot like ${target}, but it’s a different site. Scammers use addresses like this to trick you into typing your password or card details. If you meant to go to ${target}, use the button below.`;
  $('#code').textContent = 'Vanta checked this address on your PC. Nothing was sent anywhere.';
  $('#back').textContent = `Go to ${target}`;
  $('#back').className = '';
  $('#back').onclick = () => location.replace(`https://${target}/`);
  $('#retry').textContent = `Continue to ${host}`;
  $('#retry').className = 'ghost';
  $('.row').append($('#retry'));
} else if (danger) {
  document.body.classList.add('danger');
  document.title = danger === 'phishing' ? 'Deceptive site blocked' : 'Dangerous site blocked';
  $('.glyph').textContent = '⚠';
  $('#title').textContent = danger === 'phishing' ? 'This site may try to scam you' : 'This site may harm your PC';
  $('#msg').textContent = danger === 'phishing'
    ? `${host} is on a public list of scam (phishing) sites. Sites like this pretend to be your bank, a shop or a service you use, to steal your passwords or card details.`
    : `${host} is on a public list of sites that spread malware: programs that can steal your data or damage your PC.`;
  $('#code').textContent = 'Vanta blocked it. Checked on your PC against public lists (URLhaus, Phishing Army); the sites you visit aren’t sent anywhere.';
  $('#back').textContent = 'Go back to safety';
  $('#back').className = '';
  $('#retry').textContent = 'Open anyway (not recommended)';
  $('#retry').className = 'ghost';
  $('.row').append($('#retry'));
} else if (p.get('https')) {
  $('#title').textContent = 'This site doesn’t support a secure connection';
  $('#msg').textContent = `HTTPS-Only mode tried to upgrade ${host} but it has no working HTTPS. If you continue, the connection will NOT be encrypted. Vanta will allow plain HTTP for this site until you restart.`;
  $('#retry').textContent = 'Continue to HTTP site';
} else if (code === 'crash') {
  $('#title').textContent = 'This tab crashed';
  $('#msg').textContent = 'Something went wrong while displaying this page.';
  $('#retry').textContent = 'Reload';
} else if (/CERT|SSL/i.test(desc)) {
  $('#title').textContent = 'Your connection isn’t private';
  $('#msg').textContent = `The certificate presented by ${host} is not valid, so Vanta blocked the page to protect you.`;
} else if (p.get('vpn')) {
  $('#title').textContent = 'Your VPN isn’t working';
  $('#msg').textContent = 'Vanta couldn’t connect through your VPN server, so it didn’t load this page without it. Try again, pick another server from the VPN button in the toolbar, or turn the VPN off.';
} else if (/NAME_NOT_RESOLVED/.test(desc)) {
  $('#msg').textContent = `${host}’s server address could not be found. Check the spelling or your connection.`;
} else if (/INTERNET_DISCONNECTED/.test(desc)) {
  $('#title').textContent = 'You’re offline';
  $('#msg').textContent = 'Check your network connection and try again.';
} else {
  $('#msg').textContent = `${host} could not be loaded.`;
}

// Only ever navigate to real web addresses (never javascript:, file:, vanta: …).
const safe = /^https?:\/\//i.test(url);
if (!safe) $('#retry').hidden = true;
$('#retry').onclick = async () => {
  if (!safe) return;
  if (p.get('https') && window.vanta) window.vanta.allowHttp(url); // user consented to plain HTTP
  if (danger && window.vanta) await window.vanta.allowDanger(url); // user chose to open it anyway, until restart
  location.replace(url);
};
if (!(danger === 'lookalike' && target)) $('#back').onclick = () => { if (history.length > 1) history.back(); else location.replace('vanta://newtab/'); };
