---
name: development
description: Use when implementing features, fixing bugs, or adding tests in od-team-hub. Covers the module map, local test loop, and where each kind of change belongs.
---

# od-team-hub development

Read `AGENTS.md` first. This skill maps typical requests to the right modules and the verification they need.

## Module map

| Area | Files | Notes |
| --- | --- | --- |
| HTTP controller and auth | `src/server.mjs`, `src/api.mjs`, `src/store.mjs` | Session handling, request routing, rate limits, audit helpers. |
| SSH / MCP gateway | `src/gateway.mjs`, `src/design-client.mjs`, `src/local-design.mjs` | Device keys, MCP tool definitions, local CLI bridge. |
| Projects and files | `src/projects.mjs`, `src/file-ops.mjs`, `src/workspaces.mjs` | Project tree, uploads, trash, directory binding, permissions. |
| Versions and components | `src/revisions.mjs`, `src/components.mjs` | Page snapshots, `data-od-component` regions, locks. |
| Design catalog and reviews | `src/design-pages.mjs`, `src/design-reviews.mjs`, `src/control-catalog.mjs`, `src/control-catalog-data.mjs`, `src/product-taxonomy.mjs` | Catalog binding, review proposals and decisions. |
| Preview | `src/preview.mjs`, `src/preview-store.mjs`, `src/preview-shell.mjs`, `src/preview-upload.mjs` | Publish manifests, ticket launch, sandboxed asset serving. |
| Context assembly | `src/context-assembly.mjs`, `src/product-taxonomy.mjs` | Bounded project context for model prompts; untrusted-data wrapping. |
| Browser UI | `web/index.html`, `web/team.js`, `web/app.js`, `web/history.js`, `web/history.css`, `web/style.css`, `web/guide/`, `web/guide.js` | No build step; served as static assets. |
| Studio bridge | `src/studio.mjs`, `web/studio-bridge.js`, `src/provisioning.mjs` | Embedded OpenDesign Studio and account provisioning. |

## Verify a change

1. Baseline: `npm test` (expect 0 failures; `OD_PREVIEW_R1` fixture test is skipped without the env var).
2. Implement the change with the existing helpers.
3. Add regression tests in the matching `tests/unit/<domain>/` directory. The domains are `accounts`, `components`, `deploy`, `design`, `gateway`, `history`, `model`, `policy`, `preview`, `projects`, `studio`, `ui` and `workspaces`. Use `node:test` + `node:assert/strict`, temp dirs under `.test-tmp/` and loopback servers only. Never depend on external network.
4. Full run: `npm test && npm run check:public`.
5. For UI-only changes, also run the related tests (`preview-ui`, `embed-ui`, `history`, `guide`).

## Common patterns

- Input validation: reuse existing `zod` field schemas exported from the owning module (`componentFields`, `binding`, `reviewFields`, `workspaceSchemas`).
- Errors: `check(condition, status, message)` from `src/store.mjs`; do not throw raw strings.
- SQL: `store.one`, `store.all`, `store.run`, `store.tx` with parameters only.
- Timestamps: accept `now` defaults for testability (see `componentLocks`, `localDesign`).
- Audit: imports and state mutations record through `store.audit` where the surrounding code does.

## Do not

- Do not add build tooling or new frameworks without a strong reason.
- Do not put internal names, hosts or ticket IDs in code, comments or tests.
- Do not commit `state/`, `.test-tmp/`, `node_modules/` or generated artifacts.
