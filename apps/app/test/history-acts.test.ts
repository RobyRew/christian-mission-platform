// The words of the history (docs/slices/P1-22.md, section 3.9 and repair 11): every action a change is recorded by and
// every subject a read is, taken out of the code and the migrations that record them, has its verb and its thing in
// components/audit/acts.ts, so that no record is told by its key; and every verb and thing is one some record uses.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, test } from 'vitest';

import { HISTORY_PEOPLE, PRIVATE_SUBJECTS } from '@platform/apply/staff/history';
import { LOCALES, MESSAGES } from '@platform/i18n';

import { GONE } from '../../ops/src/first-admin.ts';
import { CHANGES, changeTold, readTold, SUBJECTS } from '../src/components/audit/acts.ts';

const ROOT = join(import.meta.dirname, '../../..');

/** The files of the apps and the packages that may record something: their source and the migrations. */
function sources(): { path: string; text: string }[] {
  return ['apps', 'packages'].flatMap((top) =>
    readdirSync(join(ROOT, top)).flatMap((name) =>
      ['src', 'migrations'].flatMap((part) => {
        const folder = join(ROOT, top, name, part);
        try {
          return readdirSync(folder, { recursive: true, withFileTypes: true })
            .filter((file) => file.isFile() && /\.(ts|astro|sql)$/.test(file.name))
            .filter((file) => !file.name.endsWith('.test.ts'))
            .map((file) => join(file.parentPath, file.name))
            .map((path) => ({ path, text: readFileSync(path, 'utf8') }));
        } catch (error) {
          if ((error as { code?: string }).code === 'ENOENT') return [];
          throw error;
        }
      }),
    ),
  );
}

const FILES = sources();
const KEY = /'([a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*)'/g;

