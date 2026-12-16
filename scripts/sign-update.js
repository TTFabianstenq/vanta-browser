/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
/*
 * Signs a release so installed copies of Vanta accept it as an update.
 *
 *   node scripts/sign-update.js --init   Create your signing key (once) and put its public half in src/update-key.js
 *   node scripts/sign-update.js          Sign dist/latest.yml for the installer in dist/ (run after every build)
 *
 * The private key stays on your PC (default: %USERPROFILE%\.vanta-release\update-signing-key.pem, or the
 * VANTA_SIGNING_KEY environment variable). Back it up somewhere safe: without it you can't publish updates
 * that existing installs accept, and anyone who has it can.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const KEY = process.env.VANTA_SIGNING_KEY || path.join(os.homedir(), '.vanta-release', 'update-signing-key.pem');
const PUB_FILE = path.join(ROOT, 'src', 'update-key.js');
const DIST = path.join(ROOT, process.env.VANTA_DIST || 'dist');

const message = (version, sha512) => Buffer.from(`vanta-update\n${version}\n${sha512}`, 'utf8');

function init() {
  if (fs.existsSync(KEY)) {
    console.log(`A signing key already exists at ${KEY}. Not replacing it.`);
  } else {
    const { privateKey } = crypto.generateKeyPairSync('ed25519');
    fs.mkdirSync(path.dirname(KEY), { recursive: true });
    fs.writeFileSync(KEY, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
    console.log(`Created your signing key: ${KEY}\nBack it up somewhere safe (a USB stick or your password manager).`);
  }
  const pub = crypto.createPublicKey(fs.readFileSync(KEY)).export({ type: 'spki', format: 'pem' });
  fs.writeFileSync(PUB_FILE, `/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
// Public half of the release signing key (scripts/sign-update.js). Updates must be signed with the private half.
module.exports = ${JSON.stringify(pub)};
`);
  console.log(`Wrote the public key to ${path.relative(ROOT, PUB_FILE)}.`);
}

function sign() {
  if (!fs.existsSync(KEY)) throw new Error(`No signing key at ${KEY}. Run "node scripts/sign-update.js --init" first, or set VANTA_SIGNING_KEY.`);
  const ymlFile = path.join(DIST, 'latest.yml');
  let yml = fs.readFileSync(ymlFile, 'utf8');
  const version = (/^version:\s*(.+)$/m.exec(yml) || [])[1];
  const file = (/^path:\s*(.+)$/m.exec(yml) || [])[1];
  const listed = (/^sha512:\s*(.+)$/m.exec(yml) || [])[1];
  if (!version || !file || !listed) throw new Error('latest.yml is missing version, path or sha512');
  const exe = path.join(DIST, file.trim().replace(/^['"]|['"]$/g, ''));
  const sha512 = crypto.createHash('sha512').update(fs.readFileSync(exe)).digest('base64');
  if (sha512 !== listed.trim()) throw new Error(`${path.basename(exe)} doesn't match the sha512 in latest.yml: was it rebuilt?`);
  const key = crypto.createPrivateKey(fs.readFileSync(KEY));
  const sig = crypto.sign(null, message(version.trim(), sha512), key).toString('base64');
  // Check it against the public key that ships in the app, so a wrong key fails here, not on users' PCs.
  const pub = require(PUB_FILE);
  if (!crypto.verify(null, message(version.trim(), sha512), crypto.createPublicKey(pub), Buffer.from(sig, 'base64'))) {
    throw new Error('This key doesn’t match src/update-key.js. Builds with that public key won’t accept this signature.');
  }
  yml = yml.replace(/^vantaSignature:.*\r?\n?/m, '');
  if (!yml.endsWith('\n')) yml += '\n';
  yml += `vantaSignature: ${sig}\n`;
  fs.writeFileSync(ymlFile, yml);
  console.log(`Signed ${path.basename(exe)} (version ${version.trim()}) in latest.yml.`);
}

try {
  if (process.argv.includes('--init')) init(); else sign();
} catch (e) { console.error(`sign-update: ${e.message}`); process.exit(1); }
