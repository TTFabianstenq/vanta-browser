'use strict';
// Profile pictures: editor, saving, showing everywhere, removing.
// Run: node_modules\electron\dist\electron.exe tests\pftest.js <out.json>
const { app, webContents, BrowserWindow, nativeImage } = require('electron');
const path = require('path'); const fs = require('fs'); const os = require('os');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vanta-pf-'));
app.setPath('userData', tmp);
fs.writeFileSync(path.join(tmp, 'vanta.json'), JSON.stringify({ settings: { restoreSession: false } }));
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
const errs = []; process.on('uncaughtException', (e) => errs.push(String(e.stack)));
require(path.join(__dirname, '..', 'src', 'main.js'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const all = () => webContents.getAllWebContents().filter((w) => !w.isDestroyed());
const js = (wc, c) => Promise.race([wc.executeJavaScript(c), wait(15000).then(() => 'JS-TIMEOUT')]);
const out = { checks: {} };
const ok = (name, cond, detail) => { out.checks[name] = cond ? 'PASS' : `FAIL ${detail === undefined ? '' : JSON.stringify(detail)}`; };
const shots = process.env.PF_SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'vanta-pfshots-'));
app.whenReady().then(async () => {
  try {
    await wait(4000);
    const bw = BrowserWindow.getAllWindows().find((w) => w.isVisible());
    const ui = all().find((w) => /ui[\\/]index\.html$/.test(w.getURL()));
    const ov = all().find((w) => /ui[\\/]overlay\.html$/.test(w.getURL()));
    const tab = all().find((w) => /^vanta:\/\/newtab/.test(w.getURL()));
    await new Promise((r) => { tab.once('did-finish-load', r); tab.loadURL('vanta://settings/#profiles'); }); await wait(800);
    ok('toolbar profile button hidden at first (one profile, no picture)', await js(ui, `document.querySelector('#b-profile').hidden`) === true);
    ok('avatar is a button', await js(tab, `!!document.querySelector('[data-pf-pic="default"]')`));
    // Open the editor (no user gesture, so no OS file picker), then feed it a picture made in the page.
    await js(tab, `document.querySelector('[data-pf-pic="default"]').click(); 1`); await wait(300);
    ok('editor opens', await js(tab, `!!document.querySelector('.pfe')`));
    await js(tab, `(async () => {
      const c = document.createElement('canvas'); c.width = 600; c.height = 400; const x = c.getContext('2d');
      x.fillStyle = '#e11d48'; x.fillRect(0, 0, 300, 400); x.fillStyle = '#2563eb'; x.fillRect(300, 0, 300, 400);
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
      loadPicFile(new File([blob], 'me.jpg', { type: 'image/jpeg' })); return 1; })()`);
    await wait(700);
    ok('crop view shown with zoom and save', await js(tab, `!document.querySelector('#pfe-canvas').hidden && !document.querySelector('#pfe-zoom').hidden && !document.querySelector('#pfe-save').hidden`));
    // Drag the picture far right: it must stop at the edge (picture always covers the circle).
    await js(tab, `PE.x = 9999; drawPic(); 1`);
    ok('drag is clamped so the circle stays covered', await js(tab, `PE.x`) === await js(tab, `(PE.img.naturalWidth * PE.scale - 240) / 2`));
    await js(tab, `document.querySelector('#pfe-range').value = 2; zoomPic(2); 1`);
    const img = await tab.capturePage(); fs.writeFileSync(path.join(shots, 'pf-editor.png'), img.toPNG());
    await js(tab, `document.querySelector('#pfe-save').click(); 1`); await wait(1200);
    ok('editor closes after save', await js(tab, `!document.querySelector('.pfe')`));
    const pj = JSON.parse(fs.readFileSync(path.join(tmp, 'profiles.json'), 'utf8'));
    const me = pj.list.find((x) => x.id === 'default');
    ok('profiles.json records the picture', me && me.pic > 0, pj);
    const file = path.join(tmp, 'Avatars', 'default.png');
    const ni = fs.existsSync(file) ? nativeImage.createFromPath(file) : null;
    ok('saved as a 256×256 PNG', ni && ni.getSize().width === 256 && ni.getSize().height === 256, ni && ni.getSize());
    // Left edge of the saved picture was zoomed 2x at the right edge: mostly blue there.
    if (ni) { const b = ni.toBitmap(); const px = (x, y) => { const o = (y * 256 + x) * 4; return [b[o + 2], b[o + 1], b[o]]; }; out.px = [px(20, 128), px(235, 128)]; }
    ok('settings shows the picture', await js(tab, `!!document.querySelector('[data-pf-pic="default"] img')`));
    await wait(600);
    ok('toolbar button shows the picture', await js(ui, `!document.querySelector('#b-profile').hidden && !!document.querySelector('#b-profile img')`));
    // Profile switcher.
    await js(ui, `document.querySelector('#b-profile').click(); 1`); await wait(700);
    ok('switcher shows the picture', await js(ov, `!!document.querySelector('.pfp .pf-me .pf-av img')`));
    const sw = await bw.webContents.capturePage().catch(() => null); void sw;
    await js(ov, `document.querySelector('.backdrop') && document.querySelector('.backdrop').click(); 1`); await wait(300);
    // Bad data is refused.
    const A = (k, v) => js(tab, `window.vanta.settings.action(${JSON.stringify(k)}, ${JSON.stringify(v)})`);
    ok('refuses non-image data', !(await A('profilePicture', { id: 'default', data: 'data:text/html;base64,PGgxPg==' })).ok);
    ok('refuses undecodable image', !(await A('profilePicture', { id: 'default', data: 'data:image/png;base64,AAAA' })).ok);
    ok('refuses unknown profile', !(await A('profilePicture', { id: 'nope12345', data: 'data:image/png;base64,AAAA' })).ok);
    // Remove it again through the editor.
    await js(tab, `document.querySelector('[data-pf-pic="default"]').click(); 1`); await wait(300);
    ok('editor offers Remove', await js(tab, `!!document.querySelector('#pfe-remove')`));
    await js(tab, `document.querySelector('#pfe-remove').click(); 1`); await wait(1000);
    ok('file deleted', !fs.existsSync(file));
    ok('letter avatar is back', await js(tab, `!document.querySelector('[data-pf-pic="default"] img')`));
    ok('toolbar button hidden again', await js(ui, `document.querySelector('#b-profile').hidden`) === true);
  } catch (e) { errs.push(String(e.stack)); }
  out.errs = errs;
  out.failed = Object.values(out.checks).filter((v) => v !== 'PASS').length;
  fs.writeFileSync(process.argv[process.argv.length - 1], JSON.stringify(out, null, 1));
  app.exit(0);
});
