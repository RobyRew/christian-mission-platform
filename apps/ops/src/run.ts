/**
 * The commands of the `ops` image (docs/slices/P0-07.md, the piece "apps/ops"; docs/slices/P1-20.md):
 *
 *   bootstrap [--wait <seconds>]          the roles, the database, its mark (bootstrap.ts)
 *   migrate [--keys] [--wait <seconds>]   the migrations, then the missing data keys (migrate.ts)
 *   seed                                  the invented organisation, by hand (seed.ts)
 *   verify                                a read-only check of the roles (verify.ts)
 *   first-admin --account <id> --given-name <name> --family-name <name> [--admin-gone <reason>]
 *                                         production's first System Admin, or one beside (first-admin.ts)
 *   backup                                a copy of the database and the files (backup.ts)
 *   restore [--check] <copy>              a copy put back, or its rehearsal (restore.ts)
 *
 * `--wait` tries the first connection again every 2 seconds for at most that many seconds (wait.ts).
 * Every line goes to `write`; none holds an address, a password, a host or a key (P-185).
 */
import { fileURLToPath } from 'node:url';

import { MigrationError } from '@platform/db/migrate';
import { SeedError } from '@platform/db/seed';

import { backupCommand } from './backup.ts';
import { bootstrapCommand } from './bootstrap.ts';
import { momentOf } from './copies.ts';
import { describe } from './errors.ts';
import { checkedArguments, firstAdminCommand, GONE, isGone } from './first-admin.ts';
import { migrateCommand } from './migrate.ts';
import { checkCommand, restoreCommand } from './restore.ts';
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
  'usage: ops bootstrap [--wait <seconds>] | migrate [--keys] [--wait <seconds>] | seed | verify' +
  ' | first-admin --account <id> --given-name <name> --family-name <name> [--admin-gone <reason>]' +
  ' | backup | restore [--check] <copy>';

/** The options each command takes: those that stand alone, those with a value, and one word beside them. */
const COMMANDS = {
  bootstrap: { flags: [], values: ['--wait'], word: false },
  migrate: { flags: ['--keys'], values: ['--wait'], word: false },
  seed: { flags: [], values: [], word: false },
  verify: { flags: [], values: [], word: false },
  'first-admin': {
    flags: [],
    values: ['--account', '--given-name', '--family-name', '--admin-gone'],
    word: false,
  },
  backup: { flags: [], values: [], word: false },
  restore: { flags: ['--check'], values: [], word: true },
} as const satisfies Record<
  string,
  { flags: readonly string[]; values: readonly string[]; word: boolean }
>;

type Command = keyof typeof COMMANDS;

/** A whole number of seconds, written in digits only. */
const SECONDS = /^\d{1,6}$/;

function isCommand(value: string | undefined): value is Command {
  return value !== undefined && Object.hasOwn(COMMANDS, value);
}

interface Given {
  command: Command;
  flags: ReadonlySet<string>;
  values: ReadonlyMap<string, string>;
  word: string | undefined;
}

/** The words of the command line sorted by what the command takes; anything else, or twice, is the usage. */
function sorted(argv: readonly string[]): Given | { fault: string } {
  const [command, ...rest] = argv;
  if (!isCommand(command)) return { fault: USAGE };
  const accepts: { flags: readonly string[]; values: readonly string[]; word: boolean } =
    COMMANDS[command];
  const flags = new Set<string>();
  const values = new Map<string, string>();
  let word: string | undefined;
  for (let index = 0; index < rest.length; index += 1) {
    const argument = rest[index] ?? '';
    if (accepts.flags.includes(argument) && !flags.has(argument)) {
      flags.add(argument);
    } else if (accepts.values.includes(argument) && !values.has(argument)) {
      values.set(argument, rest[index + 1] ?? '');
      index += 1;
    } else if (accepts.word && word === undefined && !argument.startsWith('-')) {
      word = argument;
    } else {
      return { fault: USAGE };
    }
  }
  return { command, flags, values, word };
}

/** What a command does, its arguments read; the work of it is left for the call. */
type Work = (options: {
  env: Env;
  migrationsDirectory: string;
  write: (line: string) => void;
}) => Promise<boolean>;

interface Parsed {
  command: Command;
  work: Work;
}

/** Wraps a command that is done when it returns; `verify` alone answers whether its checks passed. */
function done(work: (options: Parameters<Work>[0]) => Promise<void>): Work {
  return async (options) => {
    await work(options);
    return true;
  };
}

/** The arguments, or the line that refuses them. A fault never repeats what was typed. */
function parse(argv: readonly string[]): Parsed | { fault: string } {
  const given = sorted(argv);
  if ('fault' in given) return given;
  const { command, flags, values, word } = given;
  const seconds = values.get('--wait') ?? '0';
  if (!SECONDS.test(seconds)) return { fault: '--wait takes a whole number of seconds' };
  const wait = Number(seconds);
  switch (command) {
    case 'bootstrap':
      return { command, work: done(({ env, write }) => bootstrapCommand(env, wait, write)) };
    case 'migrate': {
      const keys = flags.has('--keys');
      return {
        command,
        work: done(({ env, migrationsDirectory, write }) =>
          migrateCommand(env, { keys, wait, migrationsDirectory }, write),
        ),
      };
    }
    case 'seed':
      return { command, work: done(({ env, write }) => seedCommand(env, write)) };
    case 'verify':
      return {
        command,
        work: ({ env, migrationsDirectory, write }) =>
          verifyCommand(env, migrationsDirectory, write),
      };
    case 'first-admin': {
      const account = values.get('--account');
      const givenName = values.get('--given-name');
      const familyName = values.get('--family-name');
      const gone = values.get('--admin-gone');
      if (account === undefined || givenName === undefined || familyName === undefined) {
        return { fault: USAGE };
      }
      if (gone !== undefined && !isGone(gone)) {
        return { fault: `--admin-gone takes one of: ${GONE.join(', ')}` };
      }
      const checked = checkedArguments({ account, givenName, familyName, gone });
      if ('fault' in checked) return checked;
      return { command, work: done(({ env, write }) => firstAdminCommand(env, checked, write)) };
    }
    case 'backup':
      return { command, work: done(({ env, write }) => backupCommand(env, write)) };
    case 'restore': {
      if (word === undefined) return { fault: USAGE };
      if (momentOf(word) === undefined) {
        return { fault: 'restore takes the name of a copy, as 20261223T031500Z' };
      }
      return {
        command,
        work: done(({ env, migrationsDirectory, write }) =>
          flags.has('--check')
            ? checkCommand(env, word, write)
            : restoreCommand(env, word, migrationsDirectory, write),
        ),
      };
    }
  }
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
  const { command, work } = parsed;
  const migrationsDirectory =
    options.migrationsDirectory ?? fileURLToPath(new URL('./migrations/', import.meta.url));
  try {
    return (await work({ env: options.env, migrationsDirectory, write }))
      ? EXIT_DONE
      : EXIT_REFUSED;
  } catch (error) {
    write(lineOf(command, error, options.env));
    return error instanceof SettingFault ? EXIT_USAGE : EXIT_REFUSED;
  }
}
