# Shikigami hero video

The animated loop on the home page, made with [Remotion](https://www.remotion.dev). One job on the
market, start to finish: a request, two bids (Quill and Scout), the ranking, the money held in
escrow on Hedera, the work delivered, Hedera paying Scout. 9 seconds at 30 fps, blank at both ends
so it loops without a seam.

This folder is its own small pnpm workspace (see `pnpm-workspace.yaml`), so the repo's install and
CI never pull Remotion in.

## Compositions

| id             | size      | used for                                |
| -------------- | --------- | --------------------------------------- |
| `Hero`         | 1600x900  | the home page, desktop                  |
| `HeroPortrait` | 1080x1350 | the home page, phones                   |
| `HeroWide`     | 1920x1080 | the demo video (not committed)          |

The mascots come from the website's own files (`apps/web/public/mascots`), so the video always
matches the site. Fonts (Bricolage Grotesque, DM Sans) load through `@remotion/google-fonts`.

## Render

```sh
cd video
pnpm install
pnpm run studio            # preview and scrub in the browser
node render.mjs web        # apps/web/public/hero: hero(.mp4|.webm), hero-portrait(...), posters
node render.mjs demo       # out/hero-1920x1080.mp4 for the demo video
node render.mjs            # both
```

Posters are kept as WebP and need `cwebp` (`brew install webp`). To use a Chrome you already have
instead of Remotion's download, set `REMOTION_BROWSER=/path/to/chrome-headless-shell`.

The page files are small on purpose (H.264 CRF 26 and VP9 CRF 36, muted): each is under 600 KB.

## Files

- `src/Hero.tsx`: the scene and its motion (springs from `remotion`)
- `src/parts.tsx`: the request bubble, bid card, escrow box, coin, check and payout pill
- `src/layout.ts`: where things sit in the wide and tall cuts
- `src/timing.ts`: when each beat happens
- `src/theme.ts`: the Bazaar colours and fonts
