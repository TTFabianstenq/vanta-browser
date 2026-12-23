/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
// The new tab page's widgets: to-do list, notes, weather and focus timer. This part keeps and checks their data and
// runs the timer, so it goes on when the page is closed.
const crypto = require('crypto');
const num = (v, min, max, d) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : d);
const text = (v, max) => (typeof v === 'string' ? v : '').slice(0, max);
const ID = /^t[a-f0-9]{8}$/;

/** Whatever is in the data file, made usable. */
function clean(w) {
  w = w && typeof w === 'object' ? w : {};
  const todo = (Array.isArray(w.todo) ? w.todo : []).filter((x) => x && ID.test(x.id) && typeof x.t === 'string' && x.t.trim()).slice(0, 100).map((x) => ({ id: x.id, t: text(x.t, 200), done: x.done === true }));
  const c = w.city; const f = w.focus && typeof w.focus === 'object' ? w.focus : {};
  const city = c && typeof c === 'object' && typeof c.name === 'string' && Math.abs(c.lat) <= 90 && Math.abs(c.lon) <= 180 ? { name: text(c.name, 80), lat: Number(c.lat), lon: Number(c.lon) } : null;
  const mins = Math.round(num(f.mins, 1, 180, 25));
  return {
    todo, note: text(w.note, 20000), city, unit: w.unit === 'f' ? 'f' : 'c',
    focus: { mins, kind: f.kind === 'break' ? 'break' : 'focus', until: num(f.until, 0, Date.now() + 181 * 60e3, 0), left: num(f.left, 0, 180 * 60e3, 0), day: text(f.day, 10), count: Math.round(num(f.count, 0, 999, 0)) },
  };
}
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

class Widgets {
  /** save(): keep the data. changed(): tell open pages. done(kind): a timer ran out. */
  constructor({ data, fetch, save, changed, done }) {
    this.w = clean(data); this.fetch = fetch; this.save = save; this.changed = changed; this.done = done; this.weather = null; this.timer = null;
    this.plan();
  }
  touch() { this.save(this.w); this.changed(); }
  view() { const f = this.w.focus; return { ...this.w, focus: { ...f, count: f.day === today() ? f.count : 0 }, now: Date.now() }; }

  plan() {
    clearTimeout(this.timer); const f = this.w.focus;
    if (!f.until) return;
    this.timer = setTimeout(() => this.finish(), Math.max(0, f.until - Date.now()));
    if (this.timer.unref) this.timer.unref();
  }
  finish() {
    const f = this.w.focus; const was = f.kind; const late = Date.now() - f.until > 60e3; // Vanta was closed when it ran out
    f.until = 0; f.left = 0;
    if (was === 'focus') { if (f.day !== today()) { f.day = today(); f.count = 0; } f.count++; f.kind = 'break'; } else f.kind = 'focus';
    this.touch();
    if (!late) this.done(was);
  }
  act(name, a) {
    const w = this.w; const f = w.focus;
    switch (name) {
      case 'todoAdd': { const t = text(a, 200).trim(); if (!t || w.todo.length >= 100) return false; w.todo.push({ id: `t${crypto.randomBytes(4).toString('hex')}`, t, done: false }); break; }
      case 'todoDone': { const x = w.todo.find((y) => y.id === a); if (!x) return false; x.done = !x.done; break; }
      case 'todoRemove': w.todo = w.todo.filter((y) => y.id !== a); break;
      case 'todoClear': w.todo = w.todo.filter((y) => !y.done); break;
      case 'note': w.note = text(a, 20000); break;
      case 'unit': w.unit = w.unit === 'c' ? 'f' : 'c'; this.weather = null; break;
      case 'cityClear': w.city = null; this.weather = null; break;
      case 'focusStart': f.until = Date.now() + (f.left || (f.kind === 'break' ? 5 : f.mins) * 60e3); f.left = 0; this.plan(); break;
      case 'focusPause': if (!f.until) return false; f.left = Math.max(1000, f.until - Date.now()); f.until = 0; this.plan(); break;
      case 'focusReset': f.until = 0; f.left = 0; f.kind = 'focus'; this.plan(); break;
      case 'focusMins': f.mins = Math.round(num(a, 1, 180, 25)); f.until = 0; f.left = 0; f.kind = 'focus'; this.plan(); break;
      default: return false;
    }
    this.touch();
    return true;
  }

  async json(url) {
    const stop = new AbortController(); const t = setTimeout(() => stop.abort(), 10000);
    try { const r = await this.fetch(url, { signal: stop.signal, credentials: 'omit' }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return await r.json(); } finally { clearTimeout(t); }
  }
  /** Finds the city you typed. Vanta never works out where you are by itself. */
  async setCity(name) {
    name = text(name, 80).trim(); if (!name) return { ok: false, error: 'Type a city.' };
    try {
      const j = await this.json(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=en&format=json&name=${encodeURIComponent(name)}`);
      const r = j && Array.isArray(j.results) && j.results[0];
      if (!r || !Number.isFinite(r.latitude) || !Number.isFinite(r.longitude)) return { ok: false, error: 'Couldn’t find that city.' };
      // About 10 km is close enough for the weather.
      this.w.city = { name: text(r.name, 80), lat: Math.round(r.latitude * 10) / 10, lon: Math.round(r.longitude * 10) / 10 }; this.weather = null; this.touch();
      return { ok: true };
    } catch { return { ok: false, error: 'No connection to the weather service.' }; }
  }
  async getWeather() {
    const c = this.w.city; if (!c) return null;
    const key = `${c.lat},${c.lon},${this.w.unit}`;
    if (this.weather && this.weather.key === key && Date.now() - this.weather.at < 30 * 60e3) return this.weather.data;
    try {
      const j = await this.json(`https://api.open-meteo.com/v1/forecast?latitude=${c.lat}&longitude=${c.lon}&current=temperature_2m,weather_code,is_day,apparent_temperature&daily=weather_code,temperature_2m_max,temperature_2m_min&forecast_days=4&timezone=auto${this.w.unit === 'f' ? '&temperature_unit=fahrenheit' : ''}`);
      const n = (v) => (Number.isFinite(v) ? Math.round(v) : null); const d = j.daily || {};
      const data = { t: n(j.current.temperature_2m), feels: n(j.current.apparent_temperature), code: n(j.current.weather_code), day: j.current.is_day !== 0, days: (Array.isArray(d.time) ? d.time : []).slice(0, 4).map((x, i) => ({ date: text(x, 10), code: n(d.weather_code[i]), hi: n(d.temperature_2m_max[i]), lo: n(d.temperature_2m_min[i]) })) };
      this.weather = { key, at: Date.now(), data }; return data;
    } catch { return this.weather && this.weather.key === key ? this.weather.data : { error: true }; }
  }
}
module.exports = { Widgets, clean };
