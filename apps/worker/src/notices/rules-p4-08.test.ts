/**
 * The activations of the `delegation-notices` job (docs/hardening.md, "P4-08 — the owed notices";
 * `delegation-notices.ts`): `tellActivationsApart` runs `tellActivations` inside a savepoint, rolls back to
 * it on a failure and logs the error's name and code only, and the job's handler does not end its own
 * transaction when that happens, so the delegation emails of the run stand. No database: a client records each
 * statement and fails the one that lists the due activations when a test asks.
 */
import { describe, expect, test } from 'vitest';

import type { PoolClient } from '@platform/db/client';
import type { Logger } from '@platform/core/log';
import type { TemplateSettings } from '@platform/email/settings';

import { delegationNoticesHandler, tellActivationsApart } from './delegation-notices.ts';

const SETTINGS: TemplateSettings = {
  orgName: 'Example Mission',
  allowedOrigins: ['https://app.example.org'],
  replyTo: 'replies@example.org',
  appOrigin: 'https://app.example.org',
};

const ADDRESS = 'granter.example@example.org';

interface Line {
  level: string;
  message: string;
  fields: unknown;
}

function recorder(): { lines: Line[]; log: Logger } {
  const lines: Line[] = [];
  const make = (): Logger => ({
    debug: (message, fields) => lines.push({ level: 'debug', message, fields }),
    info: (message, fields) => lines.push({ level: 'info', message, fields }),
    warn: (message, fields) => lines.push({ level: 'warn', message, fields }),
    error: (message, fields) => lines.push({ level: 'error', message, fields }),
    child: make,
  });
  return { lines, log: make() };
}

/** A client that answers every statement with no rows, and fails the activations when `failing`. */
function clientOf(failing: boolean): { client: PoolClient; statements: string[] } {
  const statements: string[] = [];
  const client = {
    query: (text: string): Promise<{ rows: unknown[] }> => {
      statements.push(text.trim().split('\n')[0] ?? '');
      if (failing && text.includes('role_activation_notices_due')) {
        return Promise.reject(
          Object.assign(new Error(`could not read the notice of ${ADDRESS}`), { code: '42501' }),
        );
      }
      return Promise.resolve({ rows: [] });
    },
  };
  return { client: client as unknown as PoolClient, statements };
}

describe('tellActivationsApart', () => {
  test('on a failure rolls back to its savepoint, gives 0 and logs the name and the code only', async () => {
    const { client, statements } = clientOf(true);
    const { lines, log } = recorder();
    expect(await tellActivationsApart(client, SETTINGS, log)).toBe(0);
    expect(statements[0]).toBe('savepoint role_activations');
    expect(statements.at(-1)).toBe('rollback to savepoint role_activations');
    expect(statements).not.toContain('release savepoint role_activations');
    expect(lines).toEqual([
      {
        level: 'error',
        message: 'role.activated not queued',
        fields: { error: 'Error', code: '42501' },
      },
    ]);
    expect(JSON.stringify(lines)).not.toContain(ADDRESS);
  });

  test('without a failure releases the savepoint and logs nothing', async () => {
    const { client, statements } = clientOf(false);
    const { lines, log } = recorder();
    expect(await tellActivationsApart(client, SETTINGS, log)).toBe(0);
    expect(statements[0]).toBe('savepoint role_activations');
    expect(statements.at(-1)).toBe('release savepoint role_activations');
    expect(lines).toEqual([]);
  });
});

describe('the delegation-notices handler', () => {
  test('after a failed activation it ends without an error and without rolling back its own transaction', async () => {
    const { client, statements } = clientOf(true);
    const { log } = recorder();
    const handler = delegationNoticesHandler(SETTINGS);
    await expect(
      handler.handle(
        { id: 'job', payload: {}, attempt: 1 },
        { client, context: { system: 'reminders' }, log },
      ),
    ).resolves.toBeUndefined();
    expect(statements.filter((text) => text.startsWith('rollback'))).toEqual([
      'rollback to savepoint role_activations',
    ]);
    // The delegations are asked for before the activations, in the same transaction.
    const delegations = statements.findIndex((text) => text.includes('select notice::text'));
    expect(delegations).toBeGreaterThanOrEqual(0);
    expect(delegations).toBeLessThan(statements.indexOf('savepoint role_activations'));
  });
});
