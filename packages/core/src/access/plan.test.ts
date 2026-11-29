import { readFileSync } from 'node:fs';

import { describe, expect, test } from 'vitest';

import { ROLE_KEYS, type RoleKey, ROLES } from './catalogue.ts';
import { GRANT_TABLE } from './grants.ts';
import { MATRIX } from './matrix.ts';

// docs/slices/P0-02b.md, acceptance tests 1 to 4: the code against the plan itself. The tables of
// docs/plan/03-data-and-permissions.md §4 and §5 are read here as they are written; a change of the plan or
// of the code that the other does not follow fails.

const PLAN = readFileSync(
  new URL('../../../../docs/plan/03-data-and-permissions.md', import.meta.url),
  'utf8',
);

function section(heading: string): string {
  const start = PLAN.indexOf(`\n## ${heading}`);
  if (start === -1) throw new Error(`The plan has no section "${heading}".`);
  const end = PLAN.indexOf('\n## ', start + 1);
  return PLAN.slice(start, end === -1 ? undefined : end);
}

/** The rows of the first table that follows `after` in `text`: the cells of each, without header and rule. */
function tableAfter(text: string, after: string): string[][] {
  const from = text.indexOf(after);
  if (from === -1) throw new Error(`"${after}" is not in the section.`);
  const rows: string[][] = [];
  let inTable = false;
  for (const line of text.slice(from).split('\n')) {
    if (line.startsWith('|')) {
      inTable = true;
      rows.push(
        line
          .slice(1, line.endsWith('|') ? -1 : undefined)
          .split('|')
          .map((cell) => cell.trim()),
      );
    } else if (inTable) {
      break;
    }
  }
  // The header and the rule under it.
  return rows.slice(2);
}

const ROLES_SECTION = section('4. Roles and scopes');
const MATRIX_SECTION = section('5. Permission matrix');

const NAMES = new Map(ROLE_KEYS.map((role) => [ROLES[role].name, role] as const));

/** The roles a sentence of the plan names, longest names first so that "Regional Coordinator" is one role. */
function rolesNamedIn(text: string): RoleKey[] {
  const found: RoleKey[] = [];
  let rest = text;
  for (const name of [...NAMES.keys()].sort((a, b) => b.length - a.length)) {
    if (rest.includes(name)) {
      const role = NAMES.get(name);
      if (role !== undefined) found.push(role);
      rest = rest.replaceAll(name, '');
    }
  }
  return found.sort();
}

describe('the roles against the plan (03 §4)', () => {
  const rows = tableAfter(ROLES_SECTION, '| Role | Granted in |');

  test('are the eleven of the table, in its order, by their names', () => {
    expect(rows.map((cells) => cells[0])).toEqual(ROLE_KEYS.map((role) => ROLES[role].name));
  });

  test('are held in the scopes the table gives', () => {
    const scopesOf = (grantedIn: string): string[] => {
      switch (grantedIn) {
        case 'Organisation':
          return ['org'];
        case 'Organisation, or one season':
          return ['org', 'season'];
        case 'One region':
          return ['region'];
        case 'One team in one season':
          return ['team'];
        case 'One season':
        case 'One past season':
          return ['season'];
        default:
          throw new Error(
            `The plan grants a role in "${grantedIn}", which this test does not know.`,
          );
      }
    };

    for (const [index, cells] of rows.entries()) {
      const role = ROLE_KEYS[index];
      if (role === undefined) throw new Error('The table has more roles than the code.');
      expect([...ROLES[role].scopes], role).toEqual(scopesOf(cells[1] ?? ''));
    }
  });

  test('are automatic exactly where the table says so', () => {
    for (const [index, cells] of rows.entries()) {
      const role = ROLE_KEYS[index];
      if (role === undefined) throw new Error('The table has more roles than the code.');
      expect(ROLES[role].automatic, role).toBe((cells[2] ?? '').startsWith('Automatic'));
    }
  });

  test('are staff exactly where the sentence on staff names them', () => {
    const sentence = /\*\*Staff\*\* means ([^.]+)\./.exec(ROLES_SECTION)?.[1];
    if (sentence === undefined)
      throw new Error('The plan has no sentence that says who staff are.');

    expect(rolesNamedIn(sentence)).toEqual(ROLE_KEYS.filter((role) => ROLES[role].staff).sort());
  });
});