/** The texts in quotes a call of `record` gives under `name`, and the starts of the ones it puts together. */
function given(record: string, name: string): { keys: Set<string>; starts: Set<string> } {
  const keys = new Set<string>();
  const starts = new Set<string>();
  for (const { text } of FILES) {
    for (const call of text.matchAll(new RegExp(`\\b${record}\\(\\w+, \\{`, 'g'))) {
      const piece = text.slice(call.index, call.index + 700);
      const value = new RegExp(`\\b${name}:([\\s\\S]*?)(?=,?\\s*(?:\\w+:|\\}))`).exec(piece)?.[1];
      if (value === undefined) continue;
      // A choice between two holds both after its question mark; what is compared before it is no key.
      const chosen = value.includes('?') ? value.slice(value.indexOf('?')) : value;
      const whole = value.includes('?') ? piece.slice(piece.indexOf(chosen)) : value;
      const until = value.includes('?')
        ? /\n\s*entity:|\n\s*filter:/.exec(whole)?.index
        : undefined;
      for (const [, key] of whole.slice(0, until).matchAll(KEY)) keys.add(key ?? '');
      const start = /`([a-z_.]+)\$\{/.exec(value)?.[1];
      if (start !== undefined) starts.add(start);
    }
  }
  return { keys, starts };
}

/** The ends an action put together at the time may have: the change of a file, the event of an expense, a lost admin. */
const ENDS: Readonly<Record<string, readonly string[]>> = {
  'application.document_': ['add', 'remove'],
  'expense.': ['submitted', 'answered', 'accepted', 'queried', 'rejected'],
  'role_assignment.grant.admin_': GONE,
};

/** The actions the functions of the migrations record by themselves. */
function givenBySql(): Set<string> {
  const keys = new Set<string>();
  for (const { path, text } of FILES) {
    if (!path.endsWith('.sql')) continue;
    for (const insert of text.matchAll(/insert into (?:public\.)?audit_event[\s\S]{0,400}?;/g)) {
      for (const [, key] of insert[0].matchAll(KEY)) {
        if (key?.includes('.') === true) keys.add(key);
      }
    }
  }
  return keys;
}

describe('the acts of the history', () => {
  test('hold every action a change is recorded by', () => {
    const { keys, starts } = given('recordChange', 'action');
    const all = new Set([...keys, ...givenBySql()]);
    // The reading finds what it is for: were it to find nothing, nothing would be asked below.
    expect(all.size).toBeGreaterThan(150);
    expect([...all].filter((key) => !Object.hasOwn(CHANGES, key))).toEqual([]);
    // An action put together at the time is one of the ends its code may give it.
    expect([...starts].sort()).toEqual(Object.keys(ENDS).sort());
    for (const [start, ends] of Object.entries(ENDS)) {
      const missing = ends.filter((end) => !Object.hasOwn(CHANGES, `${start}${end}`));
      expect(missing, start).toEqual([]);
    }
  });

  test('hold every subject a read or an export is recorded by', () => {
    const { keys } = given('recordAccess', 'subject');
    const all = new Set([
      ...keys,
      HISTORY_PEOPLE,
      // The sealed tables are recorded by the helper that opens them (packages/db/src/c3/helper.ts).
      ...Object.values(PRIVATE_SUBJECTS),
    ]);
    expect(all.size).toBeGreaterThan(50);
    expect([...all].filter((key) => !Object.hasOwn(SUBJECTS, key))).toEqual([]);
  });

  test('use every verb and every thing the messages hold', () => {
    const acts = Object.values(CHANGES);
    const subjects = Object.values(SUBJECTS);
    const dids = new Set([...acts.map((each) => each.did), 'opened', 'exported', 'searched']);
    const whats = new Set([
      ...acts.map((each) => each.what),
      ...subjects.flatMap((each) => [
        each.whole,
        ...(each.sought === undefined ? [] : [each.sought]),
        ...Object.values(each.one ?? {}).map((one) => one.what),
      ]),
      'draft',
      'consentRequest',
      'other',
      // Two of the things looked for, in one line (src/components/audit/lines.ts).
      'soughtBoth',
    ]);
    const held = Object.keys(MESSAGES.en);
    const verbs = held.filter((key) => key.startsWith('history.did.'));
    const things = held.filter((key) => key.startsWith('history.what.'));
    expect(verbs.map((key) => key.split('.')[2]).filter((did) => !dids.has(did as never))).toEqual(
      [],
    );
    expect(
      things.map((key) => key.split('.')[2]).filter((what) => !whats.has(what as never)),
    ).toEqual([]);
  });

  test('name a person in each language wherever the English does', () => {
    for (const locale of LOCALES) {
      for (const [key, text] of Object.entries(MESSAGES[locale])) {
        if (key.startsWith('history.did.')) expect(text, key).toMatch(/\{who\}.*\{what\}/);
        if (/^history\.what\..*\.of$/.test(key)) expect(text, key).toContain('{whom}');
        if (/^history\.what\.(?!.*\.of$)/.test(key)) expect(text, key).not.toContain('{');
      }
    }
  });
});

describe('what a record says', () => {
  const ID = '5eed0301-0000-4000-8000-000000000001';
  const OTHER = '5eed0301-0000-4000-8000-000000000002';

  test('is the one thing its filter names, or the whole when it names none or several', () => {
    const read = (
      subject: string,
      filter: Record<string, unknown>,
      kind: 'read' | 'export' = 'read',
    ) => readTold({ kind, subject, filter });
    expect(read('application', { id: ID })).toEqual({
      did: 'opened',
      what: 'application',
      behind: 'application',
      ids: [ID],
    });
    expect(read('application', { status: 'accepted' })).toEqual({
      did: 'opened',
      what: 'applications',
      ids: [],
    });
    expect(read('application', { id: [ID, OTHER] }, 'export')).toEqual({
      did: 'exported',
      what: 'applications',
      behind: 'application',
      ids: [ID, OTHER],
    });
  });

  test('is about the one person its filter names, whatever else narrows it', () => {
    // A page of one person reads their place, their items or their journey of a season: a sentence that said "the list"
    // would tell of everybody's.
    const read = (subject: string) =>
      readTold({ kind: 'read', subject, filter: { season_id: OTHER, person_id: ID } });
    expect(read('team_member')).toEqual({
      did: 'opened',
      what: 'teamPlace',
      behind: 'person',
      ids: [ID],
    });
    for (const [subject, { one = {} }] of Object.entries(SUBJECTS)) {
      if (one['person_id'] === undefined || one['season_id'] === undefined) continue;
      expect(read(subject).ids, subject).toEqual([ID]);
    }
  });

  test('of a search says that one was made, and nothing of what it looked in or found', () => {
    const search = (subject: string, filter: Record<string, unknown> = {}) =>
      readTold({ kind: 'read', subject, filter: { search: true, ...filter } });
    for (const subject of ['application', 'person', 'contribution', 'contact_message']) {
      expect(search(subject), subject).toEqual({ did: 'searched', what: 'soughtPeople', ids: [] });
    }
    // The season it looked in and, were one recorded, the person it found make no sentence of their own.
    expect(search('team_member', { season_id: [OTHER], person_id: ID })).toEqual({
      did: 'searched',
      what: 'soughtPeople',
      ids: [],
    });
    expect(search('expense', { season_id: [OTHER] }).what).toBe('soughtExpenses');
    expect(readTold({ kind: 'read', subject: 'application', filter: { recent: true } }).did).toBe(
      'searched',
    );
    const file = readTold({ kind: 'export', subject: 'application', filter: { search: true } });
    expect(file).toMatchObject({ did: 'exported', what: 'applications' });
  });

  test('is a copy of their data for the file of everything held about one person', () => {
    expect(readTold({ kind: 'export', subject: 'person', filter: { person_id: ID } }).what).toBe(
      'dataCopy',
    );
    expect(readTold({ kind: 'read', subject: 'person', filter: { person_id: ID } }).what).toBe(
      'record',
    );
  });

  test('of a consent given by the link names the asking, and of one staff recorded the application', () => {
    // packages/apply/src/guardian.ts records the first under the request's identifier, which the page knows.
    const consent = (system: string | null) =>
      changeTold({ system, action: 'application.guardian_consent', entityId: ID, fields: [] });
    expect(consent('guardian-consent')).toMatchObject({ did: 'answered', behind: 'consent' });
    expect(consent(null)).toMatchObject({ did: 'recorded', behind: 'application' });
  });

  test('tells an application never sent from one whose private answers were erased', () => {
    const erased = (fields: string[]) =>
      changeTold({ system: 'retention', action: 'application.retention', entityId: ID, fields });
    expect(erased(['unsent_draft'])).toEqual({ did: 'erased', what: 'draft', ids: [] });
    expect(erased(['medical']).what).toBe('private');
  });

  test('is the general words for a key nobody gave words to', () => {
    expect(changeTold({ system: null, action: 'constructor', entityId: ID, fields: [] })).toEqual({
      did: 'changed',
      what: 'other',
      ids: [],
    });
    expect(readTold({ kind: 'read', subject: 'toString', filter: { id: ID } })).toEqual({
      did: 'opened',
      what: 'other',
      ids: [],
    });
  });
});
