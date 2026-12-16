'use strict';
// Builds the filter lists that ship inside Vanta (src/assets/adblock-engine.bin): the default "Full" set
// of ads, trackers, cookie pop-ups and annoyances. Blocking then works from the very first page: on a first run without internet, or if the saved copy is damaged.
// Vanta replaces it with fresh lists from the internet as soon as it can. Run before each release:
//   npm run engine
const fs = require('fs');
const path = require('path');
const { FiltersEngine, Request } = require('@ghostery/adblocker');

// Same rules as Vanta's own downloads: a list that fails or comes back as an error page stops the build
// instead of quietly turning into an empty list.
async function listFetch(url) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 30000);
  try {
    const res = await fetch(url, { signal: ac.signal });
    const name = url.split('/').pop();
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
    const text = await res.text();
    if (!text.trim() || /^\s*<(!doctype|html)/i.test(text)) throw new Error(`${name}: not a filter list`);
    return { ok: true, status: res.status, text: async () => text, json: async () => JSON.parse(text) };
  } finally { clearTimeout(t); }
}

(async () => {
  const engine = await FiltersEngine.fromPrebuiltFull(listFetch);
  const blocked = (url, type) => engine.match(Request.fromRawDetails({ url, type, sourceUrl: 'https://example.com/' })).match;
  const checks = {
    ad: blocked('https://securepubads.g.doubleclick.net/tag/js/gpt.js', 'script'),
    normal: !blocked('https://example.com/app.js', 'script'),
    youtube: engine.getCosmeticsFilters({ url: 'https://www.youtube.com/watch?v=x', hostname: 'www.youtube.com', domain: 'youtube.com', getBaseRules: false, getInjectionRules: true, getExtendedRules: false, getRulesFromHostname: true, getRulesFromDOM: false }).scripts.length > 0,
  };
  if (!Object.values(checks).every(Boolean)) throw new Error(`Self-test failed: ${JSON.stringify(checks)}`);
  const out = path.join(__dirname, '..', 'src', 'assets', 'adblock-engine.bin');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const buf = engine.serialize();
  fs.writeFileSync(out, buf);
  console.log(`Wrote ${out} (${(buf.length / 1048576).toFixed(1)} MB)`);
})().catch((e) => { console.error(e.message); process.exit(1); });
