/**
 * Rules of P4-02 (docs/hardening.md, "The rules their builders named", "P4-02 — data lifecycle") that need no
 * database: the ZIP of an export, the names of its files, the list of files it could not read, the order and
 * the keeping of the holdings by group, and the refusals the TypeScript gives before it asks the database
 * anything. Each test names its rule.
 */
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';

import { describe, expect, test } from 'vitest';

import type { Queryable } from '../src/context.ts';
import { decideErasure } from '../src/lifecycle/erasure.ts';
import { isLifecycleError } from '../src/lifecycle/errors.ts';
import { exportParts, fileName, makeExport } from '../src/lifecycle/export.ts';
import { PERIOD_BOUNDS, RETENTION_RULES, setPeriod } from '../src/lifecycle/periods.ts';
import { groupHoldings, HOLDING_GROUPS, type Holding } from '../src/lifecycle/subject.ts';
import { zipParts } from '../src/lifecycle/zip.ts';

const PERSON = '5ca1e000-0000-4000-8000-0000000000a1';
const OTHER = '5ca1e000-0000-4000-8000-0000000000a2';

/** A client that fails the test the moment anything is asked of it. */
const SILENT: Queryable = {
  query: () => {
    throw new Error('The database was asked a question');
  },
};

async function refusalOf(work: Promise<unknown>): Promise<string> {
  try {
    await work;
  } catch (error) {
    if (isLifecycleError(error)) return error.code;
    throw error;
  }
  return 'none';
}

describe('P4-02: the ZIP is read by a standard unzip, with UTF-8 names (zip.ts)', () => {
  const parts = [
    { name: 'README.txt', content: new TextEncoder().encode('An invented readme.\n') },
    {
      name: 'files/ȘcoalăÅ-日本.txt',
      content: new TextEncoder().encode('Invented content. '.repeat(200)),
    },
  ];

  test('unzip lists, tests and extracts every part byte for byte', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'rules-p4-02-zip-'));
    try {
      const archive = join(directory, 'export.zip');
      await writeFile(archive, zipParts(parts));
      // `-t` checks each part's CRC and sizes; a malformed archive makes it exit non-zero.
      execFileSync('unzip', ['-tq', archive]);
      const first = parts[0];
      if (first === undefined) throw new Error('No part');
      const extracted = execFileSync('unzip', ['-p', archive, 'README.txt']);
      expect(extracted.toString('utf8')).toBe(new TextDecoder().decode(first.content));
      const bytes = await readFile(archive);
      expect(bytes.subarray(0, 4).toString('latin1')).toBe('PK\x03\x04');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('every central entry says its name is UTF-8 and holds the part that was given', () => {
    const bytes = Buffer.from(zipParts(parts));
    const end = bytes.length - 22;
    expect(bytes.readUInt32LE(end)).toBe(0x06054b50);
    expect(bytes.readUInt16LE(end + 10)).toBe(parts.length);
    let at = bytes.readUInt32LE(end + 16);
    const seen: { name: string; flag: number; text: string }[] = [];
    for (const part of parts) {
      expect(part.name).not.toBe('');
      expect(bytes.readUInt32LE(at)).toBe(0x02014b50);
      const flag = bytes.readUInt16LE(at + 8);
      const packed = bytes.readUInt32LE(at + 20);
      const nameLength = bytes.readUInt16LE(at + 28);
      const local = bytes.readUInt32LE(at + 42);
      const name = bytes.subarray(at + 46, at + 46 + nameLength).toString('utf8');
      const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
      const text = inflateRawSync(bytes.subarray(start, start + packed)).toString('utf8');
      seen.push({ name, flag, text });
      at += 46 + nameLength;
    }
    expect(seen.map((each) => each.name)).toEqual(parts.map((each) => each.name));
    expect(seen.every((each) => (each.flag & (1 << 11)) !== 0)).toBe(true);
    expect(seen[1]?.text.startsWith('Invented content.')).toBe(true);
  });
});

describe('P4-02: fileName makes safe names (export.ts)', () => {
  test('a name keeps letters, digits, dots, hyphens and underscores, and 80 characters at most', () => {
    expect(fileName('a1', 'Birth certificate (copy).pdf')).toBe(
      'files/a1-Birth-certificate-copy-.pdf',
    );
    for (const name of [
      '../../etc/passwd',
      'C:\\temp\\x y.pdf',
      'Școală și ȘcoalăÅ.pdf',
      'a'.repeat(300),
    ]) {
      const made = fileName('a1', name);
      expect(made.startsWith('files/a1-')).toBe(true);
      const rest = made.slice('files/a1-'.length);
      expect(rest).toMatch(/^[A-Za-z0-9._-]{1,80}$/);
      expect(rest.startsWith('.')).toBe(false);
      expect(rest.startsWith('-')).toBe(false);
    }
    expect(fileName('a1', 'a'.repeat(300)).length).toBe('files/a1-'.length + 80);
    expect(fileName('a1', '../../etc/passwd')).toBe('files/a1-etc-passwd');
  });

  test('a file with no usable name is named by its asset alone', () => {
    expect(fileName('a1', null)).toBe('files/a1');
    expect(fileName('a1', '***')).toBe('files/a1');
  });
});

