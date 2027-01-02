/**
 * How the page of the server says the server stands (docs/slices/P1-22.md, section 3.9; docs/slices/P1-23.md,
 * section 5): the worst of what is wrong comes first, "All is well" needs every part measured, and each fault has a
 * title and what to do about it in the three languages. The space on the disk is read from the folder the files stand
 * in, and is not measured where that cannot be done. Pure; every name and number is invented.
 */
import { describe, expect, test } from 'vitest';

import { JOB_KINDS } from '@platform/db/queue';
import { TEMPLATE_KEYS } from '@platform/email/templates/catalogue';
import { translator } from '@platform/i18n';

import { type FileSystem, readDisk, usedShare } from '../src/components/server/disk.ts';
import {
  type Fault,
  type Figures,
  isPart,
  type Part,
  PARTS,
  verdictOf,
} from '../src/components/server/verdict.ts';
import { familyName, faultWords, lastNight, workName } from '../src/components/server/words.ts';

const NOW = new Date('2027-06-14T09:00:00Z');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const ago = (ms: number): Date => new Date(NOW.getTime() - ms);

type Probe = Figures['uptime'][number];
const probe = (over: Partial<Probe> = {}): Probe => ({
  kind: 'uptime',
  target: 'app.example.org',
  probes: 288,
  ok: 288,
  latestOk: true,
  latestValue: 84,
  latestAt: ago(2 * MINUTE),
  ...over,
});
const certificate = (over: Partial<Probe> = {}): Probe =>
  probe({ kind: 'certificate', latestValue: 49, ...over });

const COPY = { bytes: 2_000_000_000, copy: '20270614T031000Z' };
const NO_MAIL = { queued: 0, sending: 0, sent: 0, failed: 0, bounced: 0, complained: 0 };
const WELL: Figures = {
  now: NOW,
  uptime: [probe(), probe({ target: 'example.org' })],
  certificates: [certificate()],
  backup: {
    latest: { at: ago(6 * HOUR), ok: true },
    good: { at: ago(6 * HOUR), ...COPY },
  },
  mail: { total: 0, states: { ...NO_MAIL } } as Figures['mail'],
  jobs: { kinds: [] },
  failed: [],
  disk: { size: 100, used: 61, free: 39 },
  chat: { failure: undefined, givenUp: 0 },
};
const kinds = (over: Partial<Figures>): string[] =>
  verdictOf({ ...WELL, ...over }).faults.map((fault) => fault.kind);
const work = (lateSeconds: number | null) =>
  ({
    kinds: [{ kind: 'fx-rates', pending: 1, running: 0, done: 0, dead: 0, lateSeconds }],
  }) as unknown as Figures['jobs'];
const mail = (over: Partial<typeof NO_MAIL>): Figures['mail'] =>
  ({ total: 9, states: { ...NO_MAIL, ...over } }) as Figures['mail'];
const FAILED = [{ kind: 'fx-rates', count: 1, latest: ago(HOUR), code: 'TypeError' }];

