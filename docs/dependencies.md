# Dependencies

Every package declared in a `package.json` of this repository has a row here that says where it is used and
why it is needed (`docs/plan/04-security-privacy.md` §2, supply chain). `npm run check:deps` compares the
manifests with this table and fails when either side has an entry the other lacks.

Adding a dependency means adding its row in the same change. Removing the last use removes the row.

## Declared

| Package                 | Used by                | Why                                                                                                                                                                           |
| ----------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `astro`                 | `apps/web`, `apps/app` | The framework both services are written in.                                                                                                                                   |
| `@astrojs/node`         | `apps/web`, `apps/app` | The Node adapter: each service is built into a standalone HTTP server.                                                                                                        |
| `zod`                   | `apps/worker`          | Validation at input boundaries (`docs/plan/02-architecture.md` §2). First use: the worker's settings.                                                                         |
| `vite`                  | `apps/worker`          | Bundles the worker and the workspace packages it imports into one file for its image. Astro and Vitest already bring it; the worker declares it because it calls it directly. |
| `@playwright/test`      | `tests/e2e`            | The browser test runner: WebKit on the development machine, WebKit and Chromium in CI.                                                                                        |
| `@axe-core/playwright`  | `tests/e2e`            | Accessibility checks against WCAG 2.2 AA inside browser tests.                                                                                                                |
| `typescript`            | root                   | TypeScript 6. typescript-eslint and Astro's checker load the compiler's JavaScript API under this name and accept no newer major (P-17).                                      |
| `typescript-7`          | root                   | An alias of `typescript@7`, the compiler that type-checks every project (P-17).                                                                                               |
| `@astrojs/check`        | root                   | `astro check`: type-checks `.astro` files, which `tsc` does not read.                                                                                                         |
| `@types/node`           | root                   | Type declarations for Node 26.                                                                                                                                                |
| `eslint`                | root                   | The linter.                                                                                                                                                                   |
| `@eslint/js`            | root                   | ESLint's recommended rule set.                                                                                                                                                |
| `typescript-eslint`     | root                   | Parser and type-aware lint rules for TypeScript.                                                                                                                              |
| `eslint-plugin-astro`   | root                   | Parser and lint rules for `.astro` files, including the rule that rejects `set:html`.                                                                                         |
| `globals`               | root                   | Lists of global variables for ESLint's Node and browser environments.                                                                                                         |
| `prettier`              | root                   | The formatter.                                                                                                                                                                |
| `prettier-plugin-astro` | root                   | Formats `.astro` files.                                                                                                                                                       |
| `vitest`                | root                   | The unit-test runner.                                                                                                                                                         |

## Considered and left out

- Accessibility lint for `.astro` templates. On 2026-11-25 the only plugin that accepts ESLint 10
  (eslint-plugin-jsx-a11y-x 0.2.0) required a minimatch range inside advisory GHSA-g3hv-75wg-m249, with no
  patched release in that range. The accessibility gate is the axe run on rendered pages. To revisit when a
  release of the plugin moves to minimatch 11.0.1 or later.
