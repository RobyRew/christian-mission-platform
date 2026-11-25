import { createLogger } from '@platform/core/log';
import { type Environment, SettingsError } from '@platform/core/settings';

import { loadConfig, type WorkerConfig } from './config.ts';
import { type SignalSource, untilShutdownSignal } from './shutdown.ts';

export interface RunOptions {
  env: Environment;
  /** Receives each log line. Defaults to standard output. */
  write?: (line: string) => void;
  /** Where stop signals come from. Defaults to the process. */
  signals?: SignalSource;
}

/**
 * Runs the worker until it receives a stop signal and returns the process exit code.
 *
 * Settings that cannot be used are reported as one log line naming them, and the worker does not start.
 */
export async function run(options: RunOptions): Promise<number> {
  const write = options.write === undefined ? {} : { write: options.write };

  let config: WorkerConfig;
  try {
    config = loadConfig(options.env);
  } catch (error) {
    if (!(error instanceof SettingsError)) throw error;
    createLogger({ service: 'worker', ...write }).error('invalid settings', {
      settings: error.settings.join(','),
    });
    return 1;
  }

  const log = createLogger({ service: 'worker', level: config.logLevel, ...write });
  log.info('started');
  const signal = await untilShutdownSignal(options.signals);
  log.info('stopped', { signal });
  return 0;
}
