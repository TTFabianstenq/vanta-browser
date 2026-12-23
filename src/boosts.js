/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
// Boosts: your own look for a website (color, darkness, font, size), remembered per site. Only CSS on top of the
// page, never a script, so a boost can't break how a site works.
const FONTS = {
  '': { name: 'Site’s own', css: '' },
  segoe: { name: 'Segoe', css: '"Segoe UI Variable Text", "Segoe UI", sans-serif' },
  rounded: { name: 'Comic', css: '"Comic Sans MS", "Segoe Print", cursive' },
  serif: { name: 'Book', css: 'Georgia, "Times New Roman", serif' },
  mono: { name: 'Code', css: '"Cascadia Mono", Consolas, monospace' },
  wide: { name: 'Poster', css: 'Bahnschrift, "Arial Narrow", sans-serif' },
};
const NONE = { on: true, tint: '', strength: 70, dark: false, sat: 100, light: 100, contrast: 100, font: '', size: 100 };
const HEX = /^#[0-9a-f]{6}$/i;
const num = (v, min, max, d) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(max, Math.max(min, v))) : d);

/** Anything in, a valid boost out. */
function cleanBoost(b) {
  b = b && typeof b === 'object' ? b : {};
  return {
    on: b.on !== false, tint: HEX.test(b.tint) ? b.tint.toLowerCase() : '', strength: num(b.strength, 10, 100, 70), dark: b.dark === true,
    sat: num(b.sat, 0, 200, 100), light: num(b.light, 50, 130, 100), contrast: num(b.contrast, 60, 150, 100),
    font: typeof b.font === 'string' && Object.prototype.hasOwnProperty.call(FONTS, b.font) ? b.font : '', size: num(b.size, 70, 160, 100),
  };
}
/** True when it changes nothing, so there's nothing to keep. */
const isPlain = (b) => !b.tint && !b.dark && b.sat === 100 && b.light === 100 && b.contrast === 100 && !b.font && b.size === 100;

function boostCss(b) {
  if (!b || !b.on || isPlain(b)) return '';
  const out = [];
  const f = [];
  if (b.dark) f.push('invert(.92)', 'hue-rotate(180deg)');
  if (b.sat !== 100) f.push(`saturate(${b.sat / 100})`);
  if (b.contrast !== 100) f.push(`contrast(${b.contrast / 100})`);
  if (b.light !== 100) f.push(`brightness(${b.light / 100})`);
  if (f.length) out.push(`html { filter: ${f.join(' ')} !important; }`);
  if (b.dark) {
    // The page is shown as a negative; pictures and videos are turned back.
    out.push('html { background-color: #fff !important; }');
    // Drawn logos (svg) are mostly dark lines made for white paper: those stay flipped, or they'd vanish.
    out.push('img:not([src$=".svg" i], [src*=".svg?" i], [src*=".svg#" i]), video, canvas, iframe, embed, object, [style*="background-image:"], [style*="background-image :"] { filter: invert(1) hue-rotate(180deg) !important; }');
    out.push('[style*="background-image"] img, [style*="background-image"] video { filter: none !important; }');
    out.push(':fullscreen, :fullscreen video { filter: none !important; }');
  }
  if (b.tint) {
    // One layer gives everything the hue, the other colors white paper too.
    const layer = 'content: "" !important; position: fixed !important; inset: 0 !important; display: block !important; width: auto !important; height: auto !important; margin: 0 !important; transform: none !important; pointer-events: none !important; z-index: 2147483646 !important;';
    const flip = b.dark ? ' filter: invert(1) hue-rotate(180deg) !important;' : '';
    out.push(`html::after { ${layer} background: ${b.tint} !important; mix-blend-mode: color !important; opacity: ${b.strength / 100} !important;${flip} }`);
    if (!b.dark) out.push(`html::before { ${layer} background: color-mix(in srgb, ${b.tint} ${Math.round(b.strength * 0.4)}%, white) !important; mix-blend-mode: multiply !important; opacity: 1 !important; }`);
  }
  // Icons are often letters in a font of their own: those keep it.
  if (b.font) out.push(`:where(html, body, p, h1, h2, h3, h4, h5, h6, a, li, td, th, dt, dd, button, input, textarea, select, label, blockquote, figcaption, article, section, span, div, strong, em, b):not([class*="icon" i], [class*="material" i], [class*="fa-"], [class*="symbol" i], [class*="glyph" i], [aria-hidden="true"]) { font-family: ${FONTS[b.font].css} !important; }`);
  if (b.size !== 100) out.push(`html { zoom: ${b.size / 100} !important; }`);
  return out.join('\n');
}
/** The name a site's boost is kept under: www.site.com and site.com are one site. */
const boostHost = (hostname) => String(hostname || '').toLowerCase().replace(/^www\./, '');

module.exports = { FONTS, NONE, cleanBoost, isPlain, boostCss, boostHost };
