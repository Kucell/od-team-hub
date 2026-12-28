---
name: release
description: Use when preparing or publishing an od-team-hub release. Covers versioning, changelog, public-tree checks, tagging, and the GitHub Release workflow.
---

# od-team-hub release

Follow `.agents/workflows/release.md` step by step.

## Preconditions

- Working tree is clean and `main` is up to date with `origin/main`.
- `npm test` passes (0 failures).
- `npm run check:public` passes, including the optional denylist check when `PUBLIC_TREE_DENYLIST` is set.
- No secrets, private keys, internal identifiers or local state are tracked.

## Steps

1. Choose the next SemVer version from the Conventional Commit history (breaking -> major, feat -> minor, fix -> patch; 0.x rules apply before 1.0).
2. Update `package.json` version and add a dated section to `CHANGELOG.md`.
3. Run `npm test && npm run check:public`.
4. Commit `chore(release): vX.Y.Z` with DCO sign-off.
5. Create an annotated tag `vX.Y.Z` and push `main` plus the tag. The `release` GitHub Actions workflow re-runs tests and creates the GitHub Release with generated notes.
6. Verify with `gh release view vX.Y.Z` and confirm the tag, notes and test result.

## Guard script

`.agents/skills/release/scripts/check-public-tree.mjs` (wired as `npm run check:public`) scans tracked files for:

- PEM private key headers and common token formats (`gh*_`, `sk-`);
- private IPv4 literals outside the allowlisted test fixtures;
- tracked state, database, log or environment files.

Set `PUBLIC_TREE_DENYLIST` to a comma-separated list of extra regexes (for example internal team or host names) to extend the check in local or CI runs. Never commit the denylist if its terms are private.
