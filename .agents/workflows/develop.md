# Workflow: develop

Use for any feature, bug fix, refactor or docs change.

1. **Orient** — read `AGENTS.md`, `CONTRIBUTING.md`, the relevant skill in `.agents/skills/`, and the modules touched by the change. Check `git status -sb` and never overwrite uncommitted work.
2. **Baseline** — `npm ci --ignore-scripts --omit=optional` if needed, then `npm test`. Record the baseline result.
3. **Branch** — create a short-lived branch from `main`: `feat/<slug>`, `fix/<slug>`, `docs/<slug>`, `refactor/<slug>` or `chore/<slug>`. Do not commit directly to `main` except release commits.
4. **Implement** — smallest complete change. Preserve the security invariants in `AGENTS.md`. Reuse existing helpers and schemas.
5. **Test** — add or update tests under the matching `tests/unit/<domain>/` directory (policy rules live in `tests/unit/policy/`). Run one design unit with `npm test -- tests/unit/<domain>`. Cover failure paths. Tests must not use the external network.
6. **Docs** — update `README.md`, `CHANGELOG.md` (Unreleased section) or docs when user-visible behavior changes.
7. **Verify** — `npm test && npm run check:public`. Fix failures before proceeding.
8. **Commit** — English Conventional Commit with DCO sign-off: `git commit -s -m "fix(scope): subject"`. One coherent change per commit; split unrelated work.
9. **Pull request** — push the branch and open a PR describing problem, change and verification. Link the public issue (`Closes #N`).
