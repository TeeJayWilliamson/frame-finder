# Frame Finder 2.0

A minimal title + timestamp app with local Playwright browser automation.

## Run it

1. Install Node.js 20 or newer.
2. Extract this folder.
3. In this folder, run:

   ```bash
   npm install
   npx playwright install chromium
   npm start
   ```

4. Open http://localhost:8787 in Chrome.
5. Enter a movie/show title and timestamp (`HH:MM:SS`), then press **Find my screenshot**.

## What it does

- Reads the current FMHY Streaming Wiki page on demand (cached for six hours).
- Extracts browser website domains from the streaming directory.
- Searches indexed pages on those domains for the title.
- Opens candidate pages in a local headless Chromium session.
- Looks for accessible HTML5 video elements, seeks to the requested time and captures the video element as PNG.
- Tries subsequent candidate pages if one cannot be captured.

## Important limitations

This is best-effort automation, not a universal resolver. FMHY entries change frequently; some sites are offline, region-limited, unindexed, or use custom players, cross-origin frames, CAPTCHA, DRM, login, or other protections. Those cases cannot reliably be searched or captured. The app does not bypass authentication, DRM, paywalls, CAPTCHAs, or access restrictions. It never reports success unless it obtains an actual video-frame screenshot.

Search-engine indexing is used to locate candidate pages because there is no shared search API across FMHY sites. Results can be incomplete or stale. The browser automation runs locally on your computer; video content is not uploaded to this app. Be cautious when opening third-party sites and keep your browser security protections enabled.

## Files

- `index.html` — simple user interface
- `server.mjs` — FMHY refresh, candidate search, Playwright capture
- `package.json` — minimal runtime dependency
