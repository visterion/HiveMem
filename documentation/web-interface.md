# The Web Interface

HiveMem serves its own web interface at the root of the server: with the
[quick start](getting-started.md#quick-start) that is `http://localhost:8421`. It works on phone, tablet and
desktop, in German and English, dark and light.

- [Signing in](#signing-in)
- [The pages](#the-pages)
- [The 3D graph](#the-3d-graph)
- [Keyboard](#keyboard)
- [Theme, language and other settings](#theme-language-and-other-settings)
- [Installing it as an app](#installing-it-as-an-app)
- [Sample data](#sample-data)
- [Browsers and network](#browsers-and-network)

## Signing in

The sign-in page asks for an access token, the same kind of token that an agent uses
([how to create one](getting-started.md#create-an-api-token)). The browser then holds a session cookie for up to
24 hours without use; the token itself stays on the server. **Settings → Log out** ends the session. After
five wrong tokens the address is blocked for 15 minutes.

The session cookie is only sent over HTTPS by default. On plain `http://` set `SESSION_COOKIE_SECURE=false`, or
some browsers drop the cookie and the sign-in page comes back.

With Cloudflare Access in front there is no token page: Access signs you in
([setup](operations.md#enabling-cloudflare-access-human-auth-hardening)).

What you may do follows from the role of the token:

- `reader` can look at everything except the Queen page. Saving is refused by the server, and saved views are not
  offered.
- `writer` can also write, edit, tag, link and upload.
- `admin` also sees the **Queen** page and approves proposals and scans.
- A `hook` token cannot sign in. A token that is limited to certain realms cannot use the graph, the Hive page,
  the time machine, uploads or file contents, because these have no realm filter.

## The pages

On a desktop all pages are in the rail on the left. Below 960 px of width the rail becomes a bar at the bottom with
Search, Scans, Photos and Upload; the rest is behind **More**.

| Page | Address | What it does |
|---|---|---|
| **Search** | `/` | The start page. Without a query it lists the 20 newest cells. A query shows up to 50 hits with title, matching passage, realm, type, date and, where known, page number. Filter by realm, type and tag; sort by relevance, date or title. |
| **Scans** | `/scans` | Documents from the realm `documents`, as a grid or a list. Approved ones first; pending and rejected ones are one click away. Filter by correspondent, tag, year and type, keep a filter as a saved view, and tag, move, approve or reject several at once. |
| **Photos** | `/photos` | All images by date. A photo opens large with camera, resolution, place, size and date, a link to the map, and **Show in graph**. |
| **Upload** | `/upload` | PDF files and images, by choosing, by dropping them anywhere in the window, or from the camera. Up to 100 MB per file. Uploads land in the realm `inbox` and wait there as pending cells until an admin accepts them on the Queen page. The [archivist](archivist.md), if it is switched on, then files them. Needs [attachment storage](operations.md#attachment-storage-seaweedfs). |
| **Realms** | `/realms` | Every realm with its number of cells. A click opens the search filtered to it. |
| **Graph** | `/graph` | The [3D graph](#the-3d-graph). |
| **Hive** | `/hive` | The 500 newest cells as a flat map: realms are large combs, types and cells sit inside them. Drag and zoom; a tap moves to a cell, a double tap opens it. |
| **Time Machine** | `/timemachine` | Pick a day to see which of today's cells were already valid then. It works on the 500 most recently created cells and leaves out versions replaced since; for the full history use the `time_machine` and `history` [tools](tools.md). |
| **Queen** | `/queen` | Admins only. Four tabs: proposals to accept or reject, scans that need another look, runs of the agents with cost and events, and what the archivist filed. |
| **Settings** | `/settings` | Account, appearance, language, and the import of an Obsidian vault. |

There is also `/cinema`, a decorative 3D view without a menu entry.

### Cells and the reader

A cell opens beside the list on wide screens and as a full page on small ones. It shows summary, key points,
insight and text, then tags, links and details. **Why this result?** breaks the rank of a hit down into the six
[search signals](tools.md#search-signals).

- **Edit** changes the text in a Markdown editor; **Show changes** compares it with the saved version. Saving
  creates a new version, the old one is kept. Leaving with unsaved text asks first.
- **New cell** on the search page writes one by hand. Only the text and the realm are required.
- **Add link** connects two cells: related to, builds on, contradicts or refines.
- The **More actions** menu (three dots) exports a cell as `.md`.
- **Open document** shows the original PDF, image or email in the reader. Remote pictures in a cell text are shown as
  links and not loaded. HTML emails do load their remote pictures.

An open cell has its own address (`/?cell=…`, for scans `/scans?doc=…`), and the browser's back button closes it.

### Importing an Obsidian vault

**Settings → Import Obsidian vault** takes a `.zip` of the vault. Each note becomes a cell, `[[links]]` become links
between cells (missing targets are created empty), `#tags` become tags, and `created` in the frontmatter becomes the
date from which the cell is valid. The browser does the work: keep the page open until it is done.

## The 3D graph

Every realm is a comb of glowing cells, and links between cells are threads of light with bees on them.

| To do this | do that |
|---|---|
| Turn | drag |
| Zoom | pinch, scroll, or the **+** and **−** buttons |
| Open a cell | tap it: the view flies there, and up to 14 neighbours gather around it in a ring |
| Travel on | tap a neighbour, or a link in the panel |
| Retrace your way | back and forward in the panel |
| Return to the overview | tap the empty space, or close the panel |
| See the whole hive | **Show all** |
| Hide the navigation | **Full screen** (it stays inside the browser window) |

**Panel.** The selected cell shows summary, key points, insight, links, facts and text. **Open cell** leads to the full
reader.

**Search.** Type in the field on the graph: up to 30 hits light up where they are and are listed below the field. Enter
opens the first one.

**What is shown.** At most 169 cells per realm: up to 127 chosen by their links, with those that reach into other realms
first, and the 42 newest of the rest. When a realm has more, its label says so ("169 of 412"). With more
than 24 realms, the smallest ones share a comb called **Others**. Cells outside
this selection join as guests with a **dashed rim** when a search or a link leads to them, and leave again
afterwards.

**Links.** Threads are amber. A **red** thread is a contradiction (`contradicts`). **Legend** explains realms and links.

**Calm view.** One button switches to a flat graph that holds the 500 newest cells, with a colour for each relation.
The choice is remembered in this browser. If the device has no WebGL 2, or loses the 3D picture twice within five
minutes, the calm view opens by itself for that visit.

**Careful with the battery.** The picture runs at 60 to 90 frames per second while something happens, at about 30 after
5 seconds without input, and stops after a minute until the next input. It also stops in a hidden tab and behind the
reader. On a slow device it lowers smoothing and resolution by itself. With **reduced motion** switched on in the
system, there are no bees and no flights.

How the selection is made is described in [Architecture](architecture.md#web-ui-graph-data).

## Keyboard

| Where | Key | Effect |
|---|---|---|
| Search | `Ctrl`/`Cmd` + `K` | go to the search field |
| Search | `↓` `↑` | move through the hits when one has the focus; `Enter` opens it |
| Search, cell open | `→` `←` | next and previous hit |
| Editor | `Ctrl`/`Cmd` + `S` | save |
| Graph, Hive | `Ctrl`/`Cmd` + `K` | go to the search page |
| Graph, Hive | `Enter` | open the selected cell in the reader |
| Graph, Hive | `?` | show a hint with the keys |
| Graph, field on the graph | `Enter` | open the first hit |
| Graph | `Esc` | close the cell, then clear the search, then leave full screen |
| Photo open | `→` `←` | next and previous photo |
| Queen | `→` `←` `Home` `End` | change the tab when one has the focus |
| Anywhere | `Esc` | close the top layer: dialog, reader, photo, cell |

## Theme, language and other settings

- **Dark** is the default, **Light** is the other choice. The 3D graph is always a night scene.
- **Language:** German or English. Until you choose one in Settings, the interface uses the language of the server:
  `HIVEMEM_LANGUAGE`, default `de`. The sign-in page follows the language of the browser.
- **Side panel:** the width of the filter panel on wide screens.

These choices are kept in the browser, not on the server.

## Installing it as an app

HiveMem is a web app that can be installed: in Chrome and Edge through the install button in the address bar or menu,
on iPhone and iPad through **Share → Add to Home Screen**. Except on `localhost`, browsers want HTTPS for this.

The installed app still needs the server. Nothing but the page frame is kept for offline use, and no cells.
A new version is picked up at the next start; an installed app may keep its old icon until it is installed again.

## Sample data

The interface can run on invented data without touching your own, for a look around or for screenshots. In the browser
console:

```js
localStorage.hivemem_mock = 'true'
localStorage.hivemem_mock_world = 'demo'   // optional: the larger world of the README film
location.reload()
```

**Settings → Advanced** then shows a switch **Sample data active** that leads back to your data. On a real server you
still sign in first. Pictures and files of the sample data are not included.

## Browsers and network

- A current Chrome, Edge, Firefox or Safari. The 3D graph needs WebGL 2; everything else works without it.
- The fonts cover Latin letters with their accents. Other scripts, such as Greek or Cyrillic, use the fonts of the system.
- The server delivers the whole page, its fonts included. Nothing comes from outside, except the pictures of an HTML
  email once you press **Load images** there, which can tell its sender that you opened it, and the map you follow a link
  to. All connections to the outside: [SAFE.md](../SAFE.md#3-bounded-scope).
- Photos that carry GPS coordinates show these as their place. With `HIVEMEM_GEOCODING_ENABLED=true` the server looks up the
  name of the place, also for photos already there. It sends the coordinates to the public Nominatim service of OpenStreetMap
  for that, so it is off by default.