describe('P4-02: files missing from the store are listed in data.json (export.ts)', () => {
  test('a file the store does not hold is named under missing_files and has no part; one it holds has', async () => {
    const asked: string[] = [];
    const parts = await exportParts(
      PERSON,
      [
        { entity: 'person', item: { id: PERSON, locale: 'ro' } },
        { entity: 'file', item: { asset: 'held-1', name: 'form.pdf' } },
        { entity: 'file', item: { asset: 'gone-2', name: 'lost.pdf' } },
      ],
      {
        readFile: (asset) => Promise.resolve(asset === 'held-1' ? new Uint8Array([1, 2, 3]) : null),
        readme: (locale) => {
          asked.push(locale);
          return `An invented readme in ${locale}.`;
        },
        now: new Date('2027-01-02T03:04:05Z'),
      },
    );
    const names = parts.map((part) => part.name);
    expect(names).toContain('files/held-1-form.pdf');
    expect(names.some((name) => name.includes('gone-2'))).toBe(false);
    const data = parts.find((part) => part.name === 'data.json');
    if (data === undefined) throw new Error('No data.json');
    const parsed = JSON.parse(new TextDecoder().decode(data.content)) as {
      missing_files: string[];
      tables: Record<string, unknown[]>;
    };
    expect(parsed.missing_files).toEqual(['gone-2']);
    expect(Object.keys(parsed.tables)).toEqual(['person']);
    expect(asked).toEqual(['ro']);
  });
});

describe('P4-02: the rows of a table stand in the order they were made (export.ts)', () => {
  test('the order the database gives them in changes nothing, for rows of one moment neither', async () => {
    const role = (id: string, name: string, made: string) => ({
      entity: 'role_assignment',
      item: { id, role: name, created_at: made },
    });
    const first = role(
      '0b0e0000-0000-4000-8000-000000000009',
      'missionary',
      '2026-05-01T08:00:00Z',
    );
    const later = role('0b0e0000-0000-4000-8000-000000000002', 'applicant', '2026-06-01T08:00:00Z');
    const beside = role('0b0e0000-0000-4000-8000-000000000001', 'leader', '2026-06-01T08:00:00Z');
    const rolesOf = async (rows: (typeof first)[]) => {
      const parts = await exportParts(
        PERSON,
        [{ entity: 'person', item: { id: PERSON, locale: 'en' } }, ...rows],
        {
          readFile: () => Promise.resolve(null),
          readme: () => 'An invented readme.',
          now: new Date('2027-01-02T03:04:05Z'),
        },
      );
      const data = parts.find((part) => part.name === 'data.json');
      if (data === undefined) throw new Error('No data.json');
      const { tables } = JSON.parse(new TextDecoder().decode(data.content)) as {
        tables: Record<string, { role: string }[]>;
      };
      return tables['role_assignment']?.map((row) => row.role);
    };
    const made = ['missionary', 'applicant', 'leader'];
    expect(await rolesOf([first, later, beside])).toEqual(made);
    expect(await rolesOf([beside, later, first])).toEqual(made);
    expect(await rolesOf([later, first, beside])).toEqual(made);
  });
});

// docs/slices/P1-24.md, 2.3, rule 10: the same id in two rows said who wrote a note about the person.
describe('P1-24: who did something in a row of a person is the office in their file (export.ts)', () => {
  test('others who wrote, set or placed lose their id, the days stay, and what the person did stays theirs', async () => {
    const THIRD = '5ca1e000-0000-4000-8000-0000000000a3';
    const parts = await exportParts(
      PERSON,
      [
        { entity: 'person', item: { id: PERSON, locale: 'en' } },
        {
          entity: 'person_note',
          item: { person_id: PERSON, author_id: OTHER, body: 'Invented words', at: '2027-03-02' },
        },
        { entity: 'application_event', item: { actor_person: OTHER, created_at: '2027-03-02' } },
        { entity: 'application_event', item: { actor_person: PERSON, created_at: '2027-03-01' } },
        { entity: 'contribution', item: { set_by: THIRD, state: 'paid' } },
        { entity: 'team_member', item: { placed_by: null, function: 'other' } },
        {
          entity: 'contact_message',
          item: { addressed_person: OTHER, assignee: THIRD, body: 'Invented question' },
        },
      ],
      {
        readFile: () => Promise.resolve(null),
        readme: () => 'An invented readme.',
        now: new Date('2027-01-02T03:04:05Z'),
      },
    );
    const data = parts.find((part) => part.name === 'data.json');
    const text = new TextDecoder().decode(data?.content);
    expect(text).not.toContain(OTHER);
    expect(text).not.toContain(THIRD);
    const { tables } = JSON.parse(text) as { tables: Record<string, Record<string, unknown>[]> };
    expect(tables['person_note']).toEqual([
      { person_id: PERSON, author_id: 'the office', body: 'Invented words', at: '2027-03-02' },
    ]);
    expect(tables['application_event']?.map((row) => row['actor_person'])).toEqual([
      PERSON,
      'the office',
    ]);
    expect(tables['contribution']).toEqual([{ set_by: 'the office', state: 'paid' }]);
    expect(tables['team_member']).toEqual([{ placed_by: null, function: 'other' }]);
    expect(tables['contact_message']).toEqual([
      { addressed_person: 'the office', assignee: 'the office', body: 'Invented question' },
    ]);
  });
});

