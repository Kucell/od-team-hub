# od-team-hub

[![CI](https://github.com/Kucell/od-team-hub/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Kucell/od-team-hub/actions/workflows/ci.yml)

English | [简体中文](README.zh-CN.md)

Team collaboration console for [OpenDesign](https://github.com). od-team-hub adds members, roles, project permissions, device keys, a web design workspace, page history, component-level collaboration, review workflows, and a bridge that lets the browser drive a member's local CLI tools through MCP or SSH.

## Features

- **Large HTML pages** — HTML and HTM pages support up to 8 MiB of UTF-8 content, including edits, history and standalone reviews. Read `maxPageBytes` from `list_design_catalog` before uploading. Older servers without this field use 512 KiB. Other text writes remain limited to 512 KiB. Web and MCP page requests allow 48 MiB plus 64 KiB, which covers the worst-case JSON escaping of an accepted page. The upstream file service must accept the encoded request, and an MCP client must raise its stdio read buffer above the SDK default of 10 MiB. Use interactive bundles for external dependencies.

- **Accounts and teams** — invite-based registration with viewer, designer, and admin roles, plus separate team and project permissions.
- **Projects** — shared or restricted projects with per-member access control.
- **Team design workspace** — open an HTML bundle from a project, switch pages, preview pages, edit components, lock components, and save.
- **Version history** — inspect who changed what, compare snapshots, restore a page or a single component.
- **Component collaboration** — split a page into named `data-od-component` sections and merge edits from different members server-side.
- **Review workflow** — submit pages for review, record decisions, and keep a review history per design catalog entry.
- **File management** — browse and search files, manage directories, upload controlled assets, soft-delete to trash (30 days), and audit every write.
- **Interactive preview** — publish a versioned HTML bundle and serve it in a sandboxed frame to authorized members.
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
TEAM_DATA=./state node src/server.mjs init
TEAM_DATA=./state node src/server.mjs bootstrap admin@example.com
```

`bootstrap` prints a one-time invite URL for the first admin account. Start the service:

```bash
TEAM_DATA=./state TEAM_HOST=127.0.0.1 TEAM_PORT=7457 TEAM_SSH_PORT=7458 node src/server.mjs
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

## Architecture

od-team-hub is a single Node.js 24 process with a browser UI and no build step.

| Module | Responsibility |
| --- | --- |
| `src/server.mjs` | HTTPS server, static assets, process setup, background cleanup. |
| `src/api.mjs` | Request routing, authentication, sessions, rate limits, audit. |
| `src/store.mjs` | SQLite schema, helpers (`check`, `hash`, `secret`), password hashing. |
| `src/gateway.mjs` / `src/design-client.mjs` | SSH server, MCP tool surface, local CLI bridge. |
| `src/projects.mjs` / `src/file-ops.mjs` | Project tree, files, uploads, trash, directory binding. |
| `src/workspaces.mjs` / `src/provisioning.mjs` | Team spaces, project permissions, account provisioning. |
| `src/revisions.mjs` / `src/components.mjs` | Page snapshots, component regions and locks. |
| `src/design-pages.mjs` / `src/design-reviews.mjs` | Design catalog binding, review proposals and decisions. |
| `src/preview.mjs` / `src/preview-store.mjs` / `src/preview-shell.mjs` | Interactive preview publish, launch tickets, sandboxed serving. |
| `src/context-assembly.mjs` / `src/product-taxonomy.mjs` | Bounded project context for model prompts, untrusted-data wrapping. |
| `src/studio.mjs` / `web/studio-bridge.js` | Embedded OpenDesign Studio view. |
| `web/team.js` / `web/app.js` / `web/history.js` / `web/style.css` | Browser console UI (Simplified Chinese copy). |
| `web/guide/` / `web/guide.js` / `docs/LLM.md` | Member onboarding guide and agent template. |

## Security model

- Passwords are stored as salted scrypt hashes; login tokens, invitations, and verification challenges are stored as digests.
- Device keys are verified with a one-time command, approved by a second administrator, and can be revoked.
- The platform never receives a member's private key or local login files. The browser only handles the key path; the connector runs on the member's own machine.
- Disabling an account removes team membership, clears project permissions, revokes device keys, and closes web sessions.
- Every write is checked server-side for role, version, and lock conflicts. Interactive previews run in a sandboxed frame with a restrictive Content-Security-Policy.
- The personal model proxy rejects non-HTTPS, loopback, private and link-local targets and never echoes upstream bodies or keys.

See [SECURITY.md](SECURITY.md) for the vulnerability reporting process and hardening notes.

## Development

```bash
npm ci --ignore-scripts --omit=optional
npm test
npm run check:public
```

- `npm test` runs the policy and backend suites with `node --test` (91 tests; one optional fixture test is skipped unless `OD_PREVIEW_R1` points at a preview release directory).
- `npm run check:public` scans tracked files for secrets, private keys, private IP literals and local state files. Set `PUBLIC_TREE_DENYLIST` to a comma-separated list of extra regexes for a local denylist check.

### For contributors and AI agents

- [AGENTS.md](AGENTS.md) — project rules for AI coding agents: open-source constraints, module map, security invariants, definition of done.
- [CONTRIBUTING.md](CONTRIBUTING.md) — development setup, Conventional Commits, DCO sign-off and commit hygiene.
- `.agents/skills/development/SKILL.md` — implementation guide and module map.
- `.agents/skills/code-review/SKILL.md` — security and compatibility review checklist.
- `.agents/skills/release/SKILL.md` — release steps and public-tree guard.
- `.agents/workflows/develop.md`, `review.md`, `release.md` — step-by-step workflows for continuous development and release.
- `.github/workflows/ci.yml` — runs tests and the public-tree check on every push and pull request.
- `.github/workflows/release.yml` — runs tests and creates a GitHub Release when a `v*` tag is pushed.

## Testing

```bash
npm test
```

Tests cover policy rules and the backend: identity, authorization, path validation, version history, preview handling, provisioning, and MCP client configuration.

## Documentation

- [docs/LLM.md](docs/LLM.md) — onboarding guide template used by the console for new members and AI agents.
- [CHANGELOG.md](CHANGELOG.md) — release history.
- [SECURITY.md](SECURITY.md) — security policy.
- [CONTRIBUTING.md](CONTRIBUTING.md) — contribution rules.
- [AGENTS.md](AGENTS.md) — agent rules and project map.
- [README.zh-CN.md](README.zh-CN.md) — 简体中文 README.

## License

This project is licensed under the [MIT License](LICENSE).
