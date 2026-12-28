# Contributing

Thanks for your interest in od-team-hub.

## Development

```bash
npm ci --ignore-scripts --omit=optional
npm test
```

Node.js 24 or newer is required.

## Commit messages

Commits in this repository follow [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/) and are written in English.

```
<type>(<scope>): <subject>

[body]

[footer]
```

- `type`: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, or `revert`.
- `scope`: optional stable module or domain name, for example `gateway` or `preview`. Do not use ticket, proposal, milestone, or batch identifiers as the scope.
- `subject`: imperative, concise, no trailing period, at most 72 characters.
- `body`: explain motivation, behavior, and tradeoffs. Wrap lines at 100 characters.
- `footer`: reference public issues (`Closes #12`) or breaking changes (`BREAKING CHANGE: ...`).

Keep each commit focused on one coherent change, and keep tests green.

## Commit hygiene

- Do not put internal hostnames, private IP addresses, internal URLs, company or team names, account identifiers, or internal tracker IDs in commit messages or code comments.
- Do not add AI attribution or co-author trailers. Commits represent the contributor's own work.
- Sign off your commits to certify the Developer Certificate of Origin: `git commit -s` adds `Signed-off-by: Your Name <you@example.com>`.
- Do not commit secrets, private keys, local state, database files, or generated evidence.

## Pull requests

Describe the problem, the change, and how it was verified. Link related public issues.
