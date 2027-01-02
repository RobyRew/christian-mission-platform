// The two pages Access leads to (docs/slices/P1-23.md, section 5; docs/slices/P2-11.md, choices 1 to 10), drawn with
// stand-ins of the store: one role of the role editor, whose boxes are made from the catalogue and the tables, and
// "Someone stands in for me", in the parts of Access. Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { PERMISSION_KEYS } from '@platform/core/access/catalogue';
import { withContext } from '@platform/db/context';
import type * as Context from '@platform/db/context';
import type * as DelegationStore from '@platform/db/delegations';
import {
  type DelegationView,
  readDelegations,
  readDelegationSources,
  revokeDelegation,
} from '@platform/db/delegations';
import type * as DefinitionStore from '@platform/db/role-definitions';
import {
  DefinitionError,
  listRoleDefinitions,
  readStaleGrants,
  setRolePermissions,
} from '@platform/db/role-definitions';
import { translator } from '@platform/i18n';
import type * as SeasonStore from '@platform/season/store';
import { listRegions, listSeasons } from '@platform/season/store';
import { LOGTO_ACR } from '@robyrew/astro-logto';

import StandInPage from '../src/pages/admin/delegations.astro';
import RolePage from '../src/pages/admin/roles/definitions/[role].astro';
import type * as PersonOf from '../src/portal/person.ts';

import {
  definitions,
  holderOf,
  IN_SEASON,
  MADE,
  ORG,
  REGIONS,
  roleOf,
} from './support/access-world.ts';
import { formsOf, tags, textOf } from './support/markup.ts';
import { NOW, settingsLocals, settingsSeason } from './support/season-settings-world.ts';
import { DIRECTOR, personOf, type Someone } from './support/shell-world.ts';

const reads = vi.hoisted((): { who: unknown } => ({ who: undefined }));

vi.mock('../src/portal/person.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof PersonOf>()),
  portalPerson: () => Promise.resolve(personOf(reads.who as Someone)),
}));
vi.mock('@platform/db/context', async (importOriginal) => ({
  ...(await importOriginal<typeof Context>()),
  withContext: vi.fn(),
}));
vi.mock('@platform/db/delegations', async (importOriginal) => ({
  ...(await importOriginal<typeof DelegationStore>()),
  readDelegations: vi.fn(),
  readDelegationSources: vi.fn(),
  revokeDelegation: vi.fn(),
}));
vi.mock('@platform/db/role-definitions', async (importOriginal) => ({
  ...(await importOriginal<typeof DefinitionStore>()),
  listRoleDefinitions: vi.fn(),
  readStaleGrants: vi.fn(),
  setRolePermissions: vi.fn(),
}));
vi.mock('@platform/season/store', async (importOriginal) => ({
  ...(await importOriginal<typeof SeasonStore>()),
  listSeasons: vi.fn(),
  listRegions: vi.fn(),
}));

const ADMIN: Someone = { persona: 'system admin', given: 'Paula', family: 'Cedru' };
const t = translator('en');

/** The coordinator's role of this season, lent to an invented Marin. */
const lent = (number: number, over: Partial<DelegationView> = {}): DelegationView =>
  ({
    id: roleOf(number),
    person: holderOf(number),
    givenName: 'Marin',
    familyName: 'Ulmu',
    role: 'coordinator',
    scope: IN_SEASON,
    permission: null,
    startsAt: new Date('2027-01-10T10:00:00Z'),
    endsAt: new Date('2027-08-20T21:00:00Z'),
    active: true,
    revokedAt: null,
    ...over,
  }) as DelegationView;

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  vi.mocked(withContext).mockImplementation((async (
    pool: { connect: () => Promise<unknown> },
    _context: unknown,
    work: (client: unknown) => Promise<unknown>,
  ) => work(await pool.connect())) as unknown as typeof withContext);
  vi.mocked(listRoleDefinitions).mockImplementation(() =>
    Promise.resolve([...definitions(MADE).values()]),
  );
  vi.mocked(readStaleGrants).mockResolvedValue([]);
  vi.mocked(setRolePermissions).mockResolvedValue({ added: [], removed: [] });
  vi.mocked(listSeasons).mockResolvedValue([settingsSeason()]);
  vi.mocked(listRegions).mockResolvedValue(REGIONS);
  vi.mocked(readDelegationSources).mockResolvedValue([
    {
      id: roleOf(2),
      role: 'coordinator',
      scope: IN_SEASON,
      permissions: ['applications.read', 'teams.manage'],
      endsAt: null,
    },
  ]);
  vi.mocked(readDelegations).mockResolvedValue({ by: [], to: [] });
  vi.mocked(revokeDelegation).mockResolvedValue(undefined);
});

type Page = Parameters<Awaited<ReturnType<typeof AstroContainer.create>>['renderToResponse']>[0];

