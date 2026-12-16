'use strict';
// First-run taskbar pin prompt (after the default-browser question) and the desktop shortcut option in Settings.
// Uses throwaway Desktop and AppData folders: the real desktop and taskbar are never touched (checked at the end).
// Run: node_modules\electron\dist\electron.exe tests\shortcuttest.js <out.json>
const { app, webContents, dialog, shell } = require('electron');
const path = require('path'); const fs = require('fs'); const os = require('os');
const OUT = process.argv[process.argv.length - 1];
const realDesktopLnk = path.join(app.getPath('desktop'), 'Vanta.lnk');
const realStat = (() => { try { const s = fs.statSync(realDesktopLnk); return `${s.size}|${s.mtimeMs}`; } catch { return 'none'; } })();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vanta-shortcut-'));
const desk = path.join(tmp, 'Desktop'); const appData = path.join(tmp, 'AppData');
const pinDir = path.join(appData, 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar');
fs.mkdirSync(desk, { recursive: true }); fs.mkdirSync(pinDir, { recursive: true });
app.setPath('userData', path.join(tmp, 'profile'));
app.setPath('desktop', desk);
app.setPath('appData', appData);
fs.mkdirSync(app.getPath('userData'), { recursive: true });
fs.writeFileSync(path.join(app.getPath('userData'), 'vanta.json'), JSON.stringify({ settings: { restoreSession: false, autoUpdate: false } }));
process.env.VANTA_ASK_DEFAULT = '1'; // run the first-start questions in this unpackaged copy
process.env.VANTA_TEST_SHORTCUTS = '1'; // show the shortcut options in this unpackaged copy
const asked = [];
dialog.showMessageBox = async (_w, o) => { asked.push((o || _w).message); return { response: 1 }; }; // "Not now" / close
const errs = []; process.on('uncaughtException', (e) => errs.push(String(e.stack)));
require(path.join(__dirname, '..', 'src', 'main.js'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const all = () => webContents.getAllWebContents().filter((w) => !w.isDestroyed());
const js = (wc, c) => Promise.race([wc.executeJavaScript(c), wait(10000).then(() => 'JS-TIMEOUT')]);
const out = { checks: {} };
const ok = (n, c, d) => { out.checks[n] = c ? 'PASS' : `FAIL ${d === undefined ? '' : JSON.stringify(d)}`; };
const rowText = (tab, title) => js(tab, `(() => { const r = [...document.querySelectorAll('.row, .item, [class*="row"]')].find((x) => x.innerText.trim().startsWith(${JSON.stringify(title)})); return r ? r.innerText : ''; })()`);
app.whenReady().then(async () => {
  try {
    await wait(6000);
    const pinQ = asked.filter((m) => /taskbar/i.test(m));
    ok('asks to pin to the taskbar once at first start', pinQ.length === 1, asked);
    const iDef = asked.findIndex((m) => /default browser/i.test(m)); const iPin = asked.findIndex((m) => /taskbar/i.test(m));
    ok('pin question comes after the default-browser question', iDef === -1 || iDef < iPin, asked);
    ok('remembers it asked', fs.existsSync(path.join(app.getPath('userData'), 'taskbar-pin-asked')));
    const tab = all().find((w) => /^vanta:\/\/newtab/.test(w.getURL()));
    await new Promise((r) => { tab.once('did-finish-load', r); tab.loadURL('vanta://settings/#general'); }); await wait(900);
    let d = await rowText(tab, 'Desktop shortcut');
    ok('settings: desktop shortcut row offers "Add to desktop"', /Add to desktop/.test(d), d);
    let t = await rowText(tab, 'Taskbar');
    ok('settings: taskbar row offers "Show me how"', /Show me how/.test(t), t);
    await js(tab, `document.querySelector('[data-action="desktopShortcut"]').click(); 1`); await wait(1200);
    const lnk = path.join(desk, 'Vanta.lnk');
    let info = null; try { info = shell.readShortcutLink(lnk); } catch { /* missing */ }
    ok('shortcut created on the desktop', !!info);
    ok('shortcut opens Vanta', info && path.resolve(info.target).toLowerCase() === path.resolve(process.execPath).toLowerCase(), info && info.target);
    ok('shortcut has the installer’s app ID (groups on the taskbar)', info && info.appUserModelId === 'app.vanta.browser', info && info.appUserModelId);
    d = await rowText(tab, 'Desktop shortcut');
    ok('settings now says it’s on the desktop', /Vanta is on your desktop/.test(d) && /Add again/.test(d), d);
    // Deleted by accident → put back.
    fs.unlinkSync(lnk); await js(tab, `location.reload(); 1`); await wait(1200);
    d = await rowText(tab, 'Desktop shortcut');
    ok('notices when it was deleted', /Add to desktop/.test(d), d);
    await js(tab, `document.querySelector('[data-action="desktopShortcut"]').click(); 1`); await wait(1200);
    ok('puts it back', fs.existsSync(lnk));
    // "Show me how"
    const before = asked.length;
    await js(tab, `document.querySelector('[data-action="pinHowTo"]').click(); 1`); await wait(800);
    ok('"Show me how" explains pinning', asked.length === before + 1 && /Pin Vanta to your taskbar/.test(asked[asked.length - 1]), asked.slice(before));
    // Once pinned, Settings says so and the button goes away.
    shell.writeShortcutLink(path.join(pinDir, 'Vanta.lnk'), 'create', { target: process.execPath });
    await js(tab, `location.reload(); 1`); await wait(1200);
    t = await rowText(tab, 'Taskbar');
    ok('settings sees it’s pinned', /pinned to your taskbar/.test(t) && !/Show me how/.test(t), t);
  } catch (e) { errs.push(String(e.stack)); }
  const realNow = (() => { try { const s = fs.statSync(realDesktopLnk); return `${s.size}|${s.mtimeMs}`; } catch { return 'none'; } })();
  ok('real desktop shortcut untouched', realNow === realStat);
  out.errs = errs;
  out.failed = Object.values(out.checks).filter((v) => v !== 'PASS').length;
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
  app.exit(0);
});
