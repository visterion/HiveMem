# Security & Privacy Policy

## Supported Versions

| Version | Supported |
|---------|-----------|
| Latest release | Yes |
| Older releases | No  |

Releases are made from `main` only. A fix comes with the next release; there are no branches for older
versions.

## Reporting a Vulnerability

If you discover a security vulnerability, please report it privately through
[GitHub's vulnerability report](https://github.com/visterion/HiveMem/security/advisories/new), not in a
public issue.

## Privacy & Data Sovereignty

- **Local Storage:** All your knowledge (cells, facts, tunnels) is stored in your own PostgreSQL instance, attachments in your own SeaweedFS.
- **Embeddings:** Vector embeddings are computed by an embedding service that you host. It downloads its model from Hugging Face on first start and sends no cell text there.
- **Network Access:** By default HiveMem does contact outside services: the GPS coordinates of uploaded photos go to OpenStreetMap's Nominatim (`HIVEMEM_GEOCODING_ENABLED=false` stops it), and the web interface loads its fonts from Google. Cell text and images go to a model provider only after you switch on a feature that needs one. The complete list, with the switch for each, is in [SAFE.md](SAFE.md#3-bounded-scope).
- **Telemetry:** The HiveMem server, web interface, hook client and command-line client send no telemetry or usage statistics.

## Security Architecture

HiveMem is built with multiple layers of protection:
- **Role-Based Access Control (RBAC):** 5 roles (admin, writer, reader, agent, hook) restrict tool visibility and execution; a `hook` token reaches only the `/hooks` endpoints, cannot open a web session and cannot be used for OAuth.
- **Token Security:** API tokens are SHA-256 hashed. Plaintext tokens are shown only once and never stored.
- **SQL Integrity:** The server reaches the database through jOOQ and passes the values of a request as bound parameters.
- **File Access:** No MCP tool reads or writes a path on the server that the caller names.
- **Traceability:** Cells and facts carry the name of the token that wrote them, revisions keep the earlier version, and most writes are recorded in `ops_log`. There is no audit log of reads, tool calls or logins.
- **Approval:** New entries of an `agent` token wait for an admin, but the role can also change existing entries without approval; see [SAFE.md](SAFE.md#2-visible-planning).
- **Rate Limiting:** Five failed attempts from one address block it for 15 minutes, for bearer tokens and for the login form.
