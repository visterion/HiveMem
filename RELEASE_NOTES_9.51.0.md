# HiveMem 9.51.0 — the whole app in the look of the hive

After the 3D hive of 9.50.0, every page now belongs to the same world: a night sky with a warm glow, floating glass panels and lit combs. The light theme follows in bone white. There are no server data, database or MCP tool changes.

## What is new

- **One sky behind every page**, with the navigation, filters and details as floating glass panels. The current page is a lit comb in the navigation.
- **Search, cells and the reader**: results are quiet cards with the realm as a small comb; a cell opens in a floating panel; dialogs match.
- **Realms and Hive**: realms are golden combs. On the Hive page signals and cells sit inside them as smaller combs, no longer overlap, and can all be tapped.
- **Scans, photos, upload, Queen, settings and Time Machine** in the new shape. The upload area lights up as a honeycomb while you drag a file over it.
- **New app icon, sign-in page and error pages.** The sign-in page speaks German or English and says so when a token was rejected.
- Tab bars that are wider than a small screen fade at the edge where more is waiting.

## Fixed

- Ctrl+K with a cell open now always ends in the search field.
- Pages printed from the dark theme use dark text.
- High-contrast mode shows plain backgrounds again, and the focus ring is clearly visible in the light theme.

## Upgrade

Use the image `ghcr.io/visterion/hivemem:9.51.0`. Coming from 9.50.0, nothing else changes. The hook client is unchanged. Open browser tabs and installed apps pick up the new version at the next start. Installed apps may keep the old icon until they are installed again.
