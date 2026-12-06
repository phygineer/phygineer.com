# Security Policy

## Reporting a vulnerability

Please do not open a public issue for security problems.

Report them privately through GitHub's **Report a vulnerability** button on the
[Security tab](https://github.com/phygineer/phygineer.com/security), or email
support@phygineer.com. Include the affected URL or file, steps to reproduce, and
what an attacker could do.

You can expect a reply within a few days. Fixes go to `main`, which is what
phygineer.com runs.

## Scope

In scope: this repository's code: the Express server, the `/rest` API, admin
authentication, the `/mcp` endpoint, and how uploaded simulations are sandboxed.

Out of scope: PocketBase itself, Hostinger infrastructure, and findings that
need an admin's own credentials or `MCP_API_KEY`.
