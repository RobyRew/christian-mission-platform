/**
 * The words of `role.activated` for the granter of a role (docs/hardening.md, "P4-08 — the owed notices";
 * `activations.ts`): the scope is named in the recipient's language (a season's or a region's name, a team's
 * name, else the organisation), and a delegation of one permission is named by the permission and its role.
 * No database: the client answers the one statement with the rows a test gives, and `sendTemplate` is
 * replaced by a recorder of the calls it gets.
 */
import { describe, expect, test, vi } from 'vitest';

import type { Queryable } from '@platform/db/context';

import { activationScope, tellActivations } from '../src/notices/activations.ts';
import { delegatedText } from '../src/notices/delegations.ts';
import type * as Render from '../src/templates/render.ts';
import type { SendSettings } from '../src/templates/render.ts';

interface Call {
  key: string;
  recipient: string;
  locale: string;
  values: Record<string, string>;
}

const sent = vi.hoisted((): Call[] => []);

vi.mock('../src/templates/render.ts', async (importOriginal) => {
  const original = await importOriginal<typeof Render>();
  return {
    ...original,
    sendTemplate: (_client: Queryable, call: Call): Promise<string> => {
      sent.push(call);
      return Promise.resolve('queued');
    },
  };
});

const SETTINGS: SendSettings = {
  orgName: 'Example Mission',
  allowedOrigins: ['https://app.example.org'],
  replyTo: 'replies@example.org',
  appOrigin: 'https://app.example.org',
};

const BASE = {
  notice: '1',
  given_name: 'Ana',
  locale: 'en',
  email: 'ana@example.org',
  person_given_name: 'Ben',
  person_family_name: 'Example',
  role: 'treasurer',
  permission: null,
  scope_type: 'org',
  season_name: null,
  region_name: null,
  team_name: null,
};

function clientOf(rows: Record<string, unknown>[]): Queryable {
  return { query: () => Promise.resolve({ rows }) };
}

describe('activationScope names where the role is held, in the language of the granter', () => {
  const season = { en: 'Summer Camps', ro: 'Tabere de vară' };
  const region = { en: 'The North', es: 'El Norte' };

  test('a season by the locale, then English; a region the same', () => {
    expect(
      activationScope({ ...BASE, scope_type: 'season', season_name: season }, 'ro', 'Org'),
    ).toBe('Tabere de vară');
    expect(
      activationScope({ ...BASE, scope_type: 'season', season_name: season }, 'es', 'Org'),
    ).toBe('Summer Camps');
    expect(
      activationScope({ ...BASE, scope_type: 'region', region_name: region }, 'es', 'Org'),
    ).toBe('El Norte');
    expect(
      activationScope({ ...BASE, scope_type: 'region', region_name: region }, 'ro', 'Org'),
    ).toBe('The North');
  });

  test('a team by its own name, and the organisation for the organisation or a missing name', () => {
    expect(
      activationScope({ ...BASE, scope_type: 'team', team_name: 'North team' }, 'ro', 'Org'),
    ).toBe('North team');
    expect(activationScope({ ...BASE, scope_type: 'org' }, 'ro', 'Example Mission')).toBe(
      'Example Mission',
    );
    expect(activationScope({ ...BASE, scope_type: 'team' }, 'en', 'Example Mission')).toBe(
      'Example Mission',
    );
  });
});

describe('tellActivations queues role.activated with the role or the permission of the delegation', () => {
  test('a role is named by its own name; a one-permission delegation by the permission and its role', async () => {
    sent.length = 0;
    const queued = await tellActivations(
      clientOf([
        { ...BASE, locale: 'ro' },
        { ...BASE, notice: '2', permission: 'money.view', locale: 'en' },
      ]),
      SETTINGS,
    );
    expect(queued).toBe(2);
    expect(sent.map((call) => call.key)).toEqual(['role.activated', 'role.activated']);
    expect(sent[0]?.values['role']).toBe('Trezorier');
    expect(sent[0]?.locale).toBe('ro');
    expect(sent[1]?.values['role']).toBe(delegatedText('treasurer', 'money.view', 'en'));
    expect(sent[1]?.values['role']).toBe('See the money, a permission of Treasurer');
    expect(sent[1]?.values['scope']).toBe('Example Mission');
    expect(sent[1]?.values['personName']).toBe('Ben Example');
  });

  test('queues nothing for no due notice', async () => {
    sent.length = 0;
    expect(await tellActivations(clientOf([]), SETTINGS)).toBe(0);
    expect(sent).toEqual([]);
  });
});