interface Drawn {
  status: number;
  body: string;
  seeOther: string | undefined;
}

/** `page` at `path`, read or posted to by `who`, a moment after the second sign-in step. */
async function draw(
  page: Page,
  path: string,
  who: Someone,
  params: Record<string, string> = {},
  form?: URLSearchParams,
): Promise<Drawn> {
  reads.who = who;
  const url = new URL(path, 'https://app.example.org');
  const text = form?.toString() ?? '';
  const request =
    form === undefined
      ? new Request(url)
      : new Request(url, {
          method: 'POST',
          body: text,
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            'content-length': String(Buffer.byteLength(text)),
            origin: url.origin,
          },
        });
  const locals = settingsLocals(who);
  const { access } = locals;
  if (access.session === undefined) throw new Error('The world has no session');
  locals.access = {
    ...access,
    session: {
      ...access.session,
      acr: LOGTO_ACR.mfa,
      amr: ['mfa'],
      authenticatedAt: NOW.getTime() - 60_000,
    },
  };
  const container = await AstroContainer.create();
  const answer = await container.renderToResponse(page, {
    request,
    params,
    locals,
    partial: false,
  });
  return { status: answer.status, body: await answer.text(), seeOther: locals.seeOther };
}

describe('one role of the editor', () => {
  const role = (key: string, permissions?: readonly string[]): Promise<Drawn> =>
    draw(
      RolePage,
      `/admin/roles/definitions/${key}`,
      ADMIN,
      { role: key },
      permissions === undefined
        ? undefined
        : new URLSearchParams([
            ['action', 'save'],
            ...permissions.map((each) => ['permission', each]),
          ]),
    );
  const boxes = (markup: string): Map<string, boolean> =>
    new Map(
      tags(markup, 'input')
        .filter(({ attributes }) => attributes.get('name') === 'permission')
        .map(({ attributes }) => [attributes.get('value') ?? '', attributes.has('checked')]),
    );

  test('has a box for every permission of the catalogue, ticked where the role holds it', async () => {
    const { status, body } = await role('treasurer');
    expect(status).toBe(200);
    const drawn = boxes(body);
    expect([...drawn.keys()].sort()).toEqual([...PERMISSION_KEYS].sort());
    const held =
      definitions()
        .get('treasurer')
        ?.grants.map(({ permission }) => permission) ?? [];
    expect(held.length).toBeGreaterThan(0);
    expect(
      [...drawn]
        .filter(([, ticked]) => ticked)
        .map(([key]) => key)
        .sort(),
    ).toEqual([...new Set(held)].sort());
  });

  test('draws the set of the System Admin with nothing to change', async () => {
    const { body } = await role('system_admin');
    expect(boxes(body).size).toBe(0);
    expect(textOf(body)).toContain(t('roleDefs.edit.fixed'));
    expect(body).not.toContain('value="save"');
  });

  test('a saved set is handed to the store as it was posted and leads back to the role', async () => {
    const { seeOther } = await role(MADE.key, ['tasks.manage', 'teams.read']);
    expect(vi.mocked(setRolePermissions).mock.calls[0]?.[2]).toEqual({
      role: MADE.key,
      permissions: ['tasks.manage', 'teams.read'],
    });
    expect(seeOther).toBe(`/admin/roles/definitions/${MADE.key}?done=saved#permissions`);
  });

  test('a refused set is said in a sentence, with the boxes as they were posted', async () => {
    vi.mocked(setRolePermissions).mockRejectedValue(
      new DefinitionError('beyond-granter', 'coordinator'),
    );
    const { status, body, seeOther } = await role(MADE.key, ['teams.read']);
    expect([status, seeOther]).toEqual([409, undefined]);
    expect(textOf(body)).toContain(
      t('roleDefs.refused.beyondGranter', { role: t('roles.role.coordinator') }),
    );
    expect([...boxes(body)].filter(([, ticked]) => ticked)).toEqual([['teams.read', true]]);
  });

  test('a role nobody has is 404', async () => {
    const { status, body } = await role('nobody_has_this');
    expect(status).toBe(404);
    expect(textOf(body)).toContain(t('roleDefs.refused.notFound'));
  });

  test('an added role whose giver holds less than it opens names whom it was given to, and leads to Access', async () => {
    vi.mocked(readStaleGrants).mockResolvedValue([
      {
        id: roleOf(50),
        person: holderOf(5),
        givenName: 'Marin',
        familyName: 'Ulmu',
        scope: IN_SEASON,
      },
    ] as Awaited<ReturnType<typeof readStaleGrants>>);
    const { body } = await role(MADE.key);
    expect(textOf(body)).toContain('Marin Ulmu');
    expect(
      tags(body, 'a').some(({ attributes }) => attributes.get('href') === '/settings/access'),
    ).toBe(true);
  });
});

