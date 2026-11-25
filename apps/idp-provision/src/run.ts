import { createLogger, type Logger } from '@platform/core/log';
import { type Environment, SettingsError } from '@platform/core/settings';

import { writeCredentials } from './credentials.ts';
import { desiredState } from './desired-state.ts';
import { createManagementApi, ProviderError } from './management-api.ts';
import { provision, ProvisionError } from './reconcile.ts';
import { loadSettings, type Settings } from './settings.ts';

export interface RunOptions {
  env: Environment;
  /** The command-line arguments after the script's name. Only `--dry-run` is known. */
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

function logFailure(log: Logger, error: unknown): void {
  if (error instanceof ProvisionError) {
    log.error('stopped', { reason: error.message });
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

  const unknown = options.argv.filter((argument) => argument !== '--dry-run');
  if (unknown.length > 0) {
    startup.error('unknown arguments', { count: unknown.length, known: '--dry-run' });
    return EXIT_SETTINGS;
  }
  const dryRun = options.argv.includes('--dry-run');

  let settings: Settings;
  try {
    settings = loadSettings(options.env);
  } catch (error) {
    if (!(error instanceof SettingsError)) throw error;
    startup.error('invalid settings', { settings: error.settings.join(',') });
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
    const { reports, credentials, refusal } = await provision(api, desiredState(settings), {
      dryRun,
    });
    for (const report of reports) {
      log.info('resource', {
        resource: report.resource,
        action: report.action,
        fields: report.fields.join(','),
        dry_run: dryRun,
      });
    }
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
    log.info('done', { dry_run: dryRun, writes: api.writes });
    return EXIT_DONE;
  } catch (error) {
    logFailure(log, error);
    return EXIT_PROVIDER;
  }
}
