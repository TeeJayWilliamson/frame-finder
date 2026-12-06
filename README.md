# Frame Finder — Vercel deployment

A deliberately minimal mobile web app: title + timestamp → automatic FMHY directory lookup → best-effort screenshot capture.

## Deploy

1. Upload this folder to a GitHub repository.
2. Import the repository into Vercel and deploy.
3. Create a Browserless account and obtain a Playwright/CDP WebSocket connection URL. It should be the complete `wss://...` URL including its token.
4. In Vercel → Project → Settings → Environment Variables, add:
   - `BROWSERLESS_URL` = the Browserless Playwright/CDP WebSocket URL
5. Redeploy. Open the Vercel URL on your phone.

`BROWSERLESS_URL` is a server-side secret. Do not put it in the HTML or commit it to GitHub.

## What happens

- `/api/find` refreshes the FMHY Streaming wiki page (cached in the function instance for up to six hours).
- It searches indexed pages on up to 42 discovered FMHY domains using DuckDuckGo's HTML results.
- It connects to Browserless over Playwright CDP, opens up to five candidate pages, looks for an accessible HTML5 `<video>`, seeks to the requested time and captures the video element.
- The page only displays a screenshot when the server actually receives an image.

## Limitations

This is best-effort. FMHY entries and search-engine indexing change. Sites can block automated browsing, require user interaction, use custom players or cross-origin embeds, or protect video with DRM/authentication. This app does not bypass logins, DRM, paywalls, CAPTCHAs or access controls. Many sites will not expose a capturable HTML5 video. Browserless usage may incur charges; check its current plan and limits before deploying.

Vercel hosts the UI and API function; the remote browser is supplied by Browserless. Vercel alone does not provide a persistent full Chrome browser in a normal serverless function.
