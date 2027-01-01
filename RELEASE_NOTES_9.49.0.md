# HiveMem 9.49.0 — new colours for the web interface

The whole web interface has a new look: indigo black, bone white and amber, with a light theme from the same family. There are no server, database or MCP tool changes.

## What is new

- **One palette for every page of the app**, dark and light. Page titles, primary buttons, the logo and the side panels use gradients; running text, tables and form fields stay plain. The sign-in and error pages are unchanged.
- **Realms share one family of eight tones**, with a separate shade per theme. Some realms now look alike, so lists always show the name beside the dot.
- **Relations** have new colours in the graph and the detail panel. Contradictions stay red.
- **Headings** use Figtree instead of Space Grotesk.
- Graph and hive follow a theme switch without rebuilding the layout.
- Contrast is checked by tests: text at least 4.5:1, realm and relation colours at least 3:1 on the page.

## Removed

- **The accent colour setting.** A stored accent is ignored; theme, panel width and language are kept.

## Upgrade

Use the image `ghcr.io/visterion/hivemem:9.49.0`. Coming from 9.48.0, nothing else changes. The hook client is unchanged. Open browser tabs and installed apps pick up the new version at the next start. Installed apps may keep the old splash and title bar colour until they are installed again.
