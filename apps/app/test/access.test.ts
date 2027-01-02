// What Access is put together from (docs/slices/P1-23.md, section 5), as far as it needs no page: the line of what a
// role opens and the table of what each may do, both made from the matrix of permissions; who is always in the office
// and who has something for a season alone; and what the sheet asks of a role. The page is in access.render.test.ts.
import { describe, expect, test } from 'vitest';

import { PERMISSION_KEYS, ROLE_KEYS } from '@platform/core/access/catalogue';
import type { RoleDefinition } from '@platform/core/access/definitions';
import { LOCALES, translator } from '@platform/i18n';

import { asksOf } from '../src/components/roles/actions.ts';
import { AREAS, permissionTable, roleLine } from '../src/components/roles/lines.ts';
import { accessRows } from '../src/components/roles/rows.ts';

import {
  definitions,
  held,
  holderOf,
  IN_SEASON,
  invitation,
  MADE,
  ORG,
  READER,
  roleOf,
  standing,
  TAKEN_BACK,
} from './support/access-world.ts';
import { NOW, SEASON_ID } from './support/season-settings-world.ts';

const t = translator('en');
const ROLES = definitions();
const roleNamed = (key: string): RoleDefinition => {
  const role = ROLES.get(key);
  if (role === undefined) throw new Error(`No role ${key}`);
  return role;
};
const without = (key: string, ...gone: string[]): RoleDefinition => ({
  ...roleNamed(key),
  grants: roleNamed(key).grants.filter(({ permission }) => !gone.includes(permission)),
});

describe('the line of a role', () => {
  const line = (role: RoleDefinition): string => roleLine(t, 'en', role);

  test('names what the role opens, at most four things', () => {
    expect(line(roleNamed('system_admin'))).toBe('Everything');
    expect(line(roleNamed('director'))).toBe('Everything but the server');
    expect(line(roleNamed('coordinator'))).toBe('People, teams, money and more');
    expect(line(roleNamed('treasurer'))).toBe('Expenses, contributions and cash');
    for (const key of ROLE_KEYS) expect(line(roleNamed(key)), key).not.toBe('');
  });

  test('follows the permissions the role holds, so a change in the editor changes it', () => {
    expect(line(without('treasurer', 'advances.record'))).toBe('Expenses and contributions');
    expect(line(without('system_admin', 'money.view'))).not.toBe('Everything');
    expect(line(MADE)).toBe('Tasks');
    expect(line({ ...MADE, grants: [] })).toBe('Nothing yet');
  });

  test('of a role held in regions alone says one region', () => {
    expect(line(roleNamed('regional_coordinator'))).toMatch(/ of one region$/);
  });

  test('leaves out what reaches somebody only because it is sent to them', () => {
    const addressed = roleNamed('regional_coordinator').grants.filter(({ conditions }) =>
      conditions.includes('addressed_to_actor'),
    );
    expect(addressed.length).toBeGreaterThan(0);
    expect(line({ ...MADE, grants: addressed })).toBe('Nothing yet');
  });

  test('is written in every language', () => {
    const lines = LOCALES.map((locale) =>
      roleLine(translator(locale), locale, roleNamed('coordinator')),
    );
    expect(new Set(lines).size).toBe(LOCALES.length);
  });
});

describe('the table of what each role may do', () => {
  test('has every permission once, under its part of the work', () => {
    const parts = permissionTable([...ROLES.values()]);
    expect(parts.map(({ area }) => area)).toEqual([...AREAS]);
    const listed = parts.flatMap(({ rows }) => rows.map(({ permission }) => permission));
    expect([...listed].sort()).toEqual([...PERMISSION_KEYS].sort());
  });

  test('ticks what the tables give, a role that was added with the others', () => {
    const roles = [...definitions(MADE).values()];
    for (const { rows } of permissionTable(roles)) {
      for (const { permission, cells } of rows) {
        expect(
          cells.map((cell) => cell !== null),
          permission,
        ).toEqual(
          roles.map(({ grants }) => grants.some((grant) => grant.permission === permission)),
        );
      }
    }
  });
});