describe('someone stands in for me', () => {
  const page = (query = '', form?: URLSearchParams): Promise<Drawn> =>
    draw(StandInPage, `/admin/delegations${query}`, DIRECTOR, {}, form);
  const rowsOf = (markup: string): string[] =>
    [...markup.matchAll(/<li\b[^>]*class="ro-person[^>]*>([\s\S]*?)<\/li>/g)].map(([, row]) =>
      textOf(row ?? ''),
    );

  test('has a row for each who stands in now with End, and for whom the reader does without it', async () => {
    vi.mocked(readDelegations).mockResolvedValue({
      by: [lent(40)],
      to: [lent(43, { givenName: 'Teo', familyName: 'Riscal', role: 'treasurer', scope: ORG })],
    });
    const { status, body } = await page();
    expect(status).toBe(200);
    const rows = rowsOf(body);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain(`Marin Ulmu ${t('access.until', { day: '20 Aug 2027' })}`);
    expect(rows[0]).toContain(t('access.standsIn.end'));
    expect(rows[1]).toContain('Teo Riscal');
    expect(rows[1]).not.toContain(t('access.standsIn.end'));
    const end = formsOf(body).filter(({ markup }) => markup.includes('value="revoke"'));
    expect(end).toHaveLength(1);
    expect(end[0]?.markup).toContain(roleOf(40));
  });

  test('what is over, taken back or past its day, is folded under what stands and has no End', async () => {
    vi.mocked(readDelegations).mockResolvedValue({
      by: [
        lent(41, { revokedAt: new Date('2027-02-02T10:00:00Z') }),
        lent(42, { endsAt: new Date('2027-03-01T22:00:00Z') }),
      ],
      to: [],
    });
    const { body } = await page();
    const folded = /<details class="ro-over"[^>]*>([\s\S]*?)<\/details>/.exec(body)?.[1] ?? '';
    expect(rowsOf(folded)).toHaveLength(2);
    expect(rowsOf(body)).toHaveLength(2);
    expect(body).not.toContain('value="revoke"');
  });

  test('one who has no second step yet is said to be waiting', async () => {
    vi.mocked(readDelegations).mockResolvedValue({ by: [lent(40, { active: false })], to: [] });
    expect(rowsOf((await page()).body)[0]).toContain(t('roles.state.waiting'));
  });

  test('one that rests says so to whoever stands in, and not why', async () => {
    vi.mocked(readDelegations).mockResolvedValue({
      by: [],
      to: [lent(43, { rests: true }), lent(44, { rests: false })],
    });
    const rows = rowsOf((await page()).body);
    expect(rows[0]).toContain(t('access.standsIn.rests'));
    expect(rows[1]).not.toContain(t('access.standsIn.rests'));
    expect(rows[0]).not.toMatch(/suspen/i);
  });

  test('offers the roles the reader holds, whole or by one permission, and a sentence to whoever holds none', async () => {
    const { body } = await page();
    const field = /<select\b[^>]*id="delegate-what"[^>]*>([\s\S]*?)<\/select>/.exec(body)?.[1];
    expect(
      tags(field ?? '', 'option').map(({ attributes }) => attributes.get('value') ?? ''),
    ).toEqual(['', roleOf(2), `${roleOf(2)}:applications.read`, `${roleOf(2)}:teams.manage`]);
    vi.mocked(readDelegationSources).mockResolvedValue([]);
    const none = await page();
    expect(none.body).not.toContain('id="delegate-what"');
    expect(textOf(none.body)).toContain(t('delegations.give.none'));
  });

  test('End is posted here and comes back with what was done', async () => {
    const { seeOther } = await page('', new URLSearchParams({ action: 'revoke', id: roleOf(40) }));
    expect(vi.mocked(revokeDelegation).mock.calls[0]?.[2]).toEqual({ id: roleOf(40) });
    expect(seeOther).toBe('/admin/delegations?done=revoke');
    expect(textOf((await page('?done=revoke')).body)).toContain(t('delegations.done.revoke'));
  });

  test('a form with faults is drawn again with what was typed, each fault beside its field', async () => {
    const { status, body } = await page(
      '',
      new URLSearchParams({
        action: 'delegate',
        what: roleOf(99),
        email: 'not an address',
        start: '',
        end: '2027-01-01',
      }),
    );
    expect(status).toBe(422);
    const inputs = new Map(
      tags(body, 'input').map(({ attributes }) => [attributes.get('id'), attributes]),
    );
    expect(inputs.get('delegate-email')?.get('value')).toBe('not an address');
    expect(inputs.get('delegate-email')?.get('aria-describedby')).toContain('delegate-email-fault');
    expect(inputs.get('delegate-end')?.get('aria-invalid')).toBe('true');
    expect(textOf(body)).toContain(t('delegations.fault.what'));
  });
});
