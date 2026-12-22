/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
// Sound manager: the code that runs inside a page to turn it down, see what plays, and pause it.
// Electron can only mute a page, so the volume is set on the page's own players. Nothing of this is put
// in a page until you move its slider or open the panel while it makes sound.

/* eslint-disable no-undef */
// Runs in the page. The site keeps seeing the volume it chose itself, so its own slider doesn't jump.
function pageVolume(v) {
  const P = HTMLMediaElement.prototype;
  const KEY = Symbol.for('vanta.mixer');
  let st = P[KEY];
  if (!st) {
    if (v === 1) return;
    const own = Object.getOwnPropertyDescriptor(P, 'volume');
    if (!own || !own.set || !own.configurable) return;
    const chosen = new WeakMap(); // player -> the volume the site set
    const known = new Set();      // players that aren't part of the document
    st = {
      v: 1, known,
      apply(el) {
        if (!chosen.has(el)) { chosen.set(el, own.get.call(el)); known.add(new WeakRef(el)); }
        own.set.call(el, chosen.get(el) * st.v);
      },
    };
    Object.defineProperty(P, KEY, { value: st });
    Object.defineProperty(P, 'volume', {
      ...own,
      get() { return chosen.has(this) ? chosen.get(this) : own.get.call(this); },
      set(x) { own.set.call(this, x); chosen.delete(this); st.apply(this); },
    });
    const play = P.play;
    P.play = function () { try { st.apply(this); } catch { /* not a player */ } return play.apply(this, arguments); };
    document.addEventListener('play', (e) => { try { st.apply(e.target); } catch { /* not a player */ } }, true);
  }
  st.v = v;
  for (const r of st.known) { const el = r.deref(); if (el) st.apply(el); else st.known.delete(r); }
  document.querySelectorAll('video, audio').forEach((el) => st.apply(el));
}
// Runs in the page: what plays here. `act` pauses it, or plays what was paused last.
function pageMedia(act) {
  const P = HTMLMediaElement.prototype;
  const st = P[Symbol.for('vanta.mixer')];
  const els = new Set(document.querySelectorAll('video, audio'));
  if (st) for (const r of st.known) { const el = r.deref(); if (el) els.add(el); }
  const all = [...els].filter((el) => el.currentSrc || el.srcObject);
  const heard = all.filter((el) => !el.muted);
  let playing = heard.filter((el) => !el.paused && !el.ended);
  if (act) {
    if (playing.length) { playing.forEach((el) => el.pause()); playing = []; }
    else {
      const last = heard.filter((el) => el.currentTime > 0).sort((a, b) => b.currentTime - a.currentTime)[0] || heard[0];
      if (last) { Promise.resolve(last.play()).catch(() => {}); playing = [last]; }
    }
  }
  const m = navigator.mediaSession && navigator.mediaSession.metadata;
  return { n: heard.length, playing: playing.length > 0, title: m ? String(m.title || '').slice(0, 160) : '', artist: m ? String(m.artist || '').slice(0, 120) : '' };
}
/* eslint-enable no-undef */

const inFrames = async (wc, code, gesture) => {
  if (!wc || wc.isDestroyed()) return [];
  let frames = [];
  try { frames = wc.mainFrame.framesInSubtree; } catch { return []; }
  const slow = () => new Promise((r) => { setTimeout(r, 900, null); }); // a page that hangs mustn't hang the panel
  const got = await Promise.all(frames.map((f) => {
    try { return Promise.race([f.executeJavaScript(code, gesture).catch(() => null), slow()]); } catch { return null; }
  }));
  return got.filter(Boolean);
};

// What the slider says and what your ears say aren't the same: squaring makes 50% sound like half.
const loudness = (v) => Math.round(v * v * 10000) / 10000;

module.exports = {
  setVolume: (wc, v) => inFrames(wc, `(${pageVolume})(${loudness(v)}); null`, false),
  async media(wc, act = false) {
    const all = await inFrames(wc, `(${pageMedia})(${act ? 'true' : 'false'})`, act);
    const best = all.find((x) => x.playing && x.title) || all.find((x) => x.title) || {};
    return { n: all.reduce((a, x) => a + (Number(x.n) || 0), 0), playing: all.some((x) => x.playing), title: String(best.title || '').slice(0, 160), artist: String(best.artist || '').slice(0, 120) };
  },
  loudness,
};