describe('the rows of Access', () => {
  const rows = (
    views = standing(),
    invitations = [invitation()],
    first: string | undefined = SEASON_ID,
    order: readonly string[] = [SEASON_ID],
  ) => accessRows(views, invitations, { self: READER, now: NOW, first, order });

  test('put a person once, the reader first, and each season’s own apart', () => {
    const { office, seasons, standIns } = rows();
    expect(office.map((row) => row.person)).toEqual([
      READER,
      ...[2, 3, 6, 5, 4].map((number) => holderOf(number)),
    ]);
    expect(seasons.map(({ season, people }) => [season, people.map((row) => row.person)])).toEqual([
      [SEASON_ID, [holderOf(7)]],
    ]);
    // What was lent is with whoever stands in, and for whom.
    expect(standIns.map((each) => [each.view.id, each.for])).toEqual([[roleOf(8), holderOf(3)]]);
  });

  test('of somebody with two roles say the second step is missing when one of them waits for it', () => {
    const both = [held(1), held(2, { person: holderOf(1), role: 'treasurer', waiting: true })];
    const [row] = rows(both).office;
    expect(row?.roles.map((view) => view.role)).toEqual(['treasurer', 'editor']);
    expect(row?.missing).toBe(true);
  });

  test('leave out what is over, but for the list of what ended, the last first', () => {
    const ended = held(11, { endsAt: new Date('2027-06-01T00:00:00Z') });
    const { office, over } = rows([held(1), TAKEN_BACK, ended]);
    expect(office.map((row) => row.person)).toEqual([holderOf(1)]);
    expect(over.map((view) => view.id)).toEqual([ended.id, TAKEN_BACK.id]);
  });

  test('count a System Admin once, and neither a lent role nor one that is over', () => {
    const admin = (number: number, more = {}) => held(number, { role: 'system_admin', ...more });
    expect(rows([admin(1)]).lone).toBe(true);
    expect(rows([admin(1), admin(2)]).lone).toBe(false);
    expect(rows([admin(1), admin(2, { delegatedFrom: roleOf(1) })]).lone).toBe(true);
    expect(rows([admin(1), admin(2, { revokedAt: new Date('2027-01-01T00:00:00Z') })]).lone).toBe(
      true,
    );
  });

  test('count no System Admin who waits for a second step, and say when another was asked already', () => {
    const admin = (number: number, more = {}) => held(number, { role: 'system_admin', ...more });
    const waits = rows([admin(1), admin(2, { waiting: true, active: false })], []);
    expect([waits.lone, waits.secondAsked]).toEqual([true, true]);
    const invited = rows([admin(1)], [invitation({ role: 'system_admin' })]);
    expect([invited.lone, invited.secondAsked]).toEqual([true, true]);
    const alone = rows([admin(1), held(2, { waiting: true })], [invitation()]);
    expect([alone.lone, alone.secondAsked]).toEqual([true, false]);
  });

  test('of several seasons stand as the store lists the seasons, the one in hand first', () => {
    // The assignments come by the ids of their seasons, which say nothing of the years.
    const [older, newer, unknown] = ['1', '2', '0'].map(
      (n) => `5eed0000-0000-4000-8000-00000000000${n}`,
    );
    const of = (number: number, id = '') => held(number, { scope: { type: 'season', id } });
    const views = [of(1, unknown), of(2, older), of(3, newer), of(4, SEASON_ID)];
    const order = [newer ?? '', SEASON_ID, older ?? ''];
    expect(rows(views, [], SEASON_ID, order).seasons.map(({ season }) => season)).toEqual([
      SEASON_ID,
      newer,
      older,
      unknown,
    ]);
  });

  test('of a season with nobody are there while it is the one in hand', () => {
    expect(rows([], []).seasons).toEqual([{ season: SEASON_ID, people: [], invitations: [] }]);
    expect(
      accessRows([], [], { self: READER, now: NOW, first: undefined, order: [] }).seasons,
    ).toEqual([]);
    const invited = invitation({ scope: IN_SEASON });
    expect(rows([], [invited]).invited).toEqual([]);
    expect(rows([], [invited]).seasons[0]?.invitations).toEqual([invited]);
    expect(rows([], [invitation({ scope: ORG })]).invited).toHaveLength(1);
  });
});

test('how long is asked of a role given for good and for a season, a region of one of a region', () => {
  expect(asksOf(['org', 'season'])).toEqual({ long: true, region: false });
  expect(asksOf(['org'])).toEqual({ long: false, region: false });
  expect(asksOf(['season'])).toEqual({ long: false, region: false });
  expect(asksOf(['region'])).toEqual({ long: false, region: true });
});
