# Security policy

Sentinel handles identity-verification results, authorization records and webhook signatures, so security reports are taken seriously.

## Reporting a vulnerability

**Please do not report security vulnerabilities in public issues, discussions or pull requests.**

Report them privately with GitHub's private vulnerability reporting:

1. Open the repository's **Security** tab.
2. Choose **Report a vulnerability**.
3. Describe the issue, the affected package and version, and how to reproduce it. A proof of concept with fictional data is welcome; please don't include real personal data, real credentials or real provider session data.

Only the maintainers can see the report. The maintainers will acknowledge it, investigate, and coordinate a fix and disclosure with you.

> **Maintainers:** private vulnerability reporting must be enabled in the repository settings (**Settings → Code security → Private vulnerability reporting**) before this process works. If the project adds another private contact channel, list it here.

## Scope

In scope:
- All packages in this repository.
- The example applications (`examples/`), as far as they demonstrate recommended integration patterns.

Out of scope:
- Vulnerabilities in third-party services (for example identity verification providers), unless Sentinel's integration code makes them exploitable.
- Issues requiring a compromised host or leaked credentials.

## Supported versions

Sentinel is pre-release (`0.x`). Security fixes are made on the latest version only.
