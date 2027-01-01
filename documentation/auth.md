# Authentication & Authorization

Tokens are stored as SHA-256 hashes in PostgreSQL. The plaintext is shown exactly once at creation and never stored. Auth responses are cached with Caffeine (60s TTL, max 1000 entries). This applies to api_tokens **and** OAuth access tokens: a revoked or expired token can therefore keep working for up to 60 seconds after revocation — the cache TTL is the revocation propagation window.

## Human auth vs. machine auth

HiveMem splits authentication by **path**, not by mode: humans (browsers) and machines (MCP
clients, hooks, peer sync, webhooks) never share an endpoint. `HumanAuthFilter` runs first
(`Ordered.HIGHEST_PRECEDENCE`) and resolves a human principal only for human paths; for every
machine path it passes the request straight through, unauthenticated, to `AuthFilter` — it does
not even attempt to read a session there. **This means `/mcp` no longer accepts a browser
session cookie under any circumstances** — the whole point of the split. A browser can only
reach tools through `/api/tools/call`.

Humans prove who they are one of two ways, depending on deployment mode:

| Mode | `hivemem.access.enabled` | Humans authenticate via | `/login`, `/logout` |
|---|---|---|---|
| **Access** (Cloudflare Access in front) | `true` | Cloudflare Access JWT (`Cf-Access-Jwt-Assertion` header) | disabled — `410 Gone`, except `GET /login` → `302 /` |
| **Legacy** (self-hosted, default) | `false` | Session cookie via the `/login` form | active |

The legacy sign-in page is one self-contained document (no external files or fonts). It is in German and switches to English when the browser language is not German; the rejected-token message needs JavaScript. The application answers browser requests that end in a 4xx or 5xx error with the static pages `/error/4xx.html` and `/error/5xx.html`. They follow the same rules, so an edge proxy can optionally serve them while the application is down.

