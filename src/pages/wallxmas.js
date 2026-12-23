/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
// The Christmas wallpapers, for wall.js. When they're offered is decided in src/season.js.
(() => {
  const TOOLS = `
float box(vec2 q, vec2 c, vec2 s, float e) { vec2 d = abs(q - c) - s; return smoothstep(e, -e, max(d.x, d.y)); }
vec3 bulb(float h) { return h < .2 ? vec3(1., .2, .18) : h < .4 ? vec3(.25, .9, .4) : h < .6 ? vec3(1., .78, .3) : h < .8 ? vec3(.3, .6, 1.) : vec3(1., .4, .75); }
float falling(vec2 p, float layers) {
  float s = 0.;
  for (int i = 0; i < 5; i++) {
    float k = float(i); if (k >= layers) break;
    float sz = 27. - k * 4.4;
    vec2 g = p * sz + vec2(sin(T * .23 + k * 2.) * .9 + T * .1 + M.x * .15 * k, T * (.7 + .13 * k)); vec2 id = floor(g);
    float h = hash(id + k * 17.);
    vec2 o = (vec2(hash(id + 1.7), hash(id + 4.3)) - .5) * .55 + .1 * vec2(sin(T * .9 + h * 30.), 0.);
    s += step(.45, h) * smoothstep(.13 + .02 * k, .02, length(fract(g) - .5 - o)) * (.24 + .08 * k);
  }
  return s;
}
`;
  window.vantaSeasonWalls = [
    { id: 'xmaseve', name: 'Christmas Eve', a: '#ffc062', b: '#23418a' },
    { id: 'xmastree', name: 'Christmas tree', a: '#ffcf6b', b: '#17693f' },
    { id: 'fairylights', name: 'Fairy lights', a: '#ffd591', b: '#3a1a5e' },
    { id: 'fireplace', name: 'Fireplace', a: '#ff8a2b', b: '#7a2f22' },
    { id: 'snowflakes', name: 'Snowflakes', a: '#fff1df', b: '#a3142a' },
  ];
  window.vantaSeasonScenes = {
    // A village in the snow. Now and then someone flies past the moon.
    xmaseve: `${TOOLS}
float pine(vec2 q, float h, float w) {
  float t = (h - q.y) / h;
  if (t < 0. || q.y < -.03) return 0.;
  return smoothstep(.0015, -.0015, abs(q.x) - w * t * (.6 + .4 * fract(t * 5.)));
}
float ground(float x, float i) { return .33 - .105 * i + .1 * (noise(vec2(x * 1.4 + i * 3.1, i)) - .5); }
vec3 house(vec3 c, vec2 q, float h, vec3 wall, vec3 snow) {
  c += A * .22 * exp(-length((q - vec2(0., .3)) * vec2(.9, 1.3)) * 2.6);
  c = mix(c, wall * .7, box(q, vec2(.26, .8), vec2(.06, .17), .012));
  c = mix(c, snow, box(q, vec2(.26, .98), vec2(.08, .03), .012));
  c = mix(c, wall * (.8 + .4 * q.y), box(q, vec2(0., .2), vec2(.42, .34), .012));
  float t = 1. - q.y;
  float roof = smoothstep(-.012, .012, .56 * t / .5 - abs(q.x)) * smoothstep(.48, .5, q.y);
  c = mix(c, snow * (.8 + .25 * q.y), roof);
  float gable = smoothstep(-.012, .012, .56 * (.88 - q.y) / .5 - abs(q.x)) * step(.5, q.y);
  c = mix(c, wall * 1.1, gable);
  float glow = .82 + .18 * sin(T * (.7 + h) + h * 40.);
  vec2 w = vec2(abs(q.x), q.y);
  float win = box(w, vec2(.24, .3), vec2(.09, .1), .01) + box(q, vec2(0., .62), vec2(.06, .07), .01);
  win *= 1. - .75 * max(smoothstep(.02, .008, abs(w.x - .24)) * step(.1, w.x), smoothstep(.02, .008, abs(q.y - .3)) * step(.1, w.x));
  c = mix(c, A * 1.25 * glow, win);
  c = mix(c, vec3(.45, .1, .09), box(q, vec2(0., .14), vec2(.075, .2), .01));
  c += vec3(.1, .5, .2) * smoothstep(.02, .005, abs(length(q - vec2(0., .24)) - .035));
  return c;
}
vec3 scene(vec2 uv, float asp) {
  vec2 p = vec2(uv.x * asp, uv.y);
  vec3 c = mix(B * .95 + A * .07, B * .16, smoothstep(.2, 1., uv.y));
  vec3 snow = mix(B, vec3(.86, .92, 1.), .62);
  c += vec3(.9, .95, 1.) * stars(p + 2., 40., .14) * smoothstep(.4, .85, uv.y) * .8;
  vec2 m = vec2(asp * .7 + M.x * .005, .82); float d = length(p - m);
  c += vec3(1., .95, .82) * (.2 * exp(-d * 5.) + .9 * smoothstep(.066, .061, d) * (.8 + .3 * noise(p * 30.)));
  // The sleigh
  float f = fract(T / 38.) * 38. / 15.;
  if (f < 1.) {
    vec2 q = p - vec2(mix(-.35, asp + .35, f), .76 + .035 * sin(f * 9.) + .03 * f); q *= 17.;
    float s = 0.;
    for (int i = 0; i < 4; i++) {
      vec2 r = q - vec2(1. + float(i) * .85, .1 * sin(T * 6. + float(i) * 1.7));
      s = max(s, smoothstep(.04, .0, length(r * vec2(.55, 1.25)) - .17));
      s = max(s, smoothstep(.03, .0, length(r - vec2(.3, .22)) - .085));
      s = max(s, smoothstep(.05, .01, abs(r.x - .32 - (r.y - .3) * .3)) * step(.28, r.y) * step(r.y, .52));
      s = max(s, smoothstep(.05, .01, abs(abs(r.x + .02 * sin(T * 9.)) - .2 - .12 * sin(T * 8. + float(i)) * r.y)) * step(-.42, r.y) * step(r.y, 0.));
    }
    s = max(s, smoothstep(.04, .01, abs(q.y - .05)) * step(-.3, q.x) * step(q.x, 3.6) * .8);
    s = max(s, box(q, vec2(-.75, .0), vec2(.48, .2), .05)); s = max(s, box(q, vec2(-1.17, .25), vec2(.07, .3), .05));
    s = max(s, smoothstep(.05, .0, length(q - vec2(-.6, .42)) - .24)); s = max(s, smoothstep(.05, .0, length(q - vec2(-.5, .78)) - .13));
    s = max(s, smoothstep(.05, .01, abs(q.y + .34)) * step(-1.3, q.x) * step(q.x, -.15));
    c = mix(c, B * .05, s);
    c += vec3(1., .1, .08) * exp(-length(q - vec2(3.98, .3)) * 9.) * 1.6;
    float back = -1.3 - q.x; float tw = hash(floor(q * 5.) + floor(T * 5.));
    c += A * step(0., back) * exp(-back * .33) * exp(-abs(q.y + .1 + .12 * sin(back * 2.)) * 3.2) * (.16 + step(.93, tw) * .9);
  }
  for (int i = 0; i < 4; i++) {
    float k = float(i), x = p.x + M.x * (.003 + .006 * k), gr = ground(x, k);
    float n = 11. - k * 2.2;
    for (int j = 0; j < 2; j++) {
      float gx = x * n + float(j) * .5, id = floor(gx), h = hash(vec2(id, k + float(j) * 7.));
      float cx = (id + .5 + (h - .5) * .4 - float(j) * .5) / n; vec2 q = vec2(x - cx, uv.y - ground(cx, k));
      float hh = (.8 + .8 * h) / n, tr = pine(q, hh, .36 / n) * step(.42, h);
      vec3 col = mix(B * .5, B * .16 + vec3(0., .03, .02), k / 3.); col = mix(col, snow * .8, smoothstep(.5, .9, noise(q * 90. + id)) * .45);
      c = mix(c, col, tr);
      if (k > .5 && h > .7) { vec2 l = floor(q * n * 9.); float lh = hash(l + id); c += bulb(hash(l + 3.)) * tr * step(.6, lh) * smoothstep(.45, .05, length(fract(q * n * 9.) - .5)) * (.55 + .45 * sin(T * 2. + lh * 50.)); }
    }
    if (k > .5 && k < 2.5) {
      float n2 = 4.6 - k * 1.1, g2 = x * n2 + k * .37, id = floor(g2), h = hash(vec2(id, k * 5. + 2.));
      float cx = (id + .5 + (h - .5) * .3 - k * .37) / n2;
      if (h > .3) c = house(c, vec2(x - cx, uv.y - ground(cx, k) + .012) * n2 * 1.75, h, mix(vec3(.24, .13, .12), vec3(.13, .16, .27), hash(vec2(id, 9.))), snow);
    }
    vec3 hill = mix(snow * .5, snow * .92, k / 3.) * (.72 + .4 * smoothstep(.13, 0., gr - uv.y)) * (.92 + .16 * noise(vec2(x * 3., uv.y * 9.)));
    c = mix(c, hill, smoothstep(.0016, -.0016, uv.y - gr));
  }
  return c + vec3(.9, .95, 1.) * falling(p, 3.) * .62;
}`,
    // A big tree with lights, and something under it.
    xmastree: `${TOOLS}
float wide(float y) { float t = clamp((.86 - y) / .7, 0., 1.); return .27 * t * (.74 + .26 * fract(t * 6.)); }
vec3 gift(vec3 c, vec2 q, vec2 s, vec3 col, vec3 rib) {
  float b = box(q, vec2(0., s.y), s, .002);
  c = mix(c, col * (.55 + .5 * smoothstep(-s.x, s.x, -q.x)), b);
  c = mix(c, rib, b * max(smoothstep(.008, .006, abs(q.x)), smoothstep(.007, .005, abs(q.y - s.y * 1.35))));
  vec2 r = vec2(abs(q.x) - .014, q.y - s.y * 2. - .009);
  return mix(c, rib, smoothstep(.004, .002, abs(length(r * vec2(.8, 1.2)) - .01)));
}
vec3 scene(vec2 uv, float asp) {
  vec2 p = vec2(uv.x * asp, uv.y); float tx = asp * .5 + M.x * .004;
  vec2 q = vec2(p.x - tx, uv.y);
  vec3 c = mix(vec3(.16, .055, .075), vec3(.34, .13, .11), exp(-length((q - vec2(0., .45)) * vec2(.8, 1.)) * 1.5)) * (.94 + .06 * smoothstep(.35, .65, abs(fract(p.x * 9.) - .5) * 2.)) + A * .2 * exp(-length((q - vec2(0., .45)) * vec2(1., .8)) * 2.4);
  { // a window with the night outside, on either side
    vec2 w = vec2(abs(q.x) - .62, uv.y - .6); float fr = box(w, vec2(0.), vec2(.135, .205), .002), pane = box(w, vec2(0.), vec2(.12, .19), .002);
    vec2 sw = p * 24. + vec2(sin(T * .4), T * .9); float sn = step(.5, hash(floor(sw))) * smoothstep(.2, .05, length(fract(sw) - .5));
    vec3 night = mix(vec3(.2, .27, .5), vec3(.05, .08, .2), smoothstep(-.2, .2, w.y)) + sn * .5;
    night = mix(night, vec3(.75, .82, .95), smoothstep(.004, -.004, w.y + .165 - .012 * sin(w.x * 30.)));
    c = mix(c, vec3(.4, .24, .16), fr); c = mix(c, night, pane * (1. - max(smoothstep(.006, .004, abs(w.x)), smoothstep(.006, .004, abs(w.y - .03)))));
  }
  for (int i = 0; i < 26; i++) { // blurry lights far away
    float f = float(i); vec2 o = vec2(hash(vec2(f, 1.)) * asp, .2 + .8 * hash(vec2(f, 2.))) + M * .008; float r = .02 + .035 * hash(vec2(f, 3.)), d = length(p - o);
    c += mix(A, bulb(hash(vec2(f, 4.))), .45) * (smoothstep(r, r * .82, d) * .1 + smoothstep(r * .16, 0., abs(d - r * .9)) * .05) * (.55 + .45 * sin(T * (.3 + .5 * hash(vec2(f, 5.))) + f * 4.));
  }
  float fl = smoothstep(.002, -.002, uv.y - .13);
  vec3 wood = vec3(.3, .16, .09) * (.7 + .5 * noise(vec2(p.x * 3., uv.y * 70.))) + A * .13 * exp(-abs(q.x) * 3.);
  c = mix(c, wood, fl);
  c *= 1. - .45 * exp(-pow(length((q - vec2(0., .1)) * vec2(1., 5.)), 2.) * 9.);
  c = mix(c, vec3(.3, .16, .09) * (.6 + .5 * smoothstep(-.03, .02, -q.x)), box(q, vec2(0., .13), vec2(.025, .06), .002));
  float n = noise(vec2(q.x * 60., uv.y * 60.)), w = wide(uv.y) + .012 * (n - .5);
  float tree = smoothstep(.003, -.003, abs(q.x) - w) * step(.16, uv.y);
  float t = (.86 - uv.y) / .7;
  vec3 leaf = B * (.5 + .85 * fract(t * 6.)) * (.55 + .8 * noise(vec2(q.x * 90. + uv.y * 40. * sign(q.x), uv.y * 120.))) * (.65 + .5 * smoothstep(w, 0., abs(q.x + .05)));
  c = mix(c, leaf, tree);
  for (int i = 0; i < 76; i++) {
    float f = float(i), y = .185 + .62 * (1. - sqrt(1. - .985 * (f + .5) / 76.)), r = fract(f * .618034), h = fract(f * .7548777 + .13);
    float ww = wide(y) * .9; vec2 o = vec2((r * 2. - 1.) * ww, y); float d = length(q - o);
    if (h > .72) { // a ball
      vec3 col = bulb(hash(vec2(f, 9.))) * .75; float s = smoothstep(.0135, .0115, d);
      c = mix(c, col * (.35 + .8 * smoothstep(.022, 0., length(q - o - vec2(-.004, .005)))) + smoothstep(.0045, .001, length(q - o - vec2(-.004, .005))) * .8, s);
    } else {
      float on = .45 + .55 * sin(T * (.8 + 1.3 * h) + f * 7.); vec3 col = mix(A, bulb(hash(vec2(f, 9.))), .6);
      c += col * on * (.00009 / (d * d + .00009) * .55 + .13 * exp(-d * 34.)) + vec3(1.) * smoothstep(.0045, .001, d) * on * .8;
    }
  }
  vec2 s = q - vec2(0., .885); float a = atan(s.x, s.y), r = length(s), ray = abs(mod(a + .6283, 1.2566) - .6283);
  float star = smoothstep(.002, -.002, r * cos(ray) + r * sin(ray) * 1.376 * 1.4 - .041);
  c += A * (.5 * exp(-r * 11.) + .12 * exp(-abs(s.x) * 90.) * exp(-abs(s.y) * 9.) + .12 * exp(-abs(s.y) * 90.) * exp(-abs(s.x) * 9.)) * (.85 + .15 * sin(T * 1.3));
  c = mix(c, A * 1.1 + .15, star);
  c = gift(c, q - vec2(-.19, .085), vec2(.055, .042), vec3(.75, .12, .14), A); c = gift(c, q - vec2(.2, .08), vec2(.065, .034), vec3(.15, .3, .62), vec3(.92));
  c = gift(c, q - vec2(-.085, .07), vec2(.042, .03), B * 1.3, vec3(.85, .15, .17)); c = gift(c, q - vec2(.095, .068), vec2(.036, .046), vec3(.85, .8, .72), vec3(.75, .12, .14));
  return c;
}`,
    // Strings of colored bulbs, swaying a little.
    fairylights: `${TOOLS}
vec3 scene(vec2 uv, float asp) {
  vec2 p = vec2(uv.x * asp, uv.y);
  vec3 c = mix(B * .75, B * .14, smoothstep(-.1, 1., uv.y + .25 * (fbm(p * 1.6 + T * .01) - .5))) + A * .05 * exp(-uv.y * 3.);
  for (int i = 0; i < 30; i++) {
    float f = float(i), r = .025 + .055 * hash(vec2(f, 3.)); vec2 o = vec2(hash(vec2(f, 1.)) * asp + .02 * sin(T * .1 + f), hash(vec2(f, 2.))) + M * .012; float d = length(p - o);
    c += mix(A, bulb(hash(vec2(f, 4.))), .55) * (smoothstep(r, r * .8, d) * .075 + smoothstep(r * .14, 0., abs(d - r * .9)) * .035) * (.5 + .5 * sin(T * (.25 + .4 * hash(vec2(f, 5.))) + f * 4.));
  }
  for (int i = 0; i < 6; i++) {
    float k = float(i), z = i == 1 || i == 4 ? 1.25 : i == 0 || i == 5 ? 1. : .75;
    float base = i < 4 ? 1.04 - k * .095 : .19 - (k - 4.) * .14, span = 1.15 * z, off = hash(vec2(k, 3.)) * 3.;
    float x = p.x + off + M.x * .01 * z;
    #define ROPE(X) (base - .1 * z * (1. - pow(2. * fract((X) / span) - 1., 2.)) + .004 * sin(T * .6 + (X) * 5. + k))
    float y = ROPE(x);
    c = mix(c, B * .55 + vec3(.06, .08, .07), smoothstep(.0026 * z, .001, abs(uv.y - y)));
    float n = 15. / z; float id = floor(x * n);
    for (int j = -1; j <= 1; j++) {
      float b = id + float(j), cx = (b + .5) / n, h = hash(vec2(b, k)); vec2 q = vec2(x - cx, uv.y - ROPE(cx) + .015 * z) / z;
      q.x += q.y * .25 * sin(T * .7 + h * 20.);
      float on = .4 + .6 * smoothstep(-.7, .6, sin(T * (.5 + .7 * h) + h * 60.)); vec3 col = mix(bulb(fract(h * 7.3)), A, .15);
      float d = length(q * vec2(1.25, clamp(1. - q.y * 12., .7, 1.4)));
      c = mix(c, B * .55 + vec3(.06, .08, .07), box(q, vec2(0., .0115), vec2(.0035, .005), .001));
      c += col * on * (.34 * exp(-length(q) * 26.) + .00006 / (dot(q, q) + .0003));
      c = mix(c, col * (.35 + .8 * on) + .35 * on * smoothstep(.007, 0., d), smoothstep(.0098, .0082, d));
    }
  }
  return c;
}`,
    // Stockings over a warm fire.
    fireplace: `${TOOLS}
vec3 bricks(vec2 p, vec3 col) {
  vec2 g = p * vec2(8.5, 19.); g.x += .5 * mod(floor(g.y), 2.); vec2 f = fract(g), id = floor(g);
  float m = smoothstep(0., .035, f.x) * smoothstep(1., .965, f.x) * smoothstep(0., .08, f.y) * smoothstep(1., .92, f.y);
  return mix(col * .22, col * (.45 + .5 * hash(id)) * (.8 + .4 * noise(p * 55.)), m);
}
vec3 stocking(vec3 c, vec2 q, vec3 col) {
  q.x += .012 * sin(T * .5 + col.g * 30.) * (.05 - q.y);
  float s = max(box(q, vec2(0., -.055), vec2(.021, .055), .002), smoothstep(.002, -.002, length((q - vec2(.014, -.112)) * vec2(.72, 1.)) - .0255));
  c = mix(c, col * (.6 + .4 * smoothstep(-.03, .02, q.x)), s);
  return mix(c, vec3(.93, .88, .82), box(q, vec2(0., -.008), vec2(.0255, .0125), .002));
}
vec3 scene(vec2 uv, float asp) {
  vec2 p = vec2(uv.x * asp, uv.y), q = vec2(p.x - asp * .5, uv.y);
  float flick = .86 + .09 * sin(T * 5.1) * sin(T * 3.3) + .1 * (noise(vec2(T * 2.6, 1.)) - .5);
  float hw = .47, top = .4;
  float arch = top - .07 * pow(abs(q.x) / hw, 2.);
  vec3 c = bricks(p, B * 1.25 + .03);
  float d = length((q - vec2(0., .12)) * vec2(.72, 1.));
  c *= .5 + 1.5 * exp(-d * 1.9) * flick; c += A * .13 * exp(-d * 2.2) * flick;
  float open = smoothstep(.003, -.003, max(abs(q.x) - hw, uv.y - arch)) * step(.05, uv.y);
  float rim = smoothstep(.003, -.003, max(abs(q.x) - hw - .035, uv.y - arch - .035)) * (1. - open);
  c = mix(c, B * (.5 + .5 * noise(p * 40.)) * (.5 + .9 * flick * exp(-d * 1.2)), rim * .75);
  if (open > 0.) {
    vec3 in_ = bricks(p * 1.25, B * .7) * (.2 + 1.3 * exp(-length(q - vec2(0., .1)) * 4.) * flick);
    float x = q.x * 2.15, y = (uv.y - .075) * 2.35;
    float n1 = fbm(vec2(x * 2.4, y * 1.7 - T * 1.05)), n2 = fbm(vec2(x * 4.6 + 9., y * 3. - T * 1.75));
    float shape = 1.42 - pow(abs(x) * 1.05, 2.) * 1.05 - y * 1.2;
    float fire = smoothstep(.0, .8, shape * (.42 + 1.3 * n1) - .5 + .5 * (n2 - .5));
    in_ += A * fire * 1.05 + vec3(1., .75, .28) * pow(fire, 2.6) * .8 + vec3(1., .95, .75) * pow(fire, 7.) * .5;
    for (int i = 0; i < 3; i++) { // logs
      float k = float(i); vec2 l = q - vec2((k - 1.) * .13, .085 + (i == 1 ? .035 : 0.)); l.y += l.x * (k - 1.) * .18;
      float s = smoothstep(.003, -.003, max(abs(l.x) - .17, abs(l.y) - .021 - .003 * noise(l * 60.)));
      in_ = mix(in_, vec3(.12, .06, .035) * (.5 + noise(l * vec2(18., 130.))) + A * .55 * smoothstep(.55, .85, noise(l * vec2(26., 60.) + T * .12)) * flick, s);
    }
    c = mix(c, in_, open);
  }
  for (int i = 0; i < 14; i++) { // sparks
    float f = float(i), t = fract(T * (.09 + .07 * hash(vec2(f, 1.))) + f * .37); vec2 o = vec2((hash(vec2(f, 2.)) - .5) * .5 + .04 * sin(t * 9. + f), .12 + t * .5);
    c += A * .00003 / (dot(q - o, q - o) + .00002) * (1. - t) * .6;
  }
  float hearth = smoothstep(.002, -.002, uv.y - .05); c = mix(c, B * .3 * (.6 + .5 * noise(p * vec2(9., 60.))) * (.5 + 1.2 * exp(-abs(q.x) * 1.8) * flick), hearth);
  float my = .52;
  c *= 1. - .5 * smoothstep(.07, 0., my - uv.y) * step(uv.y, my) * step(abs(q.x), .74);
  float mantel = box(q, vec2(0., my + .014), vec2(.72, .021), .002);
  c = mix(c, vec3(.5, .27, .14) * (.7 + .6 * noise(vec2(p.x * 5., uv.y * 160.))) * (.75 + .5 * flick * exp(-abs(q.x) * 1.4)), mantel);
  for (int i = 0; i < 4; i++) { float f = float(i); float sx = (i < 2 ? -1. : 1.) * (i == 0 || i == 3 ? .64 : .545); c = stocking(c, q - vec2(sx, my - .004), i == 1 || i == 3 ? vec3(.1, .42, .2) : vec3(.7, .08, .1)); }
  if (abs(q.x) < .74 && abs(uv.y - my) < .1) { // garland
    float gy = my + .05 - .012 * abs(sin(q.x * 9.)); float n = noise(q * 85.), g = smoothstep(.021 + .013 * n, .016 + .013 * n, abs(uv.y - gy)) * step(abs(q.x), .72);
    c = mix(c, vec3(.07, .34, .15) * (.45 + 1.2 * n), g);
    float gx = q.x * 17., id = floor(gx), h = hash(vec2(id, 4.)); vec2 o = vec2(fract(gx) - .5, (uv.y - gy + (h - .5) * .016) * 17.); float on = .5 + .5 * sin(T * (1. + h) + h * 40.);
    c += mix(bulb(fract(h * 5.7)), A, .25) * (smoothstep(.11, .06, length(o)) + .35 * exp(-length(o) * 6.)) * (.35 + .65 * on);
  }
  return c;
}`,
    // Big paper snowflakes, with a knitted border.
    snowflakes: `${TOOLS}
float flake(vec2 q, float h, float e) {
  float r = length(q); if (r > 1.) return 0.;
  float a = abs(mod(atan(q.y, q.x) + .5236, 1.0472) - .5236); vec2 s = r * vec2(cos(a), sin(a));
  float d = smoothstep(.032 + e, .032 - e, s.y) * step(s.x, .97);
  for (int k = 0; k < 3; k++) {
    float x0 = .34 + .2 * float(k) + .05 * h; vec2 t = s - vec2(x0, 0.); float al = dot(t, vec2(.5, .866)), ac = abs(dot(t, vec2(.866, -.5)));
    d = max(d, smoothstep(.026 + e, .026 - e, ac) * step(0., al) * smoothstep(e, -e, al - (.3 - .07 * float(k)) * (.75 + .5 * h)));
  }
  float hex = s.x; d = max(d, smoothstep(.022 + e, .022 - e, abs(hex - .2 - .08 * h)));
  return max(d, smoothstep(.07 + e, .07 - e, r));
}
vec3 scene(vec2 uv, float asp) {
  vec2 p = vec2(uv.x * asp, uv.y);
  vec3 c = B * (.36 + .75 * exp(-pow(length((p - vec2(asp * .5, .62)) * vec2(.75, 1.)), 2.) * 1.7)) * (.93 + .14 * noise(p * 260.));
  for (int i = 0; i < 24; i++) {
    float f = float(i), h = hash(vec2(f, 3.)), z = f < 15. ? .025 + .025 * h : .05 + .06 * h, sp = (f < 15. ? .012 : .02) * (.7 + .6 * h);
    float y = 1.2 - fract(hash(vec2(f, 2.)) + T * sp) * 1.4; float x = fract(f * .381966 + .07 * h) * asp + .03 * sin(T * .22 + f * 3.) + M.x * z * .16;
    vec2 q = (p - vec2(x, y)) / z; float a = T * (h - .5) * .3 + f; q = mat2(cos(a), -sin(a), sin(a), cos(a)) * q;
    float s = flake(q - vec2(.0, .0), h, .0016 / z);
    c = mix(c, A, s * (f < 15. ? .2 : .42 + .25 * h));
  }
  c += A * falling(p, 3.) * .45;
  // The border: stitches in rows
  float px = .0125; vec2 g = p / px; g.y += abs(fract(g.x) - .5) * .7 - .2; vec2 id = floor(g); float row = id.y, X = mod(id.x, 24.);
  if (row < 15.) {
    float on = 0.; float tx = abs(X - 12.);
    if (row == 14. || row == 0.) on = mod(id.x, 2.); else if (row == 12. || row == 2.) on = 1.;
    else if (row > 3. && row < 11.) { float ty = 10. - row; on = step(tx, floor(ty * .75)) * step(ty, 5.) + step(tx, 0.) * step(5., ty); float hx = min(X, 24. - X); on = max(on, step(abs(hx + abs(row - 7.) - 3.), .1) + step(hx + abs(row - 7.), .1)); }
    vec3 yarn = mix(B * .55, A * .9, clamp(on, 0., 1.));
    vec2 k = fract(g) - .5; c = yarn * (.72 + .4 * smoothstep(.5, .1, abs(abs(k.x) - .25) * 2.) * smoothstep(.55, .2, abs(k.y))) * (.9 + .2 * noise(p * 400.));
  } else c *= 1. - .45 * exp(-(uv.y - .1875) * 45.);
  return c;
}`,
  };
})();
