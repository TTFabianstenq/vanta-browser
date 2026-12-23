# Vanta

A fast, private web browser for Windows, built on Chromium (through Electron).

Website and download: https://vanta-browser-iota.vercel.app
Source code: https://github.com/TTFabianstenq/vanta-browser

## Features

- **Shields**: blocks ads, trackers and cookie banners, upgrades sites to HTTPS, strips tracking parameters from links, blocks third-party cookies and sends Global Privacy Control.
- **Fingerprint protection**: gives each site slightly different readings of your device, so you can't be followed across sites.
- **VPN**: sends your browsing through your VPN provider's HTTPS, HTTP or SOCKS5 server; pick a country and city from the toolbar. If the server stops working, pages stop loading instead of going around it.
- **Dangerous-site warnings**: blocks known malware and scam (phishing) sites, and downloads from them, using public lists checked on your PC. The sites you visit are never sent anywhere.
- **Ask first**: sites must ask before they download files or use your camera, microphone, location or notifications. The lock icon in the address bar shows and changes what each site may do.
- **Antivirus check for downloads**: Windows Defender scans each finished download when it's your antivirus; with another antivirus, Vanta tells you if it removes a file.
- **Reader view**: shows articles as clean, distraction-free text, with your choice of size, font and theme.
- **Forget sites when you close them**: deletes a site's cookies and data shortly after its last tab closes, for the sites you choose or all sites except ones you keep.
- **Password manager**: saves and fills passwords, encrypted with Windows (DPAPI) so only your Windows account can read them.
- **Safety check**: one click checks your saved passwords against known breaches (only a short piece of a scrambled hash leaves your PC), warns about reused passwords and lookalike scam sites, and checks your protection settings.
- **Clear Bloat**: frees disk space taken by caches Vanta can download again, without signing you out or touching your history.
- **Secure DNS**, private tabs, profiles with their own pictures, workspaces, an apps sidebar, split view, vertical tabs, a command palette (Ctrl+K) and Chrome Web Store extensions.
- **Import** bookmarks, history and passwords from Chrome, Edge, Brave and Firefox.
- **Automatic updates**.

## Privacy: what Vanta connects to

Vanta has no accounts, no analytics and no telemetry. On its own it connects only to:

- the filter lists for Shields (ads and trackers), refreshed once a day;
- the dangerous-site lists, refreshed twice a day: [URLhaus](https://urlhaus.abuse.ch) via [malware-filter](https://gitlab.com/malware-filter/urlhaus-filter) (`malware-filter.gitlab.io`, backup `curbengh.github.io`) and [Phishing Army](https://phishing.army) (`phishing.army`). The lists are downloaded whole and checked on your PC;
- Vanta's update server, to check for new versions (you can turn this off in Settings › About);
- Vanta's website, only when you press Send in **⋮ › Send feedback**: your message, the email you typed (if any) and, if you leave the box ticked, the Vanta and Windows version numbers;
- the Secure DNS provider you chose in Settings (Quad9 by default);
- the Chrome Web Store, if you install extensions from it (also to keep them updated);
- Mullvad's "Am I Mullvad?" service (`am.i.mullvad.net`), only while the VPN panel is open, to show the IP address and location sites see. This goes through the VPN when it's on;
- [SponsorBlock](https://sponsor.ajay.app) (`sponsor.ajay.app`), only if you turn on skipping sponsors or the like on YouTube: the first four characters of a hash of the video's ID, which thousands of videos share. Its data is licensed CC BY-NC-SA 4.0;
- [Open-Meteo](https://open-meteo.com), only if you type a city in the weather widget: that name, then its place rounded to about 10 km;
- your VPN servers, while the VPN panel is open, to measure their speed (a connection is opened and closed; nothing is sent).

Everything else is a site you open.

Feedback is stored with Vercel (which hosts the website), without your IP address, and deleted automatically after 90 days. Your own data stays on your PC: export all of it or delete all of it in **Settings › Bookmarks & data**. The full [privacy policy](https://vanta-browser-iota.vercel.app/privacy) has the details.

### Google sign-in

Google refuses sign-ins from browsers built on Electron. On Google's sign-in pages only (`accounts.google.com`, `accounts.youtube.com`), Vanta identifies itself as Firefox so the sign-in works. Every other site sees it as a normal Chromium browser.

## Build it yourself

You need Windows and [Node.js](https://nodejs.org) 22 or newer.

```powershell
npm ci
npm start
```

To build the installer (it lands in `dist/`):

```powershell
npx electron-builder --win
```

`npm run dist` does the same and then signs the update with the release key, which only the maintainers have. Vanta only installs automatic updates signed with that key, so a build you make yourself works fine but can't push updates to other people's copies.

If the build can't open its files, the folder path is too long for the installer tools: copy the project to a short path such as `C:\vanta` and build there.

## Checking a download

Installers are published on this repository's [Releases](https://github.com/TTFabianstenq/vanta-browser/releases) page, and each release lists the installer's SHA-256 checksum. To check the file you downloaded:

```powershell
Get-FileHash .\Vanta-Setup-*.exe -Algorithm SHA256
```

The installer isn't code-signed yet, so Windows SmartScreen may warn that it's from an unknown publisher.

## License

Copyright (c) 2026 The Vanta Authors. Released under the [MIT License](LICENSE).

Vanta is built on [Chromium](https://www.chromium.org) and [Electron](https://www.electronjs.org), and uses open-source libraries from npm, each under its own license, among them Mozilla's [Readability](https://github.com/mozilla/readability) (Apache-2.0) for reader view. Their license texts ship with the app (`LICENSE.electron.txt` and `LICENSES.chromium.html` in Vanta's install folder).
