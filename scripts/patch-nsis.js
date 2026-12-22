/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
// Keeps your shortcuts when Vanta is installed over itself.
//
// electron-builder's installer only keeps the desktop and Start menu shortcuts (and with them their place
// on the desktop and their pins on the taskbar and Start) when Vanta updates itself. Run the installer by
// hand over an existing Vanta, as you do when you download it from the website, and it deletes them and
// makes new ones: the desktop icon jumps to the first free spot and the pins are gone.
//
// This changes one check in electron-builder's installer template, so installing into the folder where Vanta
// already is counts as an update too. Installing into a different folder still makes new shortcuts there.
// Run before electron-builder (npm run dist does). It stops the build if the template has changed.
const fs = require('fs');
const path = require('path');

const file = path.join(path.dirname(require.resolve('app-builder-lib/package.json', { paths: [process.cwd()] })),
  'templates', 'nsis', 'include', 'installUtil.nsh');
const src = fs.readFileSync(file, 'utf8');
const MARK = '; vanta: keep shortcuts on reinstall';
if (src.includes(MARK)) { console.log('NSIS template already patched.'); process.exit(0); }

const FROM = /(!macro setIsTryToKeepShortcuts\r?\n\s*StrCpy \$isTryToKeepShortcuts "true"\r?\n\s*!ifdef allowToChangeInstallationDirectory\r?\n\s*)\$\{ifNot\} \$\{isUpdated\}/;
if (!FROM.test(src)) {
  console.error(`patch-nsis: electron-builder's ${file} has changed; check setIsTryToKeepShortcuts by hand.`);
  process.exit(1);
}
const out = src.replace(FROM, `$1${MARK}\n    \${ifNot} \${isUpdated}\n    \${andIfNot} \${FileExists} "$INSTDIR\\\${APP_EXECUTABLE_FILENAME}"`);
fs.writeFileSync(file, out);
console.log('Patched the NSIS template: reinstalling over Vanta keeps its shortcuts.');
