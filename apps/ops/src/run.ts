/**
 * The commands of the `ops` image (docs/slices/P0-07.md, the piece "apps/ops"):
 *
 *   bootstrap [--wait <seconds>]          the roles, the database, its mark (bootstrap.ts)
 *   migrate [--keys] [--wait <seconds>]   the migrations, then the missing data keys (migrate.ts)
 *   seed                                  the invented organisation, by hand (seed.ts)
 *   verify                                a read-only check of the roles (verify.ts)
 *
 * `--wait` tries the first connection again every 2 seconds for at most that many seconds (wait.ts).
 * Every line goes to `write`; none holds an address, a password, a host or a key (P-185).
 */
import { fileURLToPath } from 'node:url';

import { MigrationError } from '@platform/db/migrate';
import { SeedError } from '@platform/db/seed';

import { bootstrapCommand } from './bootstrap.ts';
import { describe } from './errors.ts';
import { migrateCommand } from './migrate.ts';
import { seedCommand } from './seed.ts';
import { type Env, Refusal, secretsOf, SettingFault } from './settings.ts';
import { verifyCommand } from './verify.ts';

/** The step is done. */
export const EXIT_DONE = 0;
/** An address led elsewhere, the database is in a state the step will not act on, a step or a check failed. */
export const EXIT_REFUSED = 1;
/** The arguments or a setting cannot be used. Nothing was sent anywhere. */
export const EXIT_USAGE = 2;

export interface RunOptions {
  /** The arguments after the script's name. */
  argv: readonly string[];
  env: Readonly<Record<string, string | undefined>>;
  /** Receives every line the command prints. Defaults to standard output. */
  write?: (line: string) => void;
  /** The directory of the migrations' SQL files. Defaults to `migrations` beside the bundle. */
  migrationsDirectory?: string;
}

const USAGE =
  'usage: ops bootstrap [--wait <seconds>] | migrate [--keys] [--wait <seconds>] | seed | verify';

const COMMANDS = {
  bootstrap: { keys: false, wait: true },
  migrate: { keys: true, wait: true },
  seed: { keys: false, wait: false },
  verify: { keys: false, wait: false },
} as const;

type Command = keyof typeof COMMANDS;

interface Parsed {
  command: Command;
  keys: boolean;
  wait: number;
}

/** A whole number of seconds, written in digits only. */
const SECONDS = /^\d{1,6}$/;

function isCommand(value: string | undefined): value is Command {
  return value !== undefined && Object.hasOwn(COMMANDS, value);
}

/** The arguments, or the line that refuses them. A fault never repeats what was typed. */
function parse(argv: readonly string[]): Parsed | { fault: string } {
  const [command, ...rest] = argv;
  if (!isCommand(command)) return { fault: USAGE };
  const accepts = COMMANDS[command];
  let keys = false;
  let wait: number | undefined;
  for (let index = 0; index < rest.length; index += 1) {
    const argument = rest[index];
    if (argument === '--keys' && accepts.keys && !keys) {
      keys = true;
    } else if (argument === '--wait' && accepts.wait && wait === undefined) {
      const value = rest[index + 1];
      if (value === undefined || !SECONDS.test(value)) {
        return { fault: '--wait takes a whole number of seconds' };
      }
      wait = Number(value);
      index += 1;
    } else {
      return { fault: USAGE };
    }
  }
  return { command, keys, wait: wait ?? 0 };
}

function standardOutput(line: string): void {
  process.stdout.write(`${line}\n`);
}

/** The line a command ends on when it throws. */
function lineOf(command: Command, error: unknown, env: Env): string {
  if (error instanceof SettingFault || error instanceof Refusal) return error.message;
  // The migration or the table at fault is named; the server's message is not repeated.
  if (error instanceof MigrationError) {
    return `migrate refused: ${error.code}${error.migration === undefined ? '' : ` ${error.migration}`}`;
  }
  if (error instanceof SeedError) {
    return `seed refused: ${error.code}${error.table === undefined ? '' : ` ${error.table}`}`;
  }
  return `${command} failed: ${describe(error, secretsOf(env))}`;
}

export async function run(options: RunOptions): Promise<number> {
  const write = options.write ?? standardOutput;
  const parsed = parse(options.argv);
  if ('fault' in parsed) {
    write(parsed.fault);
    return EXIT_USAGE;
  }
  const { command } = parsed;
  const migrationsDirectory =
    options.migrationsDirectory ?? fileURLToPath(new URL('./migrations/', import.meta.url));
  try {
    switch (command) {
      case 'bootstrap':
        await bootstrapCommand(options.env, parsed.wait, write);
        return EXIT_DONE;
      case 'migrate':
        await migrateCommand(
          options.env,
          { keys: parsed.keys, wait: parsed.wait, migrationsDirectory },
          write,
        );
        return EXIT_DONE;
      case 'seed':
        await seedCommand(options.env, write);
        return EXIT_DONE;
      case 'verify':
        return (await verifyCommand(options.env, migrationsDirectory, write))
          ? EXIT_DONE
          : EXIT_REFUSED;
    }
  } catch (error) {
    write(lineOf(command, error, options.env));
    return error instanceof SettingFault ? EXIT_USAGE : EXIT_REFUSED;
  }
}
