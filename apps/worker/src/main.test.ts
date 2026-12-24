import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { describe, expect, test, vi } from 'vitest';

const MAIN = fileURLToPath(new URL('./main.ts', import.meta.url));
const TIMEOUT = 20_000;

type Line = Record<string, unknown>;

/**
 * Starts `main.ts` as a process of its own, with `env` as its whole environment: no setting of the machine
 * that runs the test reaches it. Collects the lines of its standard output and its exit code.
 */
function startMain(env: Record<string, string>): {
  lines: Line[];
  exit: Promise<number | null>;
  signal(name: NodeJS.Signals): void;
} {
  const child = spawn(process.execPath, [MAIN], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const lines: Line[] = [];
  let pending = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    pending += chunk;
    let end = pending.indexOf('\n');
    while (end >= 0) {
      lines.push(JSON.parse(pending.slice(0, end)) as Line);
      pending = pending.slice(end + 1);
      end = pending.indexOf('\n');
    }
  });
  // Read so that the pipe never fills; Node's warnings go there.
  child.stderr.resume();
  const exit = new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => {
      resolve(code);
    });
  });
  return {
    lines,
    exit,
    signal: (name) => {
      child.kill(name);
    },
  };
}

describe('main, as a process', () => {
  test(
    'ends with code 1 after invalid settings for a setting out of form',
    async () => {
      const main = startMain({ LOG_LEVEL: 'secret-looking-value' });

      await expect(main.exit).resolves.toBe(1);
      expect(main.lines).toMatchObject([
        { level: 'error', service: 'worker', msg: 'invalid settings', settings: 'LOG_LEVEL' },
      ]);
      expect(JSON.stringify(main.lines)).not.toContain('secret-looking-value');
    },
    TIMEOUT,
  );

  test(
    'with no setting, ends with code 0 at a stop signal',
    async () => {
      const main = startMain({});
      await vi.waitFor(
        () => {
          expect(main.lines.map((line) => line['msg'])).toContain('media processing off');
        },
        { timeout: TIMEOUT / 2, interval: 50 },
      );

      main.signal('SIGTERM');

      await expect(main.exit).resolves.toBe(0);
      expect(main.lines).toMatchObject([
        { level: 'info', msg: 'started' },
        { level: 'info', msg: 'queue off' },
        { level: 'info', msg: 'media processing off' },
        { level: 'info', msg: 'notices off' },
        { level: 'info', msg: 'season pictures off' },
        { level: 'warn', msg: 'mail lane off' },
        { level: 'info', msg: 'stopped', signal: 'SIGTERM' },
      ]);
    },
    TIMEOUT,
  );
});
