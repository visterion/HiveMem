# HiveMem 9.50.0 — the graph is a 3D hive

The graph page now shows your knowledge as a living hive: every realm is a comb of glowing cells, links run between them as threads of light, and bees travel along the links. There are no database or MCP tool changes.

## What is new

- **3D hive on the graph page.** Drag to turn, pinch or scroll to zoom. Tap a cell to fly to it: its neighbours gather around it in a ring, and a panel shows summary, key points and links. Tap a neighbour to travel on; back and forward retrace the way.
- **Search inside the hive.** Hits light up where they are, and a list takes you there.
- **A balanced selection.** Each realm shows up to 169 cells, a mix of its best connected and its newest ones, and its label says how many there are in total. Cells outside the selection join with a dashed rim when a link or a search leads to them.
- **Contradictions** are red links.
- **A calm view.** The flat graph is still there, one button away, and the choice is remembered. It is also used when the browser has no WebGL. With reduced motion switched on, the hive stands still.
- **Careful with the battery.** The picture slows down after a few seconds without input, rests after a minute, and stops in hidden tabs. Resolution and smoothing adapt to the device.

## For operators

- Two new endpoints for the web interface, `GET /api/gui/graph` and `GET /api/gui/graph/cells?ids=`, with the same session sign-in as the rest of `/api`.

## Upgrade

Use the image `ghcr.io/visterion/hivemem:9.50.0`. Coming from 9.49.0, nothing else changes. The hook client is unchanged. Open browser tabs and installed apps pick up the new version at the next start.
