# OAuth 2.0 + Custom Connector Setup

HiveMem can be added to **Claude.ai, ChatGPT, and Grok** as a **Custom MCP
Connector**. The user's chat with the model will then search, read, and write
to your HiveMem instance directly — without leaving the chat UI and without a
provider-side store of your knowledge.

> **Note:** Google Gemini is **not** supported as an OAuth Custom Connector —
> Google does not currently offer custom MCP connectors for Gemini.

This document covers:

1. Enabling OAuth on the HiveMem server
2. Split-host deployments (machine host + Access-protected human host)
3. Exposing the server publicly via Cloudflare Tunnel (recommended)
4. Adding HiveMem as a Custom Connector
5. Verification
6. Security model and limits

## 1. Enable OAuth

Edit `application.yml` (or override via environment variables):

```yaml
hivemem:
  oauth:
    enabled: true
    issuer: https://hivemem.example.com   # MUST match the public HTTPS URL exactly
    access-token-ttl: PT1H                 # 1 hour
    refresh-token-ttl: P30D                # 30 days
    authorization-code-ttl: PT10M          # 10 minutes
    dynamic-client-registration-enabled: true
```

The `issuer` MUST be the exact URL the client reaches the discovery endpoint at —
mismatch will fail validation in Claude.ai.

Only `enabled` and `issuer` are required — the remaining keys have sensible defaults
(shown above). These two also have environment variables:
`HIVEMEM_OAUTH_ENABLED=true` and `HIVEMEM_OAUTH_ISSUER=https://hivemem.example.com`. See
[Operations → Enabling OAuth](operations.md#enabling-oauth-mcp-custom-connectors) for the
docker-compose deploy step.

OAuth is **disabled by default**. While `enabled` is `false`, every `/oauth/*` and
`/.well-known/oauth-*` endpoint returns `404`. A non-blank `issuer` is additionally
required for OAuth to *function* — with `enabled=true` but a blank issuer the discovery
documents respond `200` with an empty `issuer` string and the `/mcp` `WWW-Authenticate`
header is suppressed, so the connector flow will not work.

Spring is already configured for reverse-proxy correctness (see `application.yml`):

```yaml
server:
  forward-headers-strategy: framework
```

This honours `X-Forwarded-Proto` / `X-Forwarded-Host` set by Cloudflare Tunnel,
Nginx, Caddy, etc. so absolute URLs in OAuth responses come out as `https://...`
even though Spring sees a plain HTTP request internally.

## 2. Split-host deployments (machine host + Access-protected human host)

Some deployments serve one HiveMem origin under two hostnames: a machine hostname for
`/mcp`, `/hooks`, `/sync` and the OAuth machine endpoints, and a separate
Cloudflare-Access-protected hostname for the browser GUI. Cloudflare Access must not sit in
front of the machine hostname — MCP clients, hooks and peer sync cannot present an Access
login.

That split breaks the connector flow at exactly one point. Every step but one is a
server-to-server call from the MCP client and correctly belongs on the machine host, but
`GET /oauth/authorize` renders the **browser** consent page. Discovery advertises it on the
issuer host, so the browser lands on the machine hostname — where Cloudflare injects no
`Cf-Access-Jwt-Assertion`, no principal resolves, and the consent step returns `403`.

Set `hivemem.oauth.authorize-redirect-base-url` to the origin of the Access-protected
hostname to fix this:

```yaml
hivemem:
  oauth:
    issuer: https://mem.example.com                        # machine host, no Access
    authorize-redirect-base-url: https://gui.example.com   # human host, behind Access
```

(env: `HIVEMEM_OAUTH_AUTHORIZE_REDIRECT_BASE_URL`)

A `GET /oauth/authorize` that arrives on any host other than the configured target in Access
mode (`HIVEMEM_ACCESS_ENABLED=true`) without a resolvable principal is then answered with a
`302` to the same path on the human host, carrying the query string unchanged. Access authenticates the browser there, the consent page renders,
and its form posts back to the human host; the client's `redirect_uri` and the subsequent
`/oauth/token` call are unaffected, because the authorization code is stored server-side and
is not host-bound. **Discovery is not changed** — the client only ever sees the issuer host,
so no client needs to accept a cross-origin `authorization_endpoint`.

The value must be an absolute `https` origin — scheme, host and optional port only, with no
userinfo, path, query or fragment (a trailing slash is tolerated and normalised away);
anything else aborts startup. Leaving it empty (the default) disables the redirect, which is
correct for every single-hostname deployment.

**No redirect loop is possible.** The redirect only fires when the request's own host
differs from the configured target, as long as the ingress preserves the public `Host`. A
request that reaches the human host and still cannot be authenticated — misconfigured
Access, or an email with no `api_tokens` row — renders the 403 page instead. That page names
both possible causes, and the branch logs the request host plus whether an Access JWT was
present (never the JWT or the email).

## 3. Expose the server via Cloudflare Tunnel

Cloudflare Tunnel terminates TLS at Cloudflare's edge, requires no port forwarding
or firewall changes, and gives you a stable HTTPS URL backed by Cloudflare's
network.

```bash
# Install cloudflared (one-time)
curl -L https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 \
     -o /usr/local/bin/cloudflared && chmod +x /usr/local/bin/cloudflared

cloudflared tunnel login
cloudflared tunnel create hivemem
cloudflared tunnel route dns hivemem hivemem.example.com

# Configure the tunnel:
cat > ~/.cloudflared/config.yml <<EOF
tunnel: <tunnel-uuid-from-create>
credentials-file: /home/alice/.cloudflared/<tunnel-uuid>.json
ingress:
  - hostname: hivemem.example.com
    service: http://localhost:8421
  - service: http_status:404
EOF

cloudflared tunnel run hivemem
# Or, install as a systemd service:
#   cloudflared service install
```

## 4. Add HiveMem as a Custom Connector

The flow below is the same for Claude.ai, ChatGPT, and Grok — only the menu
labels differ; the wording uses Claude.ai as the example client.

1. Open **Claude.ai → Settings → Connectors → Add Custom Connector**
2. Enter the URL of the MCP endpoint: `https://hivemem.example.com/mcp`
3. The client fetches `/.well-known/oauth-protected-resource` to discover the
   authorization server
4. The client fetches `/.well-known/oauth-authorization-server` to discover the
   authorization, token, and registration endpoints
5. The client POSTs to `/oauth/register` (Dynamic Client Registration, RFC 7591)
   to obtain a `client_id`
6. The client redirects you to `/oauth/authorize` — log in to HiveMem in your
   browser if you are not already (web-UI session, or Cloudflare Access in Access mode)
7. `/oauth/authorize` renders a **consent screen** showing the requesting client
   and the scope being granted; a session-bound one-time CSRF token guards the
   confirmation. Only after you approve (POST `action=approve`) is an
   authorization code issued; denying (or a missing/invalid CSRF token) returns
   `error=access_denied`. The granted scope is capped to your token's role, so a
   reader session cannot mint a `write` code.
8. After approval, you are redirected back to the client with an authorization code
9. The client exchanges the code at `/oauth/token` for an access + refresh token
10. Subsequent MCP tool calls from the client authenticate with the access token;
    the client handles refresh-rotation automatically

You should now see HiveMem's tools available in your connector sidebar.

## 5. Verification

Discovery endpoint:

```bash
curl -s https://hivemem.example.com/.well-known/oauth-authorization-server | jq .
```

Expected output:

```json
{
  "issuer": "https://hivemem.example.com",
  "authorization_endpoint": "https://hivemem.example.com/oauth/authorize",
  "token_endpoint": "https://hivemem.example.com/oauth/token",
  "registration_endpoint": "https://hivemem.example.com/oauth/register",
  "response_types_supported": ["code"],
  "grant_types_supported": ["authorization_code", "refresh_token"],
  "token_endpoint_auth_methods_supported": ["none"],
  "code_challenge_methods_supported": ["S256"],
  "scopes_supported": ["read", "write"]
}
```

`/mcp` is reachable but requires auth:

```bash
curl -i -X POST https://hivemem.example.com/mcp \
     -H 'Content-Type: application/json' \
     -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

Expected: `HTTP/2 401`. When OAuth is enabled, the response also carries an RFC 9728
discovery header pointing MCP clients at the protected-resource metadata:

```
WWW-Authenticate: Bearer resource_metadata="https://hivemem.example.com/.well-known/oauth-protected-resource"
```

When OAuth is disabled, `/mcp` returns a bare `401` with no `WWW-Authenticate` header.

## 6. Security model

### Public clients only (PKCE mandatory)

Only `token_endpoint_auth_method=none` clients are accepted. There is no
`client_secret` to leak. Code exchange is bound to a per-request PKCE code
verifier (RFC 7636 S256). Clients that try to register as confidential
(`client_secret_basic`, etc.) are rejected with `invalid_client_metadata`.

### Refresh-token rotation with reuse detection

Refresh tokens rotate on every use (RFC 6819 §5.2.2.3). When an old refresh
token is presented after rotation, the entire chain rooted at it is revoked —
both the old and the new tokens become invalid. The connector must
re-authorize.

This frustrates attacks where an attacker has stolen a refresh token: the
moment the legitimate client uses it, the chain compromise is detected.

### OAuth-issued tokens cap at `writer`

An OAuth-issued access token gets the smaller of the granted scope and the role of the
underlying api_token row, and never more than `writer`: `admin` becomes `writer`, `agent` stays
`agent` (its new entries and revisions stay pending), `reader` stays `reader`, and a `hook` token is refused. With the
scope `read` alone every one of them is a `reader`. A connector session can
read and write knowledge, but cannot create new tokens, manage agents, or
touch admin-only endpoints. This limits blast radius if a Claude.ai session
is compromised.

The cap is applied in `AuthFilter.resolveOauthPrincipal()` and tested in the
auth and OAuth integration suites.

### redirect_uri validation

- HTTPS always accepted
- HTTP only on loopback (`127.0.0.1`, `localhost`, `[::1]`) — for native CLI
  clients
- Custom schemes (e.g. `claude://`, `com.example.app://`) accepted for native
  apps
- `javascript:`, `file:`, `data:`, `vbscript:`, `about:` explicitly rejected
- URI fragments forbidden (RFC 6749 §3.1.2)

### Tokens stored hashed

Authorization codes, access tokens, and refresh tokens are SHA-256 hashed
before persistence. Plaintext is only ever returned to the legitimate client
once at issue time. A database leak does not expose usable bearers.

### Dynamic Client Registration

Open by default for personal use. Anyone reachable can register a client and
obtain a `client_id`. This is acceptable because:

- No `client_secret` is issued — registration alone confers no power
- The authorization code flow still requires a logged-in HiveMem user to
  approve the request in the browser

For multi-tenant or higher-stakes deployments, set
`dynamic-client-registration-enabled: false` and pre-provision clients
directly via SQL into `oauth_clients`.

## 7. Internals reference

- Schema: `java-server/src/main/resources/db/migration/V0025__oauth.sql`
- Discovery: `OAuthDiscoveryController`
- Registration: `ClientRegistrationController` + `ClientRegistrationService`
- Authorize: `AuthorizationController` + `AuthorizationCodeService`
- Token: `TokenController` + `TokenEndpointService`
- AuthFilter integration: `AuthFilter.resolveOauthPrincipal()`
- Tests: `java-server/src/test/java/com/hivemem/oauth/` (PKCE, redirect URI,
  end-to-end)
