# HiveMem 9.52.0 — your data stays home, your notes stay visible

Three promises the documentation made are now kept by the code. There is no database migration.

## Changes proposed by an agent

- A change proposed with an `agent` token leaves the committed version live until you approve it. Before, the old version vanished from search at once, and a rejection did not bring it back.
- If the cell or fact has changed in the meantime, the proposal is not written over the newer version. It stays pending and is reported as outdated, in the web interface and in the new `outdated` field of `approve_pending`.
- `pending_approvals` shows with `revises` what an entry would change, and no longer lists entries that a newer version has already replaced.
- Aliases, predicate renames and bulk edits keep open proposals linked and no longer undo an approval made at the same time.
- Unchanged: `kg_invalidate`, `reclassify`, `kg_add` with `supersede` and some other agent calls still take effect at once. See `documentation/auth.md`.

## Nothing leaves your machine by default

- **Place names for photos are off.** They send the exact coordinates of your photos to OpenStreetMap.
- **Fonts come from the app**, no longer from Google.
- **HTML mails load nothing from the web** until you press "Load images". Pictures embedded in a mail are now shown.
- What is left is one download of the embedding model at the first start. `SAFE.md` lists everything you can switch on.

## Fixed

- Cells and facts stored without a search vector while the embedding service was down get it later, also without the scan folder.
- A web interface built from source no longer contains the values of a local `.env.local` file, such as a development token. The published images are built on GitHub, where no such file exists.
- `HIVEMEM_LANGUAGE`, `HIVEMEM_INSTINCTS_ENABLED` and `HIVEMEM_GEOCODING_ENABLED` can be set in `.env` with the shipped `docker-compose.yml`.

## Upgrade

Use the image `ghcr.io/visterion/hivemem:9.52.0`.

- **To keep getting place names for new photos, set `HIVEMEM_GEOCODING_ENABLED=true`.** Names already stored stay. Photos added while it is off are looked up once it is on.
- **If you sync several servers, upgrade all of them before agents propose changes.** An older server does not know how a proposal is linked to its cell. See `documentation/operations.md`.
- The hook client is unchanged.
