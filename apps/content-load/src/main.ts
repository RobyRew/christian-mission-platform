/**
 * The content tool's commands (docs/slices/P1-15.md, decisions 4 to 11 and 22, "src/main.ts"), built and
 * started as the provisioning script is (P-28): `npm run build`, then `node . <command>`.
 *
 *   check <dir> [--languages en,ro,es]       the bundle against the platform's rules, with no database
 *   load <dir> --as <person> [--dry-run]     the bundle written through the stores, as that person
 *   report --as <person> [--languages …]     the translations the database lacks
 *
 * Standard output carries one line per finding (`formatFinding`) and nothing else; a fault of the command
 * line, the settings or the run is one line on standard error. No line holds a value of the bundle or of a
 * setting. Exit codes as P0-05's script (decision 9): 0 done, 1 something refused or missing, 2 the
 * command line, the settings or the bundle cannot be used.
 */
import { normalId } from '@platform/core/access/scopes';
import { SettingsError, type Environment } from '@platform/core/settings';
import { createPool } from '@platform/db/client';
import type { Pool } from '@platform/db/context';
import { isLocale, LOCALES, type Locale } from '@platform/i18n';
import type { MediaClient } from '@platform/media/assets';
import { directoryStore, type MediaStores } from '@platform/media/store';

import { type Bundle, type BundleFiles, readBundle } from './bundle.ts';
import { checkBundle } from './check.ts';
import { failed, type Finding, formatFinding } from './finding.ts';
import { loadBundle } from './load.ts';
import { translationReport } from './report.ts';
import { readLoadSettings, readReportSettings } from './settings.ts';

/** Done: nothing refused, nothing missing. A `same` warning leaves a run done. */
export const EXIT_DONE = 0;
/** Something was refused or is missing. */
export const EXIT_FAILED = 1;
/** The command line, the settings or the bundle cannot be used; nothing was written. */
export const EXIT_UNUSABLE = 2;

/** `load.ts`'s function (decisions 7 to 11), in the signature of the piece. */
export type LoadBundle = (options: {
  pool: Pool<MediaClient>;
  stores: MediaStores;
  dir: string;
  bundle: Bundle;
  files: BundleFiles;
  /** The id of the person the run acts as. */
  as: string;
  waitSeconds: number;
  dryRun: boolean;
  /** The tests' stand-in for the worker, between the uploads and the wait. */
  process?: () => Promise<void>;
}) => Promise<Finding[]>;

/** `report.ts`'s function (decision 4 over a database), in the signature of the piece. */
export type TranslationReport = (options: {
  pool: Pool<MediaClient>;
  as: string;
  languages: readonly Locale[];
}) => Promise<Finding[]>;

export interface Commands {
  loadBundle: LoadBundle;
  translationReport: TranslationReport;
}

/**
 * The functions of `load` and `report` the commands run. A caller of `run` may give its own (`commands`);
 * a command whose function is missing there exits 2 with `command not built`, before reading a setting.
 */
const BUILT: Partial<Commands> = { loadBundle, translationReport };

export interface RunOptions {
  env: Environment;
  /** The arguments after the script's name. */
  argv: readonly string[];
  /** Receives each finding's line. Defaults to standard output. */
  write?: (line: string) => void;
  /** Receives the line of a fault. Defaults to standard error. */
  complain?: (line: string) => void;
  /** The functions of `load` and `report`; the tests give their own. Defaults to those built in. */
  commands?: Partial<Commands>;
}

const USAGE =
  'usage: check <dir> [--languages en,ro,es] | load <dir> --as <person> [--dry-run] | report --as <person> [--languages en,ro,es]';

/** Connections the tool's pool opens: the run is one person's, step after step. */
const POOL_SIZE = 4;

interface Parsed {
  command: 'check' | 'load' | 'report';
  dir: string | null;
  as: string | null;
  languages: readonly Locale[];
  dryRun: boolean;
}

/**
 * The languages of `--languages`: known ones, each once, English among them (decision 22); or `null`.
 */
function parseLanguages(value: string): Locale[] | null {
  const names = value.split(',').map((name) => name.trim());
  if (!names.every(isLocale) || new Set(names).size !== names.length) return null;
  const languages = names.filter(isLocale);
  return languages.includes('en') ? languages : null;
}

/**
 * The command line read, or the fault that refuses it. A fault names the option, never what was typed.
 */
