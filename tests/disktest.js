'use strict';
// Disk use: web cache is capped, stale update installers are cleaned up, and this test leaves nothing behind.
// Run: node_modules\electron\dist\electron.exe tests\disktest.js <out.json>
const { app } = require('electron');
const path = require('path'); const fs = require('fs'); const os = require('os');
const OUT = process.argv[process.argv.length - 1];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vanta-disk-'));
app.setPath('userData', tmp);
fs.writeFileSync(path.join(tmp, 'vanta.json'), JSON.stringify({ settings: { restoreSession: false, autoUpdate: false } }));
// A fake updater cache, in the test-only folder name (never the real vanta-updater).
const cache = path.join(process.env.LOCALAPPDATA, 'vanta-updtest-cache');
const pending = path.join(cache, 'pending');
fs.rmSync(cache, { recursive: true, force: true });
fs.mkdirSync(pending, { recursive: true });
const scenario = process.env.SCENARIO || 'old';
const name = scenario === 'old' ? 'Vanta-Setup-0.9.2-beta.exe' : 'Vanta-Setup-99.0.0.exe';
fs.writeFileSync(path.join(pending, name), Buffer.alloc(1024 * 1024));
fs.writeFileSync(path.join(pending, 'current.blockmap'), 'x');
fs.writeFileSync(path.join(pending, 'update-info.json'), JSON.stringify({ fileName: name, sha512: 'x' }));
fs.writeFileSync(path.join(cache, 'installer.exe'), 'keep me');
// An update being downloaded right now (temp file just written) must survive; an abandoned one is removed.
fs.writeFileSync(path.join(pending, 'temp-Vanta-Setup-99.0.1.exe'), 'downloading');
fs.writeFileSync(path.join(pending, 'temp-Vanta-Setup-98.0.0.exe'), 'abandoned');
const hourAgo = new Date(Date.now() - 3600e3); fs.utimesSync(path.join(pending, 'temp-Vanta-Setup-98.0.0.exe'), hourAgo, hourAgo);
fs.writeFileSync(path.join(cache, 'current.blockmap'), 'keep me');
process.env.VANTA_UPDATE_URL = 'http://127.0.0.1:9/'; // nothing listens there: the check just fails
const errs = []; process.on('uncaughtException', (e) => errs.push(String(e.stack)));
require(path.join(__dirname, '..', 'src', 'main.js'));
const out = { checks: {} };
const ok = (n, c, d) => { out.checks[n] = c ? 'PASS' : `FAIL ${d === undefined ? '' : JSON.stringify(d)}`; };
app.whenReady().then(async () => {
  await new Promise((r) => setTimeout(r, 3500));
  try {
    ok('web cache capped at 500 MB', app.commandLine.getSwitchValue('disk-cache-size') === String(500 * 1024 * 1024), app.commandLine.getSwitchValue('disk-cache-size'));
    const left = fs.existsSync(pending) ? fs.readdirSync(pending) : [];
    if (scenario === 'old') ok('old installer removed', !left.includes(name) && !left.includes('update-info.json'), left);
    else ok('newer waiting installer kept', left.includes(name) && left.includes('update-info.json'), left);
    if (scenario === 'old') ok('download in progress left alone', left.includes('temp-Vanta-Setup-99.0.1.exe'), left);
    if (scenario === 'old') ok('abandoned download removed', !left.includes('temp-Vanta-Setup-98.0.0.exe'), left);
    ok('differential-update files kept', fs.existsSync(path.join(cache, 'installer.exe')) && fs.existsSync(path.join(cache, 'current.blockmap')));
  } catch (e) { errs.push(String(e.stack)); }
  out.errs = errs;
  out.failed = Object.values(out.checks).filter((v) => v !== 'PASS').length;
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
  fs.rmSync(cache, { recursive: true, force: true });
  app.on('quit', () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ } });
  app.quit();
});
