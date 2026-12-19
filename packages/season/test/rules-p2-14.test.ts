import type * as crypto from 'node:crypto';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';

import { SettingsError } from '@platform/core/settings';
import type { Queryable } from '@platform/db/context';
import { describe, expect, test, vi } from 'vitest';

import {
  buildRoster,
  gateOf,
  opensGroup,
  type RosterRow,
  rosterDigest,
  type SeasonOfChat,
} from '../src/chat/roster.ts';
import { carriesCredential, readChatSettings } from '../src/chat/settings.ts';
import {
  issueTicket,
  needsSending,
  RESEND_AFTER_MS,
  resetStateOf,
  TICKET_FORM,
} from '../src/chat/store.ts';
import { fetchUnread, sendReset } from '../src/chat/wire.ts';

// docs/hardening.md, "P2-14 — the chat in the portal": the rules that need no database, each written from its
// sentence. The credential comparison is watched through the standard library's constant-time comparison.

vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof crypto>();
  return { ...actual, timingSafeEqual: vi.fn(actual.timingSafeEqual) };
});

const SECRET = 'S'.repeat(40);
const SERVICE = { origin: 'https://chat.example.org', secret: SECRET };

function sha256(text: string): Buffer {
  return createHash('sha256').update(text, 'utf8').digest();
}

describe('the ticket the database keeps', () => {
  test('is the SHA-256 of a 43 character base64url ticket, and the ticket itself is stored nowhere', async () => {
    const calls: { text: string; values: unknown[] }[] = [];
    const client: Queryable = {
      query: (text, values = []) => {
        calls.push({ text, values });
        return Promise.resolve({ rows: [] });
      },
    };
    const person = randomUUID();
    const ticket = await issueTicket(client, person);
    expect(ticket).toMatch(TICKET_FORM);
    expect(ticket).toHaveLength(43);
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.values[0]).toBe(person);
    expect(call?.values[1]).toEqual(sha256(ticket));
    expect(call?.values).not.toContain(ticket);
    expect(call?.text).not.toContain(ticket);
    // Control: a second ticket is another one with another digest.
    const other = await issueTicket(client, person);
    expect(other).not.toBe(ticket);
    expect(calls[1]?.values[1]).toEqual(sha256(other));
  });
});

describe('the bearer check', () => {
  test('compares the SHA-256 digests of both sides with the constant-time comparison', () => {
    const mocked = vi.mocked(timingSafeEqual);
    mocked.mockClear();
    const header = `Bearer ${SECRET}`;
    expect(carriesCredential(header, SERVICE)).toBe(true);
    expect(mocked).toHaveBeenCalledTimes(1);
    const [given, wanted] = mocked.mock.calls[0] ?? [];
    expect(given).toEqual(sha256(header));
    expect(wanted).toEqual(sha256(header));
  });

  test('refuses a header that is not exactly the bearer, of any length, without throwing', () => {
    const mocked = vi.mocked(timingSafeEqual);
    mocked.mockClear();
    for (const header of [
      null,
      '',
      SECRET,
      `bearer ${SECRET}`,
      `Bearer ${SECRET} `,
      `Bearer ${SECRET}x`,
      `Bearer ${SECRET.slice(1)}`,
      'Bearer x',
    ]) {
      expect(carriesCredential(header, SERVICE)).toBe(false);
    }
    // Every header but the absent one reaches the comparison, as digests of one length.
    expect(mocked).toHaveBeenCalledTimes(7);
    for (const [given, wanted] of mocked.mock.calls) {
      expect((given as Buffer).length).toBe(32);
      expect((wanted as Buffer).length).toBe(32);
    }
  });
});

