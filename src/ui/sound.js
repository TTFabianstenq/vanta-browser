/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
// Vanta's own interface sounds. Made on the spot with Web Audio: no sound files, nothing to download.
// Each note: [wave, from Hz, to Hz, starts at (s), lasts (s), loudness].
const Sound = (() => {
  const SOUNDS = {
    open: [['sine', 520, 780, 0, 0.09, 0.5], ['triangle', 1040, 1560, 0.015, 0.07, 0.14]],
    close: [['sine', 560, 300, 0, 0.1, 0.45]],
    private: [['sine', 330, 247, 0, 0.18, 0.5], ['sine', 494, 370, 0.05, 0.22, 0.28]],
    bookmark: [['triangle', 880, 880, 0, 0.12, 0.34], ['triangle', 1319, 1319, 0.07, 0.24, 0.34]],
    unbookmark: [['triangle', 880, 587, 0, 0.14, 0.26]],
    done: [['sine', 659, 659, 0, 0.16, 0.42], ['sine', 988, 988, 0.1, 0.18, 0.4], ['sine', 1319, 1319, 0.2, 0.36, 0.36]],
    problem: [['sine', 311, 294, 0, 0.16, 0.5], ['sine', 233, 220, 0.13, 0.26, 0.5]],
    vpnOn: [['sine', 392, 392, 0, 0.14, 0.4], ['sine', 587, 587, 0.09, 0.16, 0.4], ['sine', 784, 784, 0.18, 0.34, 0.36]],
    vpnOff: [['sine', 587, 587, 0, 0.14, 0.36], ['sine', 392, 392, 0.1, 0.28, 0.36]],
  };
  const LEVEL = { quiet: 0.045, normal: 0.1, loud: 0.2 };
  let ctx = null; let sleep = 0; let lastAt = 0; let played = 0;
  function play(name, volume = 'normal') {
    const notes = SOUNDS[name];
    const now = Date.now();
    if (!notes || now - lastAt < 45) return false; // ten tabs at once is still one sound
    lastAt = now;
    try {
      if (!ctx) ctx = new AudioContext({ latencyHint: 'interactive' });
      if (ctx.state === 'suspended') ctx.resume();
      const master = ctx.createGain();
      master.gain.value = LEVEL[volume] || LEVEL.normal;
      const soft = ctx.createBiquadFilter(); soft.type = 'lowpass'; soft.frequency.value = 5200;
      soft.connect(master).connect(ctx.destination);
      const t0 = ctx.currentTime + 0.012;
      for (const [type, from, to, at, len, loud] of notes) {
        const o = ctx.createOscillator(); const g = ctx.createGain();
        o.type = type;
        o.frequency.setValueAtTime(from, t0 + at);
        if (to !== from) o.frequency.exponentialRampToValueAtTime(to, t0 + at + len);
        g.gain.setValueAtTime(0.0001, t0 + at);
        g.gain.exponentialRampToValueAtTime(loud, t0 + at + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + len);
        o.connect(g).connect(soft);
        o.start(t0 + at); o.stop(t0 + at + len + 0.03);
      }
      played += 1;
      // Let go of the speakers when it has been quiet for a while.
      clearTimeout(sleep);
      sleep = setTimeout(() => { if (ctx) ctx.suspend().catch(() => {}); }, 4000);
      return true;
    } catch { return false; } // no sound device
  }
  return { play, names: Object.keys(SOUNDS), get played() { return played; } };
})();
window.Sound = Sound;
