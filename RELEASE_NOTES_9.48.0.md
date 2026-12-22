# HiveMem 9.48.0 — a reworked web interface

The web interface was audited on phone, tablet and desktop and reworked view by view. There are no server, database or MCP tool changes.

## What is new

- **Search is a start page.** The search field sits on top on every screen size, with recently added cells and realms below it. Hits show a title, the matching passage, realm, type and date.
- **Cells are readable on phones and tablets.** The cell opens as a full page; details and links are collapsed below the text. On wide screens list, cell and details stand side by side.
- **Labelled navigation.** Five entries on phones, the rest behind "More"; a labelled rail on the desktop.
- **Scans** start with approved documents, with pending and rejected ones one click away. The list, the filters and the bulk actions work on touch screens.
- **Queen** is split into tabs and shows proposals in pages of 20.
- **Photos, document reader, upload, settings, graph, hive and time machine** were reworked as well, including loading, empty and error states.
- Text contrast meets 4.5:1 in both themes, and controls are at least 44 px on touch screens.

## Fixed

- A tool that failed on the server was treated as a success. A failed save closed the editor and lost the text.
- A cell opened through a direct link, or right after saving, was loaded without its content, so the editor started empty and saving replaced the text.
- Unsaved drafts are kept: leaving an edit asks first.
- A quick second click on accept or reject no longer decides the next proposal as well.
- Bulk actions on scans only reach documents in the current list.
- The realms page lists all realms instead of the ten largest, and no longer claims that some realms never leave the machine. The app does not enforce that.
- Cell titles in the graph were written into a tooltip as HTML.
- Remote images in cell texts are shown as links instead of being fetched. HTML mails no longer send the address of the installation to remote image servers in Safari.

## Known limits

- The time machine shows the 500 most recently created cells, without replaced versions, and now says so.
- HTML mails still load remote images when they are opened.

## Upgrade

Use the image `ghcr.io/visterion/hivemem:9.48.0`. Coming from 9.47.0, nothing else changes. The hook client is unchanged. Open browser tabs and installed apps pick up the new version at the next start.
