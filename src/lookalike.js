/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
/*
 * Lookalike sites: addresses made to pass for a well-known site, such as paypa1.com, rnicrosoft.com,
 * аpple.com (with a Cyrillic "а") or paypal.com.account-check.info. Checked on this PC only.
 *
 * Compared against: a built-in list of popular and often-imitated sites, plus the sites you use
 * (saved passwords, often visited). A site you use is never flagged itself.
 */
const { domainToUnicode } = require('url');
const { parse } = require('tldts');

// Popular and often-imitated sites (banks, mail, shops, payments, social, crypto, Microsoft/Apple/Google).
const TOP = `google.com youtube.com gmail.com facebook.com instagram.com whatsapp.com messenger.com twitter.com x.com
tiktok.com snapchat.com linkedin.com reddit.com pinterest.com tumblr.com discord.com telegram.org signal.org twitch.tv
microsoft.com live.com outlook.com office.com microsoftonline.com office365.com hotmail.com msn.com bing.com xbox.com skype.com onedrive.com
apple.com icloud.com amazon.com amazon.co.uk amazon.de amazon.fr amazon.ca amazon.in amazon.co.jp aws.amazon.com
ebay.com walmart.com target.com bestbuy.com costco.com etsy.com aliexpress.com alibaba.com temu.com shein.com wayfair.com homedepot.com ikea.com
paypal.com stripe.com venmo.com cash.app zelle.com wise.com revolut.com klarna.com afterpay.com squareup.com
chase.com bankofamerica.com wellsfargo.com citi.com citibank.com capitalone.com usbank.com pnc.com americanexpress.com discover.com
hsbc.com barclays.co.uk lloydsbank.co.uk natwest.com santander.com ing.com bnpparibas.com deutsche-bank.de rabobank.nl abnamro.nl
netflix.com spotify.com hulu.com disneyplus.com primevideo.com hbomax.com max.com youtube.com steamcommunity.com steampowered.com
epicgames.com roblox.com minecraft.net playstation.com nintendo.com ea.com blizzard.com battle.net riotgames.com
yahoo.com aol.com protonmail.com proton.me zoho.com gmx.com mail.com yandex.ru
dropbox.com box.com wetransfer.com docusign.com adobe.com zoom.us slack.com notion.so atlassian.com github.com gitlab.com
coinbase.com binance.com kraken.com crypto.com blockchain.com metamask.io ledger.com trezor.io bitpanda.com gemini.com
dhl.com fedex.com ups.com usps.com royalmail.com postnl.nl
booking.com airbnb.com expedia.com tripadvisor.com uber.com lyft.com doordash.com
irs.gov gov.uk ssa.gov
wikipedia.org openai.com chatgpt.com claude.ai anthropic.com`.split(/\s+/).filter(Boolean);

// Names that are ordinary words: one letter off is usually another real site (discovery.com, targets.com).
const WORDS = new Set(['target', 'discover', 'stripe', 'signal', 'gemini', 'ledger', 'notion', 'booking', 'battle', 'office', 'outlook', 'kraken', 'blizzard', 'telegram', 'docusign', 'messenger', 'snapchat']);