describe('0091: who fetches a person is not named by an id in their file (export.ts)', () => {
  test('the travel keeps what is theirs and a name in words, without the ids of others', async () => {
    const parts = await exportParts(
      PERSON,
      [
        {
          entity: 'travel_details',
          item: { arrival_on: '2027-07-30', fetcher_id: OTHER, fetcher_name: null },
        },
        { entity: 'travel_details', item: { fetcher_name: 'A neighbour', fetch_set_by: OTHER } },
      ],
      {
        readFile: () => Promise.resolve(null),
        readme: () => 'An invented readme.',
        now: new Date('2027-01-02T03:04:05Z'),
      },
    );
    const data = parts.find((part) => part.name === 'data.json');
    const { tables } = JSON.parse(new TextDecoder().decode(data?.content)) as { tables: unknown };
    expect(tables).toEqual({
      travel_details: [
        { arrival_on: '2027-07-30', fetcher_name: null },
        { fetcher_name: 'A neighbour' },
      ],
    });
  });
});

describe('P4-02: groupHoldings orders groups by HOLDING_GROUPS and keeps a group only when every table is kept (subject.ts)', () => {
  const holdings: Holding[] = [
    { entity: 'data_request', group: 'requests', rows: 1, kept: true },
    { entity: 'erasure', group: 'requests', rows: 1, kept: true },
    { entity: 'newsletter_subscription', group: 'mail', rows: 2, kept: false },
    { entity: 'person', group: 'person', rows: 1, kept: true },
    { entity: 'rules_ack', group: 'portal', rows: 3, kept: false },
    { entity: 'role_assignment', group: 'portal', rows: 1, kept: true },
  ];

  test('the groups come in the order of HOLDING_GROUPS whatever the order given', () => {
    const sums = groupHoldings(holdings);
    expect(sums.map((sum) => sum.group)).toEqual(['person', 'portal', 'mail', 'requests']);
    const position = (group: string) => (HOLDING_GROUPS as readonly string[]).indexOf(group);
    const positions = sums.map((sum) => position(sum.group));
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  test('a group holding one table an erasure removes is not kept, whatever its other tables do', () => {
    const byGroup = Object.fromEntries(groupHoldings(holdings).map((sum) => [sum.group, sum]));
    expect(byGroup['portal']).toEqual({ group: 'portal', rows: 4, kept: false });
    expect(byGroup['requests']).toEqual({ group: 'requests', rows: 2, kept: true });
    expect(byGroup['mail']).toEqual({ group: 'mail', rows: 2, kept: false });
    expect(byGroup['person']).toEqual({ group: 'person', rows: 1, kept: true });
  });
});

describe('P4-02: the TypeScript refuses before the database is asked (periods.ts, export.ts, erasure.ts)', () => {
  test("setPeriod refuses 'bounds' for a value past either end and 'invalid' for a rule or number that is none", async () => {
    for (const rule of RETENTION_RULES) {
      const { least, most } = PERIOD_BOUNDS[rule];
      expect(await refusalOf(setPeriod(SILENT, { rule, days: String(most + 1) }))).toBe('bounds');
      expect(await refusalOf(setPeriod(SILENT, { rule, days: String(least - 1) }))).toBe('bounds');
    }
    expect(PERIOD_BOUNDS).toEqual({
      unsent_draft: { least: 1, most: 90 },
      sensitive_not_taken: { least: 1, most: 90 },
      export_file: { least: 1, most: 7 },
    });
    expect(await refusalOf(setPeriod(SILENT, { rule: 'nothing', days: '5' }))).toBe('invalid');
    expect(await refusalOf(setPeriod(SILENT, { rule: 'export_file', days: '2.5' }))).toBe(
      'invalid',
    );
    expect(await refusalOf(setPeriod(SILENT, { rule: 'export_file', days: 3 }))).toBe('invalid');
  });

  test("makeExport and decideErasure refuse 'own' for the actor's own id before any query", async () => {
    const options = { readFile: () => Promise.resolve(null), readme: () => '' };
    expect(await refusalOf(makeExport(SILENT, PERSON, { person: PERSON }, options))).toBe('own');
    expect(await refusalOf(decideErasure(SILENT, PERSON, { person: PERSON }))).toBe('own');
    // The control: another person's id gets past that check, to the first question to the database.
    await expect(makeExport(SILENT, PERSON, { person: OTHER }, options)).rejects.toThrow(
      'The database was asked a question',
    );
    await expect(decideErasure(SILENT, PERSON, { person: OTHER })).rejects.toThrow(
      'The database was asked a question',
    );
  });
});
