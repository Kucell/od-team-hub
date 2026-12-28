# Changelog

All notable changes to this project are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Simplified Chinese README (`README.zh-CN.md`).
- Guarded working-draft synchronization through the team MCP. A save checks the file version, binding and review state together.

### Changed

- Repository layout reorganized by responsibility: server modules now live in `src/`, browser assets in `web/`, operator scripts in `scripts/`, documentation in `docs/`, and tests in `tests/unit/<domain>/` grouped by design unit with shared fixtures in `tests/fixtures/`.
- CI runs one job per design unit (`accounts`, `components`, `deploy`, `design`, `gateway`, `history`, `model`, `policy`, `preview`, `projects`, `studio`, `ui`, `workspaces`) plus the public-tree check.
- Start the service with `npm start` or `node src/server.mjs`.

## [1.0.0] - 2026-12-28

### Added

- Initial public release of od-team-hub: team accounts and roles, invitation flow, shared/restricted projects with member permissions.
- Team design workspace, page history with restore, component-level collaboration and locks.
- Design catalog binding and review workflow.
- File management with trash, audit trail and controlled asset uploads.
- Interactive preview publishing, sandboxed preview serving and launch tickets.
- SSH/MCP gateway for device keys and local CLI tools, plus provisioned account sync.
- Personal model settings with browser-direct and server-relayed provider access.
- Open-source project governance: README, CONTRIBUTING, AGENTS.md, project skills, workflows, CI, release workflow and public-tree check.
- Released under the MIT License.