function parseArguments(argv: readonly string[]): { parsed: Parsed } | { fault: string } {
  const [command, ...rest] = argv;
  if (command !== 'check' && command !== 'load' && command !== 'report') {
    return { fault: USAGE };
  }
  const positional: string[] = [];
  let as: string | null = null;
  let languages: readonly Locale[] | null = null;
  let dryRun = false;

  for (let index = 0; index < rest.length; index += 1) {
    const argument = rest[index] ?? '';
    const [name, inline] = argument.startsWith('--')
      ? [
          argument.split('=', 1)[0] ?? '',
          argument.includes('=') ? argument.slice(argument.indexOf('=') + 1) : null,
        ]
      : [null, null];
    if (name === null) {
      positional.push(argument);
      continue;
    }
    if (name === '--dry-run' && inline === null) {
      dryRun = true;
      continue;
    }
    if (name !== '--as' && name !== '--languages') return { fault: `unknown option; ${USAGE}` };
    const value = inline ?? rest[index + 1];
    if (inline === null) index += 1;
    if (value === undefined || value === '') return { fault: `missing value of ${name}` };
    if (name === '--as') {
      const id = normalId(value);
      if (id === undefined) return { fault: 'the value of --as is no person id' };
      as = id;
    } else {
      languages = parseLanguages(value);
      if (languages === null) {
        return { fault: `--languages takes ${LOCALES.join(',')}, each once, en among them` };
      }
    }
  }

  const wantsDir = command !== 'report';
  if (positional.length !== (wantsDir ? 1 : 0)) return { fault: USAGE };
  if (command !== 'check' && as === null) return { fault: `missing --as; ${USAGE}` };
  if (command === 'check' && as !== null) return { fault: `--as is not an option of check` };
  if (command === 'load' && languages !== null)
    return { fault: '--languages is not an option of load' };
  if (command !== 'load' && dryRun) return { fault: `--dry-run is an option of load only` };
  return {
    parsed: {
      command,
      dir: positional[0] ?? null,
      as,
      languages: languages ?? LOCALES,
      dryRun,
    },
  };
}

/** The name of an error and its code when it carries one: never its message, which may hold a value. */
function described(error: unknown): string {
  const name = error instanceof Error ? error.name : typeof error;
  const code =
    typeof error === 'object' &&
    error !== null &&
    typeof (error as { code?: unknown }).code === 'string'
      ? ` ${(error as { code: string }).code}`
      : '';
  return `${name}${code}`;
}

/** Writes each finding's line and gives the exit code the findings call for. */
function report(findings: readonly Finding[], write: (line: string) => void): number {
  for (const finding of findings) write(formatFinding(finding));
  return failed(findings) ? EXIT_FAILED : EXIT_DONE;
}

/** A pool of `app_rw` whose `error` event is reported rather than left to end the process. */
function openPool(
  address: string,
  complain: (line: string) => void,
): ReturnType<typeof createPool> {
  const pool = createPool(address, POOL_SIZE);
  pool.on('error', (error: unknown) => {
    complain(`database pool error: ${described(error)}`);
  });
  return pool;
}

/** Runs one command and returns its exit code. */
export async function run(options: RunOptions): Promise<number> {
  const write = options.write ?? ((line: string) => process.stdout.write(`${line}\n`));
  const complain = options.complain ?? ((line: string) => process.stderr.write(`${line}\n`));
  const commands = options.commands ?? BUILT;

  const arguments_ = parseArguments(options.argv);
  if ('fault' in arguments_) {
    complain(arguments_.fault);
    return EXIT_UNUSABLE;
  }
  const { command, dir, as, languages, dryRun } = arguments_.parsed;

  try {
    if (command === 'check') {
      if (dir === null) return EXIT_UNUSABLE;
      const read = await readBundle(dir);
      if ('findings' in read) {
        report(read.findings, write);
        return EXIT_UNUSABLE;
      }
      return report(await checkBundle({ ...read, dir, languages }), write);
    }

    if (as === null) return EXIT_UNUSABLE;

    if (command === 'report') {
      const translationReport = commands.translationReport;
      if (translationReport === undefined) {
        complain('command not built: report');
        return EXIT_UNUSABLE;
      }
      const settings = readReportSettings(options.env);
      const pool = openPool(settings.databaseUrl, complain);
      try {
        return report(await translationReport({ pool, as, languages }), write);
      } finally {
        await pool.end();
      }
    }

    const loadBundle = commands.loadBundle;
    if (loadBundle === undefined) {
      complain('command not built: load');
      return EXIT_UNUSABLE;
    }
    if (dir === null) return EXIT_UNUSABLE;
    const settings = readLoadSettings(options.env);
    const read = await readBundle(dir);
    if ('findings' in read) {
      report(read.findings, write);
      return EXIT_UNUSABLE;
    }
    const stores: MediaStores = {
      private: directoryStore(settings.privateDir),
      public: directoryStore(settings.publicDir),
    };
    const pool = openPool(settings.databaseUrl, complain);
    try {
      const findings = await loadBundle({
        pool,
        stores,
        dir,
        bundle: read.bundle,
        files: read.files,
        as,
        waitSeconds: settings.waitSeconds,
        dryRun,
      });
      return report(findings, write);
    } finally {
      await pool.end();
    }
  } catch (error) {
    if (error instanceof SettingsError) {
      complain(`invalid settings: ${error.settings.join(',')}`);
      return EXIT_UNUSABLE;
    }
    // Any other error is a fault of the run; its message is not written, as nothing vouches it holds no
    // value.
    complain(`stopped: ${described(error)}`);
    return EXIT_FAILED;
  }
}

if (import.meta.main) {
  process.exitCode = await run({ env: process.env, argv: process.argv.slice(2) });
}