Legacy is a fully supported production mode, not a dev fallback — it's what self-hosted
deployments without Cloudflare use. See [Operations → Enabling Cloudflare Access](operations.md#enabling-cloudflare-access-human-auth-hardening)
for the rollout procedure and env vars.

The SPA shell itself is fetched network-first by the service worker rather than served from
a precached copy, so opening the app always issues a real navigation request to the origin.
This applies regardless of deployment mode; in Access mode it matters most, since a browser
with an expired Access session is therefore challenged by the identity provider right there,
on that request, and can recover by completing the challenge — instead of dead-ending on a
client-side error screen with no request ever having left the browser. The automatic re-auth
path keeps a cooldown guard against retry loops; a deliberate, user-initiated retry bypasses
that guard.

The same failure class can happen one layer below the service worker, in the browser's plain
HTTP cache: a static response with a `Last-Modified` header but no explicit `Cache-Control`
is treated as heuristically fresh, so the browser can serve it straight from cache for hours
without a network round-trip at all — no service worker involved. `SpaController` and the
static resource handler therefore always send `Cache-Control: no-cache` on the SPA shell
(`/index.html`, root, every deep link) and on `/sw.js`: stored, but revalidated against the
server on every load (a 304 still short-circuits the body). `HumanAuthFilter` also lets an
unauthenticated request through to the workbox runtime chunk that `/sw.js` imports at install
time (`/workbox-<hash>.js`, matched by an anchored pattern since the hash changes every build) —
without it, a sessionless browser could fetch the worker script but not install it, because the
chunk it imports would still be behind the session gate. Content-hashed build output under
`/assets/` is the opposite case — the filename changes on every content change, so those are
sent `Cache-Control: public, max-age=31536000, immutable` and cached hard. The `public`
directive is deliberate even though the response itself still sits behind the session gate:
those files are deterministic, user-independent build output (the same bytes for every
authenticated user), not per-user data, so caching them outside a private/authenticated
context is not a data leak.

In Access mode, the Access JWT only proves an email address; HiveMem still does its own
authorization. The email is looked up (case-insensitively) against an `email` column on
`api_tokens` — the same row a human's admin token lives on. A valid JWT for an email with no
matching, non-revoked, non-expired row is authenticated but not authorized: `403`, not `401`.
See [Operations](operations.md#enabling-cloudflare-access-human-auth-hardening) for how that
mapping is created (`hivemem-token set-email`).

### Diagnosing a denied human login from the server log

A denied browser request logs a `WARN` naming the method, path, status and whether the Access
header was present, before the response is sent — no behavior change, purely diagnostic. Combined
with `AccessJwtResolver`'s own log lines, the possible causes leave these signatures:

| Log lines seen | Cause |
|---|---|
| `Human auth denied: ... (access-jwt header absent)` only | no Access session reached the origin |
| `Human auth denied: ...` + `Rejected Access JWT: ...` | JWT invalid (signature / `aud` / issuer / expiry), or it has no `email` claim at all |
| `Human auth denied: ...` + `Access JWT verified for ... but no live api_tokens row maps it` | JWT valid, identity not mapped |
| `Human auth denied: ... (access-jwt header present)` only | JWT valid and mapped, but to a `hook` token, which never yields a human principal (or the JWT's `email` claim is present but blank) |

The identity in the third line is a **masked** email — first and last character of the local
part and the domain intact, the middle replaced with a fixed `***` — never the full address: a
codebase-wide invariant (pinned by a test in `com.hivemem.oauth`) forbids a human's email
reaching the log in full. Masking still lets an operator tell which of several mapped identities
was presented, by domain and shape (`a***e@example.com`). Nothing else is logged: never the JWT
itself, query strings, or other headers.

A realm-scoped principal denied outside `/api/tools/call` (see "Which paths use which
authentication" below) logs its own, differently-worded `Human auth denied: ... (realm-scoped
principal confined to /api/tools/call)` line with no access-jwt-header discriminator — that
request authenticated successfully and was denied on authorization, not on any of the
causes above, so it is not a row in that table.

## Which paths use which authentication

| Paths | Who | Authentication |
|---|---|---|
| `/api/**` (incl. `/api/tools/call`) | Human | Access JWT **or** session cookie (`HumanAuthFilter`); no principal → `401` |
| SPA routes (everything not matched below) | Human | Access JWT **or** session cookie; no principal → `302 /login` (legacy) or `403` page (access mode, no `/login` exists) |
| `/admin/**` (browser, no `Authorization` header) | Human (browser) | Access JWT **or** session cookie; no principal → same as SPA routes |
| `/admin/**` (with an `Authorization` header) | Machine (CLI, `connect-peers.sh`) | Bearer token — `HumanAuthFilter` defers to `AuthFilter` for any `/admin` path, not only `/admin/peers` |
| `/mcp` | Machine | Bearer token from `api_tokens`, **or** an OAuth access token — never a session |
| `/hooks`, `/sync` (incl. `/sync/ops`) | Machine | Bearer token (`AuthFilter`) |
| `/vistierie/**` | Machine (webhook) | Controller-level webhook token (constant-time check), not `AuthFilter` |
| `/login`, `/logout` | Human | Public in legacy mode (rate-limited). In access mode `410 Gone`, except `GET /login`, which answers `302 /` with `Cache-Control: no-store` — Access returns the browser to the URL that triggered the challenge, and the SPA re-auths by navigating there because the service worker never serves it from cache |
| `/oauth/authorize` | Human | Controller resolves its own principal (Access JWT, session, or the OAuth test attribute); in split-host deployments an unauthenticated Access-mode `GET` is `302`'d to `hivemem.oauth.authorize-redirect-base-url` (see [oauth.md](oauth.md#2-split-host-deployments-machine-host--access-protected-human-host)) |
| `/oauth/token`, `/oauth/register`, `/.well-known/oauth-*` | Machine | PKCE / DCR — public, no `HumanAuthFilter` involvement |
| `/api/config` | — | Public, unauthenticated; returns `{"authMode":"access"|"legacy"}` so the SPA can pick its re-auth strategy before making its first authenticated call |

`/api/tools/call` accepts the same JSON-RPC `tools/call` payload as `/mcp` and both are routed
through the same `ToolCallDispatcher` (permission check, realm filtering, embedding gate) — the
only difference between the two endpoints is who is allowed to call them and how they prove it.
A bearer `Authorization` header is **not** evaluated on `/api/**`; only an Access JWT or a
session cookie resolves a principal there.

Every `/admin` endpoint additionally enforces the `admin` role itself, and `/sync/ops` (both GET
and POST) additionally requires a `writer`- or `admin`-role token — peer tokens are issued as
`writer` (see `scripts/connect-peers.sh`), so this closes a `reader`/`agent`-token
committed-write bypass without breaking peer sync.

A realm-scoped human principal (an Access-mapped row with `read_realms`/`write_realms` set) is
confined to `/api/tools/call` — the only place realm enforcement happens for humans — and gets
`403` on every other `/api` path, mirroring the existing bearer-side restriction that confines
realm-scoped tokens to `/mcp`. This matters because some of those paths have no realm filter at
all: `/api/gui/stream`, `/api/gui/graph`, `/api/gui/graph/cells` and `/api/attachments`.

## Roles

Each token has one of five roles. The role controls which tools the client sees in `tools/list` and which it can call.

| Role | Visible tools | Write behavior | Can approve? |
|---|---|---|---|
| `admin` | All 50 | `status: committed` | Yes |
| `writer` | 43 (no admin tools) | `status: committed` | No |
| `reader` | 23 (read only) | Can't write | No |
| `agent` | 43 (same as writer) | New cells, facts and links, and revised texts and facts: `status: pending`; exceptions below | No |
| `hook` | None. Hook endpoints under `/hooks` only; no MCP tools. | Can't write | No |

With `hivemem.instincts.enabled=true`, `instincts` joins the read tools (so `reader` sees 24, `writer` and `agent` 44) and `instinct_update` the admin tools (`admin` sees 52); neither is callable with a realm-scoped token.

The `agent` role is the key constraint: an agent's new cells, facts and links go into a pending queue, and only an admin can approve them.

The same holds for `revise_cell` and `revise_fact` on a committed entry. The new version is a proposal, and the committed one stays live in search, hooks and lists until an admin decides:

- Approved: the proposal replaces the committed version in one step.
- Rejected: the committed version stays as it is.
- Outdated: if the committed version was replaced, invalidated or rejected in the meantime, approving changes nothing. The proposal stays pending and `approve_pending` names it in `outdated`; reject it, or have the agent revise the current version. Of several proposals for one entry, the first approved one wins.

Proposals made on a server up to version 9.51 closed the committed version when they were made. They can still be approved, but rejecting one does not bring the closed version back.

The role does not protect existing entries in every way. These calls of an `agent` token take effect at once:

- `kg_add` with `on_conflict=supersede` invalidates the conflicting facts.
- `kg_invalidate`, `kg_rename_predicate`, `kg_alias`, `reject_cell`, `remove_tunnel`, `reclassify`, `manage_tags`, `update_identity`, `update_blueprint`, `add_reference`, `link_reference`, `register_agent`, `diary_write` and `saved_searches` have no pending state.

Give an agent that must not change anything a `reader` token.

A `hook` token is a bearer credential for the `/hooks` paths only. It is refused (403) on every other bearer path, cannot sign in at `/login` (treated like an invalid token), yields no principal from a session, and cannot authorize or back an OAuth client. Within `/hooks`, `/hooks/context` accepts every role that is not realm-scoped, while the instinct endpoints under `/hooks/instincts` (present only with `hivemem.instincts.enabled=true`) accept only `hook` and `admin` and answer 403 to the others. See [Instincts](instincts.md#http-contract).

`created_by` is set automatically from the token name. Clients can't override it.

## Token Management

The `hivemem-token` CLI is included in the Docker image:

```bash
docker exec hivemem hivemem-token create <name> --role admin|writer|reader|agent|hook [--expires 90d]
```

Available commands:

```bash
hivemem-token create <name> --role admin|writer|reader|agent|hook [--expires 90d] \
                             [--read-realms a,b] [--write-realms a]
hivemem-token list
hivemem-token revoke <name>
hivemem-token info <name>
hivemem-token set-email <name> <email>   # identity for Cloudflare Access
```

### Going back to a server image without the `hook` role

An image from before the `hook` role does not know the value. While a `hook` row that is not revoked
is in `api_tokens`, such an image fails with a server error on each request that carries this token and
on the whole token list (`GET /admin/tokens`), an expired row included. Remove the rows before you
start the older image:

```sql
DELETE FROM api_tokens WHERE role = 'hook';
```

`hivemem-token revoke` takes a row out of these two queries only; the row stays and still breaks any
lookup that reads revoked tokens too, so delete it. A hook client needs a `reader` token on the older
image. Going forward again, create new `hook` tokens.

### Realm-scoped tokens

Every token can carry two optional, independent realm sets: `read_realms` and
`write_realms`. Both default to `NULL`, which means **unrestricted** — this is the
behavior every token had before this feature, so existing tokens are unaffected.

- **`read_realms`** — when set, the token's *tenant view*: realms outside the set are
  invisible to it. Realms not in the set do not show up in listings/search results at all,
  rather than erroring.
- **`write_realms`** — when set, *write confinement*: the token can only create/modify
  content in those realms; writes targeting a realm outside the set are rejected. Realm-
  bearing writes (`add_cell`, `update_blueprint`, `upload_attachment`) must name an explicit
  `realm` in the set — an omitted/blank realm is rejected (it would otherwise persist a
  null-realm cell that escapes the confinement), never silently defaulted.

A token can be scoped on one dimension and unrestricted on the other (e.g. read broadly,
write narrowly) — the two sets are independent.

Realm-scoped tokens are additionally **confined to `/mcp`** — they cannot authenticate
against `/sync/ops`, `/hooks/context`, or other non-MCP routes, regardless of role.

Within `/mcp`, enforcement differs by tool surface (v1):

- **Realm-filtered**: ordinary reads/writes (`search`, `add_cell`, `list`, etc.) are
  rewritten/filtered to the token's `read_realms`/`write_realms`. The rewrite preserves
  every filter the caller sent: a `where` that arrives as a JSON *string* (some MCP
  bridges stringify object arguments) is parsed first, so its keys survive and the realm
  scope is applied on top of them. The scope always ends up inside the `where` object —
  flat filter params such as a top-level `realm` are folded into it, because
  `list_cell_ids` reads `where` only and would otherwise run unrestricted (and report a
  global `total`). A `where` string that is neither a JSON object nor JSON `null` (for
  example `"[1,2]"`, `"5"`, `""` or `"not json"`) is passed through unchanged and rejected
  by the tool with an error before any query runs — it is never replaced by a realm-only
  filter, which would silently answer a different question. The one exception is the
  string `"null"`: it *is* a valid JSON value meaning "no filter", so it is treated like a
  missing `where` and gets the realm scope injected — passing it through instead would let
  a scoped token reach the database with no realm predicate at all.
- **Global, not realm-filtered**: the knowledge-graph triple surfaces — `search_kg` and
  `time_machine` — operate across all realms regardless of token scope.
- **Blocked (403) for scoped tokens in v1**: graph-traversal reads (`traverse`, `history`,
  `entity_overview`), the instinct tools (`instincts`, `instinct_update`; instincts carry no
  realm) and any report that mixes multiple realms. These are deferred to a
  later version rather than partially filtered, to avoid leaking cross-realm structure.

Create a realm-scoped token with the CLI:

```bash
hivemem-token create research-agent --role writer \
  --write-realms research-notes --read-realms research-notes,research
```

This mints a `writer` token that can read the `research-notes` and `research` realms but
write only to `research-notes`. Realm names passed via `--read-realms`/`--write-realms`
are comma-separated, lowercased, and spaces are turned into dashes to match server-side
normalization. After normalization each realm must match `^[a-z0-9-]+$` — this allowlist is
enforced identically by the CLI and by the token-creation API, so odd/empty realm strings
are rejected up front.

## OAuth 2.0 Connector Access

Beyond static bearer tokens, HiveMem ships a full OAuth 2.0 authorization server so MCP
clients (Claude.ai / ChatGPT / Grok Custom Connectors) can obtain their own scoped access
tokens. Google Gemini is **not** supported — Google does not currently offer custom MCP
connectors. It is **disabled by default**: while `hivemem.oauth.enabled=false`, all `/oauth/*` and
`/.well-known/oauth-*` endpoints return `404`. A public HTTPS `issuer` must also be configured
for the flow to actually work — it feeds the discovery metadata and the `WWW-Authenticate`
header (see below). See [OAuth 2.0 + Custom Connector Setup](oauth.md) for the full setup,
and [Operations → Enabling OAuth](operations.md#enabling-oauth-mcp-custom-connectors) for the
production enable step.

### Connector flow

1. **Register** — the client POSTs to `/oauth/register` (Dynamic Client Registration) and
   receives a `client_id`. Public clients only: `token_endpoint_auth_methods_supported=["none"]`,
   so no `client_secret` is issued — PKCE (S256, mandatory) plus a registered `redirect_uri`
   provide the security.
2. **Authorize** — the client redirects the user to `/oauth/authorize`, where they log in via
   the normal HiveMem web-UI session and approve the request on an explicit consent page
   (client name + requested scope). Only the consent form's POST — protected by a
   session-bound one-time anti-CSRF token — issues the authorization code; a plain GET never
   does. Denying redirects back to the client with `error=access_denied`. In split-host
   deployments this step may first bounce through a `302` to the Access-protected hostname —
   see [oauth.md](oauth.md#2-split-host-deployments-machine-host--access-protected-human-host).
3. **Token** — the client exchanges the returned authorization code at `/oauth/token` for an
   access token and a refresh token (refresh tokens rotate on every use).
4. **Access `/mcp`** — subsequent MCP calls send the access token as a bearer; the client
   handles refresh-rotation automatically.

### OAuth effective role: minimum of scope and backing token

An OAuth-issued access token is validated against the `oauth_tokens` table in
`AuthFilter.resolveOauthPrincipal()`. Its effective role is the **minimum** of the granted scope
and the backing api_token row's role — the scope can only ever narrow the backing role, never
widen it:

- a `reader` token stays `reader` even if `scope=write` was somehow granted;
- an `agent` token keeps its pending-write semantics (`agent`, never `writer`); a read-only
  scope narrows it to `reader`;
- `admin` is additionally **capped at `writer`** — a connector session can read and write
  knowledge but can never create tokens, manage agents, or reach admin-only endpoints. This
  limits blast radius if a connector session is compromised;
- a `hook` token can never back an OAuth token: the lookup returns no principal (the client gets
  a 401, like an unknown token).

The same constraint is applied at authorize time: `/oauth/authorize` keeps the requested scope
only for `admin`, `writer` and `agent` tokens and strips `write` for a `reader` (the token
response's `scope` field reflects what was actually granted). A `hook` token cannot authorize
an OAuth client at all: the consent page and the code-issuing step treat it as "no principal
resolved".

OAuth bearer lookups are served from a 60s Caffeine cache keyed by token hash (like api_tokens),
so revoking an OAuth token takes effect within at most 60 seconds.

### `WWW-Authenticate` on `/mcp` 401

When OAuth is enabled (with a configured issuer), an unauthenticated request to `/mcp` returns
`401` with an RFC 9728 discovery header so MCP clients can locate the authorization server:

```
WWW-Authenticate: Bearer resource_metadata="<issuer>/.well-known/oauth-protected-resource"
```

When OAuth is disabled, `/mcp` returns a **bare `401`** with no `WWW-Authenticate` header. Other
guarded paths never emit this header.

## Status codes

- **`401`** — no valid credential presented at all: missing/invalid bearer on a machine path,
  no resolvable human principal on `/api/**`, or an Access JWT that fails signature/`aud`/`iss`/
  `exp` verification (no detail is returned to the caller for JWT failures — only logged, to
  avoid an information leak).
- **`403`** — the caller *is* authenticated but not authorized: an Access JWT with a valid email
  that has no matching non-revoked, non-expired `api_tokens` row; a realm-scoped human principal
  outside `/api/tools/call`; a role that doesn't permit the requested tool/endpoint. A `403`
  deliberately does not send the human back into a login loop the way a `401` would.

## Security Details

- **Rate limiting** — 5 failed auth attempts per IP triggers a 15-minute ban. A request that
  carries **no** `Authorization` header at all is rejected but does **not** count toward the ban
  threshold — only a request presenting a header that fails validation counts as a real guessing
  attempt. This matters because `/mcp` now always requires a bearer: without this exemption, a
  stale client sessionlessly polling `/mcp` would ban its own IP (and everything else behind
  that IP, e.g. a shared connection) within a minute. Both the bearer
  and the login limiter key on the **real TCP peer address** (the servlet request is unwrapped
  past Spring's forwarded-header rewriting), so rotating `X-Forwarded-For` headers cannot evade
  the lockout. The trackers are Caffeine-bounded (entries expire with the ban window, capped
  size), so high-cardinality sources cannot grow the heap.
  - **Behind a Cloudflare Tunnel**, the TCP peer is loopback for every external
    request, so `hivemem.security.trusted-proxy` (default `true`, env `HIVEMEM_TRUSTED_PROXY`)
    makes both limiters key on the tunnel-injected `CF-Connecting-IP` header instead — that
    header cannot be spoofed by a client going through the tunnel, unlike `X-Forwarded-For`.
    Set it to `false` for deployments with no trusted reverse proxy in front (e.g. direct LAN
    access), which falls back to the raw TCP peer address.
- **Timing-safe** — token comparison uses SHA-256 hash lookup, not string comparison
- **Tool call enforcement** — `tools/call` checked against role permissions, not just `tools/list` filtering
