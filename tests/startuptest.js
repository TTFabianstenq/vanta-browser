'use strict';
// Starting up: Vanta never runs invisibly, and starts without the system checks antivirus scanners dislike.
//   normal  - the window shows; no PowerShell or reg.exe runs at startup, only once Settings asks for them
//   nopaint - the window never says it has drawn: it's shown anyway after about 6 seconds; clicking Vanta
//             again meanwhile says it's still starting
//   hang    - the VPN never finishes starting: the window still shows (after 8 seconds)
//   throw   - an error while starting: a message says so and a short report is saved
//   compat  - compatibility mode turns graphics acceleration off
//   maximized - a window maximized last time opens maximized, and no "taking a long time" warning follows
// Run: node_modules\electron\dist\electron.exe tests\startuptest.js <out.json>
const { app, dialog, shell, BrowserWindow, webContents } = require('electron');
const path = require('path'); const fs = require('fs'); const os = require('os');
const cp = require('child_process');
const OUT = process.argv[process.argv.length - 1];
const argOf = (k) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : ''; };
const MODE = argOf('mode');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const out = { checks: {}, info: {} };
const ok = (n, c, d) => { out.checks[n] = c ? 'PASS' : `FAIL ${d === undefined ? '' : JSON.stringify(d).slice(0, 600)}`; };
const errs = [];
const read = (...p) => { try { return fs.readFileSync(path.join(...p), 'utf8'); } catch { return ''; } };

