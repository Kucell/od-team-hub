# od-team-hub

Team collaboration console for OpenDesign. It adds members, roles, project permissions, device keys, a web design workspace, page history, component-level collaboration, review workflows, and a bridge that lets the browser drive a member's local CLI tools through MCP or SSH.

## Features

- **Accounts and teams** — invite-based registration with viewer, designer, and admin roles, plus separate team and project permissions.
- **Projects** — shared or restricted projects with per-member access control.
- **Team design workspace** — open an HTML bundle from a project, switch pages, preview pages, edit components, lock components, and save.
- **Version history** — inspect who changed what, compare snapshots, restore a page or a single component.
- **Component collaboration** — split a page into named `data-od-component` sections and merge edits from different members server-side.
- **Review workflow** — submit pages for review, record decisions, and keep a review history per design catalog entry.
- **File management** — browse and search files, manage directories, upload controlled assets, soft-delete to trash (30 days), and audit every write.
- **Local tool bridge** — connect a member's machine with an Ed25519 SSH key and call Codex, Claude Code, or other MCP clients from the web console, with per-device approval and session limits.
- **Personal model settings** — connect the browser to an OpenAI-compatible provider with your own key, or test a provider connection before use.

## Requirements

- Node.js 24 or newer (uses `node:sqlite`).
- Dependencies are installed from `package-lock.json`.
- Optional: an upstream OpenDesign web build for the embedded Studio view (set `OD_PROJECTS` / `OD_API_TOKEN`), and OpenSSH on member machines for the local tool bridge.

## Quick start

```bash
npm ci --ignore-scripts --omit=optional
npm test
```

Prepare the data directory and initial administrator:

```bash
TEAM_DATA=./state node server.mjs init
TEAM_DATA=./state node server.mjs bootstrap admin@example.com
```

`bootstrap` prints a one-time invite URL for the first admin account. Start the service:

```bash
TEAM_DATA=./state TEAM_HOST=127.0.0.1 TEAM_PORT=7457 TEAM_SSH_PORT=7458 node server.mjs
```

The console is served over HTTPS at `https://<TEAM_HOST>:<TEAM_PORT>/`. The data directory must contain `host` (SSH host key) and `tls.crt` / `tls.key` (TLS certificate and key); keep it private (`0700`).

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `TEAM_DATA` | `state` | Private data directory for the SQLite database and keys. |
| `TEAM_HOST` | `127.0.0.1` | Listen host and origin host. |
| `TEAM_PORT` | `7457` | HTTPS console port. |
| `TEAM_SSH_PORT` | `7458` | SSH protocol port for the MCP / CLI gateway. |
| `OD_PROJECTS` | — | Path to the upstream OpenDesign projects directory. |
| `OD_API_TOKEN` | — | Token for the upstream OpenDesign service. |

## Security model

- Passwords are stored as salted scrypt hashes; login tokens, invitations, and verification challenges are stored as digests.
- Device keys are verified with a one-time command, approved by a second administrator, and can be revoked.
- The platform never receives a member's private key or local login files. The browser only handles the key path; the connector runs on the member's own machine.
- Disabling an account removes team membership, clears project permissions, revokes device keys, and closes web sessions.
- Every write is checked server-side for role, version, and lock conflicts. Interactive previews run in a sandboxed frame with a restrictive Content-Security-Policy.

## Testing

```bash
npm test
```

Tests cover policy rules and the backend: identity, authorization, path validation, version history, preview handling, provisioning, and MCP client configuration.

## Documentation

- [LLM.md](LLM.md) — onboarding guide template used by the console for new members and AI agents.

## License

License is not finalized yet. A `LICENSE` file will be added together with the first tagged release.
