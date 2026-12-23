/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
// Which parts of a YouTube video are sponsor messages and such, from SponsorBlock (https://sponsor.ajay.app, data
// under CC BY-NC-SA 4.0), where viewers mark them. Only the first four letters of the video id's fingerprint are
// sent: thousands of videos share those, so SponsorBlock can't tell which one you're watching.
const crypto = require('crypto');
const KINDS = { sponsor: 'sponsor', selfpromo: 'self-promotion', interaction: 'like & subscribe reminder', intro: 'intro', outro: 'end cards' };
const SERVER = 'https://sponsor.ajay.app';
const ID = /^[\w-]{11}$/;

/** The answer for one video, checked: [{ from, to, kind }] sorted by time. */
function pick(list, id) {
  const v = Array.isArray(list) ? list.find((x) => x && x.videoID === id) : null;
  const out = [];
  for (const s of (v && Array.isArray(v.segments) ? v.segments : []).slice(0, 200)) {
    const [from, to] = Array.isArray(s && s.segment) ? s.segment : [];
    if (!Object.prototype.hasOwnProperty.call(KINDS, s && s.category) || s.actionType !== 'skip') continue;
    if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to - from < 0.5 || to > 1e6) continue;
    out.push({ from, to, kind: s.category });
  }
  return out.sort((a, b) => a.from - b.from);
}
class Segments {
  constructor(fetchImpl) { this.fetch = fetchImpl; this.seen = new Map(); }
  async get(id) {
    if (!ID.test(id)) return [];
    const old = this.seen.get(id);
    if (old && Date.now() - old.at < 3600e3) return old.list;
    const part = crypto.createHash('sha256').update(id).digest('hex').slice(0, 4);
    const stop = new AbortController(); const t = setTimeout(() => stop.abort(), 8000);
    try {
      const res = await this.fetch(`${SERVER}/api/skipSegments/${part}?categories=${encodeURIComponent(JSON.stringify(Object.keys(KINDS)))}&actionTypes=${encodeURIComponent('["skip"]')}`, { signal: stop.signal, credentials: 'omit', cache: 'no-store' });
      const list = res.status === 404 ? [] : res.ok ? pick(await res.json(), id) : null;
      if (!list) return [];
      if (this.seen.size > 300) this.seen.clear();
      this.seen.set(id, { at: Date.now(), list });
      return list;
    } catch { return []; } finally { clearTimeout(t); }
  }
}
module.exports = { Segments, pick, KINDS };
