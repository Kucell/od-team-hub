# Security Policy

## Reporting a vulnerability

Report security issues privately through the repository's **Security** tab using GitHub Security Advisories ("Report a vulnerability"). Do not open a public issue for an unfixed vulnerability.

Please include the affected version or commit, reproduction steps, impact, and any proposed mitigation. We aim to acknowledge reports within a few days and will coordinate disclosure after a fix is available.

## Supported versions

Only the latest release on the `main` branch receives security fixes.

## Scope and threat model

od-team-hub is a self-hosted console that serves a team over HTTPS and exposes an SSH/MCP gateway. Security-relevant areas include:

- authentication, sessions, invitations, password hashing, and account disable;
- team, project and file permissions enforced server-side;
- path validation for project files, uploads, previews and trash;
- version checks and component locks on writes;
- the sandboxed interactive preview (CSP / sandbox headers);
- the personal model proxy (blocks non-HTTPS, loopback, private and link-local targets);
- the device bridge (public-key-only upload, second-admin approval, no private keys or CLI credentials on the server).

Keep deployment data (`TEAM_DATA`, keys, TLS material, SQLite database) private on the host and never commit it.

## Hardening notes

- Change the bootstrap admin password and remove unused admin accounts.
- Restrict network access to the console and SSH ports to trusted networks.
- Keep TLS certificates and host keys rotated according to your organization's policy.
