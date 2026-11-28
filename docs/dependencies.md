# Dependencies

Every package declared in a `package.json` of this repository has a row here that says where it is used and
why it is needed (`docs/plan/04-security-privacy.md` §2, supply chain). `npm run check:deps` compares the
manifests with this table and fails when either side has an entry the other lacks.

Adding a dependency means adding its row in the same change. Removing the last use removes the row.

## Declared

| Package                 | Used by                                                          | Why                                                                                                                                                                                                                                                                          |
| ----------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `astro`                 | `apps/web`, `apps/app`                                           | The framework both services are written in.                                                                                                                                                                                                                                  |
| `@astrojs/node`         | `apps/web`, `apps/app`                                           | The Node adapter: each service is built into a standalone HTTP server.                                                                                                                                                                                                       |
| `zod`                   | `packages/core`, `apps/web`, `apps/worker`, `apps/idp-provision` | Validation at input boundaries (`docs/plan/02-architecture.md` §2): the settings each process reads from its environment, and the answers the provisioning script gets from the identity provider.                                                                           |
| `vite`                  | `apps/worker`, `apps/idp-provision`, `packages/ui`               | Bundles a process and the packages it imports into one file. Astro and Vitest already bring it; these workspaces declare it because they call it directly. In `packages/ui` a test builds the theme with it.                                                                 |
| `@playwright/test`      | `tests/e2e`                                                      | The browser test runner: WebKit on the development machine, WebKit and Chromium in CI.                                                                                                                                                                                       |
| `@robyrew/astro-logto`  | `tests/e2e`                                                      | The session helper, pinned by git tag. Its testing module is the stand-in identity provider the browser tests start. The services will use the same package for their sessions.                                                                                              |
| `@axe-core/playwright`  | `tests/e2e`                                                      | Accessibility checks against WCAG 2.2 AA inside browser tests.                                                                                                                                                                                                               |
| `@robyrew/web-config`   | `packages/ui`                                                    | The owner's design system as a Tailwind theme, pinned by git tag (P-25). It brings `@robyrew/ui`: the tokens, the controls and the glass material the instance theme sets its values over.                                                                                   |
| `tailwindcss`           | root, `packages/ui`, `apps/web`                                  | Compiles the theme and the style sheet of the public site. `packages/ui` declares it for the test that builds the theme as an application does. At the root the theme rule reads the names of its colour palette from it.                                                    |
| `@tailwindcss/vite`     | `packages/ui`, `apps/web`                                        | Tailwind's Vite plugin: the public site builds its styles with it, and the theme's test builds with the same plugin.                                                                                                                                                         |
| `inter-ui`              | `packages/ui`                                                    | The Inter typeface as its authors publish it, whole (SIL Open Font License 1.1). The script that cuts the served font reads it; nothing imports it at run time (P-33).                                                                                                       |
| `subset-font`           | `packages/ui`                                                    | Cuts a font to a list of characters and layout features. Used by the same script and by the test that repeats the cut.                                                                                                                                                       |
| `postcss`               | root, `packages/ui`                                              | A CSS parser. The theme rule reads style sheets with it, and the contrast check reads the tokens of the design system and of the theme with it. Vite and Tailwind already bring it; it is declared because both tools call it directly.                                      |
| `typescript`            | root                                                             | TypeScript 6. typescript-eslint and Astro's checker load the compiler's JavaScript API under this name and accept no newer major (P-17).                                                                                                                                     |
| `typescript-7`          | root                                                             | An alias of `typescript@7`, the compiler that type-checks every project (P-17).                                                                                                                                                                                              |
| `@astrojs/check`        | root                                                             | `astro check`: type-checks `.astro` files, which `tsc` does not read.                                                                                                                                                                                                        |
| `@types/node`           | root                                                             | Type declarations for Node 26.                                                                                                                                                                                                                                               |
| `eslint`                | root                                                             | The linter.                                                                                                                                                                                                                                                                  |
| `@eslint/js`            | root                                                             | ESLint's recommended rule set.                                                                                                                                                                                                                                               |
| `typescript-eslint`     | root                                                             | Parser and type-aware lint rules for TypeScript.                                                                                                                                                                                                                             |
| `eslint-plugin-astro`   | root                                                             | Parser and lint rules for `.astro` files, including the rule that rejects `set:html`.                                                                                                                                                                                        |
| `globals`               | root                                                             | Lists of global variables for ESLint's Node and browser environments.                                                                                                                                                                                                        |
| `prettier`              | root                                                             | The formatter.                                                                                                                                                                                                                                                               |
| `prettier-plugin-astro` | root                                                             | Formats `.astro` files.                                                                                                                                                                                                                                                      |
| `vitest`                | root                                                             | The unit-test runner.                                                                                                                                                                                                                                                        |
| `pg`                    | `packages/db`                                                    | The PostgreSQL driver: the migration runner, the tools of the local database and the integration tests connect through it (P-46).                                                                                                                                            |
| `@types/pg`             | `packages/db`                                                    | The types of `pg`, which ships none.                                                                                                                                                                                                                                         |
| `pg-connection-string`  | `packages/db`                                                    | The reader of addresses `pg` connects with. The tools ask it where an address leads before they act as a superuser, so that the check and the connection read the address the same way (P-67). Declared in the range `pg` asks for; a test holds that one copy is installed. |
| `drizzle-orm`           | `packages/db`                                                    | Describes the tables for queries (`docs/plan/02-architecture.md` §2). The migrations are SQL written by hand (P-45); a test compares the two.                                                                                                                                |

## Data files

- `apps/idp-provision/src/blocked-email-domains.json` — the list of disposable email domains the
  provisioning script uploads to the identity provider. A snapshot of
  `disposable_email_blocklist.conf` from the `disposable-email-domains` project (CC0 1.0), taken on
  2026-11-25 at its commit `9cf2bee3`: 10,455 domains, lower-cased, sorted, each checked to be a domain
  name. To refresh it, take the file again from that project, apply the same checks, and run the
  provisioning script.

- `packages/ui/src/fonts/inter-en-ro-es.woff2` — the font served to devices without the system font: Inter
  4.1 cut to 232 characters (English, Romanian, Spanish) with its weight and optical-size axes, by
  `npm run cut:font -w @platform/ui` from the `inter-ui` package. Copyright the Inter Project Authors, SIL
  Open Font License 1.1; the licence is `inter-LICENSE.txt` beside the file, and the file's own records name
  it. A test cuts the font again and compares the bytes, so the file changes only together with the script
  or the two packages.

## Considered and left out

- Inter split by script into separate files (`@fontsource-variable/inter`). A Romanian page fetches two of
  them, 206 KB with the optical sizes, against 58 KB for the one file cut here (measured 2026-11-25).
- A CSS linter for the token rule. It reads style sheets only; the rule parses those itself and reads
  class names, attributes and scripts as well (P-34).

- Accessibility lint for `.astro` templates. On 2026-11-25 the only plugin that accepts ESLint 10
  (eslint-plugin-jsx-a11y-x 0.2.0) required a minimatch range inside advisory GHSA-g3hv-75wg-m249, with no
  patched release in that range. The accessibility gate is the axe run on rendered pages. To revisit when a
  release of the plugin moves to minimatch 11.0.1 or later.
