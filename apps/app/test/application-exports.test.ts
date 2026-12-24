/**
 * The columns of an applications export as its page offers them (docs/slices/P1-13.md, decision 21): the files
 * ready to download, the headings the columns stand under, and the post that carries either
 * (components/applications/exports.ts, `parseExport` of actions.ts).
 */
import {
  EXPORT_COLUMNS,
  EXPORT_COLUMNS_MOST,
  type ExportColumn,
  type ExportKey,
} from '@platform/apply/staff/export';
import { describe, expect, test } from 'vitest';

import { parseExport } from '../src/components/applications/actions.ts';
import { columnGroups, exportSets } from '../src/components/applications/exports.ts';

const FIXED: ExportColumn[] = EXPORT_COLUMNS.map(({ key }) => ({ key, header: key, type: 'text' }));

/** Questions of a season, as the export names them. */
function questions(count: number): ExportColumn[] {
  return Array.from({ length: count }, (_, at) => {
    const key = `example_question_${String(at)}` as ExportKey;
    return { key, header: key, type: 'text' };
  });
}

describe('the headings of the columns', () => {
  test('every column stands under one heading, once', () => {
    const all = [...FIXED, ...questions(2)];
    const drawn = columnGroups(all).flatMap((each) => each.columns.map((column) => column.key));
    expect([...drawn].sort()).toEqual(all.map((column) => column.key).sort());
  });

  test('a question of a season stands under the season, and what is no answer comes first', () => {
    const groups = columnGroups([...FIXED, ...questions(2)]);
    expect(groups[0]?.group).toBe('record');
    expect(groups.find((each) => each.group === 'season')?.columns.map((each) => each.key)).toEqual(
      ['example_question_0', 'example_question_1'],
    );
  });

  test('a heading without a column is not drawn', () => {
    expect(columnGroups(FIXED).some((each) => each.group === 'season')).toBe(false);
  });
});

describe('the files ready to download', () => {
  test('are the columns of the list, the contacts and every column', () => {
    const sets = exportSets(FIXED, ['status', 'name', 'no_such_column']);
    expect(sets.map((each) => each.set)).toEqual(['list', 'contacts', 'everything']);
    // In the order of the file, not of the choice.
    expect(sets[0]?.columns.map((each) => each.key)).toEqual(['name', 'status']);
    expect(sets[1]?.columns.map((each) => each.key).sort()).toEqual([
      'country',
      'email',
      'name',
      'phone',
    ]);
    expect(sets[2]?.columns).toEqual(FIXED);
  });

  test('leave out every column when they are more than one file takes', () => {
    const most = [...FIXED, ...questions(EXPORT_COLUMNS_MOST - FIXED.length)];
    expect(exportSets(most, ['name']).map((each) => each.set)).toContain('everything');
    expect(exportSets([...most, ...questions(1)], ['name']).map((each) => each.set)).not.toContain(
      'everything',
    );
  });
});

describe('the post of an export', () => {
  const post = (body: string) => parseExport(new URLSearchParams(body));

  test('takes the columns of the button of a ready file before the ticks of the folded form', () => {
    expect(post('format=csv&columns=name,email&column=status').columns).toEqual(['name', 'email']);
    expect(post('format=xlsx&column=status&column=name').columns).toEqual(['status', 'name']);
  });

  test('refuses a post that names no column, by either way', () => {
    for (const body of ['format=csv', 'format=csv&columns=', 'format=csv&columns=,&column=name']) {
      expect(() => post(body), body).toThrow();
    }
  });
});
