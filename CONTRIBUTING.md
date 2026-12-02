# Contributing to Sentinel

Thank you for helping improve Sentinel. It is maintained by Blue Olive LLC and licensed under the [Apache License 2.0](LICENSE). By submitting a contribution you agree that it is licensed under the same terms (Apache-2.0, section 5).

## Ground rules

- **Fictional data only.** Examples, fixtures and tests must use made-up people, businesses, identifiers and ids. Do not commit real names, documents, provider session ids, account ids or captured production payloads. Real provider responses may be used only as a *structure* reference, with every value replaced.
- **No secrets.** Never commit API keys, webhook secrets, passwords or `.env` files. Configuration goes in `.env` (git-ignored); document new variables in `.env.example` with empty values.
- **Stay generic.** The core (`@blueolive/sentinel-core`) must not depend on a particular network, provider, framework or database. Network-specific rules go in a policy profile package (see `@blueolive/sentinel-profile-dbnalliance`); providers and stores go in their own packages.
- **Sentinel reports, the consuming application decides.** Checks return outcomes and findings; they never approve or reject participants.
- **Cite sources for policy rules.** Anything that implements a published policy must name the document, version and section, and must not "fix" the source silently. Flag apparent errors for review instead.

## Development

Requires Node.js 20 or later.

```bash
npm install
npm run typecheck
npm test
npm run build
npm run schemas      # after changing anything in packages/core/src/schemas
```

MySQL store tests run only when a database is configured:

```bash
SENTINEL_TEST_MYSQL_URL=mysql://user:password@127.0.0.1:3306/sentinel_test npm test
```

They use a unique table prefix per run and drop their tables afterwards.

## Pull requests

1. Add or update tests for every behavior change.
2. Keep `npm run typecheck`, `npm test` and `npm run build` passing. CI runs them on Node 20 and 22, with MySQL 8.
3. If you change a model in `packages/core/src/schemas`, run `npm run schemas` and commit the regenerated JSON Schemas (CI fails if they drift).
4. Update the documentation in `docs/` when behavior or public APIs change.
5. Describe what changed and why, and how you tested it.

## Extending Sentinel

| To add | Implement | Where |
|---|---|---|
| An identity (KYC) provider | `IKYC` from `@blueolive/sentinel-core` | New package `sentinel-provider-<name>`, with a simulator for offline tests |
| A storage backend | `IEvidenceStore` and `IVerificationSessionStore` | New package `sentinel-store-<name>`; run the shared contract tests in `packages/core/test/contracts.ts` |
| A generic identifier format | `IdentifierScheme`, registered in an `IdentifierSchemeRegistry` | `packages/core/src/identifiers` |
| A network's identifier rules | `IdentifierPolicyProfile` | New package `sentinel-profile-<network>` |

## Reporting security issues

Do **not** open a public issue, discussion or pull request for a security problem. Report it privately through GitHub's private vulnerability reporting (**Security** tab → **Report a vulnerability**), as described in [SECURITY.md](SECURITY.md).
