/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
// Looks that are only there for a while. Everything about when and what is in SEASON: change the dates here, or set
// enabled to false to switch it off for good (whoever uses one gets their old look back by itself).
// The wallpapers are drawn in pages/wallxmas.js.
const SEASON = {
  enabled: true,
  name: 'Christmas',
  from: [12, 1], to: [1, 6], // month, day; every year, both days included
  walls: ['xmaseve', 'xmastree', 'fairylights', 'fireplace', 'snowflakes'],
  themes: {
    santa: { name: 'Santa', bg: '#17080b', bg2: '#210d11', bg3: '#2c1217', bg4: '#3b1920', line: '#3d1b22', line2: '#52262f', text: '#fbeeee', muted: '#c29a9e', dim: '#85595f' },
    evergreen: { name: 'Evergreen', bg: '#07130f', bg2: '#0d1d17', bg3: '#122820', bg4: '#1a372c', line: '#1c3a2f', line2: '#28503f', text: '#ecf7f0', muted: '#93b5a5', dim: '#597868' },
    gingerbread: { name: 'Gingerbread', bg: '#1a100a', bg2: '#251810', bg3: '#312016', bg4: '#412c1f', line: '#432e20', line2: '#5a3f2c', text: '#fbeedd', muted: '#c4a486', dim: '#86694f' },
    snowday: { light: true, name: 'Snow day', bg: '#e6eef5', bg2: '#f8fbfd', bg3: '#ffffff', bg4: '#d8e4ee', line: '#d0dee9', line2: '#b9ccdb', text: '#18242f', muted: '#546879', dim: '#7d92a3' },
  },
  accents: { holly: { name: 'Holly', a: '#e5383b', b: '#ffc861' }, tinsel: { name: 'Tinsel', a: '#16a05d', b: '#ffd166' } },
  // One click on "Try it".
  set: { ntpWallpaper: 'xmaseve', accent: 'holly', themeNight: 'santa', themeDay: 'snowday' },
};
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/** Is it that time of the year? The window may run past New Year. */
function inSeason(date, s = SEASON) {
  if (!s.enabled) return false;
  const day = (date.getMonth() + 1) * 100 + date.getDate();
  const from = s.from[0] * 100 + s.from[1]; const to = s.to[0] * 100 + s.to[1];
  return from <= to ? day >= from && day <= to : day >= from || day <= to;
}
/** The year this season started in (January still belongs to last year's Christmas). */
function seasonYear(date, s = SEASON) {
  const day = (date.getMonth() + 1) * 100 + date.getDate();
  return date.getFullYear() - (s.from[0] * 100 + s.from[1] > s.to[0] * 100 + s.to[1] && day <= s.to[0] * 100 + s.to[1] ? 1 : 0);
}
const until = (s = SEASON) => `${MONTHS[s.to[0] - 1]} ${s.to[1]}`;
/** Does this setting hold one of the season's looks? */
function isSeasonal(key, value, s = SEASON) {
  if (key === 'ntpWallpaper') return s.walls.includes(value);
  if (key === 'themeBase' || key === 'themeDay' || key === 'themeNight') return has(s.themes, value);
  return key === 'accent' && has(s.accents, value);
}
const SEASON_KEYS = ['ntpWallpaper', 'themeBase', 'themeDay', 'themeNight', 'accent'];

module.exports = { SEASON, SEASON_KEYS, inSeason, seasonYear, until, isSeasonal };
