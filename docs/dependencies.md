# Dependencies

Every package declared in a `package.json` of this repository has a row here that says where it is used and
why it is needed (`docs/plan/04-security-privacy.md` §2, supply chain). `npm run check:deps` compares the
manifests with this table and fails when either side has an entry the other lacks.

Adding a dependency means adding its row in the same change. Removing the last use removes the row.

## Declared

| Package                 | Used by                                              | Why                                                                                                                                                                                                 |
| ----------------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `astro`                 | `apps/web`, `apps/app`                               | The framework both services are written in.                                                                                                                                                         |
| `@astrojs/node`         | `apps/web`, `apps/app`                               | The Node adapter: each service is built into a standalone HTTP server.                                                                                                                              |
| `zod`                   | `packages/core`, `apps/worker`, `apps/idp-provision` | Validation at input boundaries (`docs/plan/02-architecture.md` §2): the settings each process reads from its environment, and the answers the provisioning script reads from the identity provider. |
| `vite`                  | `apps/worker`, `apps/idp-provision`                  | Bundles a process and the packages it imports into one file. Astro and Vitest already bring it; these workspaces declare it because they call it directly.                                          |
| `@playwright/test`      | `tests/e2e`                                          | The browser test runner: WebKit on the development machine, WebKit and Chromium in CI.                                                                                                              |
| `@robyrew/astro-logto`  | `tests/e2e`                                          | The session helper, pinned by git tag. Its testing module is the stand-in identity provider the browser tests start. The services will use the same package for their sessions.                     |
| `@axe-core/playwright`  | `tests/e2e`                                          | Accessibility checks against WCAG 2.2 AA inside browser tests.                                                                                                                                      |
| `typescript`            | root                                                 | TypeScript 6. typescript-eslint and Astro's checker load the compiler's JavaScript API under this name and accept no newer major (P-17).                                                            |
| `typescript-7`          | root                                                 | An alias of `typescript@7`, the compiler that type-checks every project (P-17).                                                                                                                     |
| `@astrojs/check`        | root                                                 | `astro check`: type-checks `.astro` files, which `tsc` does not read.                                                                                                                               |
| `@types/node`           | root                                                 | Type declarations for Node 26.                                                                                                                                                                      |
| `eslint`                | root                                                 | The linter.                                                                                                                                                                                         |
| `@eslint/js`            | root                                                 | ESLint's recommended rule set.                                                                                                                                                                      |
| `typescript-eslint`     | root                                                 | Parser and type-aware lint rules for TypeScript.                                                                                                                                                    |
| `eslint-plugin-astro`   | root                                                 | Parser and lint rules for `.astro` files, including the rule that rejects `set:html`.                                                                                                               |
| `globals`               | root                                                 | Lists of global variables for ESLint's Node and browser environments.                                                                                                                               |
| `prettier`              | root                                                 | The formatter.                                                                                                                                                                                      |
| `prettier-plugin-astro` | root                                                 | Formats `.astro` files.                                                                                                                                                                             |
| `vitest`                | root                                                 | The unit-test runner.                                                                                                                                                                               |

## Data files

- `apps/idp-provision/src/blocked-email-domains.json` — the list of disposable email domains the
  provisioning script uploads to the identity provider. A snapshot of
  `disposable_email_blocklist.conf` from the `disposable-email-domains` project (CC0 1.0), taken on
  2026-11-25 at its commit `9cf2bee3`: 10,455 domains, lower-cased, sorted, each checked to be a domain
  name. To refresh it, take the file again from that project, apply the same checks, and run the
  provisioning script.

## Considered and left out

- Accessibility lint for `.astro` templates. On 2026-11-25 the only plugin that accepts ESLint 10
  (eslint-plugin-jsx-a11y-x 0.2.0) required a minimatch range inside advisory GHSA-g3hv-75wg-m249, with no
  patched release in that range. The accessibility gate is the axe run on rendered pages. To revisit when a
  release of the plugin moves to minimatch 11.0.1 or later.