describe('the worker’s chat settings', () => {
  test('are none when none is set, even when both are empty', () => {
    expect(readChatSettings({})).toBeUndefined();
    expect(readChatSettings({ CHAT_ORIGIN: '', CHAT_SERVICE_SECRET: '  ' })).toBeUndefined();
  });

  test('name each missing or malformed one when one is set', () => {
    const only = (env: Record<string, string>): string[] => {
      try {
        readChatSettings(env);
      } catch (error) {
        if (error instanceof SettingsError) return [...error.settings];
        throw error;
      }
      return [];
    };
    expect(only({ CHAT_ORIGIN: 'https://chat.example.org' })).toEqual(['CHAT_SERVICE_SECRET']);
    expect(only({ CHAT_SERVICE_SECRET: SECRET })).toEqual(['CHAT_ORIGIN']);
    expect(only({ CHAT_ORIGIN: 'https://chat.example.org', CHAT_SERVICE_SECRET: 'short' })).toEqual(
      ['CHAT_SERVICE_SECRET'],
    );
    expect(only({ CHAT_ORIGIN: 'not an origin', CHAT_SERVICE_SECRET: SECRET })).toEqual([
      'CHAT_ORIGIN',
    ]);
    expect(
      only({ CHAT_ORIGIN: 'chat.example.org/path', CHAT_SERVICE_SECRET: 'bad secret!' }),
    ).toEqual(['CHAT_ORIGIN', 'CHAT_SERVICE_SECRET']);
  });

  test('are the service when both are in form', () => {
    expect(
      readChatSettings({ CHAT_ORIGIN: 'https://chat.example.org', CHAT_SERVICE_SECRET: SECRET }),
    ).toEqual(SERVICE);
  });
});

const SEASON: SeasonOfChat = {
  season: randomUUID(),
  slug: 'example-season',
  name: { en: 'Example season' },
  writableUntil: null,
};

function row(person: string, over: Partial<RosterRow> = {}): RosterRow {
  return {
    person,
    givenName: 'Example',
    familyName: person.slice(0, 4),
    locale: 'en',
    minor: false,
    guardianChat: false,
    team: null,
    teamName: null,
    function: null,
    staff: null,
    ...over,
  };
}

const P = [1, 2, 3, 4, 5, 6].map((n) => `00000000-0000-4000-8000-00000000000${n}`);
const [P1 = '', P2 = '', P3 = '', P4 = '', P5 = '', P6 = ''] = P;
const TEAM = '10000000-0000-4000-8000-000000000001';

describe('the chat gate of a minor', () => {
  test('is closed to a minor whose guardian chat answer is not yes, open to one whose is, and to an adult', () => {
    expect(gateOf(true, false)).toBe('guardian_consent');
    expect(gateOf(true, true)).toBe('open');
    expect(gateOf(false, false)).toBe('open');
    expect(gateOf(false, true)).toBe('open');
  });

  test('keeps a gated minor in the people with the gate and out of every conversation', () => {
    const roster = buildRoster(SEASON, [
      row(P1, { team: TEAM, teamName: 'Example team', function: 'leader' }),
      row(P2, { team: TEAM, teamName: 'Example team', function: 'helper' }),
      row(P3, { team: TEAM, teamName: 'Example team', function: 'helper', minor: true }),
      row(P4, {
        team: TEAM,
        teamName: 'Example team',
        function: 'helper',
        minor: true,
        guardianChat: true,
      }),
    ]);
    const gate = (person: string): string | undefined =>
      roster.people.find((each) => each.person === person)?.gate;
    expect(gate(P3)).toBe('guardian_consent');
    expect(gate(P4)).toBe('open');
    expect(gate(P1)).toBe('open');
    const members = roster.conversations.flatMap((c) => c.members.map((m) => m.person));
    expect(members).not.toContain(P3);
    expect(members).toEqual(expect.arrayContaining([P1, P2, P4]));
    expect(roster.people.find((each) => each.person === P3)?.supervised).toBe(true);
  });

  test('leaves a team whose members are all gated without a conversation', () => {
    const roster = buildRoster(SEASON, [
      row(P3, { team: TEAM, teamName: 'Example team', function: 'helper', minor: true }),
    ]);
    expect(roster.conversations).toEqual([]);
    expect(roster.people).toHaveLength(1);
  });
});