describe('what is wrong', () => {
  test('nothing, when everything was measured and is as it should be', () => {
    expect(verdictOf(WELL)).toEqual({ faults: [], unmeasured: [], missed: undefined });
  });

  test('the worst comes first, whatever the order the parts are drawn in', () => {
    expect(
      kinds({
        uptime: [probe({ latestOk: false, latestValue: null })],
        certificates: [certificate({ latestOk: false, latestValue: 3 })],
        backup: {
          latest: { at: ago(6 * HOUR), ok: false },
          good: { at: ago(30 * HOUR), ...COPY },
        },
        mail: mail({ failed: 1 }),
        jobs: work(2 * 3600),
        failed: FAILED,
        disk: { size: 100, used: 95, free: 5 },
        chat: { failure: 'unreachable', givenUp: 2 },
      }),
    ).toEqual([
      'site.down',
      'work.stopped',
      'backup.failed',
      'disk.full',
      'certificate.ends',
      'mail.lost',
      'work.failed',
      'chat.untaken',
    ]);
  });

  test('an answer that is hours old says nothing of now: the checks have stopped, and no service is called down', () => {
    const old = { latestAt: ago(4 * HOUR) };
    expect(kinds({ uptime: [probe(old), probe({ ...old, latestOk: false })] })).toEqual([
      'site.unseen',
    ]);
  });

  test('when the background has stopped one line says it, and the services are not measured', () => {
    const verdict = verdictOf({
      ...WELL,
      uptime: [probe({ latestAt: ago(4 * HOUR) })],
      jobs: work(4 * 3600),
    });
    expect(verdict.faults.map((fault) => fault.kind)).toEqual(['work.stopped']);
    expect(verdict.unmeasured).toEqual(['site']);
  });

  test('work that waits less than an hour has not stopped', () => {
    expect(kinds({ jobs: work(3599) })).toEqual([]);
    expect(kinds({ jobs: work(3600) })).toEqual(['work.stopped']);
  });

  test('a backup that failed, one that did not come, and none at all are three things', () => {
    const good = { at: ago(30 * HOUR), ...COPY };
    expect(kinds({ backup: { latest: { at: ago(HOUR), ok: false }, good } })).toEqual([
      'backup.failed',
    ]);
    const old = { at: ago(3 * DAY), ...COPY };
    expect(kinds({ backup: { latest: { at: old.at, ok: true }, good: old } })).toEqual([
      'backup.late',
    ]);
    expect(kinds({ backup: { latest: { at: ago(HOUR), ok: false }, good: undefined } })).toEqual([
      'backup.none',
    ]);
  });

  test('the disk is nearly full from nine tenths', () => {
    expect(kinds({ disk: { size: 1000, used: 899, free: 101 } })).toEqual([]);
    expect(kinds({ disk: { size: 1000, used: 900, free: 100 } })).toEqual(['disk.full']);
  });

  test('of the certificates the one that ends first is named, and one a browser refuses is not said to end', () => {
    const bad = { latestOk: false };
    const ending = verdictOf({
      ...WELL,
      certificates: [
        certificate({ ...bad, target: 'example.org', latestValue: 9 }),
        certificate({ ...bad, latestValue: 2 }),
        certificate({ ...bad, target: 'media.example.org', latestValue: null }),
      ],
    });
    expect(ending.faults).toEqual([
      { kind: 'certificate.ends', part: 'certificates', target: 'app.example.org', days: 2 },
    ]);
    expect(kinds({ certificates: [certificate({ ...bad, latestValue: 60 })] })).toEqual([
      'certificate.refused',
    ]);
    expect(kinds({ certificates: [certificate({ ...bad, latestValue: null })] })).toEqual([
      'certificate.unread',
    ]);
  });

  test('of the emails, those that were not sent and those that came back are counted apart', () => {
    expect(
      verdictOf({ ...WELL, mail: mail({ failed: 2, bounced: 1, complained: 1 }) }).faults,
    ).toEqual([{ kind: 'mail.lost', part: 'mail', failed: 2, returned: 2 }]);
  });

  test('the chat says nothing for whoever does not have it', () => {
    expect(kinds({ chat: undefined })).toEqual([]);
    expect(kinds({ chat: { failure: undefined, givenUp: 1 } })).toEqual(['chat.givenUp']);
  });

  test('a service that answers now and missed some of the day is named, and is no fault', () => {
    const verdict = verdictOf({ ...WELL, uptime: [probe({ ok: 283 }), probe({ target: 'b' })] });
    expect(verdict.faults).toEqual([]);
    expect(verdict.missed).toEqual({ target: 'app.example.org', share: 283 / 288 });
  });
});

test.each<[Part, Partial<Figures>]>([
  ['site', { uptime: [] }],
  ['certificates', { certificates: [] }],
  ['backup', { backup: undefined }],
  ['disk', { disk: undefined }],
])('%s is named when nothing was measured of it', (part, over) => {
  expect(verdictOf({ ...WELL, ...over })).toMatchObject({ faults: [], unmeasured: [part] });
});