// Characters that look like Latin letters (Cyrillic, Greek, symbols) and digit/letter swaps.
const CONFUSABLE = {
  а: 'a', в: 'b', е: 'e', ё: 'e', к: 'k', м: 'm', н: 'h', о: 'o', р: 'p', с: 'c', т: 't', у: 'y', х: 'x', ѕ: 's', і: 'l', ј: 'j', ԁ: 'd', ɡ: 'g', ԛ: 'q', ԝ: 'w', ӏ: 'l', ү: 'y', һ: 'h', ո: 'n', ս: 'u',
  α: 'a', β: 'b', ε: 'e', η: 'n', ι: 'l', κ: 'k', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x', ω: 'w',
  ı: 'l', ł: 'l', ŀ: 'l', ǀ: 'l', '|': 'l', '0': 'o', '1': 'l', '3': 'e', '5': 's', '8': 'b', '@': 'a', $: 's',
};
/** The "shape" of a name: what it looks like at a glance. paypa1, pаypal and paypal all give "paypal". */
function skeleton(label) {
  let s = String(label || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, ''); // é → e
  s = [...s].map((c) => CONFUSABLE[c] || c).join('');
  return s.replace(/i/g, 'l').replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/cl/g, 'd').replace(/-/g, '');
}
// Damerau–Levenshtein distance capped at 2 (enough to know "1 edit away").
function nearlySame(a, b) {
  if (Math.abs(a.length - b.length) > 1 || a === b) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length === b.length) {
    if (a.slice(i + 1) === b.slice(i + 1)) return true;                                   // one letter swapped for another
    return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);   // two letters swapped
  }
  const [long, short] = a.length > b.length ? [a, b] : [b, a];
  return long.slice(i + 1) === short.slice(i);                                            // one letter added or missing
}

const info = (host) => {
  const p = parse(String(host || ''), { allowPrivateDomains: false });
  if (!p.domain || !p.publicSuffix || p.isIp) return null;
  const label = p.domainWithoutSuffix || '';
  return { domain: p.domain, label, suffix: p.publicSuffix, sub: p.subdomain || '' };
};

class Lookalikes {
  constructor() { this.setOwn([]); }
  /** Sites you use: saved passwords, often-visited. Also protected, and never flagged themselves. */
  setOwn(domains) {
    this.safe = new Set([...TOP, ...domains].map((d) => String(d).toLowerCase()));
    this.targets = [];
    const seen = new Set();
    for (const d of [...TOP, ...domains]) {
      const i = info(d);
      if (!i || seen.has(i.domain)) continue;
      seen.add(i.domain);
      this.targets.push({ ...i, skel: skeleton(i.label), top: TOP.includes(d) });
    }
  }
  /** The site this address imitates (e.g. 'paypal.com'), or null. */
  check(url) {
    let host = '';
    try { host = new URL(url).hostname; } catch { return null; }
    const i = info(host);
    if (!i || this.safe.has(i.domain)) return null;
    const uni = domainToUnicode(i.domain) || i.domain;
    const uniLabel = uni.slice(0, uni.length - i.suffix.length - 1) || i.label;
    const mixedScript = /[^\x00-\x7f]/.test(uniLabel);
    const skel = skeleton(uniLabel);
    for (const t of this.targets) {
      if (t.label === i.label) continue; // google.de vs google.com: same name, a real local version
      // Looks the same at a glance: paypa1.com, rnicrosoft.com, аpple.com (Cyrillic а).
      if ((t.skel.length >= 5 || (mixedScript && t.skel.length >= 4)) && skel === t.skel) return t.domain;
    }
    for (const t of this.targets) {
      if (!t.top || t.label.length < 6 || t.label === i.label || WORDS.has(t.label)) continue;
      // One typo away from a popular site, same ending: amazom.com, paypall.com, gooogle.com.
      if (i.suffix === t.suffix && nearlySame(i.label, t.label)) return t.domain;
    }
    // A popular address placed in front of the real one: paypal.com.secure-login.info, paypal-com.verify.net.
    const lead = `${i.sub}.${i.label}`.toLowerCase();
    for (const t of this.targets) {
      if (!t.top) continue;
      const name = t.domain.replace(/\./g, '[.-]');
      if (new RegExp(`(^|[.-])${name}([.-]|$)`).test(lead)) return t.domain;
    }
    if (mixedScript) {
      // Non-Latin letters mixed with Latin ones in one name is rarely innocent; flag only if it imitates something.
      for (const t of this.targets) if (t.skel.length >= 4 && skeleton(uniLabel.replace(/[^\x00-\x7f]/g, '')) === t.skel) return t.domain;
    }
    return null;
  }
}

module.exports = { Lookalikes, skeleton, nearlySame, TOP };
