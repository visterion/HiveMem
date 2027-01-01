# knowledge-ui

The web interface of HiveMem: Vue 3, TypeScript, Vite, Pinia and Vuetify, with three.js for the 3D graph
and PixiJS for the Hive page. What each page does is described in
[documentation/web-interface.md](../documentation/web-interface.md).

## Develop

```bash
npm ci
npm run dev          # needs a running backend, or the sample data below
npm run test:unit
npm run build        # type check, build, checks of the service worker and for foreign hosts
npx playwright install chromium && npm run test:e2e
```

**Sample data.** In the browser console, set `localStorage.hivemem_mock = 'true'` and reload: the app then
runs without a backend. With `localStorage.hivemem_mock_world = 'demo'` as well, it shows the larger demo
world of the README film. All sample data is invented; never add data from a real instance.

## Where things are

| Path | Content |
|---|---|
| `src/pages`, `src/components` | pages and their parts |
| `src/stores`, `src/composables` | state and shared behaviour |
| `src/api` | backend client, mock client |
| `src/graph/hive` | the 3D graph: scene, camera, layout, quality and frame rate rules |
| `src/styles` | `tokens.css` (colours, sizes), `controls.css` (shared surfaces and controls) |
| `src/i18n` | German and English texts |
| `scripts/film.mjs` | records the README film, see [documentation/film.md](../documentation/film.md) |