describe('a group conversation', () => {
  test('opens with three members of whom two are adults, and not otherwise', () => {
    const adults = (n: number): { adult: boolean }[] =>
      Array.from({ length: n }, () => ({ adult: true }));
    const minors = (n: number): { adult: boolean }[] =>
      Array.from({ length: n }, () => ({ adult: false }));
    expect(opensGroup([...adults(2), ...minors(1)])).toBe(true);
    expect(opensGroup(adults(3))).toBe(true);
    // Two members, both adults: too few.
    expect(opensGroup(adults(2))).toBe(false);
    // Three members of whom one adult: too few adults.
    expect(opensGroup([...adults(1), ...minors(2)])).toBe(false);
    expect(opensGroup([])).toBe(false);
  });

  test('is marked open or closed in the roster by that rule', () => {
    const team = { team: TEAM, teamName: 'Example team' } as const;
    const open = buildRoster(SEASON, [
      row(P1, { ...team, function: 'leader' }),
      row(P2, { ...team, function: 'helper' }),
      row(P3, { ...team, function: 'helper', minor: true, guardianChat: true }),
    ]);
    expect(open.conversations[0]?.open).toBe(true);
    const closed = buildRoster(SEASON, [
      row(P1, { ...team, function: 'leader' }),
      row(P3, { ...team, function: 'helper', minor: true, guardianChat: true }),
      row(P4, { ...team, function: 'helper', minor: true, guardianChat: true }),
    ]);
    expect(closed.conversations[0]?.open).toBe(false);
  });
});

describe('the parts in the conversations', () => {
  test('give a team leader and an assistant leader the part leader in the team and others member', () => {
    const team = { team: TEAM, teamName: 'Example team' } as const;
    const roster = buildRoster(SEASON, [
      row(P1, { ...team, function: 'leader' }),
      row(P2, { ...team, function: 'assistant_leader' }),
      row(P3, { ...team, function: 'teacher' }),
      row(P4, { ...team, function: 'helper' }),
      row(P5, { ...team, function: 'other' }),
    ]);
    const part = (person: string): string | undefined =>
      roster.conversations.find((c) => c.kind === 'team')?.members.find((m) => m.person === person)
        ?.part;
    expect([part(P1), part(P2), part(P3), part(P4), part(P5)]).toEqual([
      'leader',
      'leader',
      'member',
      'member',
      'member',
    ]);
  });

  test('lead the leaders’ conversation by Directors and Coordinators, with team leaders as members, and leave out assistant leaders and System Admins', () => {
    const team = { team: TEAM, teamName: 'Example team' } as const;
    const roster = buildRoster(SEASON, [
      row(P1, { staff: 'director' }),
      row(P2, { staff: 'coordinator' }),
      row(P3, { ...team, function: 'leader' }),
      row(P4, { ...team, function: 'assistant_leader' }),
      row(P5, { staff: 'system_admin' }),
      row(P6, { ...team, function: 'helper' }),
    ]);
    const leaders = roster.conversations.find((c) => c.kind === 'leaders');
    expect(leaders?.members).toEqual([
      { person: P1, part: 'leader' },
      { person: P2, part: 'leader' },
      { person: P3, part: 'member' },
    ]);
    // The System Admin and the assistant leader are people of the chat all the same.
    expect(roster.people.map((p) => p.person)).toEqual(expect.arrayContaining([P4, P5]));
    expect(roster.people.find((p) => p.person === P5)?.staff).toBe(true);
  });
});

