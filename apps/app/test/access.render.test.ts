// docs/slices/P1-23.md, sections 4 and 5 ("Settings of the organisation, Access"): who is always in the office and what
// each holds, the season's own under them, Give access with a line of what a role opens, the table of what each role may
// do, whoever stands in now, and the same parts in the settings of a season. Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { PERMISSION_KEYS } from '@platform/core/access/catalogue';
import { PLACES } from '@platform/core/access/harness';
import { withContext } from '@platform/db/context';
import type * as Context from '@platform/db/context';
import type * as InvitationStore from '@platform/db/invitations';
import { listOpenInvitations } from '@platform/db/invitations';
import type * as RoleStore from '@platform/db/roles';
import { listAssignments, readRoleDefinitions } from '@platform/db/roles';
import { translator } from '@platform/i18n';
import type * as SeasonStore from '@platform/season/store';
import { getSeason, listRegions, listSeasons } from '@platform/season/store';
import type * as LeadsStore from '@platform/season/teams/leads';
import { leadersOf } from '@platform/season/teams/leads';

import OldRolesPage from '../src/pages/admin/roles/index.astro';
import OldTablePage from '../src/pages/admin/roles/definitions/index.astro';
import OldSeasonRolesPage from '../src/pages/admin/seasons/[season]/roles.astro';
import RunsPage from '../src/pages/season/roles.astro';
import AccessPage from '../src/pages/settings/access/index.astro';
import TablePage from '../src/pages/settings/access/roles.astro';
import type * as PersonOf from '../src/portal/person.ts';

import {
  definitions,
  held,
  holderOf,
  INVITED,
  invitation,
  LEADERS,
  MADE,
  named,
  READER,
  REGIONS,
  roleOf,
  standing,
  TAKEN_BACK,
} from './support/access-world.ts';
import { decoded, formsOf, tags, textOf } from './support/markup.ts';
import { NOW, SEASON_ID, settingsLocals, settingsSeason } from './support/season-settings-world.ts';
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
vi.mock('@platform/db/roles', async (importOriginal) => ({
  ...(await importOriginal<typeof RoleStore>()),
  listAssignments: vi.fn(),
  readRoleDefinitions: vi.fn(),
}));
vi.mock('@platform/db/invitations', async (importOriginal) => ({
  ...(await importOriginal<typeof InvitationStore>()),
  listOpenInvitations: vi.fn(),
}));
vi.mock('@platform/season/store', async (importOriginal) => ({
  ...(await importOriginal<typeof SeasonStore>()),
  getSeason: vi.fn(),
  listSeasons: vi.fn(),
  listRegions: vi.fn(),
}));
vi.mock('@platform/season/teams/leads', async (importOriginal) => ({
  ...(await importOriginal<typeof LeadsStore>()),
  leadersOf: vi.fn(),
}));

const ADMIN: Someone = { persona: 'system admin', given: 'Paula', family: 'Cedru' };
const TREASURER: Someone = {
  persona: 'treasurer of the organisation',
  given: 'Teo',
  family: 'Riscal',
};
const OF_SEASON: Someone = {
  persona: 'coordinator of season A',
  given: 'Irina',
  family: 'Salcie',
};

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  reads.who = DIRECTOR;
  // The names of whoever holds something: every other statement is answered by the world of the frame.
  vi.mocked(withContext).mockImplementation((async (
    pool: { connect: () => Promise<{ query: (text: string) => Promise<unknown> }> },
    _context: unknown,
    work: (client: unknown) => Promise<unknown>,
  ) => {
    const client = await pool.connect();
    return work({
      query: (text: string) =>
        /\bfrom person p where p\.id = any\b/.test(text)
          ? Promise.resolve({ rows: named(), rowCount: named().length })
          : client.query(text),
    });
  }) as unknown as typeof withContext);
  // As the store does: of one season, those held in it.
  vi.mocked(listAssignments).mockImplementation((_pool, _actor, { season }) =>
    Promise.resolve(
      standing().filter(
        ({ scope }) => season === undefined || (scope.type === 'season' && scope.id === season),
      ),
    ),
  );
  vi.mocked(listOpenInvitations).mockResolvedValue([invitation()]);
  vi.mocked(readRoleDefinitions).mockResolvedValue(definitions());
  vi.mocked(getSeason).mockResolvedValue(settingsSeason());
  vi.mocked(listSeasons).mockResolvedValue([settingsSeason()]);
  vi.mocked(listRegions).mockResolvedValue(REGIONS);
  vi.mocked(leadersOf).mockResolvedValue(LEADERS);
});

