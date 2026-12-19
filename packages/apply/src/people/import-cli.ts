/**
 * The historical import as a command (docs/slices/P2-01.md; APL-21), run on the owner's machine or the server
 * with Node's own type stripping, the address of the role `app_rw` in `DATABASE_APP_URL`:
 *
 *   node packages/apply/src/people/import-cli.ts --file <path> --season <slug> --as <person id>
 *     [--sheet <name>] [--dry-run]
 *
 * One sheet of an XLSX or CSV file is read (`--sheet`, or the first), then written into the season as the
 * person `--as`, who holds `system.manage` (a System Admin); with `--dry-run` everything is done in one
 * transaction and rolled back, so the counts say what a run would write. Standard output carries the counts
 * and one line per value or row left out, by its line and field; nothing printed holds a value of the file.
 * Exit codes: 0 done, 1 refused (no such person or season, a suspended person, or the person may not
 * import), 2 the command line, the setting or the file cannot be used.
 */
import { readFile } from 'node:fs/promises';

import { authorize, plainContext } from '@platform/core/access/authorize';
import { normalId, ORGANISATION } from '@platform/core/access/scopes';
import { loadActor } from '@platform/db/actor';
import { createPool } from '@platform/db/client';
import { withContext } from '@platform/db/context';
import { readRows, SheetReadError } from '@platform/sheet/read';

import { isPeopleError } from './errors.ts';
import { importParticipants, type ImportResult, participantsOf, seasonBySlug } from './import.ts';

const USAGE = 'usage: --file <path> --season <slug> --as <person id> [--sheet <name>] [--dry-run]';

interface Options {
  file: string;
  season: string;
  as: string;
  sheet: string | undefined;
  dryRun: boolean;
}

/** The command line read, or the fault that refuses it; a fault names the option, never its value. */
function parse(argv: readonly string[]): Options | string {
  const values = new Map<string, string>();
  let dryRun = false;
  for (let index = 0; index < argv.length; index += 1) {
    const name = argv[index] ?? '';
    if (name === '--dry-run') {
      dryRun = true;
      continue;
    }
    if (!['--file', '--season', '--as', '--sheet'].includes(name)) return USAGE;
    const value = argv[index + 1];
    if (value === undefined || value === '' || value.startsWith('--'))
      return `missing value of ${name}`;
    values.set(name, value);
    index += 1;
  }
  const file = values.get('--file');
  const season = values.get('--season');
  const as = normalId(values.get('--as') ?? '');
  if (file === undefined || season === undefined) return USAGE;
  if (as === undefined) return 'the value of --as is no person id';
  return { file, season, as, sheet: values.get('--sheet'), dryRun };
}

/** Thrown to roll a dry run back with what it counted. */
class DryRun extends Error {
  readonly result: ImportResult;

  constructor(result: ImportResult) {
    super('dry run');
    this.result = result;
  }
}

function write(line: string): void {
  process.stdout.write(`${line}\n`);
}

function complain(line: string): void {
  process.stderr.write(`${line}\n`);
}

async function main(argv: readonly string[]): Promise<number> {
  const options = parse(argv);
  if (typeof options === 'string') {
    complain(options);
    return 2;
  }
  const address = process.env['DATABASE_APP_URL'];
  if (address === undefined || address === '') {
    complain('DATABASE_APP_URL is not set');
    return 2;
  }

  let rows: string[][];
  try {
    rows = readRows(new Uint8Array(await readFile(options.file)), options.sheet);
  } catch (error) {
    complain(
      error instanceof SheetReadError
        ? `the file cannot be read: ${error.reason}`
        : 'the file cannot be opened',
    );
    return 2;
  }
  const read = participantsOf(rows);
  if (read.columns.length === 0) {
    complain('no row of the sheet names a given name and a family name, or a full name');
    return 2;
  }
  write(`columns: ${read.columns.join(', ')}`);
  write(`participants: ${String(read.participants.length)}`);

  const pool = createPool(address, 2);
  try {
    const actor = await loadActor(pool, options.as, { secondFactor: true });
    // `loadActor` gives no actor for a suspended person (P2-01.1), whose id `--as` once passed.
    if (actor === undefined) {
      complain('no person has that id, or the person is suspended');
      return 1;
    }
    if (!authorize(actor, 'system.manage', ORGANISATION).allowed) {
      complain('the person may not import: the import asks for system.manage');
      return 1;
    }
    let result: ImportResult;
    try {
      result = await withContext(
        pool,
        { actor: plainContext(actor, 'system.manage') },
        async (client) => {
          const season = await seasonBySlug(client, options.season);
          const done = await importParticipants(client, {
            season,
            participants: read.participants,
          });
          if (options.dryRun) throw new DryRun(done);
          return done;
        },
      );
    } catch (error) {
      if (error instanceof DryRun) result = error.result;
      else if (isPeopleError(error, 'not_found')) {
        complain('no season has that slug');
        return 1;
      } else throw error;
    }
    write(
      `created: ${String(result.created)}, matched: ${String(result.matched)}, participations: ${String(
        result.participations,
      )}, already: ${String(result.already)}, churches added: ${String(result.churches)}`,
    );
    for (const finding of [...read.findings, ...result.findings].sort((x, y) => x.line - y.line)) {
      write(`left out: line ${String(finding.line)} ${finding.field}`);
    }
    if (options.dryRun) write('dry run: nothing was written');
    return 0;
  } catch (error) {
    const code: unknown = error instanceof Error ? Reflect.get(error, 'code') : undefined;
    complain(`the import failed${typeof code === 'string' ? ` (${code})` : ''}`);
    return 2;
  } finally {
    await pool.end();
  }
}

process.exitCode = await main(process.argv.slice(2));