describe('the roster’s digest and when it is sent', () => {
  const rows = [row(P1, { staff: 'director' }), row(P2, { staff: 'coordinator' })];

  test('is one digest for one state, whatever the order of the rows, and another when a person changes', () => {
    const a = rosterDigest(buildRoster(SEASON, rows));
    const b = rosterDigest(buildRoster(SEASON, [...rows].reverse()));
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(b).toBe(a);
    const changed = rosterDigest(
      buildRoster(SEASON, [
        row(P1, { staff: 'director' }),
        row(P2, { staff: 'coordinator', locale: 'es' }),
      ]),
    );
    expect(changed).not.toBe(a);
  });

  test('is sent again when the digest changed or 24 hours passed since it was taken', () => {
    const now = new Date('2030-01-10T12:00:00Z');
    const taken = new Date(now.getTime() - 1000);
    expect(needsSending(undefined, 'a', now)).toBe(true);
    expect(needsSending({ digest: 'a', sentAt: taken }, 'a', now)).toBe(false);
    expect(needsSending({ digest: 'a', sentAt: taken }, 'b', now)).toBe(true);
    expect(needsSending({ digest: null, sentAt: null }, 'a', now)).toBe(true);
    const old = new Date(now.getTime() - RESEND_AFTER_MS);
    expect(needsSending({ digest: 'a', sentAt: old }, 'a', now)).toBe(true);
    const almost = new Date(now.getTime() - RESEND_AFTER_MS + 1);
    expect(needsSending({ digest: 'a', sentAt: almost }, 'a', now)).toBe(false);
  });
});

function answering(body: unknown, status = 200): typeof fetch {
  return () => Promise.resolve(new Response(JSON.stringify(body), { status }));
}

describe('the unread totals answer', () => {
  const A = randomUUID();
  const B = randomUUID();

  test('drops 0, caps at 1,000,000 and keeps the rest', async () => {
    const outcome = await fetchUnread(SERVICE, {
      fetch: answering({
        totals: [
          { person: A, unread: 0 },
          { person: B, unread: 5_000_000 },
        ],
      }),
    });
    expect(outcome).toEqual({ kind: 'done', value: [{ person: B, unread: 1_000_000 }] });
  });

  test.each([
    ['an id out of form', { person: 'nobody', unread: 1 }],
    ['a count that is not a number', { person: B, unread: '3' }],
    ['a count with a fraction', { person: B, unread: 1.5 }],
    ['a negative count', { person: B, unread: -1 }],
    ['a missing count', { person: B }],
    ['an entry that is not an object', 7],
  ])('rejects the whole answer for %s among good entries', async (_name, bad) => {
    const outcome = await fetchUnread(SERVICE, {
      fetch: answering({ totals: [{ person: A, unread: 2 }, bad] }),
    });
    expect(outcome).toEqual({ kind: 'failed', failure: 'answer' });
  });

  test('rejects the whole answer for a person named twice', async () => {
    const outcome = await fetchUnread(SERVICE, {
      fetch: answering({
        totals: [
          { person: A, unread: 2 },
          { person: A, unread: 3 },
        ],
      }),
    });
    expect(outcome).toEqual({ kind: 'failed', failure: 'answer' });
  });
});

describe('a reset’s effectiveAt', () => {
  const requestedAt = new Date('2030-01-10T12:00:00Z');
  const reset = {
    request: randomUUID(),
    person: randomUUID(),
    requestedBy: randomUUID(),
    requestedAt,
  };

  test('is taken when it parses and is not before requestedAt', async () => {
    const same = await sendReset(SERVICE, reset, {
      fetch: answering({ effectiveAt: requestedAt.toISOString() }),
    });
    expect(same).toEqual({ kind: 'done', value: requestedAt });
    const later = new Date('2030-01-11T12:00:00Z');
    const outcome = await sendReset(SERVICE, reset, {
      fetch: answering({ effectiveAt: later.toISOString() }),
    });
    expect(outcome).toEqual({ kind: 'done', value: later });
  });

  test.each([
    ['before requestedAt', { effectiveAt: '2030-01-10T11:59:59Z' }],
    ['not a date', { effectiveAt: 'tomorrow-ish' }],
    ['not a text', { effectiveAt: 5 }],
    ['absent', {}],
  ])('is an answer out of form when %s', async (_name, body) => {
    const outcome = await sendReset(SERVICE, reset, { fetch: answering(body) });
    expect(outcome).toEqual({ kind: 'failed', failure: 'answer' });
  });
});

describe('a reset request given up', () => {
  test('is waiting below 10 failed tries, given up at 10, and sent once sent', () => {
    expect(resetStateOf(null, 9)).toBe('waiting');
    expect(resetStateOf(null, 10)).toBe('given_up');
    expect(resetStateOf(new Date(), 10)).toBe('sent');
  });
});
