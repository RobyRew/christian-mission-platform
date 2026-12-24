# Christian Mission Platform

A web platform for a missions organisation that runs seasonal mission trips. It has three faces: a public
site, an application process, and a private portal with its administration.

The code is organisation-neutral. Name, logo, colours, texts, photographs, people and domains are instance
configuration or database content, never source code.

To run it, look after it or take it over, start with the [handbook](docs/handbook.md).

## Status

Under construction. The plan the build follows is in [docs/plan](docs/plan/README.md). [PROGRESS.md](PROGRESS.md)
lists every slice of that plan with its state, its commit and the commands run for it.

## Layout

| Path          | Holds                                                                    |
| ------------- | ------------------------------------------------------------------------ |
| `apps/web`    | The public site. Astro on the Node adapter.                              |
| `apps/app`    | Applications, portal and administration. Astro on the Node adapter.      |
| `apps/worker` | Background jobs.                                                         |
| `packages/*`  | Code shared by the services, imported as TypeScript source.              |
| `packages/ui` | The theme: the values every interface takes its look from.               |
| `tests/e2e`   | Browser tests.                                                           |
| `tools/`      | Checks run by the gates.                                                 |
| `infra/`      | The container file and the environment template.                         |
| `docs/plan`   | The planning set: product, architecture, data, security, design, phases. |
| `docs/slices` | One specification per slice, written before the slice is built.          |
| `docs/*.md`   | Living documentation: development, dependencies.                         |

## Requirements

Node 26 (the version in `.nvmrc`) and npm.

## Commands

| Command            | Does                                                                         |
| ------------------ | ---------------------------------------------------------------------------- |
| `npm ci`           | Installs every workspace from the lockfile.                                  |
| `npm run check`    | Lint, format check, dependency ledger, type check and unit tests.            |
| `npm run build`    | Builds the three services.                                                   |
| `npm run test:e2e` | Builds, then runs the browser tests in WebKit on a phone viewport.           |
| `npm run dev:web`  | Starts the public site in development mode. Also `dev:app` and `dev:worker`. |

[docs/development.md](docs/development.md) describes the conventions, the gates and how the tests are run.

## Licence

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
