---
name: code-review
description: Use when reviewing a pull request or self-reviewing a change in od-team-hub. Provides the security, compatibility, and test checklist.
---

# od-team-hub code review

Review the diff against `AGENTS.md` and this checklist. Report findings with file and line references, most severe first.

## Security

- [ ] Actor identity comes from the server session or device key, never from the request body.
- [ ] Project and team permission checks are enforced on the server for every new endpoint or MCP tool.
- [ ] File paths pass through `safePath` / `filePath`; traversal, reserved names, case conflicts and size limits are handled.
- [ ] Writes keep version checks (`expected`), component locks (`423`) and conflict responses (`409`).
- [ ] Preview and guide responses keep the sandbox / CSP headers and never expose server files or cookies.
- [ ] The model proxy keeps blocking non-HTTPS, loopback, private and link-local targets and never echoes upstream bodies or keys.
- [ ] No secret, key, token, internal hostname, private IP, company or team name, or ticket ID is added.
- [ ] SQL stays parameterized; no request data is interpolated into SQL, shell commands or file paths.

## Compatibility and behavior

- [ ] Existing payload shapes and status codes are preserved unless the change declares `BREAKING CHANGE`.
- [ ] Schema changes are reflected in the SQLite migration / initialization path and work on an existing database.
- [ ] Error paths return the documented status codes and do not leak internals.
- [ ] UI strings follow the surrounding language and existing DOM structure.
- [ ] New dependencies are justified and `package-lock.json` is updated.

## Tests

- [ ] A regression test fails before the fix and passes after it.
- [ ] Tests cover the failure path, not only the happy path.
- [ ] `npm test` and `npm run check:public` pass.
- [ ] No test depends on the external network or writes outside `.test-tmp/`.

## Commit hygiene

- [ ] Conventional Commit subject in English, imperative, <= 72 characters.
- [ ] DCO `Signed-off-by` present, no AI attribution trailers.
- [ ] One coherent change per commit; docs / changelog updated when behavior is user-visible.
