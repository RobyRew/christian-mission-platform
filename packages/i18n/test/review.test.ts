// Acceptance test 2 of docs/slices/P1-15.md: the ledger of second readings (decision 3), the script that
// lists and records them, and the provider's code emails held to decision 2's rules.
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { currentSources, LEDGER_PATH, providerEmailTexts, runReview } from '../scripts/review.ts';
import { holesOf } from '../src/index.ts';
import {
  digestOf,
  type Ledger,
  parseLedger,
  recordReadings,
  REVIEW_SOURCES,
  type ReviewSource,
  serializeLedger,
  type Texts,
  unread,
  unreadLine,
  unreadTexts,
} from '../src/review.ts';

const SOURCES = currentSources();

/** A ledger in which every current text of every source is read. */
function readEverything(): Ledger {
  return Object.fromEntries(
    REVIEW_SOURCES.map((source) => [
      source,
      Object.fromEntries(Object.entries(SOURCES[source]).map(([k, t]) => [k, digestOf(t)])),
    ]),
  );
}

describe('digestOf', () => {
  test('is the first 16 hexadecimal characters of the SHA-256', () => {
    expect(digestOf('')).toBe('e3b0c44298fc1c14');
    expect(digestOf('Meniu')).toMatch(/^[0-9a-f]{16}$/);
    expect(digestOf('Meniu')).not.toBe(digestOf('Meniu '));
  });

  test('gives one digest for a text in NFC and in NFD', () => {
    const composed = 'Înscrie-te, ți se va răspunde'.normalize('NFC');
    const decomposed = composed.normalize('NFD');
    expect(decomposed).not.toBe(composed);
    expect(digestOf(decomposed)).toBe(digestOf(composed));
  });
});

describe('the ledger', () => {
  test('reviewed.json holds every source and parses as a ledger, its keys in order', async () => {
    const text = await readFile(LEDGER_PATH, 'utf8');
    const ledger = parseLedger(JSON.parse(text));
    expect(Object.keys(ledger).sort()).toEqual([...REVIEW_SOURCES].sort());
    expect(serializeLedger(ledger)).toBe(text);
  });

  // The gate of the launch, not of every change (docs/hardening.md): the screens are built first and their
  // Romanian and Spanish read by a second reader afterwards. `npm run i18n:unread` lists what waits.
  test.runIf(process.env['TEXTS_READ_GATE'] === '1')(
    'every text of every source is read',
    async () => {
      const ledger = parseLedger(JSON.parse(await readFile(LEDGER_PATH, 'utf8')));
      expect(unreadTexts(ledger, SOURCES).map(unreadLine)).toEqual([]);
    },
  );

  test('a changed text is unread again, named by its source and key and never by its text', () => {
    const ledger = readEverything();
    expect(unreadTexts(ledger, SOURCES)).toEqual([]);
    const changed = 'Un text schimbat de exemplu';
    const texts: Texts = { ...SOURCES['messages.ro'], 'shell.menu': changed };
    const found = unreadTexts(ledger, { ...SOURCES, 'messages.ro': texts });
    expect(found).toEqual([{ source: 'messages.ro', key: 'shell.menu' }]);
    const lines = found.map(unreadLine);
    expect(lines).toEqual(['messages.ro shell.menu']);
    for (const line of lines) {
      expect(line).not.toContain(changed);
      expect(line).not.toContain(SOURCES['messages.ro']['shell.menu']);
    }
  });

  test('a key with no digest is unread, and keys come in code-unit order', () => {
    expect(unread({}, 'messages.es', { b: 'B', a: 'A', Z: 'Z' })).toEqual(['Z', 'a', 'b']);
    expect(unread({ 'messages.es': { a: digestOf('A') } }, 'messages.es', { a: 'A' })).toEqual([]);
  });

  test('records the named keys and refuses a key the source does not have, recording nothing', () => {
    const texts: Texts = { a: 'A', b: 'B' };
    const refused = recordReadings({}, 'messages.ro', texts, ['a', 'nope']);
    expect(refused).toEqual({ ledger: {}, refused: ['nope'] });
    const done = recordReadings(
      { 'messages.ro': { b: '0000000000000000' } },
      'messages.ro',
      texts,
      ['a'],
    );
    expect(done.refused).toEqual([]);
    expect(done.ledger).toEqual({ 'messages.ro': { a: digestOf('A'), b: '0000000000000000' } });
  });

  test('refuses a value that is not a ledger, naming the source and key', () => {
    expect(() => parseLedger([])).toThrow(TypeError);
    expect(() => parseLedger({ 'messages.ro': 'x' })).toThrow('messages.ro');
    expect(() => parseLedger({ 'messages.ro': { k: 'ABCDEF0123456789' } })).toThrow(
      'messages.ro k',
    );
    expect(() => parseLedger({ 'messages.ro': { k: 1 } })).toThrow(TypeError);
  });

  test('keeps a key named __proto__ as a key', () => {
    const ledger = parseLedger(JSON.parse('{"messages.ro":{"__proto__":"0123456789abcdef"}}'));
    expect(Object.keys(ledger['messages.ro'] ?? {})).toEqual(['__proto__']);
  });

  test('is written with sources and keys in code-unit order', () => {
    expect(serializeLedger({ b: { y: '1', x: '2' }, a: {} })).toBe(
      '{\n  "a": {},\n  "b": {\n    "x": "2",\n    "y": "1"\n  }\n}\n',
    );
  });
});

