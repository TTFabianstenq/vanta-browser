'use strict';
// Builds the filter lists that ship inside Vanta (src/assets/adblock-engine.bin and adblock-popups.bin): the
// default set of ads, trackers, cookie pop-ups and annoyances. Blocking then works from the very first page: on
// a first run without internet, or if the saved copy is damaged. Vanta replaces it with fresh lists from the
// internet as soon as it can. Run before each release:
//   npm run engine
const fs = require('fs');
const path = require('path');
const os = require('os');
const { FiltersEngine, Request } = require('@ghostery/adblocker');
const { ListStore, chosen, build, overblocks } = require('../src/shields');

(async () => {
  // A list that fails or comes back as an error page stops the build instead of quietly going missing.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vanta-lists-'));
  const got = await new ListStore(dir, fetch).collect(chosen(), true);
  fs.rmSync(dir, { recursive: true, force: true });
  if (got.errors.length) throw new Error(got.errors.join('\n'));
  const made = build(got);
  const engine = FiltersEngine.deserialize(made.engine), popups = FiltersEngine.deserialize(made.popups);
  const hit = (e, url, type) => e.match(Request.fromRawDetails({ url, type, sourceUrl: 'https://example.com/' })).match;
  const checks = {
    ad: hit(engine, 'https://securepubads.g.doubleclick.net/tag/js/gpt.js', 'script'),
    normal: overblocks(engine) === '',
    popupNormal: !hit(popups, 'https://accounts.google.com/o/oauth2/auth', 'sub_frame'),
    youtube: engine.getCosmeticsFilters({ url: 'https://www.youtube.com/watch?v=x', hostname: 'www.youtube.com', domain: 'youtube.com', getBaseRules: false, getInjectionRules: true, getExtendedRules: false, getRulesFromHostname: true, getRulesFromDOM: false }).scripts.length > 0,
  };
  if (!Object.values(checks).every(Boolean)) throw new Error(`Self-test failed: ${JSON.stringify(checks)}`);
  const assets = path.join(__dirname, '..', 'src', 'assets');
  fs.mkdirSync(assets, { recursive: true });
  for (const [name, buf] of [['adblock-engine.bin', made.engine], ['adblock-popups.bin', made.popups]]) {
    fs.writeFileSync(path.join(assets, name), buf);
    console.log(`Wrote ${name} (${(buf.length / 1048576).toFixed(1)} MB)`);
  }
  console.log(`${made.rules} rules, ${popups.getFilters().networkFilters.length} for pop-ups`);
})().catch((e) => { console.error(e.message); process.exit(1); });