const ORIGIN = 'https://app.example.org';

interface Drawn {
  status: number;
  body: string;
  seeOther: string | undefined;
}

type Page = Parameters<Awaited<ReturnType<typeof AstroContainer.create>>['renderToResponse']>[0];

async function draw(
  page: Page,
  path: string,
  {
    who = DIRECTOR,
    params = {},
    body,
  }: { who?: Someone; params?: Record<string, string>; body?: Record<string, string> } = {},
): Promise<Drawn> {
  reads.who = who;
  const url = new URL(path, ORIGIN);
  const text = body === undefined ? undefined : new URLSearchParams(body).toString();
  const request =
    text === undefined
      ? new Request(url)
      : new Request(url, {
          method: 'POST',
          body: text,
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            'content-length': String(Buffer.byteLength(text)),
            origin: ORIGIN,
          },
        });
  const locals = settingsLocals(who);
  const container = await AstroContainer.create();
  const answer = await container.renderToResponse(page, {
    request,
    params,
    locals,
    partial: false,
  });
  return { status: answer.status, body: await answer.text(), seeOther: locals.seeOther };
}

const t = translator('en');
const ACCESS = '/settings/access';
const access = (query = '', who: Someone = DIRECTOR): Promise<Drawn> =>
  draw(AccessPage, `${ACCESS}${query}`, { who });
const runs = (query = '', who: Someone = DIRECTOR): Promise<Drawn> =>
  draw(RunsPage, `/season/roles?season=${SEASON_ID}${query}`, { who });

