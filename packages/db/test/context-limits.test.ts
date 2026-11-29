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
      'platform.purpose',
      '',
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
      'platform.conditions',
      '',
    ]);
  });

  // docs/slices/P1-02.md, decision 22: a context says which permission it was made for.
  test('the permission an actor context was made for is written, and none when it names none', async () => {
    const actor = {
      person: '5ca1e001-0000-4000-8000-000000000001',
      permissions: [],
      regions: [],
      seasons: ['5ca1e001-0000-4000-8000-0000000000a1'],
      teams: [],
    };
    const written = async (purpose: string | undefined): Promise<unknown> => {
      const { client, sent } = recording();
      await withContext(client, { actor: { ...actor, purpose } }, () => Promise.resolve());
      const values = sent[1]?.[1] as string[] | undefined;
      return values?.[values.indexOf('platform.purpose') + 1];
    };

    expect(await written('roles.assign')).toBe('roles.assign');
    expect(await written('')).toBe('');
    expect(await written(undefined)).toBe('');
  });

  test.each([
    'Roles.Assign',
    'roles assign',
    'roles.assign,money.view',
    "x'; select 1",
    'a'.repeat(101),
  ])(
    'a permission out of form as the purpose of a context is refused before anything is sent: %j',
    async (purpose) => {
      const { client, sent } = recording();
      await expect(
        withContext(
          client,
          {
            actor: {
              person: '5ca1e001-0000-4000-8000-000000000001',
              purpose,
              permissions: [],
              regions: [],
              seasons: [],
              teams: [],
            },
          },
          () => Promise.resolve(),
        ),
      ).rejects.toBeInstanceOf(ContextError);
      expect(sent).toEqual([]);
    },
  );

  test('the conditions of an actor are written joined by commas, and none when it names none', async () => {
    const PERSON = '5ca1e001-0000-4000-8000-000000000001';
    const actor = {
      person: PERSON,
      permissions: ['inbox.manage'],
      regions: [],
      seasons: [],
      teams: [],
    };
    const written = async (conditions: string[] | undefined): Promise<unknown> => {
      const { client, sent } = recording();
      await withContext(client, { actor: { ...actor, conditions } }, () => Promise.resolve());
      const values = sent[1]?.[1] as string[] | undefined;
      return values?.[values.indexOf('platform.conditions') + 1];
    };

    expect(await written(['addressed_to_actor', 'season_not_archived'])).toBe(
      'addressed_to_actor,season_not_archived',
    );
    expect(await written([])).toBe('');
    expect(await written(undefined)).toBe('');
  });

  test.each([
    ['a comma', ['a,b']],
    ['a capital letter', ['Addressed']],
    ['a space', ['addressed to actor']],
    ['a quote', ["addressed'"]],
    ['nothing in it', ['']],
    ['more than sixty characters', ['a'.repeat(61)]],
    ['more than twenty of them', Array.from({ length: 21 }, (_, index) => `c${String(index)}`)],
  ])('a condition with %s is refused before any query', async (_, conditions) => {
    const { client, sent } = recording();
    const actor = {
      person: '5ca1e001-0000-4000-8000-000000000001',
      permissions: [],
      regions: [],
      seasons: [],
      teams: [],
      conditions,
    };

    await expect(withContext(client, { actor }, () => Promise.resolve())).rejects.toBeInstanceOf(
      ContextError,
    );
    expect(sent).toEqual([]);
  });
});
