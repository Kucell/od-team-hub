# Workflow: release

Use when publishing a new public version. See also `.agents/skills/release/SKILL.md`.

1. **Preconditions** — `git status` clean, `git pull --ff-only`, `npm test` and `npm run check:public` pass on `main`.
2. **Version** — choose the SemVer bump from commit history; confirm with maintainers for major or 0.x minor bumps.
3. **Changelog** — move the Unreleased entries in `CHANGELOG.md` under `## [X.Y.Z] - YYYY-MM-DD`; update `package.json` version.
4. **Verify** — `npm test && npm run check:public`.
5. **Commit** — `chore(release): vX.Y.Z` with DCO sign-off.
6. **Tag and push** — `git tag -a vX.Y.Z -m "vX.Y.Z"` then `git push origin main vX.Y.Z`.
7. **Publish** — the `Release` GitHub Actions workflow runs tests and creates the GitHub Release with generated notes. Confirm with `gh release view vX.Y.Z`.
8. **Rollback** — if the release is wrong, delete the GitHub Release and tag (`gh release delete vX.Y.Z --yes`, `git push origin :refs/tags/vX.Y.Z`), revert the release commit on `main`, and publish a new patch version.
