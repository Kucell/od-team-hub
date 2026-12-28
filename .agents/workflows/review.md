# Workflow: review

Use when reviewing a pull request or before merging your own change.

1. **Context** — read the PR description, linked issue and the diff (`git diff main...HEAD`).
2. **Checklist** — apply `.agents/skills/code-review/SKILL.md` item by item: authorization, path safety, write concurrency, preview sandbox, model proxy, secrets / internal identifiers, SQL parameterization.
3. **Compatibility** — confirm payload shapes, status codes and schema migrations remain backward compatible or are declared as breaking.
4. **Tests** — confirm a regression test exists and fails without the fix; confirm `npm test` and `npm run check:public` pass.
5. **Commits** — Conventional Commits in English, DCO sign-off, no AI attribution trailers.
6. **Verdict** — comment with findings ordered by severity and file/line references. Approve only when no blocking finding remains.
