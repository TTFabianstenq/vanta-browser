/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
// Live wallpapers for the new tab page, drawn by the graphics card (WebGL). One small program per scene.
// Kept light on purpose: 30 frames a second, never larger than it needs to be, paused whenever the page is
// hidden, minimized or covered, and it lowers its own quality on slow PCs. Without WebGL the
// page falls back to the plain CSS wallpaper.
(() => {
  const COMMON = `
precision highp float;
uniform vec2 R; uniform float T; uniform vec3 A; uniform vec3 B; uniform vec3 G; uniform vec2 M;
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
  return step(1. - amount, h) * smoothstep(.09, .0, length(f - o)) * tw * (.4 + .6 * hash(id + 1.3));
}
// Now and then a shooting star.
float meteor(vec2 p, float asp) {
  float k = floor(T / 9.), f = fract(T / 9.) * 9.;
  if (f > .9) return 0.;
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
  c += (hash(gl_FragCoord.xy + fract(T)) - .5) / 160.; // hides color steps in the dark parts
  gl_FragColor = vec4(c, 1.);
}`;
  const SCENES = {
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
  vec3 c = mix(vec3(.98, .47, .27), vec3(.66, .22, .38), smoothstep(0., .22, h));
  c = mix(c, vec3(.27, .1, .33), smoothstep(.14, .5, h));
  c = mix(c, vec3(.05, .035, .13), smoothstep(.4, 1.05, h));
  vec2 s = vec2(asp * .8 + M.x * .01, hz + .06); float d = length(p - s);
  c += vec3(1., .5, .24) * exp(-d * 4.2) * .5;
  float cl = fbm(vec2(p.x * 1.5 + T * .008, p.y * 9.));
  c = mix(c, mix(vec3(.95, .42, .36), vec3(.2, .08, .24), smoothstep(.1, .6, h)), smoothstep(.5, .85, cl) * .6 * smoothstep(1., .3, h));
  float thin = 1. - smoothstep(.5, .8, cl) * .55;
  c = mix(c, mix(vec3(1.25, .74, .4), vec3(1.25, 1.05, .74), smoothstep(-.09, .09, p.y - s.y)), smoothstep(.092, .087, d) * thin * (1. - water * .8));
  c += vec3(1., .9, .95) * stars(p, 44., .14) * smoothstep(.5, 1., h) * .7;
  if (water > .5) {
    float gl = noise(vec2(uv.x * asp * 26., dep * 160. / (.15 + dep) - T * .9));
    c = c * (.6 - dep * .8) + vec3(1., .55, .3) * smoothstep(.62, 1., gl) * exp(-abs(uv.x * asp - s.x) * (5. - dep * 6.)) * .55;
  }
  return c * .82;
}`,
    // Under the surface, with light coming down.
    ocean: `
vec3 scene(vec2 uv, float asp) {
  vec2 p = vec2(uv.x * asp, uv.y) + M * .012;
  vec3 c = mix(vec3(.004, .03, .06), vec3(.02, .3, .38), pow(uv.y, 1.5));
  vec2 src = vec2(asp * .62, 1.35); vec2 v = p - src; float an = atan(v.x, -v.y);
  float ray = noise(vec2(an * 9. + T * .07, T * .06)) * .6 + noise(vec2(an * 21. - T * .09, 4.)) * .4;
  c += vec3(.25, .8, .8) * smoothstep(.42, .95, ray) * pow(uv.y, 1.2) * .55;
  float w1 = noise(p * 5. + vec2(T * .15, T * .1)), w2 = noise(p * 5. - vec2(T * .12, -T * .13) + 7.);
  c += vec3(.3, .95, .9) * pow(1. - abs(w1 - w2), 14.) * smoothstep(.55, 1.05, uv.y) * .3;
  for (int i = 0; i < 3; i++) {
    float k = float(i), sz = 9. + k * 7.;
    vec2 g = p * sz + vec2(sin(T * .2 + k) * .3, -T * (.1 + .05 * k)); vec2 id = floor(g), f = fract(g) - .5;
    float h = hash(id + k * 9.);
    c += vec3(.6, 1., .95) * step(.86, h) * smoothstep(.12, 0., length(f - (vec2(hash(id), hash(id + 2.)) - .5) * .6)) * (.32 - .07 * k);
  }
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

  const canvas = document.getElementById('live');
  let gl = null; let prog = null; let loc = {}; let scene = ''; let look = null;
  let raf = 0; let clock = 40 + Math.random() * 200; let last = 0; let scale = 1; let slow = 0; let frames = 0;
  const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
  const rgb = (h) => { const m = /^#?([0-9a-f]{6})$/i.exec(h || ''); const n = m ? parseInt(m[1], 16) : 0x0c0c11; return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };

  function start() {
    if (gl) return true;
    // failIfMajorPerformanceCaveat: no graphics card, no live wallpaper (it would keep the processor busy).
    gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true });
    if (!gl) return false;
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    return true;
  }
  function build(name) {
    const make = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const p = gl.createProgram();
    const vs = make(gl.VERTEX_SHADER, 'attribute vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }');
    const fs = make(gl.FRAGMENT_SHADER, COMMON + SCENES[name] + END);
    gl.attachShader(p, vs); gl.attachShader(p, fs);
    gl.bindAttribLocation(p, 0, 'p');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      if (!gl.isContextLost()) console.error(`Wallpaper ${name}:`, gl.getShaderInfoLog(fs) || gl.getProgramInfoLog(p));
      return false;
    }
    if (prog) gl.deleteProgram(prog);
    prog = p; gl.useProgram(p);
    loc = {}; for (const u of ['R', 'T', 'A', 'B', 'G', 'M']) loc[u] = gl.getUniformLocation(p, u);
    return true;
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
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(loc.R, canvas.width, canvas.height);
    gl.uniform1f(loc.T, clock);
    gl.uniform3fv(loc.A, rgb(look.a)); gl.uniform3fv(loc.B, rgb(look.b)); gl.uniform3fv(loc.G, rgb(look.base));
    gl.uniform2f(loc.M, mouse.x, mouse.y);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    window.__wallFrames = ++frames;
  }
  const running = () => !!(look && look.move && gl && prog && !document.hidden);
  function loop(now) {
    raf = 0;
    if (!running()) return;
    raf = requestAnimationFrame(loop);
    const dt = now - last;
    if (dt < 31) return; // 30 a second is plenty for something this slow
    last = now;
    if (dt < 1000) {
      clock += Math.min(dt, 100) / 1000;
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
    // Shows a scene. look: { a, b, base, move }. false: not possible here, use the plain wallpaper.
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
