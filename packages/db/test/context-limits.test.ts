import { randomUUID } from 'node:crypto';

import { describe, expect, test } from 'vitest';

import { type ActorContext, ContextError, withContext } from '../src/context.ts';

/** A stand-in for a connection that records what it is sent. */
function recording(): {
  client: { query: (text: string, values?: unknown[]) => Promise<unknown> };
  sent: unknown[][];
} {
  const sent: unknown[][] = [];
  return {
    sent,
    client: {
      query: (text, values) => {
        sent.push([text, values]);
        return Promise.resolve({ rows: [] });
      },
    },
  };
}

function actor(over: Partial<ActorContext> = {}): ActorContext {
  return { person: randomUUID(), permissions: [], regions: [], seasons: [], teams: [], ...over };
}

describe('the bounds of a context', () => {
  test('a permission key holds a hundred characters at most', async () => {
    const { client, sent } = recording();

    await withContext(client, { actor: actor({ permissions: ['a'.repeat(100)] }) }, () =>
      Promise.resolve(),
    );
    await expect(
      withContext(client, { actor: actor({ permissions: ['a'.repeat(101)] }) }, () =>
        Promise.resolve(),
      ),
    ).rejects.toBeInstanceOf(ContextError);

    // Only the accepted context sent anything: begin, the settings, commit.
    expect(sent).toHaveLength(3);
  });

  test.each(['permissions', 'regions', 'seasons', 'teams'] as const)(
    'a list of %s holds two thousand items at most',
    async (list) => {
      const { client, sent } = recording();
      const item = list === 'permissions' ? () => 'key' : () => randomUUID();

      await expect(
        withContext(client, { actor: actor({ [list]: Array.from({ length: 2001 }, item) }) }, () =>
          Promise.resolve(),
        ),
      ).rejects.toBeInstanceOf(ContextError);
      expect(sent).toEqual([]);
    },
  );

  test('every setting is written in every context, the unused ones empty', async () => {
    const { client, sent } = recording();

    await withContext(client, { system: 'digest' }, () => Promise.resolve());

    const values = sent[1]?.[1];
    expect(values).toEqual([
      'platform.person',
      '',
      'platform.system',
      'digest',
      'platform.permissions',
      '',
      'platform.regions',
      '',
      'platform.seasons',
      '',
      'platform.teams',
      '',
      'platform.reason',
      '',
    ]);
  });
});
