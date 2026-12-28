# AGENTS.md

Guidance for AI coding agents working in `od-team-hub`. Read this file, `CONTRIBUTING.md`, and `README.md` before changing code.

## Project

od-team-hub is a self-hosted team collaboration console for OpenDesign. It is a Node.js 24 ESM service with:

- an HTTPS controller and static console (`src/server.mjs`, `src/api.mjs`, `web/team.js`, `web/app.js`, `web/style.css`),
- a built-in SQLite store using `node:sqlite` (`src/store.mjs`),
- an SSH/MCP gateway for member devices and local CLI tools (`src/gateway.mjs`, `src/design-client.mjs`),
- project, file, version, component, design-page and review services (`src/projects.mjs`, `src/file-ops.mjs`, `src/revisions.mjs`, `src/components.mjs`, `src/design-pages.mjs`, `src/design-reviews.mjs`),
- interactive preview publishing and sandboxed serving (`src/preview.mjs`, `src/preview-store.mjs`, `src/preview-shell.mjs`, `src/preview-upload.mjs`),
- account provisioning and workspace permissions (`src/provisioning.mjs`, `src/workspaces.mjs`).

## Repository layout

- `src/` — server modules (`.mjs`) and the browser-facing connector `src/design-client.mjs`.
- `web/` — static console assets, browser scripts and the onboarding `web/guide/` bundle.
- `scripts/` — operator scripts such as `scripts/import-team.mjs`.
- `tests/unit/<domain>/` — unit tests grouped by design unit (`accounts`, `components`, `deploy`, `design`, `gateway`, `history`, `model`, `policy`, `preview`, `projects`, `studio`, `ui`, `workspaces`).
- `tests/fixtures/` — shared test fixtures.
- `docs/` — additional documentation such as `docs/LLM.md`.
- `.agents/` — project skills and workflows; `.github/` — CI and release workflows.

## Open-source rules

- Work in public: commit messages, code comments, docs, tests and fixtures must not contain internal hostnames, private IP addresses, internal URLs, company or team names, account identifiers, or internal tracker IDs.
- Never commit secrets, private keys, TLS material, local state, SQLite files, logs or generated evidence. `.gitignore` already excludes them; keep it that way.
- Follow `CONTRIBUTING.md`: English Conventional Commits, DCO sign-off (`git commit -s`), no AI attribution trailers, one coherent change per commit.
- Public APIs, payload shapes and error codes are compatibility surfaces. Change them only with a documented reason and a `BREAKING CHANGE` footer.
- Do not vendor or copy code with an incompatible license. Keep new dependencies to Node built-ins or small, well-maintained packages, and update `package-lock.json` through npm.

## Development loop

1. Check the working tree and current branch (`git status -sb`). Never discard existing local work.
2. Use `npm ci --ignore-scripts --omit=optional` when `node_modules` is missing, then run `npm test` to confirm a clean baseline.
3. Make the smallest change that satisfies the request. Reuse existing helpers (`check()`, `hash()`, `secret()`, `safePath()`, `filePath()`, `regions()`) instead of adding parallel utilities.
4. Add or update tests under the matching `tests/unit/<domain>/` directory for behavior changes and regressions. Tests use `node:test`, `node:assert/strict` and temporary directories under `.test-tmp/` (already ignored).
5. Run `npm test` and `npm run check:public`. Both must pass before a commit. To iterate on one design unit, run `npm test -- tests/unit/<domain>`.
6. Commit with a Conventional Commit message and sign-off, then open a pull request that describes motivation, behavior, and verification.

## Code conventions

- ESM only (`.mjs` for server modules, `.js` for browser modules). Node 24 features such as `node:sqlite` and `node:test` are allowed.
- Validate every external input with the existing `zod` schemas or explicit checks; fail with the project's HTTP status semantics (`400`, `401`, `403`, `404`, `409`, `423`, `429`, `500`).
- Keep SQL parameterized. Never build queries from request strings.
- UI copy is currently Simplified Chinese. Keep new user-facing strings consistent with surrounding copy unless the task is localization. Docs and commit messages are English.
- Prefer the compact existing style (no semicolon-heavy formatting churn). Do not reformat files you are not changing.

## Security invariants

Every change must preserve these properties:

- **Server-side authorization**: derive the actor from the session or device key on the server; never trust a client-supplied user id, role, or project permission.
- **Path safety**: all project and preview paths go through `filePath` / `safePath`; reject traversal, reserved names, case conflicts and oversized payloads.
- **Write concurrency**: page writes carry a version; component writes carry a component version or lock lease; conflicts return `409` or `423`.
- **Sandboxed previews**: preview responses keep the restrictive Content-Security-Policy and sandbox; never serve the management origin's cookies or scripts inside preview frames.
- **Model proxy**: the personal model proxy rejects `http:`, loopback, private and link-local endpoints, and never echoes upstream responses or keys.
- **Device bridge**: only public keys are uploaded; a second administrator approves device keys; the server never receives private keys or local CLI credentials.
- **Account disable**: disabling an account revokes membership, project permissions, device keys and web sessions.

## Skills and workflows

Project skills live in `.agents/skills/` and are discoverable by Agent Skills-compatible hosts:

- `.agents/skills/development/SKILL.md` — module map and implementation guide.
- `.agents/skills/code-review/SKILL.md` — review checklist for security and compatibility.
- `.agents/skills/release/SKILL.md` — release steps and public-tree guard.

Workflows live in `.agents/workflows/`:

- `.agents/workflows/develop.md` — feature and bug-fix loop.
- `.agents/workflows/review.md` — pull request review.
- `.agents/workflows/release.md` — version, changelog, tag and GitHub Release.

## Definition of done

- `npm test` passes (91+ tests, 0 failures; the skipped `OD_PREVIEW_R1` fixture is optional).
- `npm run check:public` passes.
- Behavior changes have tests; security invariants above still hold.
- README / CHANGELOG / docs are updated when user-visible behavior changes.
- Commit follows `CONTRIBUTING.md`.
