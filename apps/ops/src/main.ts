/**
 * The steps a server runs on its database before its services start, as one command of the `ops` image
 * (docs/slices/P0-07.md, the piece "apps/ops"): bootstrap, migrate, seed, verify; and the steps a person or
 * the server's timer runs on it afterwards (docs/slices/P1-20.md): first-admin, backup, restore.
 */
import { run } from './run.ts';

process.exitCode = await run({ argv: process.argv.slice(2), env: process.env });
