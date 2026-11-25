import { describe, expect, test } from 'vitest';

import { createLogger, type LoggerOptions } from './log.ts';

function capture(options: Partial<LoggerOptions> = {}) {
  const lines: string[] = [];
  const logger = createLogger({
    service: 'worker',
    write: (line) => lines.push(line),
    now: () => new Date('2027-07-15T07:00:00.000Z'),
    ...options,
  });
  const parsed = (): unknown[] => lines.map((line) => JSON.parse(line) as unknown);
  return { logger, lines, parsed };
}

describe('createLogger', () => {
  test('writes one JSON object per call with time, level, service and message first', () => {
    const { logger, lines } = capture();

    logger.info('started', { jobs: 3 });

    expect(lines).toEqual([
      '{"time":"2027-07-15T07:00:00.000Z","level":"info","service":"worker","msg":"started","jobs":3}',
    ]);
  });

  test('drops lines below the configured level', () => {
    const { logger, parsed } = capture({ level: 'warn' });

    logger.debug('a');
    logger.info('b');
    logger.warn('c');
    logger.error('d');

    expect(parsed()).toMatchObject([
      { level: 'warn', msg: 'c' },
      { level: 'error', msg: 'd' },
    ]);
  });

  test('defaults to the info level', () => {
    const { logger, parsed } = capture();

    logger.debug('hidden');
    logger.info('shown');

    expect(parsed()).toMatchObject([{ msg: 'shown' }]);
  });

  test('a child adds its fields to every line, and a call can override them', () => {
    const { logger, parsed } = capture();
    const child = logger.child({ request_id: 'r-1', attempt: 1 });

    child.info('first');
    child.info('second', { attempt: 2 });
    logger.info('parent');

    expect(parsed()).toEqual([
      expect.objectContaining({ msg: 'first', request_id: 'r-1', attempt: 1 }),
      expect.objectContaining({ msg: 'second', request_id: 'r-1', attempt: 2 }),
      expect.not.objectContaining({ request_id: 'r-1' }),
    ]);
  });

  test('leaves out caller fields named like the keys it sets itself', () => {
    const { logger, parsed } = capture();

    logger.child({ service: 'spoofed' }).info('real', {
      time: 'never',
      level: 'error',
      msg: 'other',
      kept: true,
    });

    expect(parsed()).toEqual([
      {
        time: '2027-07-15T07:00:00.000Z',
        level: 'info',
        service: 'worker',
        msg: 'real',
        kept: true,
      },
    ]);
  });

  test('keeps a line on one physical line when a value contains a newline', () => {
    const { logger, lines } = capture();

    logger.error('failed', { reason: 'first\nsecond' });

    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain('\n');
  });
});