describe('who can grant what, against the plan (03 §4)', () => {
  const rows = tableAfter(ROLES_SECTION, '| Granter | Can grant |');

  test('has a rule for each granter of the table, granting the roles its row names', () => {
    const granters = [
      { granter: 'system_admin', held: 'org' },
      { granter: 'director', held: 'org' },
      { granter: 'coordinator', held: 'org' },
      { granter: 'coordinator', held: 'season' },
    ];
    expect(rows.map((cells) => cells[0])).toEqual([
      'System Admin',
      'Director',
      'Coordinator of the organisation',
      'Coordinator of one season',
    ]);
    expect(GRANT_TABLE.map(({ granter, held }) => ({ granter, held }))).toEqual(granters);

    for (const [index, cells] of rows.entries()) {
      const rule = GRANT_TABLE[index];
      if (rule === undefined) throw new Error('The table has more granters than the code.');
      expect(Object.keys(rule.grants).sort(), cells[0]).toEqual(rolesNamedIn(cells[1] ?? ''));
    }
  });

  test('grants no automatic role', () => {
    for (const rule of GRANT_TABLE) {
      for (const role of Object.keys(rule.grants) as RoleKey[]) {
        expect(ROLES[role].automatic, role).toBe(false);
      }
    }
  });
});

describe('the matrix against the plan (03 §5)', () => {
  const rows = tableAfter(MATRIX_SECTION, '| Capability | SA |');

  test('has the columns of the table, in the order of the roles', () => {
    const header = MATRIX_SECTION.split('\n').find((line) => line.startsWith('| Capability |'));
    expect(header).toBe(
      '| Capability | SA | Dir | Coo | Tre | Reg | Edi | TL | AL | Mis | Alu | App |',
    );
    expect(ROLE_KEYS).toEqual([
      'system_admin',
      'director',
      'coordinator',
      'treasurer',
      'regional_coordinator',
      'editor',
      'team_leader',
      'assistant_leader',
      'missionary',
      'alumni',
      'applicant',
    ]);
  });

  test('has the 34 rows of the table, numbered in its order, with its words', () => {
    expect(rows).toHaveLength(34);
    expect(MATRIX.map((row) => row.n)).toEqual(rows.map((_, index) => index + 1));
    expect(MATRIX.map((row) => row.action)).toEqual(rows.map((cells) => cells[0]));
  });

  test('gives every cell the mark and the words the table gives it', () => {
    const fromPlan: string[] = [];
    const fromCode: string[] = [];
    for (const [index, cells] of rows.entries()) {
      const row = MATRIX[index];
      if (row === undefined) throw new Error('The table has more rows than the code.');
      for (const [column, role] of ROLE_KEYS.entries()) {
        const written = cells[column + 1] ?? '';
        fromPlan.push(`${String(row.n)} ${role}: ${written}`);
        const cell = row.cells[role];
        const mark = cell === undefined ? '—' : cell.mark === 'full' ? '●' : '◐';
        const words = cell?.words === undefined ? '' : ` ${cell.words}`;
        fromCode.push(`${String(row.n)} ${role}: ${mark}${words}`);
      }
    }

    expect(fromCode).toEqual(fromPlan);
    expect(fromPlan).toHaveLength(34 * 11);
  });

  test('reads a cell of the plan with marks the plan uses and no other', () => {
    for (const cells of rows) {
      for (const written of cells.slice(1)) {
        expect(written).toMatch(/^(—|●( .+)?|◐ .+)$/);
      }
    }
  });
});
