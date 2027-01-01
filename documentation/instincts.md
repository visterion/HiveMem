# Instincts

An **instinct** is a standing working rule that you state while working with Claude Code — "always
ask before you delete anything", "commit messages in English", "don't summarise at the end" — and
that should still apply in a later session. HiveMem recognises such statements, stores each rule
with the evidence for it, computes how strong the rule is from that evidence, and puts the rule
back into the context of later sessions when it fits.

The feature is off by default. It has two halves:

- **The server** (`java-server/src/main/java/com/hivemem/instinct/`): stores rules and evidence,
  decides which rules go into a hook answer, and exposes two MCP tools to look at and change rules.
- **The hook client** (`scripts/claude-hooks/hivemem_instincts.py`): one Python script that Claude
  Code starts for each hook event. It replaces the plain `http` hook of the
  [hook integration](hook/README.md), recognises rule statements with a small model call through
  your own `claude` CLI, and sends the result to the server.

The design has two sources of rules: rules, corrections and preferences that you type, and fixes
that follow a tool error. Only the first is implemented. The server accepts the source value
`tool_fix`, but nothing produces it.

## Contents

- [How it works](#how-it-works)
- [Life cycle of a rule](#life-cycle-of-a-rule)
- [Injection and its caps](#injection-and-its-caps)
- [Notices](#notices)
- [Setup](#setup)
- [Switching it off](#switching-it-off)
- [What it costs](#what-it-costs)
- [Privacy and security](#privacy-and-security)
- [Looking at and changing rules](#looking-at-and-changing-rules)
- [HTTP contract](#http-contract)
- [Importing auto-memory feedback files](#importing-auto-memory-feedback-files)
- [Importing rules from old chats](#importing-rules-from-old-chats)
- [Health and troubleshooting](#health-and-troubleshooting)
- [Limits](#limits)
- [Measuring it: the evaluation script](#measuring-it-the-evaluation-script)

## How it works

### The hook events

| Claude Code event | Subcommand | Mode | What it does |
|---|---|---|---|
| `SessionStart` | `session-start` | sync | `POST /hooks/instincts/digest`: prints the digest of the strongest rules and any notices, remembers the listed rules for the session, sends the capture health counters. Removes session state files older than 48 hours. |
| `UserPromptSubmit` | `context` | sync | `POST /hooks/context` with the project key: prints the answer (memory cells and fitting rules), remembers the listed rules. |
| `UserPromptSubmit` | `capture` | `async` | Decides whether the prompt states a rule or doubts one, and if so sends the observation (see below). Never adds wait time to the prompt. |
| `Stop` | `stop` | `async` | Keeps the last 1,200 characters of Claude's final message (scrubbed of secrets) for the next prompt's classification, then sends queued observations. |
| `Interrupt` | `interrupt` | sync | Marks that message as not usable: the turn was cut off. |
| `SessionEnd` | `session-end` | `async` | Deletes the session's state file. |

Every hook subcommand exits 0 and prints nothing when anything goes wrong; a broken server or a
missing `claude` CLI never blocks a prompt. Subagent prompts (hook input with `agent_id`) are
ignored.

### From a typed prompt to a stored rule

`capture` looks only at prompts that are worth it: not the first prompt of a session, at least
three words once pasted blocks are removed, not a short acknowledgement such as "ok" or "weiter",
and not starting with `<`, `/` or `!`. A prompt that starts with **`neue Regel`** / **`new rule`**
(the *marker*) is taken even when it is the first or a short one.

Text that Claude Code or another agent puts in your place is never taken, with the marker neither:
messages of other sessions, agents and teammates, task and system notifications, system reminders,
the output of local commands and the summary after a compaction. The client recognises them by their
tags (`<agent-message …>`, `<system-reminder>` and the like, outside pasted blocks) and by how they
start, so a prompt in which you type such a tag yourself is not taken either.

Then up to three small model calls run through `claude -p` (default model `haiku`):

1. **Classifier.** It sees the rules already listed in this session, Claude's previous message (only
   when it belongs to the turn right before this prompt) and the typed prompt. It only *decides*:
   is this a new rule, a doubt about one of the session's rules (with or without a replacement), or
   nothing; and does the instruction come from you or does your prompt merely endorse something
   Claude proposed. The marker path skips this step.
2. **Formulation.** It sees **only the typed text** and writes the rule: a trigger ("When …"), an
   action, the reason you gave (*why*), a scope (project or global) and a verbatim quote of your
   words. The rule's wording is never taken from Claude's message or from pasted text. It is stored
   as the model wrote it, also when the model added "in this project" on its own.
3. **Judge.** The client asks the server for the stored rules nearest to the new trigger
   (`/hooks/instincts/nearby`). If there are any, the judge gives one of four answers: the new rule
   is the **same** as one of them, the **opposite** of one (it takes that rule's place), an
   **exception** to one (it carves out a narrower case, and the stored rule still makes sense for the
   rest), or **new**. The client treats an exception exactly like a new rule and sends it as `new`;
   the separate answer only keeps the judge from calling it the opposite. With no candidates nothing
   is judged. A phrase such as "in this project" that only the model added makes a reversal look like
   an exception. So when your text names no place, the judge gets the new rule's trigger and action
   without such a phrase, unless the sentence would break. The lookup and the stored rule keep it. A
   *place* is a word for a project (project, repo, codebase, workspace, "here", "hier" and their
   inflections), the name of the current project, or a phrase such as "in this app", "on this server"
   or "in diesem Modul".

The client checks every answer before it sends anything: the quote must occur in what you typed
(not in a pasted block) and have at least 2 words and 8 characters, the texts must fit their
length limits, and no field may hold a secret. An observation that fails a check is dropped and
counted.

### What the server stores

- The **rule** (`instincts` table): trigger, action, why, scope (`global`, or `project` with the
  project key and a readable label), source, and the vector of the trigger text alone.
- **Evidence** (`instinct_evidence` table): one row per rule, kind (`support` or `doubt`),
  session and calendar day, with the machine name, the project key and a quote of at most 200
  characters. Saying the same rule five times in one session on one day is one support row.
- **Clients** (`instinct_clients` table): per machine the time it was last seen and its latest
  capture counters.

The strength of a rule is never stored. It is computed from the evidence every time it is needed.

## Life cycle of a rule

All numbers are the defaults of `hivemem.instincts.*` (see the
[configuration reference](hook/configuration.md#instincts)).

| Step | Default |
|---|---|
| A rule with one support row | strength **60** |
| Each further support row (another session or another day) | **+20**, at most 100 |
| Each whole week without a new support row or an injection | **−2**, never below **45** by time alone |
| Each counted doubt | **−15**, never below 0 |
| A rule is *on* | at strength **30** or more, and not switched off, replaced or retired |
| A doubt stops counting | after **60** days, while the rule is on |
| A switched-off rule is retired as *dormant* | **180** days after it was switched off |
| New rules accepted per day (imports do not count) | **10** |

- **Time alone never switches a rule off** with the defaults: the floor of 45 lies above the
  threshold of 30. Being injected counts as being used, so a rule that keeps fitting keeps its
  strength.
- **Doubts.** A doubt counts when it is newer than the rule's newest support row (imports aside,
  see below). With the defaults one doubt never switches a rule off (60 − 15 = 45, and 45 − 15 =
  30 after a long time without use); two doubts switch off an aged rule, three a fresh one.
  Stating the rule again makes every earlier doubt stop counting.
- **Off stays off.** The first time a rule drops below the threshold it is marked as switched off.
  From then on its doubts no longer lapse, so it does not come back by waiting; only stating the
  rule again brings it back.
- **Reversal.** When you reject a session rule as a whole and say what to do instead, and the judge
  calls the new rule the opposite of the same stored rule, the old rule is **replaced**
  (superseded) by the new one at once. When the old rule is global and you named no place, the new
  one is stored as global too, whatever scope the model chose, so that no project is left with
  neither. When you named one ([as the judge step counts it](#from-a-typed-prompt-to-a-stored-rule)),
  the model's scope stands. When the two do not name the same rule, the doubted rule gets a doubt,
  and a rule the judge calls the opposite gets a doubt that links it to the new rule; of two linked
  opposites only the one stated more recently is injected (an import is no statement: a rule known
  only from imports gives way to its stated opposite). If the judge calls a reversal new or an
  exception, the old rule is not replaced: it gets one doubt and stays beside the new rule until
  further doubts switch it off or you retire it.
- **Exception.** When you carve one case out of a rule ("no need to ask for temp files" against "ask
  before deleting anything"), the judge is to call the new rule an exception. The general rule then
  **stays**, and the exception is stored as a rule of its own. The general rule gets one doubt only
  when it was listed in the session and your prompt was taken for a doubt about it; otherwise it
  keeps its strength. Stating the general rule again makes that doubt stop counting. If the judge
  still calls an exception the opposite of a doubted rule, the general rule is replaced; the notice
  `HiveMem replaced: …` shows it, and `restore` brings the general rule back. That does not give you
  both: `restore` counts as stating the general rule, so it links the two as opposites and puts a
  doubt on the exception, and the exception is then **not injected while the general rule is on**.
  Stating the exception again turns that round. To have both, restore the general rule and write the
  exception into it with `edit`.
- **Restating a replaced rule** brings it back and keeps the pair linked: the replacement gets one
  doubt that names the restated rule, and is not injected while the restated rule is on.
- **The daily sweep** (shortly after start-up, then every 24 hours) marks rules that have fallen
  below the threshold as switched off and retires rules switched off for longer than the dormant
  period.
- **Retire and restore by hand** with the `instinct_update` tool. A rule retired by hand stays
  retired when you state it again in passing; only the marker (`new rule …`) or a `restore` brings
  it back. A dormant rule comes back with any restatement.

## Injection and its caps

A rule reaches Claude in two ways.

**By relevance, before a prompt** (`/hooks/context`). The prompt's vector is compared with the
stored trigger vectors. Rules at or above the similarity threshold that are on are appended after
the cell block:

```xml
<hivemem_instincts>
Rules the user gave in earlier sessions. Apply one when its situation fits.
- When a migration adds a column: Give the column a default value.
  Why: Old rows would fail the NOT NULL check.
</hivemem_instincts>
```

**As a digest, at session start** (`/hooks/instincts/digest`). The strongest rules in scope that
are on, one line each (the action, then the trigger in parentheses):

```xml
<hivemem_instincts_digest>
Standing rules from the user for this project:
- Ask the user before deleting anything. (when about to delete files or data)
</hivemem_instincts_digest>
```

| Cap | Default | Setting |
|---|---|---|
| Rules per prompt | 2 | `max-per-prompt` |
| Different rules per session | 10 | `max-per-session` |
| Same rule again in a session after | 60 minutes | `session-repeat-minutes` |
| Lines in the digest | 5 | `digest-size` |
| Characters per digest line | 240 (the trigger is cut, never the action) | `digest-line-max-chars` |
| Characters of all digest lines together | 1,200 | fixed |
| Similarity threshold | 0.45 | `relevance-min-similarity` |

- **Rule text cannot break out of its block.** Every `<` in a trigger, an action or a reason is
  written as `&lt;`, in the notices too, so that a stored text neither closes the block nor opens
  another tag. The stored text is unchanged.
- **Scope.** A request sees global rules and the rules of its own project, never another
  project's. The project is identified by the key the client sends; without one, by the last
  component of the working directory compared with the stored project label.
- **Ranking.** By relevance: most similar first. Digest: highest strength first, then project
  rules before global ones, then the most recently stated.
- **The digest** counts against no session cap. A prompt that the hook's heuristics skip (short,
  an acknowledgement, `!nomem`) gets no rules but still receives pending notices.
- **The similarity threshold depends on the embedding model.** Different models spread their
  scores differently. To choose it, look at the server's log: every prompt logs one
  `INSTINCT_MATCH` line with the number injected, the best score at or above the threshold
  (`bestScore`) and the best one below it (`nearMissScore`) — ids and scores only, never text. The
  [evaluation script's `instance` command](#measuring-it-the-evaluation-script) gives you fitting
  and unrelated prompts to look at.
- The stored vector is the embedding of the **trigger alone**. A rule about *how Claude should
  behave* ("keep answers short") has a trigger that rarely resembles a task prompt; such rules
  mostly reach the session through the digest.

## Notices

Changes to your rules are announced in the `systemMessage` of a hook answer, which Claude Code
shows to you (not to Claude):

- `HiveMem learned: "<your words>" → <action>` — a new rule.
- `HiveMem scaled down: <action> (you questioned it)` — a doubt was recorded.
- `HiveMem replaced: <old action> → <new action>` — a rule was superseded.
- `HiveMem capture is failing on <machine> since <date>: <error>` — see
  [Health](#health-and-troubleshooting).

At most five lines per answer; the rest wait for the next one. Each notice is delivered **once, to
whichever session asks next** — on any machine. Rules created by an import are not announced as
learned. `hivemem.instincts.notice-language` switches the wording between `en` (default) and `de`.

## Setup

Requirements: a HiveMem server from version 9.46.0 on (`import-sessions` came with 9.47.0) with the
[hook integration](hook/README.md) (`hivemem.hooks.enabled`,
on by default); on the client Linux or WSL (the script uses `fcntl`), Python 3.9 or newer, and the
`claude` CLI logged in in a way that a child process started by a hook can use (the same user, the
same home directory). The `Interrupt` hook event needs a Claude Code version that has it.

1. **Enable the feature on the server**: `hivemem.instincts.enabled=true`, or the environment
   variable `HIVEMEM_INSTINCTS_ENABLED=true`, and restart. The tables exist either way; with the
   setting off, the hook answers, the MCP tool list and the scheduled jobs are as without the
   feature.

   With the shipped `docker-compose.yml`, add `HIVEMEM_INSTINCTS_ENABLED=true` to `.env` and run
   `docker compose up -d`. A compose file from 9.51.0 or older does not pass the variable on: there,
   add `HIVEMEM_INSTINCTS_ENABLED: "true"` under `environment` of the `hivemem` service.

2. **Create a token with the `hook` role**:

   ```bash
   docker exec hivemem hivemem-token create claude-hooks --role hook
   # Copy the printed token value once — it is not shown again.
   ```

   A `hook` token reaches the `/hooks` endpoints and nothing else: no MCP tool, no `/api`, no
   `/admin`, no `/sync`, no web login, no OAuth. With it a client can read the cell context of
   `/hooks/context` (as a `reader` token can), read stored rules, and record rules and doubts; see
   [what a `hook` token holder can do](#privacy-and-security) and [Authentication](auth.md#roles).
   Before you ever go back to an older server image, see
   [Going back](auth.md#going-back-to-a-server-image-without-the-hook-role).

3. **Copy the script** somewhere stable, for example:

   ```bash
   mkdir -p ~/.claude/hooks
   cp scripts/claude-hooks/hivemem_instincts.py scripts/claude-hooks/hivemem_instincts_import.py ~/.claude/hooks/
   ```

   The second file holds the two imports that you run by hand. The hooks work without it; an import
   then ends with a message. Always copy both from the same version.

4. **Configure Claude Code** in `~/.claude/settings.json`. The `env` block configures the script;
   the `hooks` block has one entry per event:

   ```json
   {
     "env": {
       "HIVEMEM_URL": "https://hivemem.example.com",
       "HIVEMEM_HOOK_TOKEN": "your-hook-token-here",
       "HIVEMEM_HOOK_CONTEXT_PARAMS": "threshold=0.50&maxCells=3",
       "HIVEMEM_INSTINCT_CAPTURE": "on",
       "HIVEMEM_INSTINCT_MODEL": "haiku"
     },
     "hooks": {
       "SessionStart": [
         { "hooks": [ { "type": "command", "command": "python3 -S ~/.claude/hooks/hivemem_instincts.py session-start", "timeout": 3 } ] }
       ],
       "UserPromptSubmit": [
         { "hooks": [
           { "type": "command", "command": "python3 -S ~/.claude/hooks/hivemem_instincts.py context", "timeout": 3 },
           { "type": "command", "command": "python3 -S ~/.claude/hooks/hivemem_instincts.py capture", "async": true }
         ] }
       ],
       "Stop": [
         { "hooks": [ { "type": "command", "command": "python3 -S ~/.claude/hooks/hivemem_instincts.py stop", "async": true } ] }
       ],
       "Interrupt": [
         { "hooks": [ { "type": "command", "command": "python3 -S ~/.claude/hooks/hivemem_instincts.py interrupt" } ] }
       ],
       "SessionEnd": [
         { "hooks": [ { "type": "command", "command": "python3 -S ~/.claude/hooks/hivemem_instincts.py session-end", "async": true } ] }
       ]
     }
   }
   ```

   | Variable | Meaning |
   |---|---|
   | `HIVEMEM_URL` | The server. Without it (or without the token) every subcommand does nothing. |
   | `HIVEMEM_HOOK_TOKEN` | The `hook` token. |
   | `HIVEMEM_HOOK_CONTEXT_PARAMS` | Optional query string for `/hooks/context`, such as `threshold=0.50&maxCells=3` (see [hook configuration](hook/configuration.md)). |
   | `HIVEMEM_INSTINCT_CAPTURE` | `off` switches recognition off on this machine; context, digest and injection keep working. |
   | `HIVEMEM_INSTINCT_MODEL` | The model for the three calls; default `haiku`. |

   The `env` block sets these variables for the whole Claude Code session, including the commands
   Claude runs; you can export them in your shell instead.

   **This replaces the `type: "http"` hook on `UserPromptSubmit`** from the hook integration's
   setup. Keep only one of the two: with both, the server is called twice per prompt and counts
   every prompt twice.

5. **Optional: the `/instincts` command.** Copy `scripts/claude-hooks/instincts-command.md` to
   `~/.claude/commands/instincts.md` (see
   [Looking at and changing rules](#looking-at-and-changing-rules)). For `/instincts-import`, copy
   `instincts-import-command.md` to `~/.claude/commands/instincts-import.md` (see
   [Importing rules from old chats](#importing-rules-from-old-chats)).

6. Start a new session. `python3 ~/.claude/hooks/hivemem_instincts.py status` shows the capture
   counters, the queued observations and the project key. To see the whole path once, type
   `new rule: <a rule you mean>` as a prompt: the next hook answer announces it (`HiveMem learned: …`).

## Switching it off

| What should stop | How |
|---|---|
| Recognition on one machine | `HIVEMEM_INSTINCT_CAPTURE=off` in the `env` block. Context, digest and injection go on. |
| Everything on one machine | Remove the five entries from the `hooks` block of `settings.json`. To keep the memory cells, put the [`http` hook](hook/README.md#setup) in their place. |
| The feature on the server | `HIVEMEM_INSTINCTS_ENABLED=false` (or remove it) and restart. Rules and evidence stay in the database. The endpoints answer 404 and the clients go quiet, so their hooks can stay. |
| One rule | `/instincts`, or `instinct_update` with `retire`. |
| One prompt | Start it with `!nomem`: no cells, no rules, and it is not read for rules. |

A running session keeps the `env` values it was started with. `hivemem.hooks.enabled=false` is not the switch
for instincts: it empties `/hooks/context` (cells and the rules that come with a prompt), while the
digest and the recording of rules go on.

## What it costs

- **Per prompt, in the foreground:** the `context` hook replaces the `http` hook's request with a
  Python process. Its own overhead (interpreter start, project key from a cache, the request) was
  about 20–30 ms on the machine it was built on; this depends on the machine. `session-start` costs
  the same once per session.
- **Hard deadlines:** a sync subcommand gives up after 0.3 s without a connection or 2 s in total
  and then prints nothing. After a failed connect, a timeout or a 5xx answer it does not touch the
  network for 5 minutes (the *breaker*), so a server that is down costs at most 0.3 s once per
  5 minutes. A refused token or address pauses the hooks in the same way (see
  [A refused token](#a-refused-token)).
- **Recognition:** runs in the background (`async`), so it adds no wait to a prompt. A prompt that
  is not eligible costs nothing. An eligible prompt costs one model call; one that states a rule
  costs one to three (classifier, formulation, judge); a marker prompt one or two. These calls run
  through your `claude` CLI and count against your plan or API usage like any other call of the
  chosen model.

## Privacy and security

**What leaves your machine towards the model provider** (through the `claude` CLI, as with any
Claude Code request):

- the typed prompt with pasted blocks replaced and secrets scrubbed (at most 1,500 characters);
- Claude's previous message (scrubbed, at most 1,200 characters, only when it belongs to the turn
  right before) and the rules listed in the session (at most 12);
- for the judge, the new rule and the trigger and action of up to 12 **stored rules** that `nearby`
  returned (the server returns 8 by default). They come from the whole instance: every project, not
  only the current one, and every state, so also rules that are off, replaced or retired;
- with `import-memories`, the body of each feedback file that is to be imported (scrubbed, its first
  1,500 characters), **also with `--dry-run`**. Not sent are files that hold a secret, files whose
  project is not on this machine and, without `--force`, files already imported;
- with `import-sessions`, what live recognition would have sent for each old prompt: the typed text and
  Claude's text before it, scrubbed and cut in the same way, when it reads prompts (`--dry-run` and `--unreviewed`). This is the
  only command that reads transcripts; the hooks never do.

The message goes to the child process on standard input; the hook tokens are removed from the
child's environment, and the child runs without tools, without MCP servers, without your settings
and hooks.

**What leaves your machine towards the HiveMem server:**

- for each recognised statement the rule (trigger, action, why, scope), a quote of your words (at
  most 200 characters), the session id, the time, the machine name (host name), the project key and
  its label (the repository name); before that, the new rule's trigger goes to `nearby`;
- at session start the session id, the **working directory**, what started the session, the
  **machine name**, the project key and label, and the capture counters;
- before each prompt `/hooks/context` receives the hook input as Claude Code passes it, as with the
  `http` hook: the prompt (**not** scrubbed), the session id, the working directory, the path of the
  transcript file and the other fields, plus the project key and label.

The project key is the first 16 hex characters of a SHA-256 of the normalised `origin` remote
(without credentials), or of the repository's path when it has no remote.

**What is kept on your disk.** Both directories are created with mode 0700, every file in them with
0600.

- `$XDG_RUNTIME_DIR/hivemem-instincts/`, or `~/.cache/hivemem-instincts/` without a runtime
  directory (`HIVEMEM_INSTINCT_STATE_DIR` overrides it): one file per session with the prompt
  counter, the last 1,200 characters of Claude's latest message (scrubbed) and the text of up to 12
  listed rules, removed when the session ends or, at a later session start, after 48 hours; also the
  capture counters (`health.json`), the project keys of the directories you worked in
  (`projects.json`) and the breakers (the one for a refused token holds a hash of it, not the token).
- `${XDG_STATE_HOME:-~/.local/state}/hivemem-instincts/` (`HIVEMEM_INSTINCT_OUTBOX_DIR` overrides
  it): `outbox.jsonl` with the observations that could not be sent yet, each with the rule, your
  quote, the session id, the time, the machine name, the project key and label and whether your text
  named a place. An entry expires after 14 days and is removed from the file by the
  next hook that runs after that (with `HIVEMEM_URL` and the token set), whichever it is and whether
  or not the server answers; without any hook run the file stays as it is. Also there: `imported.json`
  with the path, size and time of each imported memory file, and `imported-chats.json` of
  `import-sessions`: the ids of the prompts and chats it has handled, per server (a hash of its
  address), until a prompt is imported the rule and the quote found in it (never the prompt), and the
  reports of a run that stopped, until a later one comes to its end.

**Secrets.** The client scrubs credential-shaped values (keys, tokens and passwords in assignments
such as `password=…`, `"password": "…"` or `password => …`, GitHub and Slack tokens, AWS keys, `sk-…` keys, bearer
tokens, JWTs, private key blocks, URLs with credentials) and its own tokens before anything is sent to the model or
stored. In an assignment the value must have 12 or more characters, one of them a digit, so a plain
word after `password:` stays: do not rely on the scrubbing for a short password. The server refuses
an observation (`secret_detected`) whose texts match the same patterns, contain the caller's own
bearer token, or contain any API or OAuth token issued by the instance, revoked or expired ones
included.

**Whose words.** The rule's wording comes from your typed text only. Pasted blocks are never taken
as your words: a quote that occurs only inside a pasted block fails the check. "Yes, always do it
like that" after Claude proposed something is not learned (the classifier marks it as coming from
the assistant).

**What a `hook` token holder can do.** Treat the token as a key to all your rules:

- read the cell context of `/hooks/context`;
- read the trigger, the action and the project label of **every stored rule**, of every project and
  in every state, by asking `nearby` with different texts;
- store new rules, up to the daily cap. It cannot store imports, which no cap limits and no notice
  announces: those need an `admin` token;
- post **doubts on any rule**, which no cap limits: a few of them switch a rule off;
- **replace** any rule, with a statement that names it both as doubted and as the opposite;
- restate any rule, which strengthens it, switches a switched-off or replaced rule on again and, with
  the marker, lifts a retirement made by hand;
- make a project rule **global**: a statement that the judge called `same`, sent with another
  project's key, does that without a notice.

New rules, doubts and replacements are announced to you (see [Notices](#notices)), but each notice
goes once to whichever client asks next, and that can be the token holder. A restatement is not
announced itself, whatever it changes: strength, scope, or a rule that is on again (only the doubt
it puts on a rule that had replaced it is). The token cannot call MCP tools, so it cannot use
`instincts` or `instinct_update`, and it reaches no endpoint outside `/hooks`. When a token may have
leaked, revoke it and look through the rules with `/instincts` or the `instincts` tool (`status:
all`).

## Looking at and changing rules

Two MCP tools, registered only with `hivemem.instincts.enabled=true` (details in
[Tools](tools.md#tool-list)):

- **`instincts`** (read; every role except `hook`, not with a realm-scoped token): lists rules with
  their strength, support and doubt counts, whether they are on and their newest evidence.
  Arguments: `status` (`on` default, `off` (scaled down or replaced), `retired`, `all`), `project_key`, `limit` (default 50,
  at most 200).
- **`instinct_update`** (admin only, not with a realm-scoped token): `id` and `decision`:
  `retire`, `restore` (counts as you stating the rule again: lifts a retirement, a switch-off and a
  replacement and lets earlier doubts stop counting) or `edit` with any of `trigger`, `action`,
  `why`, `scope_kind`.

The **`/instincts` command** (`scripts/claude-hooks/instincts-command.md`, copied to
`~/.claude/commands/instincts.md`) lists your rules in a session through these tools and asks
whether to retire, restore or reword one. It changes nothing without your explicit choice. It
needs the HiveMem MCP server connected in that session, with an admin token for changes.

On the client: `python3 hivemem_instincts.py status` prints the capture health, the number of
queued observations and the project key of the current directory as JSON; `flush` sends the queued
observations now.

## HTTP contract

All three instinct endpoints exist only with `hivemem.instincts.enabled=true` (otherwise 404) and
accept only `hook` and `admin` tokens (other roles: 403; no token: 401). `/hooks/context` accepts
every role that is not realm-scoped. Bodies are JSON with snake_case field names.

### `POST /hooks/instincts/observe`

| Field | Meaning |
|---|---|
| `kind` | `support` (a rule statement) or `doubt` (required) |
| `relation` | `same`, `opposite` or `new` (default `new`): the judge's verdict; the client sends an exception as `new` |
| `instinct_id` | the stored rule the judge named; required for `same` and `opposite` |
| `doubted_id` | the rule doubted; required for `doubt`, optional on `support` (a doubt with a replacement) |
| `trigger`, `action`, `why` | the rule; at most 300, 400, 400 characters; `trigger` and `action` required unless `relation` is `same` |
| `scope` | `project` or `global`; `project` without a `project_key` is stored as global |
| `quote` | your words, at most 200 characters |
| `marker` | `true` when you marked the rule: lifts a retirement made by hand (ignored for imports) |
| `source` | `user_rule` (default), `import` or `tool_fix`; `import` needs an `admin` token, any other is answered with 403 |
| `source_ref` | the imported file's name; not sent for rules from old chats |
| `session_id` | required; the prefix `import:` is reserved for `source: import`, which requires it |
| `machine`, `project_key`, `project_label` | at most 200 characters each |
| `observed_at` | ISO-8601 with offset; its offset decides the calendar day; clamped to 14 days back and 5 minutes ahead |

Lengths are counted in Unicode code points. Apart from a malformed body (400) and a refused role
(403), the answer is always HTTP 200: `{"accepted", "reason", "instinct_id", "created", "support_rows",
"strength", "on", "scope_kind"}`. A refusal has `accepted: false` and `reason` one of `invalid`,
`secret_detected` or `daily_cap`.

### `POST /hooks/instincts/nearby`

Request `{"project_key", "text"}`; answer `{"items": [{"id", "trigger", "action", "scope_kind",
"project_label", "similarity"}]}`: the stored rules whose trigger vectors are nearest to the text,
from the whole instance and in every state, most similar first, at most `nearby-limit` (8). A blank
text or one longer than 300 code points is answered with 400.

### `POST /hooks/instincts/digest`

Request (every field optional): `session_id`, `cwd`, `project_key`, `project_label`, `source`,
`machine`, `health` (the capture counters, see [Health](#health-and-troubleshooting); a malformed
snapshot is ignored). Answer: `hookSpecificOutput` (`hookEventName` `SessionStart`,
`additionalContext` with the digest block or empty), plus `systemMessage` and `sessionRules`
(`[{"id", "trigger", "action"}]`) when they have content. `/hooks/context` carries the same two
fields with instincts on; see [output format](hook/output-format.md#with-instincts-switched-on).

## Importing auto-memory feedback files

Claude Code's auto-memory may already hold rules you gave (`feedback` memory files). They can be
imported once:

```bash
HIVEMEM_URL=https://hivemem.example.com HIVEMEM_ADMIN_TOKEN=your-admin-token-here \
  python3 ~/.claude/hooks/hivemem_instincts.py import-memories [--dry-run] [--force] [--root DIR]
```

- It reads `~/.claude/projects/<project>/memory/*.md` (or `--root`), except `MEMORY.md`, whose
  front matter says `type: feedback` (at top level or under `metadata:`). One formulation call per
  file turns the body into a rule; the usual checks apply, and a file holding a secret is skipped.
- `--dry-run` prints, one JSON line per file, what would be sent. Nothing is sent to the HiveMem
  server and nothing is recorded, but the formulation call is made: the file's body goes to the model
  as in a real import. It needs the `claude` CLI, but neither `HIVEMEM_URL` nor a token.
- An imported rule is always **scoped to the project the memory file belongs to**. A file whose
  project directory does not exist on this machine (or is not a git repository) is skipped and
  reported.
- **One rule and one support row per source file, for ever.** Importing again (or `--force`, which
  ignores the local record) changes nothing on the server, not even the time of the stored row.
  Re-importing a changed file does not change the rule: edit it with `instinct_update`.
- An import **never changes a rule's state** (it does not switch a rule back on, lift a retirement
  or end a replacement) and **never cancels a doubt**: doubts are measured against the newest
  statement that is not an import.
- The same rule noted in a second project's memory makes the rule global.
- A file whose rule the judge calls the opposite of a stored rule is skipped and reported, not
  imported. An exception to a stored rule is imported as a new rule.
- The same file on a second machine counts as a second source (its session id carries the machine
  name).
- **Only an `admin` token can import**; the server answers any other with 403. The command reads it
  from `HIVEMEM_ADMIN_TOKEN` (never from `HIVEMEM_HOOK_TOKEN`) and, without it or without
  `HIVEMEM_URL`, stops before any request and any model call. Set it for this one command, as above,
  not in `settings.json`. Imported rules are not held by the daily cap of new rules and do not count
  toward it, so the rules you state on the same day are still accepted.
- Imported files are recorded (path, size, modification time) in `imported.json` next to the
  outbox (`${XDG_STATE_HOME:-~/.local/state}/hivemem-instincts/`); a later run skips recorded files
  that have not changed.
- Exit code 0 when every file was imported or reported, 1 when the import did not start or stopped
  (no server address or admin token, model call failed, server not reachable, token rejected), 2 for a
  usage error.

## Importing rules from old chats

Rules you stated in Claude Code before the hooks were installed can be found in the transcripts that
are still on the machine. `import-sessions` reads them once, by hand. It works with any HiveMem server
and takes nothing from the machine but the transcripts and your `claude` CLI.

### On a fresh machine

1. **Server:** HiveMem 9.46.0 or newer with `hivemem.instincts.enabled=true` (see [Setup](#setup)). A
   server without the feature stops the import with a message, before any model call.
2. **Client:** Linux or WSL, Python 3.9 or newer, `git`, and the `claude` CLI logged in. Run the command
   where the transcripts are: Claude Code in WSL keeps them in the WSL home directory, not in the
   Windows one.
3. **Copy the script and the slash commands:**

   ```bash
   git clone https://github.com/visterion/hivemem.git && cd hivemem
   mkdir -p ~/.claude/hooks ~/.claude/commands
   cp scripts/claude-hooks/hivemem_instincts.py scripts/claude-hooks/hivemem_instincts_import.py ~/.claude/hooks/
   cp scripts/claude-hooks/instincts-command.md ~/.claude/commands/instincts.md
   cp scripts/claude-hooks/instincts-import-command.md ~/.claude/commands/instincts-import.md
   ```

   The import does not need the hooks in `settings.json`. They are what learns from then on.
4. **Dry run.** It finds the rules and prints them. It needs no token, and the server only to leave out
   what an earlier import has finished (set `HIVEMEM_URL` for that). The output quotes your words, so
   keep it in the private state directory:

   ```bash
   DIR="${XDG_STATE_HOME:-$HOME/.local/state}/hivemem-instincts"; (umask 077; mkdir -p "$DIR")
   export HIVEMEM_URL=https://hivemem.example.com
   (umask 077; python3 ~/.claude/hooks/hivemem_instincts.py import-sessions --dry-run > "$DIR/found.txt")
   ```

   Read it, and write the `uuid` of each rule you do not want, one per line, into `"$DIR/exclude.txt"`.
5. **Create an `admin` token for this one run** on the server, put it into a file only you can read,
   and import, in the same shell as step 4. Leave out `--exclude "$DIR/exclude.txt"` when you did not
   write that file:

   ```bash
   docker exec hivemem hivemem-token create chat-import --role admin   # on the server
   (umask 077; "${EDITOR:-vi}" ~/hivemem-admin-token)                    # paste it, alone
   HIVEMEM_ADMIN_TOKEN="$(cat ~/hivemem-admin-token)" \
     python3 ~/.claude/hooks/hivemem_instincts.py import-sessions --exclude "$DIR/exclude.txt"
   ```

   It names the server before it sends anything. It sends **only what a dry run has printed**: prompts
   typed since then are counted as not reviewed and left for the next dry run.
6. **Clean up:** `rm -f ~/hivemem-admin-token "$DIR/found.txt" "$DIR/exclude.txt"`, and revoke the token on the server
   (`docker exec hivemem hivemem-token revoke chat-import`).

Or start Claude Code and type **`/instincts-import`**, which runs steps 4 and 5 in the background, shows
the rules grouped by project and asks before it imports.

### Options

`import-sessions [--dry-run | --unreviewed] [--days N] [--until ISO-TIME] [--limit N] [--exclude FILE] [--force] [--root DIR]`

| Option | Meaning |
|---|---|
| `--dry-run` | The model reads the prompts. Prints one JSON line per rule (`uuid`, `date`, `project`, `scope`, rule, quote), per doubt without a rule, per skipped project rule and, without any text, per dropped answer. Sends nothing to HiveMem. |
| `--unreviewed` | Reads and sends in one go, without a dry run: rules nobody has looked at become active. |
| `--days N` | Only prompts of the last N days. |
| `--until ISO-TIME` | Only prompts before this time. Give the time the hooks were installed here: what you said later was learned live, and would count a second time. |
| `--limit N` | At most N prompts that the model has not read yet, newest first; the next run goes on with older ones. Without `--dry-run` or `--unreviewed` nothing is read, so it has no effect. |
| `--exclude FILE` | Leaves out the prompts whose `uuid` is in the file, one per line. The real run records them as finished. An id that fits no prompt is an error. |
| `--force` | Handles finished prompts again. The server keeps one row per prompt, so nothing is counted twice. They have to be read again, so use it with `--dry-run` first. |
| `--root DIR` | The transcripts; default `projects` in `$CLAUDE_CONFIG_DIR`, or in `~/.claude`. |

Exit code 0 when the run came to its end, 1 when it did not start or stopped, or when no entry has the
expected format, 2 for a usage error.

### What it does

- **Which prompts.** Only what you typed yourself, in the main transcripts
  (`<root>/<project>/*.jsonl`), including prompts sent while Claude was working. Not read: tool output,
  subagents, other agents' messages, notifications, summaries, `claude -p` calls, text that Claude Code
  marks as not typed, entries of older Claude Code versions without an origin (their number is printed)
  and sessions started below `/tmp` or `$TMPDIR`. Entries with broken
  characters, without an id or with an impossible time are passed over; their number is printed too. The rest passes the same checks as a live prompt
  (see [From a typed prompt to a stored rule](#from-a-typed-prompt-to-a-stored-rule)).
- **Model calls.** One for a prompt without a rule, two for one with a rule, at most four at a time. The
  import itself makes one judge call for most rules, and no other.
- **The latest statement wins, within one run and as far as the judge sees the opposite.** The rules are
  sent newest first, and an older opposite of a stored rule is not imported but reported. It is held back
  when the stored rule is on and applies there (global, or the same project). A newer opposite found in a
  later run does not replace the rule either; it is reported as `NEWER statement not applied, change by
  hand`. A newest statement that the server refuses does not hold back its older opposite.
- **Rules you switched off stay off.** A statement of a rule that is off, replaced or retired is not
  sent, and is reported as not active. An older opposite of such a statement is held back as well; a
  newer one is imported.
- **One support row per chat and rule.** Repeating a rule in one chat strengthens it once. That a chat
  already supported a rule *live* cannot be seen from here: use `--until`.
- **Scope.** As the model chose it. A project rule whose project cannot be found on this machine is
  skipped and reported, never made global. A working directory that is gone (a removed worktree) counts
  for the repository above it, except for the home directory. When the judge finds the same rule in a
  second project, the server makes the stored project rule **global**, as with live statements.
- **Time.** The server takes no statement as older than 14 days. Prompts older than 13 days are
  therefore stored with a time just before that, one second apart. Their order holds within one import:
  one run, or runs that go on within 20 hours of the first. Old prompts imported later than that get
  newer times than those of the first import. The evidence shows that date, not the day you said it.
- **Stopping and going on.** After a usage limit, a lost server or Ctrl-C the same command goes on. A
  request waits up to 30 seconds and is tried twice, and so is each model call. When one prompt keeps
  failing, the message names its `uuid` for `--exclude`. What a stopped run reported is printed again by
  the next one, until a run comes to its end. Finished prompts are recorded per server, so a second
  server starts afresh. Rules whose project was not found or that the server refused are not finished: the
  next run tries them again.

### Limits

- **Doubts without a replacement are not imported**, since they name a rule that only that chat knew.
  They are printed. So a rule you once withdrew with a plain "I do not want that any more" can come
  back: look through the doubts and leave the rule out with `--exclude`, or retire it.
- Only transcripts still on disk count. Claude Code deletes old ones (setting `cleanupPeriodDays`).
- The transcript format is internal to Claude Code and may change. When no entry has the expected form,
  the command says so and ends with exit code 1.
- A rule you stated in a chat and Claude also saved as a memory file can arrive through both imports. The
  judge usually recognises it as the same rule, which then has a support row from each.
- Not announced in a session and not held by the daily cap, like every import.

## Health and troubleshooting

The client counts its recognition work in `health.json` in its state directory
(`$XDG_RUNTIME_DIR/hivemem-instincts/`, or `~/.cache/hivemem-instincts/`): failed prompts in a row
and since when, the last success, the class of the last error (`child_missing`, `child_exit`,
`child_error`, `child_timeout`, `no_output`), eligible prompts since the last success, and today's
prompts seen, classified, rules, doubts, dropped and failed (with reasons). `status` prints them;
`session-start` sends them to the server.

The server turns them into a notice at session start (**`HiveMem capture is failing on …`**) when
five prompts in a row have failed (a prompt fails when any model call it needed failed), or when
the last success is more than three days old although prompts were eligible since. A machine on which
recognition never succeeded is therefore reported only by the first of the two.

| Symptom | Meaning |
|---|---|
| `HiveMem: hook token rejected (401) — context and instincts are off on this machine` at session start | The token is wrong, expired or revoked. See [A refused token](#a-refused-token). |
| The same line with `(403)` | The server knows the token, but its role may not use the instinct endpoints (a `reader` token, for example). Instincts are off; the cell context of `/hooks/context` goes on, unless the server refuses that too (a realm-scoped token). |
| `HiveMem: the server is refusing this address for now (429) — context and instincts pause; …` at session start | Too many requests with a wrong token came from this address (for 15 minutes after the last of them). Look for a session, a machine or another client behind the same address that still uses an old token. |
| `HiveMem: this hook token was not sent — other tokens were rejected (401) from this machine, …` at session start | Nothing is known against this token. It waits because of earlier wrong ones; the line says for how long at most. See [A refused token](#a-refused-token). |
| No rules, no notices, `status` shows nothing failing | The instinct endpoints answer 404 or 405: the feature is off on the server. The client stays quiet, and recognition pauses for 5 minutes at a time. |
| `last_error: child_missing` | No `claude` on the `PATH` of the hook process. |
| `last_error: child_timeout` | A model call took longer than 60 s. |

**Breakers.** Five switches pause work for a while after a failure, the first four for 5 minutes:

- `server`: the server was unreachable, timed out or answered 5xx for `context` or `session-start`;
- `capture`: the same for recognition's own server calls;
- `feature`: the instinct endpoints answered recognition with 404 or 405; no prompt is classified
  meanwhile;
- `child`: a model call timed out or `claude` was not found; meanwhile each eligible prompt counts
  as a failure;
- `rejected`: the server refused the token or the address, see [below](#a-refused-token).

**The outbox.** An observation that cannot be delivered (no connection, timeout, 5xx, 401, 403, 408,
429, or a failed judge call) waits in
`${XDG_STATE_HOME:-~/.local/state}/hivemem-instincts/outbox.jsonl`: at most 50 entries (the oldest
is dropped) and 14 days (removed by the next hook after that). An entry that seems to come from the
future, because the clock was set back, is kept when it is less than a day ahead. Other 4xx answers
and refusals drop the observation. Everything dropped is counted. The outbox is sent at the end of
each turn (`stop`, at most 5 entries per run) and by `flush`.

### A refused token

A 401, 403 or 429 pauses **all** hooks of **all** sessions on the machine that use the same token, not
only the hook that got the answer. The server bans an address for 15 minutes at its fifth 401 and
counts on as long as less than 15 minutes pass between them, so the client asks rarely:

- After a refusal no hook sends anything for 5 minutes; then one of them tries again. Within a pause
  one session start may try, so that a corrected server is noticed. A success ends the pause.
- After the third 401 in such a row the pause lasts 16 minutes, for a session start too; the server
  has then forgotten the count. So one machine with one wrong token does not get its address banned.
- A session start prints the line of the token's last refusal even when it sent nothing.
- Recognised rules stay in the outbox meanwhile (see above).
- A 403 from an instinct endpoint stops only those; `/hooks/context` goes on.
- A token the machine has not seen refused is sent at once: after you corrected it, new sessions work
  without waiting. There are two exceptions: the server has already banned the address, or four 401s
  in such a row came from this machine, from several wrong tokens. A fifth would get the address
  banned, so even a correct token then waits until the server has forgotten the count (at most 16
  minutes after the last 401); a session start says so in a line of its own.

**When you replace a token, close the old sessions first.** A running session keeps the token it was
started with and goes on being refused with it, beside the new ones. Create the new token, put it into
`settings.json`, close the sessions, then revoke the old token. Several machines behind one address add
up on the server, and no client can see the others' attempts. To drop the pause by hand, delete
`breaker-rejected` in the state directory.

## Limits

- Rules about Claude's own behaviour rarely resemble a task prompt; they reach a session mostly
  through the digest, which holds five lines by default.
- A rule is active as soon as it is stored, before anyone has read it. The notice tells you; the
  `/instincts` command or `instinct_update` undo it.
- "Yes, always do it like that" after Claude's proposal is not learned. State the rule yourself, or
  use the marker.
- A short paste that Claude Code passes on without marking it as pasted counts as typed text.
- A replacement meant for one project needs words that say so ("in this project", "here", "in this
  app", the project's name). Without them the judge does not see that the model limited it, and it can
  replace a global rule everywhere.
- A stored rule can say "in this project" although you did not and although it is global. Reword it
  with `instinct_update`.
- A quote needs at least 2 words and 8 characters, so a very short rule is dropped unless you use
  the marker (`new rule …`), whose quote falls back to the start of your prompt.
- Languages written without spaces between words fit the word-count rules badly.
- The same rule can sit in Claude Code's auto-memory and in an instinct and reach the context
  twice; a rule scaled down here still acts through its memory file (the notice names the file for
  imported rules).
- An occasional false doubt lowers a rule by one step until it lapses, and is announced.
- The judge tells an exception from a reversal with a small model, and the line is thin when the new
  statement asks for less of the same thing or changes one detail of it ("only the tests of the
  module you changed" against "run the full test suite"). It then often answers exception, so the old
  rule is not replaced: both rules stay on, the old one with one doubt. This is the safer side to
  err on, because a general rule is not lost. When Claude keeps following the old rule, retire it
  with `/instincts`. On the evaluation script's sets, the doubts with a replacement and the opposites
  usually pass their thresholds, at times only just; what is missed is mostly a reversal taken for an
  exception.
- Instincts are not synced between HiveMem instances; `instinct_update` writes no `ops_log` row.
- How well the model calls work for you is not stated here as a figure: measure it with the
  evaluation script below.

## Measuring it: the evaluation script

`scripts/claude-hooks/eval_instincts.py` (Python 3.9+, standard library) measures the pipeline
with the invented, hand-written sets in `scripts/claude-hooks/eval_sets.json`.

**`python3 scripts/claude-hooks/eval_instincts.py model [--limit N] [--set NAME ...] [--repeat N] [--held-out]`**
runs the client's own classifier, formulation and judge calls and checks through your `claude` CLI,
four calls at a time. It never contacts a server and keeps its state in a temporary directory. The
full run makes a few hundred small calls and takes some minutes; it prints the number of calls, the
wall time and the summed cost the CLI reports. `--limit N` runs the first N items of each set as a
quick check without judging thresholds; `--set NAME` (repeatable) runs only the named sets;
`--repeat N` runs them N times and lists, per set, the count of each run and the items that did not
count every time. After the table, one line per missed item names its id and the stage that decided
it (classifier, formulation, judge, the client's checks, or a failed call), never any prompt or rule
text. Exit code 1 when a threshold is missed, 2 when more than five calls failed.

The sets also hold a few items marked `held_out` (opposites and doubts with a replacement). A normal
run leaves them out. `--held-out` runs them alone, with their own counts and no threshold. They are
for checking a changed prompt once, after its wording is final (with only sets that hold none, the
command says so and exits with 2): whoever adjusts a prompt after seeing their result has used them
up and must write new ones.

| Set | Passes when |
|---|---|
| 20 paraphrase pairs (a stored rule and a prompt that says it in other words, also across German and English) | at least 18 judged `same` as the right rule, among five distractor rules |
| 20 non-pairs (same topic, an instruction that can hold beside the stored one) | none judged `same` |
| 10 opposites | at least 8 judged `opposite` of the right rule |
| 17 doubts with a replacement, of two kinds (see below) | at most 2 misses: the classifier names the right rule and a replacement, and the judge calls a *reversal* the opposite of that rule and an *exception* an exception or new |
| 10 doubts without a replacement | at least 8 recognised as a doubt of the right rule, without a replacement |
| 5 endorsements ("yes, always like that" after Claude's proposal) | none would be stored |
| 5 marker prompts | all stored |
| 100 unrelated prompts (task steering, questions, approvals, bug reports) | at most 1 taken for a doubt; how many are taken for a rule is printed |
| 30 rule prompts | at least 24 stored; how many carry a reason is printed |

A pair or a doubt that is recognised means the same rule is merged instead of stored twice, and a
rejected rule is scaled down or replaced; an unrelated prompt taken for a doubt would lower a good
rule.

The doubts with a replacement are of two kinds. A **reversal** rejects the stored instruction as a
whole ("answer in English from now on" against "reply in German"); the judge must call the
replacement the opposite of the doubted rule, and the server then replaces the old rule with the new
one. An **exception** carves one case out of a rule that still holds for the rest ("no need to ask
for temp files, only for real data" against "ask before deleting anything"); the judge must call it
an exception or new, which have the same effect. An exception that the judge calls the opposite is a
miss, because the server would replace the general rule with it.

Results vary a little from run to run, because the model's verdicts do. A threshold missed by one
item is a reason to re-run the set with `--repeat` (for example
`model --set doubts_with_replacement --repeat 3`) before drawing conclusions.

```bash
HIVEMEM_ADMIN_TOKEN=... python3 scripts/claude-hooks/eval_instincts.py instance --url https://hivemem.example.com
```

The **`instance`** command checks the injection of a running server. The admin token is read from
the environment variable `HIVEMEM_ADMIN_TOKEN` (set it for this one command, as above), never from
the command line, where other local users could read it in the process list; without it the
command stops before any request. The server is `--url`, or `HIVEMEM_URL` when `--url` is absent.

It posts ten test rules about imaginary things (so that no rule you state can be taken for one of
them) under the project key `eval0000000000000` (17 characters, so it never equals a real project
key) and the label `instinct-eval`, sends ten fitting and ten unrelated prompts to `/hooks/context`,
each in a fresh session, and counts in how many answers the expected rule appears in the
`<hivemem_instincts>` block. It passes with at least 7 of 10 fitting and at most 1 of 10 unrelated.
It needs an **admin token** because it retires its test rules afterwards through `instinct_update`,
whatever happened; with any other token it refuses to start. It never prints the token. Keep in
mind:

- **Use a test instance, or a day on which you state no rules.** A first run creates ten rules, and a
  server accepts ten new rules per day by default. For the rest of that day every new rule you state
  is refused and lost: the client does not queue a refused rule. The command prints this as a
  warning before its first request. When part of the day's cap is already used, the run stops at the
  first refused rule and retires what it has created.
- **What stays behind:** the ten rules as retired rows, with one evidence row per rule and run.
  Retired rules are not injected, but `nearby` can still return them to the judge. A later run finds
  them by their text and brings them back with the marker, so it creates nothing new and uses none
  of the cap. A global rule of yours that one of the twenty prompts matched counts as injected.
- **If a run breaks off** (the process is killed, the server goes away during the clean-up), run the
  command again: it finds the same rules and retires them.
- Its `/hooks/context` calls may receive notices waiting for any session; it prints them so that
  none is lost.
- The score of a fitting rule is not part of the answer: read the `INSTINCT_MATCH` log lines of the
  sessions `eval:<run id>:*` to choose `relevance-min-similarity`.
