# Security Policy

## Supported versions

This project is an early-stage reference implementation. Only the latest version on the <code>main</code> branch is actively maintained.

## Reporting a vulnerability

Please do not open a public GitHub issue for a security vulnerability.

Use GitHub's private vulnerability reporting or Security Advisories for this repository when available. If that option is unavailable, contact [@mangeshraut712](https://github.com/mangeshraut712) privately through GitHub.

Include enough information to reproduce the issue, including:

- A description of the impact
- The affected component or endpoint
- Reproduction steps or a proof of concept
- Any suggested mitigation

Please allow reasonable time for investigation and remediation before making the issue public.

## Dependency updates

Dependabot version updates and Dependabot security updates are disabled for this repository. Automated updater jobs were failing (for example when a security fix required a major bump that could not be applied automatically). Dependency changes are reviewed and applied manually, using the same install, audit, and CI checks as other code changes.

## Local development safety

- Never commit <code>.env</code> files or credentials.
- Use development-only API keys locally.
- Use a strong, separate <code>AUTH_SECRET</code> and <code>API_KEY_HASH_PEPPER</code> in production.
- Do not use development login settings in production.

## Security review guidelines

- Redact authorization headers and private request bodies in examples and logs.
- Check that changes preserve access controls and keep each user's data isolated. For permission changes, look for tests covering both allowed and denied requests.
- Check how new inputs reach file operations, queries, rendered output, and external services. Use the project's validation and safe handling patterns.
- Keep credentials and personal data out of logs, examples, fixtures, and build artifacts. Review changes to dependencies and CI permissions for unnecessary access.
- Use synthetic data for verification. If a finding involves sensitive information, describe the impact privately through the project's reporting process and omit confidential details from public comments.
