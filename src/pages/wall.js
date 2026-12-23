/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
// Live wallpapers for the new tab page, drawn by the graphics card (WebGL). One small program per scene.
// Kept light on purpose: 30 frames a second, never larger than it needs to be, paused whenever the page is
// hidden, minimized or covered, and it lowers its own quality on slow PCs. Without WebGL the
// page falls back to the plain CSS wallpaper.
(() => {
  const COMMON = `
precision highp float;
uniform vec2 R; uniform float T; uniform vec3 A; uniform vec3 B; uniform vec3 G; uniform vec2 M; uniform float S; uniform vec2 V; // V: color strength, brightness. S: 0 leaves out the stars (light themes, where they would be dark specks)
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { float v = 0., a = .5; for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + 17.1; a *= .5; } return v; }
float stars(vec2 p, float size, float amount) {
  vec2 g = p * size, id = floor(g), f = fract(g) - .5;
  float h = hash(id);
  vec2 o = (vec2(hash(id + 3.1), hash(id + 7.7)) - .5) * .7;
  float tw = .65 + .35 * sin(T * (1. + h * 3.) + h * 40.);
  return S * step(1. - amount, h) * smoothstep(.09, .0, length(f - o)) * tw * (.4 + .6 * hash(id + 1.3));
}
// Now and then a shooting star.
float meteor(vec2 p, float asp) {
  float k = floor(T / 9.), f = fract(T / 9.) * 9.;
  if (f > .9 || S < .5) return 0.;
  vec2 s = vec2(hash(vec2(k, 1.)) * asp, .72 + .25 * hash(vec2(k, 2.)));
  vec2 d = normalize(vec2(hash(vec2(k, 3.)) > .5 ? 1. : -1., -.38));
  vec2 q = p - (s + d * f * .75);
  float along = dot(q, -d), across = abs(dot(q, vec2(-d.y, d.x)));
  return smoothstep(.0022, 0., across) * smoothstep(.22, 0., along) * step(0., along) * sin(f / .9 * 3.14159);
}
`;
  const END = `
void main() {
  vec2 uv = gl_FragCoord.xy / R; float asp = R.x / R.y;
  vec3 c = scene(uv, asp);
  c = max(mix(vec3(dot(max(c, 0.), vec3(.299, .587, .114))), c, V.x), 0.) * V.y;
  c += (hash(gl_FragCoord.xy + fract(T)) - .5) / 160.; // hides color steps in the dark parts
  gl_FragColor = vec4(c, 1.);
}`;
  const SCENES = {
    ...(window.vantaSeasonScenes || {}), // wallxmas.js
    // Northern lights over mountains and a still lake.
    aurora: `
vec3 sky(vec2 p, float asp) {
  vec3 c = mix(G * .9 + A * .05, G * .35 + vec3(.004, .007, .02), smoothstep(.1, 1., p.y));
  c += B * .06 * exp(-max(p.y - .2, 0.) * 6.);
  vec2 sp = p + M * .006;
  c += vec3(.85, .9, 1.) * (stars(sp, 34., .16) * .8 + stars(sp + 4.2, 62., .12) * .5);
  for (int i = 0; i < 3; i++) {
    float k = float(i);
    vec2 q = vec2(p.x + M.x * (.012 + .008 * k), p.y);
    float w = fbm(vec2(q.x * 1.1 + k * 5.3 + T * .018, k * 3. + T * .03));
    float x = q.x + (w - .5) * .9 + .06 * sin(q.y * 7. + T * .22 + k * 2.);
    float base = .36 + .13 * k + .3 * (w - .5) + .03 * sin(x * 3.1 + T * .13 + k);
    float d = q.y - base;
    float rays = .35 + .65 * noise(vec2(x * 26. + k * 11., T * .22)) * (.6 + .8 * noise(vec2(x * 7. - T * .07, k)));
    float shape = smoothstep(-.025, .035, d) * exp(-max(d, 0.) * (5.4 - k * .7));
    float patchy = smoothstep(.22, .75, fbm(vec2(x * .9 - T * .025 + k * 9., k * 4.)));
    vec3 col = mix(B * vec3(.75, 1.12, .95), A, smoothstep(.0, .3, d + .05 * w));
    c += col * shape * rays * patchy * (1.05 - k * .2);
  }
  c += vec3(.9, .95, 1.) * meteor(p, asp);
  return c;
}
float ridge(float x, float s) { return abs(noise(vec2(x * s, s)) - .5) + .5 * abs(noise(vec2(x * s * 2.3, s + 4.)) - .5) + .2 * noise(vec2(x * s * 7., s + 9.)); }
vec3 scene(vec2 uv, float asp) {
  float shore = .13;
  vec2 p = vec2(uv.x * asp, uv.y);
  float water = step(uv.y, shore);
  if (water > .5) {
    float dep = shore - uv.y;
    p.y = shore + dep * 1.5;
    p.x += (noise(vec2(p.x * 9., dep * 130. - T * .5)) - .5) * .035 * (dep / shore + .25);
  }
  vec3 c = sky(p, asp);
  float far = shore + .05 + .16 * ridge(p.x + 3. + M.x * .012, 1.9), near = shore + .012 + .12 * ridge(p.x + 9. + M.x * .022, 3.1);
  vec3 farC = G * .75 + A * .035 + B * .02, nearC = G * .42;
  c = mix(c, farC + B * .03 * smoothstep(far - .12, far, p.y), smoothstep(.0022, -.0022, p.y - far));
  c = mix(c, nearC, smoothstep(.0022, -.0022, p.y - near));
  if (water > .5) c = c * .62 + G * .12 + B * .012;
  c += B * .05 * exp(-abs(uv.y - shore) * 90.);
  return c;
}`,
    // Slow clouds of gas in your accent colors.
    nebula: `
vec3 scene(vec2 uv, float asp) {
  vec2 p = vec2((uv.x - .5) * asp, uv.y - .5) + M * .02;
  float t = T * .02;
  vec2 q = vec2(fbm(p * 1.7 + t), fbm(p * 1.7 + vec2(5.2, 1.3) - t));
  vec2 r = vec2(fbm(p * 1.9 + 2.6 * q + vec2(1.7, 9.2) + t * 1.4), fbm(p * 1.9 + 2.6 * q + vec2(8.3, 2.8) - t));
  float f = fbm(p * 2. + 2.4 * r);
  vec3 c = G * .4;
  c += A * smoothstep(.36, .95, f) * 1.05;
  c += B * smoothstep(.5, .85, r.y) * .5 * f;
  c += mix(A, vec3(1., .3, .75), .55) * smoothstep(.52, .9, q.x) * .45 * f;
  c += vec3(1., .93, .97) * pow(smoothstep(.62, 1., f), 3.) * .7;
  c *= .55 + .55 * smoothstep(.95, .1, length(p * vec2(.75, 1.)));
  float dust = 1. - smoothstep(.3, .75, f) * .7;
  c += vec3(.9, .94, 1.) * (stars(p + M * .01 + 3., 30., .2) + stars(p + M * .004 + 9., 58., .16) * .6) * dust;
  c += vec3(1.) * meteor(vec2(uv.x * asp, uv.y), asp) * .8;
  return c;
}`,
    // Ribbons of light.
    silk: `
vec3 scene(vec2 uv, float asp) {
  vec2 p = vec2(uv.x * asp, uv.y - .46) + M * .015;
  vec3 c = G * (.45 + .4 * uv.y);
  for (int i = 0; i < 14; i++) {
    float k = float(i) / 13.;
    float y = .2 * sin(p.x * (1.25 + k * .35) + T * .16 + k * 1.9) + .11 * sin(p.x * 2.6 - T * .11 + k * 3.2) + (k - .5) * .26 * sin(p.x * .8 + T * .09 + 1.);
    float d = p.y - y;
    vec3 col = mix(A, B, k);
    c += col * .0022 / (abs(d) + .0028) * (.35 + .65 * k * (1. - k) * 4.);
    c += col * .02 * smoothstep(.0, -.3, d) * smoothstep(-.6, -.1, d);
  }
  return c;
}`,
    // Sun going down over the sea.
    dusk: `
vec3 scene(vec2 uv, float asp) {
  float hz = .3; vec2 p = vec2(uv.x * asp, uv.y); float water = step(uv.y, hz);
  float dep = hz - uv.y;
  if (water > .5) { p.y = hz + dep * 1.25; p.x += (noise(vec2(p.x * 14., dep * 90. / (.12 + dep) - T * .55)) - .5) * .16 * (dep + .06); }
  float h = (p.y - hz) / .7;
  vec3 c = mix(A, mix(A, B, .45), smoothstep(0., .22, h));
  c = mix(c, B, smoothstep(.14, .5, h));
  c = mix(c, B * .24 + vec3(0., .01, .05), smoothstep(.4, 1.05, h));
  vec2 s = vec2(asp * .8 + M.x * .01, hz + .06); float d = length(p - s);
  c += A * exp(-d * 4.2) * .5;
  float cl = fbm(vec2(p.x * 1.5 + T * .008, p.y * 9.));
  c = mix(c, mix(mix(A, B, .08), B * .74, smoothstep(.1, .6, h)), smoothstep(.5, .85, cl) * .6 * smoothstep(1., .3, h));
  float thin = 1. - smoothstep(.5, .8, cl) * .55;
  c = mix(c, mix(A * 1.1 + .15, A * .6 + vec3(.66, .72, .55), smoothstep(-.09, .09, p.y - s.y)), smoothstep(.092, .087, d) * thin * (1. - water * .8));
  c += vec3(1., .9, .95) * stars(p, 44., .14) * smoothstep(.5, 1., h) * .7;
  if (water > .5) {
    float gl = noise(vec2(uv.x * asp * 26., dep * 160. / (.15 + dep) - T * .9));
    c = c * (.6 - dep * .8) + (A + vec3(.02, .08, .03)) * smoothstep(.62, 1., gl) * exp(-abs(uv.x * asp - s.x) * (5. - dep * 6.)) * .55;
  }
  return c * .82;
}`,
    // Under the surface, with light coming down.
    ocean: `
vec3 scene(vec2 uv, float asp) {
  vec2 p = vec2(uv.x * asp, uv.y) + M * .012;
  vec3 c = mix(B * .13, B, pow(uv.y, 1.5));
  vec2 src = vec2(asp * .62, 1.35); vec2 v = p - src; float an = atan(v.x, -v.y);
  float ray = noise(vec2(an * 9. + T * .07, T * .06)) * .6 + noise(vec2(an * 21. - T * .09, 4.)) * .4;
  c += A * smoothstep(.42, .95, ray) * pow(uv.y, 1.2) * .55;
  float w1 = noise(p * 5. + vec2(T * .15, T * .1)), w2 = noise(p * 5. - vec2(T * .12, -T * .13) + 7.);
  c += A * 1.15 * pow(1. - abs(w1 - w2), 14.) * smoothstep(.55, 1.05, uv.y) * .3;
  for (int i = 0; i < 3; i++) {
    float k = float(i), sz = 9. + k * 7.;
    vec2 g = p * sz + vec2(sin(T * .2 + k) * .3, -T * (.1 + .05 * k)); vec2 id = floor(g), f = fract(g) - .5;
    float h = hash(id + k * 9.);
    c += mix(A, vec3(1.), .5) * step(.86, h) * smoothstep(.12, 0., length(f - (vec2(hash(id), hash(id + 2.)) - .5) * .6)) * (.32 - .07 * k);
  }
  return c;
}`,
    // Neon sun over an endless grid.
    retro: `
vec3 scene(vec2 uv, float asp) {
  float hz = .34; vec2 p = vec2((uv.x - .5) * asp + M.x * .01, uv.y);
  float h = max(uv.y - hz, 0.) / (1. - hz);
  vec3 c = mix(B * .5 + A * .16, B * .1, smoothstep(0., .8, h));
  c += A * .32 * exp(-max(uv.y - hz, 0.) * 7.);
  c += vec3(.95, .9, 1.) * stars(p + 7., 40., .16) * smoothstep(.15, .6, h) * .8;
  vec2 s = vec2(0., hz + .2); float r = .215, d = length(p - s), t = (p.y - s.y) / r;
  float cut = smoothstep(.0, .06, abs(fract(t * 4.5 - T * .05) - .5) - .5 * smoothstep(.45, -1.1, t));
  float disc = smoothstep(r + .002, r - .002, d) * mix(1., cut, step(t, .4));
  c += A * .3 * exp(-max(d - r, 0.) * 9.);
  c = mix(c, mix(A, vec3(1., .82, .45), smoothstep(-.6, 1., t)) * .92, disc);
  float side = smoothstep(.16, .9, abs(p.x));
  float hill = hz + side * (.05 + .2 * noise(vec2(p.x * 6.5, 3.)) * noise(vec2(p.x * 2.1, 8.)) + .05 * noise(vec2(p.x * 17., 1.)));
  c = mix(c, B * .1, smoothstep(.002, -.002, p.y - hill) * step(hz, p.y) * step(.001, side));
  c += A * .55 * smoothstep(.004, 0., abs(p.y - hill)) * smoothstep(.02, .2, side);
  if (uv.y < hz) {
    float dep = hz - uv.y + .012;
    vec2 g = vec2(p.x / dep * .55, .3 / dep + T * .32);
    vec2 w = vec2(.55 / dep, .3 / (dep * dep)) / R.y;
    vec2 l = 1. - smoothstep(w * .6, w * 1.9 + .012, abs(fract(g + .5) - .5));
    vec2 soft = exp(-abs(fract(g + .5) - .5) * 9.);
    float fade = smoothstep(0., .1, dep - .012);
    c = B * .1 + A * .05;
    c += mix(B, A, .75) * (max(l.x, l.y) * .8 + max(soft.x, soft.y) * .22) * fade;
    c += A * .5 * exp(-(dep - .012) * 26.);
  }
  return c;
}`,
    // Mountains fading into the morning fog.
    peaks: `
vec3 scene(vec2 uv, float asp) {
  vec2 p = vec2(uv.x * asp, uv.y);
  vec3 c = mix(A * .95, B * .85 + A * .08, smoothstep(.42, 1.05, uv.y));
  vec2 s = vec2(asp * .7 + M.x * .008, .7); float d = length(p - s);
  c += A * .35 * exp(-d * 5.) + vec3(1., .96, .9) * smoothstep(.047, .043, d) * .5;
  for (int i = 0; i < 6; i++) {
    float k = float(i) / 5., x = p.x + M.x * (.004 + .02 * k) + float(i) * 3.7;
    float f = 1.3 + k * 1.5;
    float n = fbm(vec2(x * f, float(i) * 4.1)), m = 1. - abs(2. * noise(vec2(x * f * 1.4, float(i) + 20.)) - 1.);
    float top = .6 - .115 * float(i) + .2 * (n - .5) + .09 * m * (1. - k * .4);
    vec3 col = mix(mix(A, B, .55) * .8, B * .13, pow(k, .75));
    float below = top - uv.y;
    float fog = smoothstep(.0, .2, below) * (.35 + .9 * fbm(vec2(x * 1.6 - T * (.012 + .01 * k), uv.y * 5. + float(i) * 2. + T * .008)));
    col = mix(col, mix(A, B, .3 + k * .45) * (.95 - k * .55), clamp(fog, 0., 1.) * (.75 - .4 * k));
    c = mix(c, col, smoothstep(-.0018, .0018, below));
  }
  return c * .86;
}`,
    // Flying over a sea of clouds.
    clouds: `
vec3 scene(vec2 uv, float asp) {
  vec2 p = vec2(uv.x * asp, uv.y);
  vec3 c = mix(mix(A, B, .35), B * .55, smoothstep(.45, 1., uv.y));
  c += A * .4 * exp(-abs(uv.y - .5) * 6.);
  vec2 s = vec2(asp * .24 + M.x * .01, .6); c += A * .55 * exp(-length(p - s) * 3.6);
  c += vec3(1.) * stars(p, 46., .1) * smoothstep(.75, 1., uv.y) * .5;
  for (int i = 0; i < 7; i++) {
    float k = float(i) / 6.;
    float x = p.x * (2.6 - k * 1.4) + T * (.012 + .035 * k) + float(i) * 5.1 + M.x * .03 * k;
    float puff = fbm(vec2(x, float(i) * 2.3 + T * .012));
    float bump = sqrt(1. - abs(2. * noise(vec2(x * 3.3, float(i) + T * .02)) - 1.)), fine = fbm(vec2(x * 5., uv.y * 11. + float(i)));
    float top = .5 - .085 * float(i) + .3 * (puff - .5) + .045 * bump + .07 * (fine - .5);
    float below = top - uv.y;
    float inner = fbm(vec2(x * 2.4 + fine * .8, uv.y * 7. + float(i) * 3. - T * .01));
    vec3 lit = mix(A * 1.05 + .06, vec3(1.), .22), dark = mix(A, B, .82) * .62;
    vec3 col = mix(lit, dark, clamp(smoothstep(-.01, .17, below) * .9 + (inner - .5) * 1.1, 0., 1.));
    col = mix(col, mix(A, B, .55) * .8, (1. - k) * .5);
    c = mix(c, col, smoothstep(-.008, .014 + .012 * k, below) * .97);
  }
  return c * .78;
}`,
    // A quiet wood at night, full of fireflies.
    fireflies: `
vec3 scene(vec2 uv, float asp) {
  vec2 p = vec2(uv.x * asp, uv.y);
  vec3 c = B * (.12 + .85 * exp(-pow(length((p - vec2(asp * .5, .46)) * vec2(.8, 1.5)), 2.) * 3.));
  c += A * .05 * exp(-abs(uv.y - .22) * 6.);
  c *= .75 + .5 * fbm(p * 2.2 + vec2(T * .015, 0.));
  for (int i = 0; i < 4; i++) {
    float k = float(i) / 3., n = 13. - k * 8., x = (p.x + M.x * (.006 + .03 * k)) * n / 1.8 + float(i) * 13.7;
    float id = floor(x), h = hash(vec2(id, float(i)));
    float bend = (noise(vec2(uv.y * 2.5, id + float(i) * 9.)) - .5) * .25;
    float w = (.055 + .075 * h) * (1. + .9 * exp(-uv.y * 9.) + .25 * uv.y);
    float tree = smoothstep(w + .03, w, abs(fract(x) - .5 + bend * .8 + (h - .5) * .3));
    vec3 col = B * mix(.3, .02, k);
    c = mix(c, col, tree * step(.18, h));
    float leaves = smoothstep(.0, .05, fbm(vec2(x * 1.4, uv.y * 7. + float(i) * 5.)) - (1.32 - uv.y * (.82 - k * .06)));
    float ground = smoothstep(.006, -.006, uv.y - (.17 - k * .045 + .06 * (fbm(vec2(x * .8, float(i))) - .5) + .012 * noise(vec2(x * 22., 2.))));
    c = mix(c, col * .9, max(leaves, ground));
    c = mix(c, B * .3 + A * .025, smoothstep(.34, .1, uv.y) * .3 * (1. - k) * fbm(vec2(p.x * 2. - T * .03, uv.y * 5. + float(i))));
  }
  for (int i = 0; i < 40; i++) {
    float f = float(i), a = hash(vec2(f, 1.)), b = hash(vec2(f, 2.)), z = .4 + .6 * hash(vec2(f, 3.));
    vec2 q = vec2(a * asp + .09 * sin(T * (.13 + .1 * b) + f) + .03 * sin(T * .5 + f * 2.),   .07 + .66 * b * sqrt(b) + .05 * sin(T * (.17 + .1 * a) + f * 3.));
    q += M * .02 * z;
    float on = smoothstep(-.6, .7, sin(T * (.45 + .5 * a) + f * 5.)), d = length(p - q) / z;
    c += (A * (.00016 / (d * d + .00012) * .5 + .3 * exp(-d * 19.)) + vec3(1., 1., .8) * smoothstep(.0065, .0015, d)) * on;
  }
  return c;
}`,
    // Snow coming down on a winter night.
    snow: `
float pine(vec2 q, float h, float w) {
  float t = (h - q.y) / h;
  if (t < 0. || q.y < -.02) return 0.;
  float edge = w * t * (.62 + .38 * fract(t * 6.)) * (.92 + .16 * noise(q * 160.));
  return smoothstep(.0015, -.0015, abs(q.x) - edge);
}
vec3 scene(vec2 uv, float asp) {
  vec2 p = vec2(uv.x * asp, uv.y);
  vec3 c = mix(B * 1.1 + A * .1, B * .22, smoothstep(.2, 1., uv.y));
  vec2 s = vec2(asp * .77 + M.x * .006, .78); float d = length(p - s);
  c += A * (.26 * exp(-d * 5.) + .75 * smoothstep(.052, .047, d) * (.82 + .3 * noise(p * 34.)));
  c += A * stars(p + 2., 42., .13) * smoothstep(.45, .9, uv.y) * .7;
  for (int i = 0; i < 4; i++) {
    float k = float(i) / 3., x = p.x + M.x * (.004 + .016 * k) + float(i) * 2.9;
    float gr = .36 - .1 * float(i) + .12 * (noise(vec2(x * 1.5, float(i))) - .5);
    float n = 15. - k * 9.5; float tr = 0.;
    for (int j = 0; j < 2; j++) {
      float gx = x * n + float(j) * .5, id = floor(gx), h = hash(vec2(id, float(i) + float(j) * 7.));
      float cx = (id + .5 + (h - .5) * .5 - float(j) * .5) / n;
      float g2 = .36 - .1 * float(i) + .12 * (noise(vec2(cx * 1.5, float(i))) - .5);
      tr = max(tr, pine(vec2(x - cx, uv.y - g2), (1.1 + 1.5 * h) / n, .42 / n) * step(.32, h));
    }
    vec3 tree = mix(B * .62 + A * .05, B * .13, k);
    c = mix(c, tree, tr);
    vec3 hill = mix(mix(B, A, .28) * .75, mix(B, A, .5) * .62, k) * (.75 + .4 * smoothstep(.12, 0., gr - uv.y)) * (.9 + .2 * noise(vec2(x * 3., uv.y * 9.)));
    c = mix(c, hill, smoothstep(.0016, -.0016, uv.y - gr));
  }
  for (int i = 0; i < 6; i++) {
    float k = float(i), sz = 26. - k * 3.6;
    vec2 g = p * sz + vec2(sin(T * .23 + k * 2.) * .9 + T * .12 + M.x * .15 * k, T * (.75 + .13 * k)); vec2 id = floor(g);
    float h = hash(id + k * 17.);
    vec2 o = (vec2(hash(id + 1.7), hash(id + 4.3)) - .5) * .55 + .1 * vec2(sin(T * .9 + h * 30.), 0.);
    c += mix(A, vec3(1.), .55) * step(.45, h) * smoothstep(.13 + .02 * k, .02, length(fract(g) - .5 - o)) * (.24 + .07 * k);
  }
  return c;
}`,
    // City lights through a rainy window.
    rain: `
vec3 city(vec2 p, float asp) {
  vec3 c = mix(B * .2 + A * .05, B * .06, smoothstep(.1, .95, p.y));
  c += mix(A, B, .3) * .26 * exp(-abs(p.y - .24) * 4.);
  for (int i = 0; i < 4; i++) {
    float k = float(i), sz = 4.2 + k * 1.7;
    vec2 g = p * sz + vec2(k * 3.3 + M.x * .05 * (k + 1.), k * 1.7), id = floor(g);
    float h = hash(id + k * 11.), v = hash(id + 5.5 + k);
    vec2 o = (vec2(hash(id + 2.), hash(id + 9.)) - .5) * .36;
    float r = .2 + .13 * v, d = length(fract(g) - .5 - o);
    float on = step(.3, h) * smoothstep(1., .25, id.y / sz + .1 * h) * (.75 + .25 * sin(T * (.2 + v) + h * 40.));
    vec3 col = mix(mix(A, B, smoothstep(.5, .68, v)), vec3(1., .85, .7), .15 * h);
    c += col * on * (smoothstep(r, r - .035, d) * .5 + smoothstep(.04, .0, abs(d - r + .02)) * .18);
  }
  return c;
}
vec3 drops(vec2 p, float sz, float spd) {
  vec2 g = p * vec2(sz, sz * .32); float col = floor(g.x); g.y += T * spd * (.6 + .8 * hash(vec2(col, 1.))) + hash(vec2(col, 5.)) * 9.;
  vec2 id = vec2(col, floor(g.y)), f = fract(g) - .5; float h = hash(id);
  if (h < .45) return vec3(0.);
  float t = fract(T * .09 * (1. + h) + h * 7.);
  vec2 o = vec2((h - .72) * .9 + .05 * sin(g.y * 9.), .32 - .6 * t);
  vec2 q = (f - o) * vec2(1., 3.1); float r = .15 + .1 * hash(id + 3.);
  float m = smoothstep(r, r * .75, length(q));
  float trail = smoothstep(r * .55, r * .2, abs(f.x - o.x)) * step(o.y, f.y) * smoothstep(.5, o.y, f.y) * .35;
  return vec3(q / r * m, max(m, trail));
}
vec3 scene(vec2 uv, float asp) {
  vec2 p = vec2(uv.x * asp, uv.y);
  vec3 a = drops(p, 6.5, .05), b = drops(p + 3.7, 12., .09);
  vec2 g = p * 44., id = floor(g); float h = hash(id), life = fract(h * 9. + T * .05);
  vec2 q = fract(g) - .5 - (vec2(hash(id + 1.), hash(id + 2.)) - .5) * .5; float r = .2 * h * (1. - life);
  float still = step(.6, h) * smoothstep(r, r * .6, length(q));
  vec2 bend = a.xy + b.xy + q / max(r, .02) * still;
  float wet = clamp(a.z + b.z + still, 0., 1.);
  vec3 c = city(p - bend * .16, asp);
  c = mix(c * .92, c * 1.5 + mix(A, B, .5) * .06, wet);
  c += vec3(1.) * smoothstep(.75, 1., dot(bend, normalize(vec2(-.5, .8)))) * .13 * wet;
  float streak = noise(vec2(p.x * 170. + p.y * 9., p.y * 3.5 + T * 7.));
  c += mix(B, vec3(1.), .4) * smoothstep(.86, 1., streak) * .035;
  return c;
}`,
    // Lines of a map that slowly shifts.
    topo: `
float land(vec2 p) { return fbm(p * 1.25 + vec2(T * .009, -T * .006)) * 11. + .35 * sin(T * .05); }
vec3 scene(vec2 uv, float asp) {
  vec2 p = vec2((uv.x - .5) * asp, uv.y - .5) + M * .02 + 4.;
  float e = 1.4 / R.y, f = land(p);
  float slope = length(vec2(land(p + vec2(e, 0.)) - f, land(p + vec2(0., e)) - f)) + .0006;
  float d = abs(fract(f) - .5), line = 1. - smoothstep(slope * .55, slope * 1.7, d);
  float big = step(abs(mod(floor(f), 4.) - 1.), .1), high = clamp(f / 9., 0., 1.);
  vec3 col = mix(B, A, smoothstep(.25, .75, high));
  vec3 c = G * .5 + col * .1 * high * high;
  c += col * .05 * fract(f);
  c += col * line * (.34 + .55 * big);
  c += col * .14 * big * exp(-d * 9.);
  return c * (.75 + .4 * smoothstep(1.1, .1, length(p - 4.)));
}`,
    // Slow blobs of warm wax.
    lava: `
float melt(float a, float b, float k) { float h = clamp(.5 + .5 * (b - a) / k, 0., 1.); return mix(b, a, h) - k * h * (1. - h); }
vec3 scene(vec2 uv, float asp) {
  vec2 p = vec2((uv.x - .5) * asp, uv.y - .5);
  float d = p.y + .455 + .025 * sin(p.x * 3.1 + T * .1) + .015 * sin(p.x * 6.3 - T * .07);
  d = melt(d, .47 - p.y + .022 * sin(p.x * 2.6 - T * .08), .1);
  for (int i = 0; i < 12; i++) {
    float k = float(i), a = hash(vec2(k, 3.)), b = hash(vec2(k, 8.)), r = .045 + .1 * hash(vec2(k, 5.));
    float ph = T * (.05 + .06 * a) + k * 2.4;
    vec2 q = vec2(((k + .5) / 12. - .5 + (a - .5) * .08) * asp * .98 + .04 * sin(ph * 1.7 + k) + M.x * .015 * (.5 + b), .6 * sin(ph) + .04 * sin(ph * 2.3));
    vec2 v = p - q; float st = .22 * cos(ph); v *= vec2(1. + st, 1. - st);
    d = melt(d, length(v) - r, .11);
  }
  vec3 wax = mix(A, B, smoothstep(-.05, 1.05, uv.y + .1 * sin(p.x * 2. + T * .05)));
  vec3 c = mix(A * .1, B * .12, uv.y) + wax * .34 * exp(-max(d, 0.) * 8.) * (.4 + .6 * uv.y + .5 * (1. - uv.y));
  float in_ = 1. - smoothstep(-.0015, .0015, d), t = clamp(-d / .1, 0., 1.);
  vec3 body = wax * mix(.62, 1.08, sqrt(t)) + mix(A, vec3(1., .9, .7), .4) * .2 * t * t;
  body += vec3(1., .9, .85) * .2 * smoothstep(.022, .0, abs(-d - .016)) * smoothstep(.2, .9, uv.y * .6 + .4 * noise(p * 5.));
  return mix(c, body, in_) * .86;
}`,
    // A spiral galaxy, slowly turning.
    galaxy: `
vec3 scene(vec2 uv, float asp) {
  vec2 p = vec2((uv.x - .5) * asp, uv.y - .5) + M * .012;
  vec3 c = B * .035 + vec3(.004, .005, .012);
  c += B * .07 * smoothstep(.45, .9, fbm(p * 2.3 + 3.));
  c += vec3(.92, .95, 1.) * (stars(p + 5., 30., .16) * .75 + stars(p + 11., 64., .16) * .5);
  float a = -.42; vec2 q = mat2(cos(a), -sin(a), sin(a), cos(a)) * p; q.y *= 2.15;
  float r = length(q) + .0001, an = atan(q.y, q.x), lr = log(r);
  float tw = an + lr * 2.7 - T * .025;
  vec2 dir = vec2(cos(an - T * .025 + lr * 1.1), sin(an - T * .025 + lr * 1.1));
  float n = fbm(dir * r * 7. + 8.), n2 = fbm(dir * r * 17. + 2.);
  float arm = pow(.5 + .5 * cos(tw * 2. + (n - .5) * 2.4), 2.2);
  float disk = exp(-r * 3.1) * smoothstep(1.15, .3, r);
  vec3 col = mix(A * 1.1 + .1, B * 1.25, smoothstep(.04, .5, r));
  c += col * disk * (.16 + 1.9 * arm * (.35 + n) * (.55 + .8 * n2));
  c *= 1. - .6 * smoothstep(.5, .78, n2) * smoothstep(.75, .1, r) * pow(.5 + .5 * cos(tw * 2. - 1.3), 3.);
  c += mix(A, vec3(1.), .35) * smoothstep(.76, .92, noise(dir * r * 170.)) * arm * disk * 1.1;
  c += (mix(A, vec3(1., .95, .85), .55) * exp(-r * 13.) * .95 + A * exp(-r * 5.) * .28);
  c += vec3(1.) * meteor(vec2(uv.x * asp, uv.y), asp) * .7;
  return c;
}`,
    // Soft moving blobs of your accent colors.
    mesh: `
vec3 scene(vec2 uv, float asp) {
  vec2 p = vec2(uv.x * asp, uv.y) + M * .02; float t = T * .12;
  p += .08 * vec2(sin(p.y * 4. + t * 1.7), cos(p.x * 3.4 - t * 1.3));
  vec3 c = G * .6; vec3 pk = mix(A, vec3(1., .24, .94), .45);
  c += A * .75 * exp(-3.2 * dot(p - vec2(asp * (.22 + .08 * sin(t)), .78 + .1 * cos(t * .8)), p - vec2(asp * (.22 + .08 * sin(t)), .78 + .1 * cos(t * .8))));
  c += B * .55 * exp(-3.6 * dot(p - vec2(asp * (.84 + .07 * cos(t * .9)), .7 + .12 * sin(t)), p - vec2(asp * (.84 + .07 * cos(t * .9)), .7 + .12 * sin(t))));
  c += pk * .5 * exp(-3.4 * dot(p - vec2(asp * (.66 + .1 * sin(t * .7)), .1 + .08 * cos(t)), p - vec2(asp * (.66 + .1 * sin(t * .7)), .1 + .08 * cos(t))));
  c += B * .3 * exp(-4. * dot(p - vec2(asp * .12, .08), p - vec2(asp * .12, .08)));
  return c * .8;
}`,
  };

  // Every wallpaper there is. a, b: colors of its own; the ones without follow your theme's colors.
  const WALLS = [
    { id: 'aurora', name: 'Aurora' }, { id: 'nebula', name: 'Nebula' }, { id: 'galaxy', name: 'Galaxy', a: '#ffb27a', b: '#5b6cff' },
    { id: 'retro', name: 'Retro sun', a: '#ff3d8b', b: '#5a2be0' }, { id: 'peaks', name: 'Misty peaks', a: '#f2b8a0', b: '#33507f' }, { id: 'clouds', name: 'Clouds', a: '#ffb38a', b: '#3d5aa8' },
    { id: 'dusk', name: 'Dusk', a: '#fa7845', b: '#451a54' }, { id: 'ocean', name: 'Ocean', a: '#40cccc', b: '#054d61' }, { id: 'fireflies', name: 'Fireflies', a: '#ffd95a', b: '#1f6b52' },
    { id: 'snow', name: 'Snowfall', a: '#cfe2ff', b: '#24457a' }, { id: 'rain', name: 'Rainy city', a: '#ff9a4d', b: '#3f74ff' }, { id: 'lava', name: 'Lava lamp', a: '#ff5a2e', b: '#8a22d8' },
    { id: 'silk', name: 'Silk' }, { id: 'topo', name: 'Contours' }, { id: 'mesh', name: 'Mesh' }, { id: 'solid', name: 'Plain' },
  ];
  // Settings has no page-size canvas, only the small pictures.
  const canvas = document.getElementById('live') || document.createElement('canvas');
  let gl = null; let prog = null; let loc = {}; let scene = ''; let look = null;
  let raf = 0; let clock = 40 + Math.random() * 200; let last = 0; let scale = 1; let slow = 0; let frames = 0;
  const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
  const rgb = (h) => { const m = /^#?([0-9a-f]{6})$/i.exec(h || ''); const n = m ? parseInt(m[1], 16) : 0x0c0c11; return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };

  function start() {
    if (gl) return true;
    // failIfMajorPerformanceCaveat: no graphics card, no live wallpaper (it would keep the processor busy).
    gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true });
    if (!gl) return false;
    triangle(gl);
    return true;
  }
  const compiled = (gl, name) => {
    const make = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const p = gl.createProgram();
    const vs = make(gl.VERTEX_SHADER, 'attribute vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }');
    const fs = make(gl.FRAGMENT_SHADER, COMMON + SCENES[name] + END);
    gl.attachShader(p, vs); gl.attachShader(p, fs);
    gl.bindAttribLocation(p, 0, 'p');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      if (!gl.isContextLost()) console.error(`Wallpaper ${name}:`, gl.getShaderInfoLog(fs) || gl.getProgramInfoLog(p));
      return null;
    }
    const loc = {}; for (const u of ['R', 'T', 'A', 'B', 'G', 'M', 'S', 'V']) loc[u] = gl.getUniformLocation(p, u);
    return { p, loc };
  };
  function build(name) {
    const made = compiled(gl, name);
    if (!made) return false;
    if (prog) gl.deleteProgram(prog);
    prog = made.p; loc = made.loc; gl.useProgram(prog);
    return true;
  }
  const pct = (v) => (v == null ? 1 : v / 100);
  // On light themes the picture is shown as a negative, so brighter means drawing it darker.
  const strength = (l) => [pct(l.sat), l.flip ? Math.max(.2, 2 - pct(l.light)) : pct(l.light)];
  function paint(gl, loc, l, w, h, t, x, y) {
    gl.viewport(0, 0, w, h);
    gl.uniform2f(loc.R, w, h); gl.uniform1f(loc.T, t);
    gl.uniform3fv(loc.A, rgb(l.a)); gl.uniform3fv(loc.B, rgb(l.b)); gl.uniform3fv(loc.G, rgb(l.base));
    gl.uniform1f(loc.S, l.flip ? 0 : 1); gl.uniform2f(loc.M, x, y); gl.uniform2fv(loc.V, strength(l));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  function triangle(gl) {
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  }
  // Small still pictures, on a canvas of their own.
  let tiny = null; const tinyProgs = new Map();
  function shot(name, l, w, h) {
    if (!Object.prototype.hasOwnProperty.call(SCENES, name)) return '';
    if (!tiny || tiny.isContextLost()) {
      tinyProgs.clear();
      tiny = document.createElement('canvas').getContext('webgl', { alpha: false, antialias: false, depth: false, preserveDrawingBuffer: true, failIfMajorPerformanceCaveat: true });
      if (!tiny) return '';
      triangle(tiny);
    }
    if (!tinyProgs.has(name)) tinyProgs.set(name, compiled(tiny, name));
    const made = tinyProgs.get(name); if (!made) return '';
    const c = tiny.canvas; if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    tiny.useProgram(made.p);
    paint(tiny, made.loc, l, w, h, 96.4, 0, 0);
    return c.toDataURL('image/jpeg', .86);
  }
  function size() {
    // Soft scenes don't need every pixel; at most about 1600 across.
    const w = innerWidth * devicePixelRatio, k = Math.min(1, 1600 / w) * scale;
    const cw = Math.max(2, Math.round(w * k)), ch = Math.max(2, Math.round(innerHeight * devicePixelRatio * k));
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
  }
  function draw() {
    if (!gl || !prog || !look) return;
    size();
    paint(gl, loc, look, canvas.width, canvas.height, clock, mouse.x, mouse.y);
    window.__wallFrames = ++frames;
  }
  const running = () => !!(look && look.move && look.speed !== 0 && gl && prog && !document.hidden);
  function loop(now) {
    raf = 0;
    if (!running()) return;
    raf = requestAnimationFrame(loop);
    const dt = now - last;
    if (dt < 31) return; // 30 a second is plenty for something this slow
    last = now;
    if (dt < 1000) {
      clock += Math.min(dt, 100) / 1000 * pct(look.speed);
      // Can't keep up for a while: draw fewer pixels.
      slow = dt > 55 ? slow + 1 : Math.max(0, slow - .25);
      if (slow > 25 && scale > .35) { scale *= .75; slow = 0; }
    }
    mouse.x += (mouse.tx - mouse.x) * .05; mouse.y += (mouse.ty - mouse.y) * .05;
    draw();
  }
  function kick() { if (!raf && running()) { last = performance.now(); raf = requestAnimationFrame(loop); } }

  addEventListener('mousemove', (e) => { mouse.tx = e.clientX / innerWidth * 2 - 1; mouse.ty = 1 - e.clientY / innerHeight * 2; }, { passive: true });
  addEventListener('resize', () => { if (scene) draw(); });
  document.addEventListener('visibilitychange', kick);
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); prog = null; });
  canvas.addEventListener('webglcontextrestored', () => { gl = null; const l = look; const s = scene; scene = ''; if (l) window.vantaWall.show(s, l); });

  window.vantaWall = {
    has: (name) => Object.prototype.hasOwnProperty.call(SCENES, name),
    list: WALLS,
    seasonal: window.vantaSeasonWalls || [], // only there for a while, see src/season.js
    info: (id) => [...WALLS, ...(window.vantaSeasonWalls || [])].find((w) => w.id === id) || null,
    shot,
    // New colors for the scene that's showing, straight away.
    tune(l) { if (!look) return; look = { ...look, ...l }; draw(); kick(); },
    // Shows a scene. look: { a, b, sat, light, speed, base, flip, move }. false: not possible here, use the plain wallpaper.
    show(name, l) {
      look = l;
      if (!this.has(name) || !start()) { this.hide(); return false; }
      if (scene !== name || !prog) { if (!build(name)) { this.hide(); return false; } scene = name; }
      canvas.hidden = false;
      draw(); kick();
      return true;
    },
    hide() { canvas.hidden = true; scene = ''; look = null; },
  };
})();