describe('the words', () => {
  const faults: Fault[] = [
    { kind: 'site.down', part: 'site', targets: ['a.example.org', 'b.example.org'], at: ago(HOUR) },
    { kind: 'work.stopped', part: 'work', seconds: 7300 },
    { kind: 'site.unseen', part: 'site', at: ago(4 * HOUR) },
    { kind: 'backup.none', part: 'backup' },
    { kind: 'backup.failed', part: 'backup', at: ago(6 * HOUR), good: ago(DAY), again: false },
    { kind: 'backup.failed', part: 'backup', at: ago(6 * HOUR), good: ago(DAY), again: true },
    { kind: 'backup.late', part: 'backup', good: ago(3 * DAY) },
    { kind: 'disk.full', part: 'disk', disk: { size: 80e9, used: 74e9, free: 6e9 } },
    { kind: 'certificate.unread', part: 'certificates', target: 'a.example.org' },
    { kind: 'certificate.refused', part: 'certificates', target: 'a.example.org' },
    { kind: 'certificate.ends', part: 'certificates', target: 'a.example.org', days: 0 },
    { kind: 'certificate.ends', part: 'certificates', target: 'a.example.org', days: 3 },
    { kind: 'mail.lost', part: 'mail', failed: 1, returned: 0 },
    { kind: 'mail.lost', part: 'mail', failed: 1, returned: 2 },
    { kind: 'work.failed', part: 'work' },
    { kind: 'chat.untaken', part: 'chat' },
    { kind: 'chat.givenUp', part: 'chat', count: 2 },
  ];

  test.each(['en', 'ro', 'es'] as const)(
    'in %s everything that is wrong has a title and what to do about it, with no hole left',
    (locale) => {
      const t = translator(locale);
      for (const fault of faults) {
        const { title, means, toDo } = faultWords(t, locale, fault, NOW);
        expect(toDo.length, fault.kind).toBeGreaterThan(0);
        for (const text of [title, ...means, ...toDo]) {
          expect(text, fault.kind).toMatch(/\S/);
          expect(text, fault.kind).not.toMatch(/[{}]|server\.[a-z]/);
        }
      }
    },
  );

  test('a failed backup is of last night only when it was in the night before', () => {
    // Bucharest is three hours ahead in June.
    expect(lastNight(new Date('2027-06-14T00:10:00Z'), NOW)).toBe(true);
    expect(lastNight(new Date('2027-06-13T17:30:00Z'), NOW)).toBe(true);
    expect(lastNight(new Date('2027-06-13T12:00:00Z'), NOW)).toBe(false);
    expect(lastNight(new Date('2027-06-12T00:10:00Z'), NOW)).toBe(false);
  });

  test('every kind of work and every family of emails has a name of its own', () => {
    for (const locale of ['en', 'ro', 'es'] as const) {
      const t = translator(locale);
      const works = JOB_KINDS.map(({ kind }) => workName(t, kind));
      expect(new Set(works).size, locale).toBe(JOB_KINDS.length);
      for (const { kind } of JOB_KINDS) expect(workName(t, kind), kind).not.toBe(kind);
      const families = new Set(
        [...TEMPLATE_KEYS, 'campaign.test', 'newsletter.confirm', 'template.test'].map(
          (key) => key.split('.')[0] ?? '',
        ),
      );
      for (const family of families) expect(familyName(t, family), family).not.toBe(family);
    }
  });
});

test('an address opens a part of the page and nothing else', () => {
  for (const part of PARTS) expect(isPart(part)).toBe(true);
  for (const none of [null, '', 'email', 'constructor']) expect(isPart(none)).toBe(false);
});

describe('the space on the disk', () => {
  const FOLDER = { FILES_PRIVATE_DIR: '/srv/example/files/private' };
  const disk: FileSystem = { bsize: 4096, blocks: 1000, bfree: 400, bavail: 350 };

  test('is of the disk the files stand on, counted as df counts it', async () => {
    const asked: string[] = [];
    const found = await readDisk(FOLDER, (folder) => {
      asked.push(folder);
      return Promise.resolve(disk);
    });
    expect(asked).toEqual([FOLDER.FILES_PRIVATE_DIR]);
    expect(found).toEqual({ used: 600 * 4096, free: 350 * 4096, size: 950 * 4096 });
    expect(found === undefined ? undefined : usedShare(found)).toBeCloseTo(600 / 950);
  });

  test('is not measured without the folder, when the disk refuses, or when it holds nothing', async () => {
    const read = (): Promise<FileSystem> => Promise.resolve(disk);
    expect(await readDisk({}, read)).toBeUndefined();
    expect(await readDisk(FOLDER, () => Promise.reject(new Error('ENOENT')))).toBeUndefined();
    const none = { bsize: 4096, blocks: 0, bfree: 0, bavail: 0 };
    expect(await readDisk(FOLDER, () => Promise.resolve(none))).toBeUndefined();
  });

  test('is not waited for when the disk does not answer', async () => {
    const began = Date.now();
    expect(await readDisk(FOLDER, () => new Promise(() => undefined))).toBeUndefined();
    expect(Date.now() - began).toBeLessThan(20_000);
  });
});
