# HiveMem 9.47.0 — import working rules from old chats

This release extends the Claude Code hook client of the instincts feature and updates a development dependency. **The server behaves as in 9.46.0**: no database migration, no new configuration, no change to the API or the MCP tools. If you do not use instincts, there is nothing to do beyond the usual image update.

## Import rules from old chats

Rules you stated to Claude Code before the instinct hooks were installed may still be in the transcripts on your machine (Claude Code deletes old ones after a while). The new subcommand `import-sessions` of the hook client finds them, and the new slash command **`/instincts-import`** guides you through it inside Claude Code.

- **Review first, then import.** A dry run reads the prompts and prints the rules it found. Nothing goes to HiveMem. The real run sends only what a dry run has shown, and you can leave out single rules. Only the option `--unreviewed` skips the review.
- **Only what you typed counts.** Tool output, subagents, messages of other agents, notifications and summaries are not read as prompts.
- **The newest statement wins within a run.** An older rule that contradicts a newer one is reported, not imported. Rules you switched off or retired stay off.
- **It can be stopped.** After a usage limit, a lost connection or Ctrl-C, the same command goes on where it stopped.

What to know before you start:

- The model calls run through your own `claude` CLI and count against your plan or API usage: one call for a prompt without a rule, two for one with a rule, plus one for most rules on import. The typed prompts and the end of Claude's message before them go to the model, with recognised secrets removed.
- The import needs an `admin` token for this one run. A `hook` token is not enough.
- Doubts that name no replacement are printed but not imported.

The steps, all options and the limits are in [Importing rules from old chats](https://github.com/visterion/HiveMem/blob/v9.47.0/documentation/instincts.md#importing-rules-from-old-chats).

## Fixes in the hook client

- When you reverse a global rule without naming a project or place and the model adds "in this project" on its own, the addition no longer makes the reversal look like an exception, and the new rule is stored as global too.
- A corrected hook token that has to wait because of earlier wrong ones is no longer reported as rejected. The session start says that it was not sent yet, and how long that lasts at most.
- A 403 from an instinct endpoint no longer stops the memory context when a 401 or 429 came before it.
- Queued observations are kept when the clock of the machine is set back by less than a day.

## Security: vite 8.3.7

The build tool of the web UI is updated from 8.3.5 to 8.3.7. It closes [GHSA-p4f5-76q4-ffq7](https://github.com/advisories/GHSA-p4f5-76q4-ffq7), a critical hole through which a vite **development server** that is reachable from the network could be made to run foreign code. The published Docker image does not run that server, it serves the built files. If you develop on the UI, run `npm ci` in `knowledge-ui`.

## Instincts (since 9.46.0)

An instinct is a working rule that you state while working with Claude Code, such as "always ask before you delete anything". HiveMem recognises it, stores it with the evidence for it, weakens it when you doubt it, and puts it back into the context of later sessions where it fits. The feature is young and off by default. To switch it on:

1. Set `HIVEMEM_INSTINCTS_ENABLED=true` in the environment of the HiveMem container. The shipped `docker-compose.yml` does not list the variable: add it under `environment` of the `hivemem` service and run `docker compose up -d`.
2. Create a token that reaches only the hook endpoints: `docker exec hivemem hivemem-token create claude-hooks --role hook`
3. Copy the client scripts to each machine that runs Claude Code and enter the hooks in its `~/.claude/settings.json`. They replace the plain `http` hook; keep only one of the two.

The complete setup, with the `settings.json` block, costs and privacy, is in the [instincts documentation](https://github.com/visterion/HiveMem/blob/v9.47.0/documentation/instincts.md#setup).

## Upgrade

**Server:** use the image `ghcr.io/visterion/hivemem:9.47.0`. Coming from 9.46.0, nothing else changes. Coming from an older version, the database migrations up to 9.46.0 run at the first start. Coming from a version before 9.42.0 with the ONNX embedding backend (the default in `docker-compose.yml`), also read the upgrade warning in the [notes for 9.42.0](https://github.com/visterion/HiveMem/blob/v9.47.0/RELEASE_NOTES_9.42.0.md): with the newer embeddings image, all stored texts are re-encoded once.

**Each client machine with the instinct hooks:** the client now consists of two files. Copy **both**, always from the same version. The hooks work without the second one, but both imports need it, also `import-memories`, which was part of the first file before. From a checkout of `v9.47.0`:

```bash
mkdir -p ~/.claude/hooks ~/.claude/commands
cp scripts/claude-hooks/hivemem_instincts.py scripts/claude-hooks/hivemem_instincts_import.py ~/.claude/hooks/
cp scripts/claude-hooks/instincts-command.md ~/.claude/commands/instincts.md
cp scripts/claude-hooks/instincts-import-command.md ~/.claude/commands/instincts-import.md
```

`settings.json` stays as it is. The new client also works with a 9.46.0 server.

## Command-line client

The `hivemem` binaries for Linux (amd64, arm64) and Windows (amd64) are attached to this release. See the [CLI documentation](https://github.com/visterion/HiveMem/blob/v9.47.0/documentation/cli.md).