/** The rows of the list under the heading `title`, each by its text. */
function rowsUnder(markup: string, title: string): string[] {
  const part = [
    ...markup.matchAll(/<section\b[^>]*aria-labelledby[^>]*>([\s\S]*?)<\/section>/g),
  ].find(
    ([, inside]) => textOf(/<h2\b[^>]*>([\s\S]*?)<\/h2>/.exec(inside ?? '')?.[1] ?? '') === title,
  )?.[1];
  return [...(part ?? '').matchAll(/<li\b[^>]*class="ro-person[^>]*>([\s\S]*?)<\/li>/g)].map(
    ([, row]) => textOf(row ?? ''),
  );
}
const ONLY = t('access.only', { season: 'Summer Camps 2027' });

/** The radios of the field `name`: value, whether it is chosen, and what stands beside it. */
function choicesOf(markup: string, name: string): Map<string, string> {
  return new Map(
    [...markup.matchAll(/<label\b[^>]*>([\s\S]*?)<\/label>/g)].flatMap(([, inside = '']) => {
      const input = tags(inside, 'input').find(
        ({ attributes }) => attributes.get('name') === name && attributes.get('type') === 'radio',
      );
      return input === undefined
        ? []
        : [[input.attributes.get('value') ?? '', textOf(inside)] as const];
    }),
  );
}
const linksOf = (markup: string): string[] =>
  tags(markup, 'a').map(({ attributes }) => attributes.get('href') ?? '');

describe('always in the office', () => {
  test('is a row a person: the reader first, then the highest role first, with the role and since when or for which region', async () => {
    const { status, body } = await access();
    expect(status).toBe(200);
    const rows = rowsUnder(body, t('access.office'));
    expect(rows.map((row) => row.split(' ').slice(1, 3).join(' '))).toEqual([
      'Mircea Exemplu',
      'Paula Cedru',
      'Teo Riscal',
      'Berta Olmo',
      'Ioan Frunză',
      'Vera Arroyal',
      // The one who was invited, by the first letter of the address.
      expect.stringMatching(/^@example\.org /),
    ]);
    expect(rows[0]).toContain(`${t('access.you')} ${t('roles.role.director')}`);
    expect(rows[2]).toContain(t('access.since', { year: '2025' }));
    expect(rows[4]).toContain(`Romania ${t('roles.role.regional_coordinator')}`);
    expect(rows[6]).toContain(t('access.invited', { day: '20 Jun 2027' }));
    // Whoever has something for a season alone is under the season, and what was lent is with whoever stands in.
    expect(rows.join(' ')).not.toContain('Irina Salcie');
    expect(rows.join(' ')).not.toContain('Ana Marin');
  });

  test('says of the second step in words whether it is there', async () => {
    const rows = rowsUnder((await access()).body, t('access.office'));
    const missing = `${t('access.second')}: ${t('access.second.missing')}`;
    const on = `${t('access.second')}: ${t('access.second.on')}`;
    expect(rows.filter((row) => row.includes(missing)).map((row) => row.split(' ')[1])).toEqual([
      'Berta',
      'Vera',
    ]);
    expect(rows.filter((row) => row.includes(on))).toHaveLength(4);
  });

  test('a person with two roles is one row, the highest role first', async () => {
    vi.mocked(listAssignments).mockResolvedValue([
      held(1),
      held(2, { person: holderOf(1), role: 'treasurer' }),
    ]);
    const rows = rowsUnder((await access()).body, t('access.office'));
    expect(rows.filter((row) => row.includes('Ana Exemplu'))).toHaveLength(1);
    expect(rows.find((row) => row.includes('Ana Exemplu'))).toMatch(
      new RegExp(`${t('roles.role.treasurer')}.*${t('roles.role.editor')}`),
    );
  });

  test('of somebody with several roles each role says its own region, last day or year', async () => {
    const until = new Date('2027-09-01T00:00:00Z');
    vi.mocked(listAssignments).mockResolvedValue([
      held(1),
      held(2, { person: holderOf(1), role: 'treasurer', endsAt: until }),
      held(3, {
        person: holderOf(3),
        givenName: 'Ioan',
        role: 'regional_coordinator',
        scope: { type: 'region', id: PLACES.regionA },
        endsAt: until,
      }),
    ]);
    const rows = rowsUnder((await access()).body, t('access.office'));
    const last = t('access.until', { day: '31 Aug 2027' });
    // The day is the treasurer's: the other role has none.
    expect(rows.find((row) => row.includes('Ana Exemplu'))).toContain(
      `Ana Exemplu ${t('roles.role.treasurer')} ${last} ${t('roles.role.editor')} ${t('access.since', { year: '2024' })}`,
    );
    // Of a role with a region and a last day both are said.
    expect(rows.find((row) => row.includes('Ioan Exemplu'))).toContain(`Romania ${last}`);
  });

  test('of the reader the last day is said too, and not since when', async () => {
    vi.mocked(listAssignments).mockResolvedValue([
      held(1, { person: READER, role: 'director', endsAt: new Date('2027-09-01T00:00:00Z') }),
    ]);
    const own = async (): Promise<string | undefined> =>
      rowsUnder((await access()).body, t('access.office'))[0];
    expect(await own()).toContain(t('access.until', { day: '31 Aug 2027' }));
    vi.mocked(listAssignments).mockResolvedValue([held(1, { person: READER, role: 'director' })]);
    expect(await own()).toMatch(new RegExp(`${t('access.you')} ${t('roles.role.director')}`));
  });

  test('one System Admin alone is said, with the way to a second for whoever may give it', async () => {
    const director = await access();
    expect(textOf(director.body)).toContain(t('access.lone'));
    expect(textOf(director.body)).not.toContain(t('access.lone.add'));
    const admin = await access('', ADMIN);
    expect(textOf(admin.body)).toContain(t('access.lone.add'));
    expect(linksOf(admin.body)).toContain(`${ACCESS}?give=1&role=system_admin`);
    vi.mocked(listAssignments).mockResolvedValue([
      ...standing(),
      held(10, { givenName: 'Dan', familyName: 'Exemplu', role: 'system_admin' }),
    ]);
    expect(textOf((await access('', ADMIN)).body)).not.toContain(t('access.lone'));
    // One who has no second step yet opens nothing: still one alone, and nobody is asked for a third.
    vi.mocked(listAssignments).mockResolvedValue([
      ...standing(),
      held(10, { givenName: 'Dan', role: 'system_admin', waiting: true, active: false }),
    ]);
    const waits = textOf((await access('', ADMIN)).body);
    expect(waits).toContain(t('access.lone'));
    expect(waits).not.toContain(t('access.lone.add'));
  });
});

describe('only for a season', () => {
  test('its people stand under its name with the way to its settings, and who leads which team', async () => {
    const { body } = await access();
    const rows = rowsUnder(body, ONLY);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain(`Irina Salcie ${t('roles.role.coordinator')}`);
    expect(rows[1]).toMatch(/Iris Pădure leads Trei Fântâni$/);
    expect(rows[2]).toMatch(/Radu Câmpie leads Livada Veche$/);
    expect(linksOf(body)).toContain(`/season/roles?season=${SEASON_ID}`);
  });

  test('a season nobody was given anything for says so', async () => {
    vi.mocked(listAssignments).mockResolvedValue([held(1)]);
    vi.mocked(listOpenInvitations).mockResolvedValue([]);
    vi.mocked(leadersOf).mockResolvedValue([]);
    const { body } = await access();
    expect(rowsUnder(body, ONLY)).toEqual([]);
    expect(textOf(body)).toContain(`${ONLY} ${t('access.seasonSettings')} ${t('access.nobody')}`);
  });

  test('a row of somebody who leads leads nowhere: leaders are made in Teams', async () => {
    const { body } = await access();
    const row = /<li class="ro-person ro-person--leads">([\s\S]*?)<\/li>/.exec(body)?.[1] ?? '';
    expect(row).toContain('Iris');
    expect(row).not.toMatch(/<a\b|<button\b|<form\b/);
  });
});

describe('Give access', () => {
  const GIVES = ['coordinator', 'treasurer', 'regional_coordinator', 'editor'];

  test('offers what the reader may give and nothing else, each with the line the matrix makes of it', async () => {
    const director = choicesOf((await access('?give=1')).body, 'role');
    expect([...director.keys()].sort()).toEqual([...GIVES].sort());
    expect(director.get('coordinator')).toBe(
      `${t('roles.role.coordinator')} People, teams, money and more`,
    );
    const admin = choicesOf((await access('?give=1', ADMIN)).body, 'role');
    expect([...admin.keys()].sort()).toEqual([...GIVES, 'director', 'system_admin'].sort());
    expect(admin.get('system_admin')).toBe(
      `${t('roles.role.system_admin')} ${t('access.line.everything')}`,
    );
    expect(admin.get('director')).toBe(`${t('roles.role.director')} ${t('access.line.butServer')}`);
    // A leader of a team is made in Teams.
    for (const offered of [director, admin]) {
      expect(offered.has('team_leader')).toBe(false);
      expect(offered.has('assistant_leader')).toBe(false);
    }
  });

  test('a role that was added is offered, with the line of its permissions', async () => {
    vi.mocked(readRoleDefinitions).mockResolvedValue(definitions(MADE));
    const offered = choicesOf((await access('?give=1', ADMIN)).body, 'role');
    // It is held in one season alone, so nothing is asked and its row says which.
    const only = t('access.long.season', { season: 'Summer Camps 2027' });
    expect(offered.get(MADE.key)).toBe(`Kitchen lead Tasks ${only}`);
    expect(offered.get('treasurer')).not.toContain(only);
    // Beside those of a season or a region, after the platform's own, and before those of the whole organisation.
    expect([...offered.keys()]).toEqual([
      ...['coordinator', 'treasurer', 'regional_coordinator', MADE.key],
      ...['editor', 'director', 'system_admin'],
    ]);
  });

  test('asks how long: only this season, always, or until a day', async () => {
    const { body } = await access('?give=1');
    expect(choicesOf(body, 'long')).toEqual(
      new Map([
        ['season', t('access.long.season', { season: 'Summer Camps 2027' })],
        ['always', t('access.long.always')],
        ['day', t('access.long.day')],
      ]),
    );
    const form = formsOf(body).find(({ markup }) => markup.includes('value="grant"'));
    expect(form?.attributes.get('action')).toBe('/admin/roles');
    // On a season's own page the season is said already.
    const own = await runs('&give=1');
    expect(choicesOf(own.body, 'long').size).toBe(0);
    expect(own.body).toContain(`name="scope" value="season:${SEASON_ID}"`);
  });

  test('the person is chosen among those who hold something, and whoever is typed is looked for', async () => {
    const { body } = await access('?give=1');
    const field = /<select\b[^>]*id="grant-person"[^>]*>([\s\S]*?)<\/select>/.exec(body)?.[1] ?? '';
    expect(textOf(field)).toContain('Teo Riscal');
    // Nobody gives a role to themselves.
    expect(field).not.toContain(READER);
    expect(decoded(body)).toContain(`/admin/complete/access?season=${SEASON_ID}`);
  });

  test('is not there for whoever gives nothing', async () => {
    const drawn = await access('?give=1', TREASURER);
    expect(drawn.body).not.toContain('id="grant"');
  });
});

describe('one role somebody holds', () => {
  const open = (number: number, who?: Someone): Promise<Drawn> =>
    access(`?open=${roleOf(number)}`, who);

  test('says who gave it, since when and why, with its last day and the way to take it back', async () => {
    const { body } = await open(3);
    const sheet = textOf(/<dl class="ro-facts">([\s\S]*?)<\/dl>/.exec(body)?.[1] ?? '');
    expect(sheet).toContain(`${t('access.fact.by')} Mircea Exemplu`);
    expect(sheet).toContain(`${t('access.fact.reason')} Keeps the books`);
    expect(body).toMatch(/name="action" value="end"/);
    expect(body).toMatch(/name="action" value="revoke"/);
  });

  test('is read alone where the reader may not change it: their own, and one above theirs', async () => {
    // Nobody stands in for anybody here, whose End would post the same act.
    vi.mocked(listAssignments).mockResolvedValue(
      standing().filter((view) => view.delegatedFrom === null),
    );
    for (const number of [1, 2]) {
      const { body } = await open(number);
      expect(body, String(number)).toContain(`id="assignment-${roleOf(number)}"`);
      expect(body, String(number)).not.toMatch(/name="action" value="(end|revoke)"/);
    }
  });

  test('has one form of each name, for whoever goes from form to form', async () => {
    for (const body of [(await open(3)).body, (await access(`?open=${INVITED}`)).body]) {
      const named = formsOf(body)
        .map(({ attributes }) => attributes.get('aria-labelledby'))
        .filter((name) => name !== undefined);
      expect(named.length).toBeGreaterThan(0);
      expect(new Set(named).size).toBe(named.length);
    }
  });

  test('of a season opens on the page of the season', async () => {
    expect((await open(7)).body).not.toContain(`id="assignment-${roleOf(7)}"`);
    expect((await runs(`&open=${roleOf(7)}`)).body).toContain(`id="assignment-${roleOf(7)}"`);
  });
});

test('whoever stands in for somebody has a row with End, and is not among those who hold the role', async () => {
  const { body } = await access();
  const rows = rowsUnder(body, t('access.standsIn'));
  expect(rows).toHaveLength(1);
  expect(rows[0]).toContain('Ana Marin');
  expect(rows[0]).toContain(t('access.standsIn.until', { name: 'Teo Riscal', day: '19 Jun 2027' }));
  expect(rows[0]).toContain(t('access.standsIn.end'));
  const form = formsOf(body).find(({ markup }) => markup.includes(roleOf(8)));
  expect(form?.attributes.get('action')).toBe('/admin/roles');
  expect(form?.markup).toContain('value="revoke"');
});

test('a stand-in that rests says so and not why, and can still be ended', async () => {
  expect(rowsUnder((await access()).body, t('access.standsIn'))[0]).not.toContain(
    t('access.standsIn.rests'),
  );
  vi.mocked(listAssignments).mockResolvedValue(
    standing().map((view) => ({ ...view, rests: view.delegatedFrom !== null })),
  );
  const { body } = await access();
  const [row] = rowsUnder(body, t('access.standsIn'));
  expect(row).toContain(t('access.standsIn.rests'));
  expect(row).not.toMatch(/suspen/i);
  expect(row).toContain(t('access.standsIn.end'));
  // It is said of the delegation alone: the roles that were given stand as they did.
  expect(body.split(t('access.standsIn.rests'))).toHaveLength(2);
});

test('whoever stands in for a role of one season is ended on Access by the page of that season', async () => {
  vi.mocked(listAssignments).mockResolvedValue([
    ...standing(),
    held(11, {
      givenName: 'Sorina',
      familyName: 'Exemplu',
      role: 'treasurer',
      scope: { type: 'season', id: SEASON_ID },
      delegatedFrom: roleOf(12),
      grantedBy: holderOf(3),
    }),
  ]);
  const { body } = await access();
  const row = rowsUnder(body, t('access.standsIn')).find((each) => each.includes('Sorina'));
  expect(row).toContain(t('access.standsIn.end'));
  const form = formsOf(body).find(({ markup }) => markup.includes(roleOf(11)));
  expect(form?.attributes.get('action')).toBe(`/admin/seasons/${SEASON_ID}/roles`);
  // Whoever may change no role is given no End.
  const reader = await access('', TREASURER);
  expect(formsOf(reader.body).filter(({ markup }) => markup.includes('"revoke"'))).toEqual([]);
});

test('what is over stands under the list when it is asked for, with who took it back', async () => {
  vi.mocked(listAssignments).mockResolvedValue([...standing(), TAKEN_BACK]);
  const plain = await access();
  expect(textOf(plain.body)).not.toContain('Costin');
  expect(linksOf(plain.body)).toContain(`${ACCESS}?all=1`);
  const rows = rowsUnder((await access('?all=1')).body, t('access.past'));
  expect(rows).toHaveLength(1);
  expect(rows[0]).toContain(t('access.past.taken', { name: 'Paula Cedru', day: '5 May 2027' }));
});

describe('what each role may do', () => {
  const table = (query = '', who: Someone = DIRECTOR): Promise<Drawn> =>
    draw(TablePage, `/settings/access/roles${query}`, { who });
  const heads = (markup: string): string[] =>
    [...markup.matchAll(/<th scope="col"[^>]*>([\s\S]*?)<\/th>/g)].map(([, head]) =>
      textOf(head ?? ''),
    );

  test('is a row a permission and a column a role, and a role that was added is one column more', async () => {
    const before = await table();
    expect(before.status).toBe(200);
    vi.mocked(readRoleDefinitions).mockResolvedValue(definitions(MADE));
    const after = await table();
    expect(heads(after.body)).toHaveLength(heads(before.body).length + 1);
    expect(heads(after.body).join('|')).toContain('Kitchen lead');
    const rows = [...after.body.matchAll(/<th scope="row"[^>]*>([\s\S]*?)<\/th>/g)];
    expect(rows).toHaveLength(PERMISSION_KEYS.length);
  });

  test('its cells are said in words beside the ticks', async () => {
    const { body } = await table();
    const row = [...body.matchAll(/<tr>([\s\S]*?)<\/tr>/g)]
      .map(([, inside]) => inside ?? '')
      .find((inside) => inside.includes(t('roles.permission.system.manage')));
    const cells = [...(row ?? '').matchAll(/<td>([\s\S]*?)<\/td>/g)].map(([, cell]) =>
      textOf(cell ?? ''),
    );
    expect(cells.filter((cell) => cell === t('access.cell.yes'))).toHaveLength(1);
    expect(new Set(cells)).toEqual(new Set([t('access.cell.yes'), t('access.cell.no')]));
  });

  test('leads to the editor of a role for whoever may change roles alone', async () => {
    const editor = '/admin/roles/definitions/';
    const director = await table('?add=1');
    expect(linksOf(director.body).some((href) => href.startsWith(editor))).toBe(false);
    expect(director.body).not.toContain('id="add-role"');
    const admin = await table('?add=1', ADMIN);
    expect(linksOf(admin.body)).toContain(`${editor}treasurer`);
    expect(admin.body).toContain('id="add-role"');
  });
});

describe('who runs it', () => {
  test('is the season’s own people and nobody of the organisation', async () => {
    const { status, body } = await runs();
    expect(status).toBe(200);
    expect(vi.mocked(listAssignments).mock.calls.at(-1)?.[2]).toMatchObject({ season: SEASON_ID });
    expect(textOf(body)).toContain('Irina Salcie');
    expect(textOf(body)).toMatch(/Iris Pădure leads Trei Fântâni/);
    expect(textOf(body)).not.toContain('Teo Riscal');
  });

  test('opens for whoever runs that season, who gives the role of its treasurer and no other', async () => {
    const { status, body } = await runs('&give=1', OF_SEASON);
    expect(status).toBe(200);
    expect(textOf(body)).toContain('Irina Salcie');
    expect([...choicesOf(body, 'role').keys()]).toEqual(['treasurer']);
  });
});

describe('a team is a secret until the office opens it (P1-24, 2.3)', () => {
  test('nobody who may not read the teams is told who leads one, and it is not asked for them', async () => {
    const editorOfRoles: Someone = {
      persona: 'regional coordinator of region A',
      given: 'Ioan',
      family: 'Frunză',
    };
    vi.mocked(leadersOf).mockClear();
    for (const [page, path] of [
      [AccessPage, ACCESS],
      [RunsPage, `/season/roles?season=${SEASON_ID}`],
    ] as const) {
      const { body } = await draw(page, path, { who: editorOfRoles });
      expect(textOf(body)).not.toContain('Trei Fântâni');
    }
    expect(leadersOf).not.toHaveBeenCalled();
  });
});

describe('the addresses of before', () => {
  test('lead on in one step', async () => {
    const at = `/admin/seasons/${SEASON_ID}/roles`;
    const params = { season: SEASON_ID };
    expect((await draw(OldRolesPage, '/admin/roles')).seeOther).toBe(ACCESS);
    expect((await draw(OldRolesPage, `/admin/roles?open=${INVITED}`)).seeOther).toBe(
      `${ACCESS}?open=${INVITED}`,
    );
    expect((await draw(OldSeasonRolesPage, at, { params })).seeOther).toBe(
      `/season/roles?season=${SEASON_ID}`,
    );
    expect((await draw(OldTablePage, '/admin/roles/definitions', { who: ADMIN })).seeOther).toBe(
      '/settings/access/roles',
    );
  });
});

test('a list that could not be read says so, and answers 500', async () => {
  vi.mocked(listAssignments).mockRejectedValue(new Error('the database is away'));
  const { status, body } = await access();
  expect(status).toBe(500);
  expect(textOf(body)).toContain(t('error.server.text'));
});

test('the languages say it in their own words', async () => {
  for (const [locale, heading] of [
    ['ro', 'access.office'],
    ['es', 'access.office'],
  ] as const) {
    const { body } = await access(`?lang=${locale}`);
    expect(rowsUnder(body, translator(locale)(heading)), locale).toHaveLength(7);
  }
});
