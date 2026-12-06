import { createLogger, type Logger } from '@platform/core/log';
import { type Environment, SettingsError } from '@platform/core/settings';

import { writeCredentials } from './credentials.ts';
import { desiredState } from './desired-state.ts';
import { createManagementApi, ProviderError } from './management-api.ts';
import { provision, ProvisionError, provisionShared, type ResourceReport } from './reconcile.ts';
import { loadSettings, type Settings } from './settings.ts';
import { INSTANCE_WIDE_FIELDS } from './shared.ts';

export interface RunOptions {
  env: Environment;
  /**
   * The command-line arguments after the script's name: `--dry-run`, and in shared mode
   * `--instance-wide <names>` (or `--instance-wide=<names>`), the sign-in-experience fields the owner
   * approved, separated by commas.
   */
  argv: readonly string[];
  /** Receives each log line. Defaults to standard output. */
  write?: (line: string) => void;
  /** Milliseconds before a request to the provider is given up. Defaults to the client's own limit. */
  timeoutMs?: number;
}

/** The provider is configured, or a dry run found what a run would do. */
export const EXIT_DONE = 0;
/** The provider refused, could not be reached, or is in a state the script will not change. */
export const EXIT_PROVIDER = 1;
/** The settings or the arguments cannot be used. Nothing was sent to the provider. */
export const EXIT_SETTINGS = 2;

const SERVICE = 'idp-provision';

const DRY_RUN = '--dry-run';
const INSTANCE_WIDE = '--instance-wide';

interface Arguments {
  dryRun: boolean;
  /** The approved fields, or null when `--instance-wide` was not given. */
  instanceWide: string[] | null;
}

/**
 * The arguments, or the log line of the usage fault that refuses them. A fault names the option and a
 * count, never what was typed.
 */
function parseArguments(
  argv: readonly string[],
): { arguments: Arguments } | { fault: string; fields: Record<string, string | number> } {
  let dryRun = false;
  let instanceWide: string[] | null = null;
  let unknown = 0;
  let missing = false;

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index] ?? '';
    let names: string | null = null;
    if (argument === DRY_RUN) {
      dryRun = true;
    } else if (argument === INSTANCE_WIDE) {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) {
        missing = true;
      } else {
        names = value;
        index += 1;
      }
    } else if (argument.startsWith(`${INSTANCE_WIDE}=`)) {
      names = argument.slice(INSTANCE_WIDE.length + 1);
    } else {
      unknown += 1;
    }
    if (names !== null) {
      instanceWide = [...(instanceWide ?? []), ...names.split(',').map((name) => name.trim())];
    }
  }

  if (unknown > 0) {
    return {
      fault: 'unknown arguments',
      fields: { count: unknown, known: [DRY_RUN, INSTANCE_WIDE].join(',') },
    };
  }
  if (missing) return { fault: 'missing instance-wide fields', fields: { option: INSTANCE_WIDE } };
  const refused = (instanceWide ?? []).filter((name) => !INSTANCE_WIDE_FIELDS.includes(name));
  if (refused.length > 0) {
    return {
      fault: 'unknown instance-wide fields',
      fields: { count: refused.length, known: INSTANCE_WIDE_FIELDS.join(',') },
    };
  }
  return { arguments: { dryRun, instanceWide } };
}

/** A value of the sign-in experience on one line. A field the provider does not hold is written `null`. */
function oneLine(value: unknown): string {
  return JSON.stringify(value ?? null);
}

/**
 * One line per resource; for an instance-wide resource, one more line per field that differs, with both
 * values. Those values are the only ones this script logs: sign-in-experience fields hold no secret.
 */
function logReport(log: Logger, report: ResourceReport, dryRun: boolean): void {
  if (report.scope === 'owned') {
    log.info('resource', {
      resource: report.resource,
      scope: report.scope,
      action: report.action,
      fields: report.fields.join(','),
      dry_run: dryRun,
    });
    return;
  }
  log.info('resource', {
    resource: report.resource,
    scope: report.scope,
    action: report.action,
    fields: report.fields.map((field) => field.name).join(','),
    dry_run: dryRun,
  });
  for (const field of report.fields) {
    log.info('instance-wide field', {
      resource: report.resource,
      field: field.name,
      approved: field.approved,
      has: oneLine(field.has),
      would_write: oneLine(field.wouldWrite),
      dry_run: dryRun,
    });
  }
}

function logFailure(log: Logger, error: unknown): void {
  if (error instanceof ProvisionError) {
    log.error('stopped', {
      reason: error.message,
      ...(error.kind === null ? {} : { kind: error.kind }),
    });
  } else if (error instanceof ProviderError) {
    log.error('provider request failed', {
      method: error.method,
      path: error.path,
      status: error.status,
      code: error.code,
    });
  } else {
    // An error of any other kind is a fault in this script. Its message is not logged: nothing here
    // can vouch that it holds no value.
    log.error('unexpected error', { error: error instanceof Error ? error.name : typeof error });
  }
}

/**
 * Configures the identity provider from the settings in the environment and returns the exit code.
 * Every outcome is reported as log lines. No line holds the value of a setting.
 */
export async function run(options: RunOptions): Promise<number> {
  const write = options.write === undefined ? {} : { write: options.write };
  const startup = createLogger({ service: SERVICE, ...write });

  const parsedArguments = parseArguments(options.argv);
  if ('fault' in parsedArguments) {
    startup.error(parsedArguments.fault, parsedArguments.fields);
    return EXIT_SETTINGS;
  }
  const { dryRun, instanceWide } = parsedArguments.arguments;

  let settings: Settings;
  try {
    settings = loadSettings(options.env);
  } catch (error) {
    if (!(error instanceof SettingsError)) throw error;
    startup.error('invalid settings', { settings: error.settings.join(',') });
    return EXIT_SETTINGS;
  }
  if (instanceWide !== null && settings.instance === 'own') {
    // The provider is the platform's alone: own mode writes every field, and has nothing to approve.
    startup.error('instance-wide fields given in own mode', {
      option: INSTANCE_WIDE,
      setting: 'IDP_INSTANCE',
    });
    return EXIT_SETTINGS;
  }

  const log = createLogger({ service: SERVICE, level: settings.logLevel, ...write });
  const api = createManagementApi({
    endpoint: settings.provider.endpoint,
    appId: settings.provider.managementAppId,
    appSecret: settings.provider.managementAppSecret,
    resource: settings.provider.managementResource,
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
  });

  try {
    const { reports, credentials, refusal } =
      settings.instance === 'own'
        ? await provision(api, desiredState(settings), { dryRun })
        : await provisionShared(api, desiredState(settings), {
            dryRun,
            approved: instanceWide ?? [],
          });
    for (const report of reports) logReport(log, report, dryRun);
    if (settings.credentialsFile !== null && !dryRun) {
      writeCredentials(settings.credentialsFile, credentials);
      log.info('credentials written', {
        application_secret: typeof credentials.application?.clientSecret === 'string',
        webhook_signing_key: credentials.webhook !== null,
      });
    }
    if (refusal !== null) {
      // Everything else is written; the one setting the provider refused is what the exit code reports.
      log.error('stopped', { reason: refusal });
      return EXIT_PROVIDER;
    }
    log.info('done', { instance: settings.instance, dry_run: dryRun, writes: api.writes });
    return EXIT_DONE;
  } catch (error) {
    logFailure(log, error);
    return EXIT_PROVIDER;
  }
}