if (!MODE) {
  // ── The parent: one Vanta process per case, each on its own throwaway data folder. ──
  process.on('uncaughtException', (e) => errs.push(String(e.stack)));
  let lastExit = '';
const runChild = (mode, extra = []) => new Promise((resolve) => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'vanta-start-'));
    fs.writeFileSync(path.join(base, 'vanta.json'), JSON.stringify({ settings: { restoreSession: false, autoUpdate: false, breachAlerts: false, safeBrowsing: false }, ...(mode === 'maximized' ? { window: { width: 1200, height: 800, maximized: true } } : {}) }));
    fs.writeFileSync(path.join(base, 'default-browser-asked'), '1');
    const res = path.join(os.tmpdir(), `vanta-start-res-${mode}-${process.pid}.json`);
    const env = { ...process.env, VANTA_TEST_STARTUP: ['nopaint', 'hang', 'throw'].includes(mode) ? mode : '' };
    const p = cp.spawn(process.execPath, [__filename, `--mode=${mode}`, `--base=${base}`, ...extra, res], { stdio: 'ignore', env });
    const t = setTimeout(() => { try { p.kill(); } catch { /* gone */ } }, 90000);
    p.on('exit', (code) => { lastExit = `exit code ${code}${fs.existsSync(`${res}.closed`) ? ', its window was closed by something outside the test' : ''}`; try { fs.rmSync(`${res}.closed`, { force: true }); } catch { /* none */ }
      clearTimeout(t); let r = null;
      try { r = JSON.parse(fs.readFileSync(res, 'utf8')); fs.rmSync(res, { force: true }); } catch { /* none */ }
      if (!r) ok(`${mode}: child ran`, false, `no result: ${lastExit}`);
      else { for (const [k, v] of Object.entries(r.checks)) out.checks[`${mode}: ${k}`] = v; if (r.errs) errs.push(...r.errs.map((e) => `${mode}: ${e}`)); out.info[mode] = r.info; }
      resolve();
    });
  });
  app.whenReady().then(async () => {
    try {
      await runChild('normal');
      await runChild('nopaint');
      await runChild('hang');
      await runChild('throw');
      await runChild('compat', ['--vanta-compat']);
      await runChild('maximized');
    } catch (e) { errs.push(String(e.stack)); }
    out.errs = errs; fs.writeFileSync(OUT, JSON.stringify(out, null, 1)); app.exit(0);
  });
} else {
  // ── A child: one real Vanta process. ──
  const base = argOf('base');
  app.setPath('userData', base);
  app.on('browser-window-created', (_e, w) => w.on('close', () => { try { fs.writeFileSync(`${OUT}.closed`, '1'); } catch { /* gone */ } }));
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
  // Every program Vanta starts, by name.
  const started = [];
  const t0 = Date.now();
  for (const fn of ['execFile', 'spawn', 'exec']) {
    const orig = cp[fn];
    cp[fn] = function (file, ...rest) { started.push({ file: path.basename(String(file)).toLowerCase(), at: Date.now() - t0 }); return orig.call(this, file, ...rest); };
  }
  const asked = [];
  dialog.showMessageBox = async (w, o) => { const opts = o || w; asked.push(opts); return { response: (opts.buttons || []).indexOf('Keep waiting') >= 0 ? (opts.buttons || []).indexOf('Keep waiting') : 0 }; };
  shell.showItemInFolder = () => {};
  const realExit = app.exit.bind(app);
  let exitAsked = null;
  app.exit = (code) => { exitAsked = code; };
  app.relaunch = () => {};
  require(path.join(__dirname, '..', 'src', 'main.js'));
  const visible = () => BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && w.isVisible());
  const report = () => read(base, 'startup-problem.txt');
  const done = () => { out.errs = errs; out.info.started = started; fs.writeFileSync(OUT, JSON.stringify(out, null, 1)); realExit(0); };
  process.on('uncaughtException', (e) => errs.push(String(e.stack)));

  app.whenReady().then(async () => {
    try {
      if (MODE === 'normal') {
        await wait(3500);
        ok('window shows', visible());
        ok('no startup report', !fs.existsSync(path.join(base, 'startup-problem.txt')));
        await wait(5000);
        const early = started.filter((s) => /powershell|reg\.exe|^reg$/.test(s.file));
        ok('no PowerShell or reg.exe at startup', !early.length, started);
        const tab = webContents.getAllWebContents().find((w) => /^vanta:\/\/newtab/.test(w.getURL()));
        await new Promise((r) => { const t = setTimeout(r, 8000); tab.once('did-finish-load', () => { clearTimeout(t); r(); }); tab.loadURL('vanta://settings/'); });
        await wait(3000);
        ok('Settings checks the antivirus then', started.some((s) => s.file.startsWith('powershell')), started);
        ok('and whether Vanta is the default browser', started.some((s) => /^reg(\.exe)?$/.test(s.file)), started);
        const n = started.length;
        for (const w of BrowserWindow.getAllWindows()) { w.blur(); w.focus(); }
        await new Promise((r) => { tab.once('did-finish-load', r); tab.reload(); }); await wait(1500);
        ok('not again right away', started.filter((s) => /^reg(\.exe)?$/.test(s.file)).length === 1 && started.length - n <= 0, started);
        ok('nothing went wrong', !asked.length && exitAsked === null, asked.map((a) => a.message));
      } else if (MODE === 'nopaint') {
        await wait(2500);
        ok('not shown before it draws', !visible());
        app.emit('second-instance', {}, [process.execPath]);
        await wait(300);
        const q = asked.find((a) => /taking a long time/.test(a.message));
        ok('clicking Vanta again says it is still starting', !!q && q.buttons[0] === 'Keep waiting', asked.map((a) => a.message));
        await wait(5000);
        ok('shown anyway after about 6 seconds', visible());
        ok('keep waiting closes nothing', exitAsked === null);
      } else if (MODE === 'hang') {
        await wait(4000);
        ok('waits for the VPN a while', !visible());
        await wait(9000);
        ok('then shows the window anyway', visible());
        ok('no error message for it', !asked.length, asked.map((a) => a.message));
      } else if (MODE === 'throw') {
        await wait(2500);
        const q = asked.find((a) => /couldn’t start/.test(a.message));
        ok('says Vanta couldn’t start', !!q, asked.map((a) => a.message));
        ok('with the error', q && /test startup error/.test(q.detail), q && q.detail);
        ok('and where the report is', q && q.detail.includes(path.join(base, 'startup-problem.txt')));
        const r = report();
        ok('report saved', /Problem: Error while starting: test startup error/.test(r) && /data loaded/.test(r), r);
        ok('report has no browsing data', !/https?:\/\//.test(r), r);
        ok('Close Vanta closes it', exitAsked === 1, exitAsked);
      } else if (MODE === 'maximized') {
        await wait(3500);
        const w = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed() && x.isVisible());
        ok('window shows', !!w);
        ok('and is maximized', !!w && w.isMaximized());
        await wait(24000); // past the 25-second check
        ok('no "taking a long time" warning', !asked.length, asked.map((a) => a.message));
        ok('no startup report', !fs.existsSync(path.join(base, 'startup-problem.txt')), report());
      } else if (MODE === 'compat') {
        await wait(3500);
        ok('window shows', visible());
        const g = app.getGPUFeatureStatus();
        ok('graphics acceleration off', /disabled|software|unavailable/.test(String(g.gpu_compositing)), g);
      }
    } catch (e) { errs.push(String(e.stack)); }
    done();
  });
}