describe("the provider's code emails", () => {
  const english = providerEmailTexts('en');
  const languages = [
    ['providerEmails.ro', 'ro-RO'],
    ['providerEmails.es', 'es'],
  ] as const;

  test('are flattened as <language>.<usage type>.<field>, three fields per usage type', () => {
    expect(Object.keys(english).sort()).toEqual(
      ['ForgotPassword', 'Generic', 'Register', 'SignIn']
        .flatMap((type) => ['lead', 'note', 'subject'].map((field) => `en.${type}.${field}`))
        .sort(),
    );
  });

  test('have every text, unpadded, with the holes of English and not the English text', () => {
    for (const [source, tag] of languages) {
      const texts = SOURCES[source];
      expect(Object.keys(texts).sort(), source).toEqual(
        Object.keys(english)
          .map((key) => key.replace(/^en\./, `${tag}.`))
          .sort(),
      );
      for (const [key, text] of Object.entries(texts)) {
        const base = english[key.replace(`${tag}.`, 'en.')] ?? '';
        expect(text.length, `${source} ${key}`).toBeGreaterThan(0);
        expect(text, `${source} ${key}`).toBe(text.trim());
        expect(holesOf(text), `${source} ${key}`).toEqual(holesOf(base));
        expect(text === base, `${source} ${key}`).toBe(false);
      }
    }
  });
});

describe('the review script', () => {
  let directory: string;
  let ledgerPath: string;
  let out: string[];
  let warnings: string[];
  const sources: Record<ReviewSource, Texts> = {
    'messages.ro': { 'b.key': 'Textul B', 'a.key': 'Textul A' },
    'messages.es': { 'a.key': 'Texto A' },
    'providerEmails.ro': { 'ro-RO.SignIn.subject': 'Subiect' },
    'providerEmails.es': { 'es.SignIn.subject': 'Asunto' },
  };

  function run(...args: string[]): Promise<number> {
    return runReview(args, {
      ledgerPath,
      sources,
      write: (line) => out.push(line),
      warn: (line) => warnings.push(line),
    });
  }

  async function ledgerNow(): Promise<string> {
    return readFile(ledgerPath, 'utf8');
  }

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'i18n-review-'));
    ledgerPath = join(directory, 'reviewed.json');
    await writeFile(
      ledgerPath,
      serializeLedger(Object.fromEntries(REVIEW_SOURCES.map((s) => [s, {}]))),
    );
    out = [];
    warnings = [];
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  test('unread lists each source and key and exits 1, then 0 once all is recorded', async () => {
    expect(await run('unread')).toBe(1);
    expect(out).toEqual([
      'messages.ro a.key',
      'messages.ro b.key',
      'messages.es a.key',
      'providerEmails.ro ro-RO.SignIn.subject',
      'providerEmails.es es.SignIn.subject',
      '5 unread texts.',
    ]);
    for (const source of REVIEW_SOURCES) expect(await run('review', source, '--all')).toBe(0);
    out = [];
    expect(await run('unread')).toBe(0);
    expect(out).toEqual(['Every text has been read.']);
  });

  test('review records the named keys, sorted, and refuses an unknown key, writing nothing', async () => {
    const before = await ledgerNow();
    expect(await run('review', 'messages.ro', 'a.key', 'missing.key')).toBe(1);
    expect(warnings).toContain('Not a key of messages.ro: missing.key');
    expect(await ledgerNow()).toBe(before);

    expect(await run('review', 'messages.ro', 'b.key', 'a.key')).toBe(0);
    const text = await ledgerNow();
    expect(text.indexOf('"a.key"')).toBeLessThan(text.indexOf('"b.key"'));
    expect(parseLedger(JSON.parse(text))['messages.ro']).toEqual({
      'a.key': digestOf('Textul A'),
      'b.key': digestOf('Textul B'),
    });
    expect(text).not.toContain('Textul');
  });

  test('refuses a command it cannot use with exit 2', async () => {
    expect(await run()).toBe(2);
    expect(await run('unread', 'extra')).toBe(2);
    expect(await run('review', 'messages.fr', 'a.key')).toBe(2);
    expect(await run('review', 'messages.ro')).toBe(2);
    expect(await run('review', 'messages.ro', '--all', 'a.key')).toBe(2);
    await writeFile(ledgerPath, '{"messages.ro":{"a.key":"not a digest"}}');
    expect(await run('unread')).toBe(2);
  });

  test('two readers recording at once both keep their readings, and the lock is removed', async () => {
    const codes = await Promise.all([
      run('review', 'messages.ro', '--all'),
      run('review', 'messages.es', '--all'),
      run('review', 'providerEmails.ro', '--all'),
    ]);
    expect(codes).toEqual([0, 0, 0]);
    const ledger = parseLedger(JSON.parse(await ledgerNow()));
    expect(Object.keys(ledger['messages.ro'] ?? {})).toEqual(['a.key', 'b.key']);
    expect(Object.keys(ledger['messages.es'] ?? {})).toEqual(['a.key']);
    expect(Object.keys(ledger['providerEmails.ro'] ?? {})).toEqual(['ro-RO.SignIn.subject']);
    expect((await readdir(directory)).sort()).toEqual(['reviewed.json']);
  });

  test("waits for another reader's lock before it reads the ledger", async () => {
    const lockPath = `${ledgerPath}.lock`;
    await writeFile(lockPath, '');
    const recording = run('review', 'messages.es', 'a.key');
    await sleep(250);
    expect(parseLedger(JSON.parse(await ledgerNow()))['messages.es']).toEqual({});
    await rm(lockPath);
    expect(await recording).toBe(0);
    expect(parseLedger(JSON.parse(await ledgerNow()))['messages.es']).toEqual({
      'a.key': digestOf('Texto A'),
    });
  });
});
