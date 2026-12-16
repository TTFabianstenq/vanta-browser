// Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT
// Receives feedback sent from Vanta's "Send feedback" card and stores each one as a JSON file in the
// project's Blob store (feedback/<date>/<kind>-<random>.json). IP addresses are not stored.
const { put } = require('@vercel/blob');
const crypto = require('crypto');

const recent = new Map(); // best-effort flood protection, per server instance: scrambled IP -> send times (last 10 minutes)
const WINDOW = 10 * 60 * 1000;
const SALT = crypto.randomBytes(32); // random per server instance, never stored: the scrambled IPs can't be turned back
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.statusCode = 405; return res.end('POST only'); }
  // The IP address is only kept scrambled (salted hash), briefly, in this server's memory, and never stored.
  const ip = crypto.createHmac('sha256', SALT).update(String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown').digest('hex').slice(0, 32);
  const now = Date.now();
  for (const [k, v] of recent) if (now - v[v.length - 1] >= WINDOW) recent.delete(k);
  const times = (recent.get(ip) || []).filter((t) => now - t < WINDOW);
  if (times.length >= 6) { res.statusCode = 429; return res.end('Too many messages, try again later'); }
  times.push(now); recent.set(ip, times);
  if (recent.size > 5000) recent.clear();

  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = null; } }
  if (!b || typeof b !== 'object') { res.statusCode = 400; return res.end('Bad request'); }
  const kind = ['bug', 'idea', 'other'].includes(b.kind) ? b.kind : 'other';
  const message = typeof b.message === 'string' ? b.message.trim().slice(0, 5000) : '';
  if (message.length < 3) { res.statusCode = 400; return res.end('Message missing'); }
  const email = typeof b.email === 'string' && EMAIL.test(b.email.trim()) ? b.email.trim().slice(0, 200) : '';
  const i = b.info && typeof b.info === 'object' ? b.info : null;
  const info = i ? { version: String(i.version || '').slice(0, 40), os: String(i.os || '').slice(0, 80), arch: String(i.arch || '').slice(0, 20) } : null;
  const at = new Date().toISOString();
  try {
    await put(`feedback/${at.slice(0, 10)}/${kind}.json`, JSON.stringify({ at, kind, message, email, info }, null, 2), {
      access: 'public', addRandomSuffix: true, contentType: 'application/json; charset=utf-8',
    });
  } catch (e) {
    console.error('feedback store failed', e && e.message);
    res.statusCode = 500; return res.end('Could not store feedback');
  }
  res.setHeader('Content-Type', 'application/json');
  return res.end('{"ok":true}');
};
