/**
 * Copies the SQL files of the migrations beside the bundle of apps/ops, so that the `ops` image holds them
 * at `dist/migrations` and its migration step reads them there (docs/slices/P0-07.md, the piece "apps/ops").
 *
 *   node tools/image/copy-migrations.ts
 *
 * Run by the workspace's build after `vite build`. The target is made empty first, so a migration removed
 * from the package is not left behind in the image. A source that holds no migration is refused with exit 1
 * before the target is touched: an image without its migrations would leave the services an empty database.
 */
import { copyFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SOURCE = join(ROOT, 'packages/db/migrations');
const TARGET = join(ROOT, 'apps/ops/dist/migrations');

/** Copies every `.sql` file of `from` into `to`, made empty first, and answers how many were copied. */
export function copyMigrations(from: string, to: string): number {
  const files = readdirSync(from, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
    .map((entry) => entry.name)
    .sort();
  if (files.length === 0) throw new Error('The directory of the migrations holds no migration');
  rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  for (const file of files) copyFileSync(join(from, file), join(to, file));
  return files.length;
}

if (import.meta.main) {
  try {
    const count = copyMigrations(SOURCE, TARGET);
    process.stdout.write(`${String(count)} migrations copied to apps/ops/dist/migrations\n`);
  } catch (error) {
    process.stderr.write(
      `copy-migrations: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
