import { statSync } from 'node:fs';

import { createLogger } from '@platform/core/log';
import { type Environment, SettingsError } from '@platform/core/settings';

import { loadConfig, type WorkerConfig } from './config.ts';
import { type MediaTimer, mediaTick, startMediaTimer } from './media.ts';
import { type SignalSource, untilShutdownSignal } from './shutdown.ts';

export interface RunOptions {
  env: Environment;
  /** Receives each log line. Defaults to standard output. */
  write?: (line: string) => void;
  /** Where stop signals come from. Defaults to the process. */
  signals?: SignalSource;
}

/** Whether `path` names a directory. Read synchronously, so that nothing is awaited before `started`. */
function isDirectory(path: string): boolean {
  try {
    return statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
  } catch {
    return false;
  }
}

/**
 * Runs the worker until it receives a stop signal and returns the process exit code.
 *
 * Settings that cannot be used are reported as one log line naming them, and the worker does not start.
 * With the media settings, pending images are processed on a timer from the start (docs/slices/P1-03.md);
 * at a stop signal the round in progress ends before `stopped` is logged.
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
  const { media } = config;
  if (media !== undefined && !isDirectory(media.privateDir)) {
    log.error('invalid settings', { settings: 'FILES_PRIVATE_DIR' });
    return 1;
  }

  log.info('started');
  let timer: MediaTimer | undefined;
  if (media === undefined) {
    log.info('media processing off');
  } else {
    timer = startMediaTimer({
      intervalSeconds: media.intervalSeconds,
      tick: mediaTick(media),
      log,
    });
  }

  const signal = await untilShutdownSignal(options.signals);
  await timer?.stop();
  log.info('stopped', { signal });
  return 0;
}
