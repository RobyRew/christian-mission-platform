# Development

How this repository is set up and how its checks are run. The reasons behind the choices are recorded as
`P-nn` rows in [plan/09-decisions.md](plan/09-decisions.md).

## Requirements

- Node 26, the version in `.nvmrc`. `engine-strict` is set, so an older Node stops `npm ci`.
- npm, as shipped with Node.
- For the browser tests, WebKit as Playwright packages it: `npx playwright install webkit`, run once from
  `tests/e2e`.

## Workspaces

npm workspaces: `apps/*`, `packages/*` and `tests/e2e`. A workspace is created by the slice that first gives
it content, so the list grows with the build _(P-20)_.

Internal packages are named `@platform/<name>`, are private, and export TypeScript source through the
`exports` field of their `package.json`. Nothing is compiled before it is imported: Vite compiles the source
when it builds a service, and Node strips the types when it runs a file directly _(P-19)_. Two rules follow
from that:

- a relative import carries its `.ts` extension (the `no-restricted-imports` rule in `eslint.config.js`);
- only syntax that can be erased is used: no `enum`, no `namespace`, no constructor parameter properties
  (`erasableSyntaxOnly` in every `tsconfig`).

## TypeScript versions

Two compilers are installed _(P-17)_:

| Package        | Version | Used by                                                                                  |
| -------------- | ------- | ---------------------------------------------------------------------------------------- |
| `typescript-7` | 7       | Every type check: `node node_modules/typescript-7/bin/tsc -p <project>`.                 |
| `typescript`   | 6       | typescript-eslint and Astro's checker, which load the compiler's JavaScript API by name. |

To revisit when typescript-eslint and `@astrojs/check` accept TypeScript 7: `typescript` then becomes 7 and the
alias is removed.

## Gates on the development machine

`npm run check` runs the first five in order. Each can be run alone.

| Command                | What it checks                                                                                                                                                                  |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run lint`         | ESLint with type-aware rules, zero warnings allowed.                                                                                                                            |
| `npm run format:check` | Prettier. `npm run format` rewrites. The planning set under `docs/plan` keeps its own layout. `private/` and `gitdir/` are left out of the walk itself, not only of the result. |
| `npm run check:deps`   | Every declared dependency has a row in [dependencies.md](dependencies.md), and every row has a dependency.                                                                      |
| `npm run typecheck`    | Per project: `astro sync`, TypeScript 7's `tsc`, then `astro check` for the Astro services.                                                                                     |
| `npm run test:unit`    | Vitest: every `*.test.ts` under `apps`, `packages` and `tools`.                                                                                                                 |
| `npm run test:e2e`     | Builds the services, starts them, and runs the browser tests in WebKit on a phone viewport.                                                                                     |

A file under `src/pages` of an Astro service is a route, so a service's unit tests live in its `test`
directory.

## Browser tests

`tests/e2e/playwright.config.ts` starts the built `web` and `app` on `127.0.0.1:4401` and `:4402`, the
stand-in identity provider on `:4403`, and runs the specs under `tests/e2e/specs`.

- **External hosts are blocked.** A spec imports `test` and `expect` from `tests/e2e/support/fixtures.ts`,
  never from `@playwright/test`. The fixture aborts every request and closes every WebSocket whose target
  is not one of the local servers, and lists what it stopped in `blockedRequests`. A page that depends
  on another host must therefore behave without it, and a test can assert what it tried to reach.
- **Accessibility.** `a11yViolations(page)` from `tests/e2e/support/a11y.ts` runs axe-core against WCAG 2.2
  AA and returns the violations; a spec expects an empty list.
- **Screenshots for a design review.** `npm run screenshots --workspace @platform/e2e -- --out <directory>
  <address>...` writes the first viewport and the whole page of each address at the six review widths of
  `plan/05-design.md` §10, in WebKit. With `--reduced-motion` the pages are loaded as for a visitor who
  asked the system for less motion. An address must be on this machine, and requests to other hosts are
  aborted as in the tests.
- **Projects.** `webkit-phone` is the gate on the development machine. `chromium-phone` runs in CI only.
- **One worker locally.** On the development machine a WebKit instance needed 15 to 25 seconds for its first
  connection to a local server (measured 2026-11-25), so the configuration uses one worker there and a
  60-second test timeout. CI uses Playwright's default.

## Services and their images

Each service is started with `node .` from its directory: `main` in its `package.json` names the built entry.
Each answers `GET /healthz` once it has an HTTP listener _(P-21)_.

The builds bundle every package they import (`ssr.noExternal` in the Vite settings), so
`infra/docker/service.Dockerfile` copies only a service's `package.json` and `dist` into the image, and the
image has no `node_modules` _(P-23)_. A package that cannot be bundled, such as one with a native binary,
has to be named as external in that service's Vite settings and installed in the image by an added stage.

`web` and `app` use Astro's pass-through image service: they transform no image when they answer a request.
Images are re-encoded by the worker (`plan/02-architecture.md` §5).

## The identity provider

`apps/idp-provision` configures a deployment's identity provider in one run: the email connector and its
templates, the application, the bot check, the sign-in experience and the webhook
(`slices/P0-05.md` lists what it sets and why). It reads what the provider holds, writes only what
differs, and logs one line per resource with the names of the fields that differed and no value.

```sh
npm run build --workspace @platform/idp-provision
node apps/idp-provision --dry-run   # reads and compares, writes nothing
node apps/idp-provision
```

Its settings are in `infra/.env.example`. Exit code 0 means done, 1 that the provider refused or did not
answer, 2 that a setting cannot be used.

The paths the provider and the services must agree on (the sign-in callback, the webhook, the terms and
privacy pages) are in `packages/core/src/identity.ts`. The script registers them from there, and the
services take them from there when they serve them (P0-02c).

Its tests run against `apps/idp-provision/test/fake-management-api.ts`, a stand-in for the provider's
Management API that applies the provider's rules the script depends on.

In the browser tests the provider is the session helper's testing module, started on `127.0.0.1:4403`
with the invented accounts of `tests/e2e/support/servers.ts`.

## Continuous integration

`.github/workflows/ci.yml` runs on every push to `main` and on pull requests:

1. `check` — install from the lockfile, `npm audit` at level high, then the gates above.
2. `browser` — the browser tests in WebKit and Chromium.
3. `images` — for each service: build the image, scan it for vulnerabilities, start it as a deployment
   would (non-root, read-only root file system, an init process) and probe it; on `main`, push it to the
   registry and write its digest to the run summary.

Third-party actions are pinned to a commit, and the base image to a digest.

## Settings

`infra/.env.example` lists the names of the settings the code reads. Values are set in each deployment's
environment and never enter the repository.

## Adding a dependency

Add it to the `package.json` of the workspace that uses it, and add its row to
[dependencies.md](dependencies.md) in the same change, saying where it is used and why it is needed.
