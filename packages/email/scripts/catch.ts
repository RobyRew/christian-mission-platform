/**
 * `npm run mail:catch` (docs/slices/P0-08.md, decision 1): the catcher of the tests on `127.0.0.1:1025`,
 * for looking at messages by hand. Each message is written as an `.eml` file into a new directory under the
 * system's temporary directory, which is printed at start; the system mail program opens those files. One
 * line per message gives its Message-ID and size. Point the worker at it with `MAIL_SMTP_HOST=127.0.0.1`
 * and `MAIL_SMTP_PORT=1025`. It stops at Ctrl-C.
 */
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type CaughtMessage, type Catcher, startCatcher } from '../src/testing/catcher.ts';

const PORT = 1025;

async function main(): Promise<number> {
  let catcher: Catcher;
  try {
    catcher = await startCatcher({ port: PORT });
  } catch (error) {
    const code: unknown = error instanceof Error ? Reflect.get(error, 'code') : undefined;
    process.stderr.write(
      `The catcher could not listen on 127.0.0.1:${PORT}${typeof code === 'string' ? ` (${code})` : ''}\n`,
    );
    return 1;
  }
  const directory = await mkdtemp(join(tmpdir(), 'mail-catch-'));
  process.stdout.write(`Catching mail on 127.0.0.1:${PORT}; messages go to ${directory}\n`);

  let stopping = false;
  const stop = (): void => {
    if (stopping) return;
    stopping = true;
    void catcher.close();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);

  for (let count = 1; ; count += 1) {
    let messages: CaughtMessage[];
    try {
      messages = await catcher.waitFor(count, Number.POSITIVE_INFINITY);
    } catch {
      // The catcher was closed by a stop signal.
      break;
    }
    const message = messages[count - 1];
    if (message === undefined) continue;
    const file = join(directory, `${String(count).padStart(4, '0')}.eml`);
    await writeFile(file, message.raw);
    process.stdout.write(
      `${message.messageId ?? '(no Message-ID)'} ${message.raw.length} bytes ${file}\n`,
    );
  }
  process.stdout.write('Stopped\n');
  return 0;
}

process.exitCode = await main();
