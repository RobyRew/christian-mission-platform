// docs/slices/P1-12.md, part 3, decision 16 and ruling 43: the guards of a post of a step, in their order,
// as the pure function `guardPost`: the form token, the honeypot, the time since the step was drawn, the
// limit per network address; and the other pure parts of the steps: why a season takes nothing (ruling 42), the
// texts of the consents (rulings 66 and 67), the status of a failure (ruling 72) and what was typed on a stale
// step (ruling 73). The tokens are the ones `issueFormToken` writes, under an invented secret.
import { issueFormToken, MAX_AGE_MS, MIN_FILL_MS, readFormToken } from '@platform/apply/token';
import type { StepKey } from '@platform/apply/steps';
import { createServer, type Socket } from 'node:net';

import { createPool } from '@platform/db/client';
import type { Definition } from '@platform/forms/definition';
import { describe, expect, test, vi } from 'vitest';

import { type GuardInput, guardPost, isStepAction } from '../src/components/apply/guards.ts';
import type { Values } from '../src/components/apply/posted.ts';
import { readTexts, textsField, underTexts } from '../src/components/apply/texts.ts';
import { whyNot } from '../src/components/apply/where.ts';
import { typedAnswers } from '../src/components/apply/words.ts';
import { failureStatus } from '../src/components/application/failure.ts';

const SECRET = new Uint8Array(32).fill(7);
const OTHER_SECRET = new Uint8Array(32).fill(8);
const DRAWN = 1_800_000_000_000;
const SEASON = 'summer-2027';
const APPLICATION = '6f1c1de0-5f4e-4c52-9a0e-0d5c1f2a3b4c';
const OTHER_APPLICATION = '6f1c1de0-5f4e-4c52-9a0e-0d5c1f2a3b4d';
const SUBMISSION = '0b9a8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d';

const ALLOWED = { allowed: true, retryAfterSeconds: 0 };

interface Drawing {
  application?: string | undefined;
  season?: string;
  step?: StepKey;
  secret?: Uint8Array;
  /** Milliseconds from the drawing to the post. */
  after?: number;
}

function tokenOf(drawing: Drawing = {}): GuardInput['token'] {
  const token = issueFormToken(drawing.secret ?? SECRET, {
    application: 'application' in drawing ? drawing.application : APPLICATION,
    season: drawing.season ?? SEASON,
    step: drawing.step ?? 'church',
    at: DRAWN,
    submission: SUBMISSION,
  });
  return readFormToken(SECRET, token, DRAWN + (drawing.after ?? 60_000));
}

function inputOf(changes: Partial<GuardInput> = {}): GuardInput {
  return {
    token: tokenOf(),
    season: SEASON,
    application: APPLICATION,
    honeypot: '',
    take: () => ALLOWED,
    ...changes,
  };
}

describe('the guards of a post of a step (P1-12 decision 16)', () => {
  test('a post that passes them all gives the claim of its token, and takes one token of the limit', () => {
    const take = vi.fn(() => ALLOWED);
    const result = guardPost(inputOf({ take }));
    expect(result).toEqual({
      pass: true,
      claim: {
        application: APPLICATION,
        season: SEASON,
        step: 'church',
        at: DRAWN,
        submission: SUBMISSION,
      },
    });
    expect(take).toHaveBeenCalledTimes(1);
  });

  test.each<[string, GuardInput['token']]>([
    ['no token', readFormToken(SECRET, '', DRAWN + 60_000)],
    ['a token signed under another secret', tokenOf({ secret: OTHER_SECRET })],
    ['a token of another season', tokenOf({ season: 'summer-2026' })],
    ['a token of another application', tokenOf({ application: OTHER_APPLICATION })],
    ['a token of the review, which no step posts', tokenOf({ step: 'review' })],
  ])('%s is refused with 400, and the limit is not taken', (_, token) => {
    const take = vi.fn(() => ALLOWED);
    expect(guardPost(inputOf({ token, take }))).toEqual({
      pass: false,
      reason: 'token',
      status: 400,
    });
    expect(take).not.toHaveBeenCalled();
  });

  test('a token that names an application is refused for a person who has none', () => {
    expect(guardPost(inputOf({ application: undefined }))).toMatchObject({ reason: 'token' });
  });

  test('the first step passes without an application, and while another device has made one', () => {
    const token = tokenOf({ application: undefined, step: 'about' });
    expect(guardPost(inputOf({ token, application: undefined })).pass).toBe(true);
    expect(guardPost(inputOf({ token })).pass).toBe(true);
  });

  test('a post before 2 seconds is too fast and one after 24 hours too old, both 400', () => {
    const fast = { pass: false, reason: 'fast', status: 400 };
    const old = { pass: false, reason: 'old', status: 400 };
    const after = (ms: number) => guardPost(inputOf({ token: tokenOf({ after: ms }) }));
    expect(after(MIN_FILL_MS - 1)).toEqual(fast);
    expect(after(MIN_FILL_MS).pass).toBe(true);
    expect(after(MAX_AGE_MS).pass).toBe(true);
    expect(after(MAX_AGE_MS + 1)).toEqual(old);
  });

  test('a filled honeypot is answered as a save, before the time and the limit, and its hit is counted', () => {
    const refusing = { allowed: false, retryAfterSeconds: 30 };
    for (const token of [tokenOf(), tokenOf({ after: 10 }), tokenOf({ after: MAX_AGE_MS + 1 })]) {
      const take = vi.fn(() => refusing);
      expect(guardPost(inputOf({ token, honeypot: 'https://example.org', take }))).toEqual({
        pass: false,
        reason: 'honeypot',
        status: 303,
      });
      expect(take).toHaveBeenCalledTimes(1);
    }
  });

  test('the token comes before the honeypot', () => {
    const token = tokenOf({ secret: OTHER_SECRET });
    expect(guardPost(inputOf({ token, honeypot: 'x' }))).toMatchObject({ reason: 'token' });
  });

  test('the limit is 429 with the seconds to wait, one at the least, and is asked after the time', () => {
    const take = vi.fn(() => ({ allowed: false, retryAfterSeconds: 30 }));
    expect(guardPost(inputOf({ take }))).toEqual({
      pass: false,
      reason: 'limit',
      status: 429,
      retryAfter: 30,
    });
    const none = { allowed: false, retryAfterSeconds: 0 };
    expect(guardPost(inputOf({ take: () => none }))).toMatchObject({ retryAfter: 1 });

    take.mockClear();
    expect(guardPost(inputOf({ token: tokenOf({ after: 10 }), take }))).toMatchObject({
      reason: 'fast',
    });
    expect(take).not.toHaveBeenCalled();
  });

  test('a step is posted with next, back or leave and nothing else', () => {
    expect(['next', 'back', 'leave'].every(isStepAction)).toBe(true);
    for (const value of ['send', 'withdraw', 'ask', '', 'NEXT', null, undefined]) {
      expect(isStepAction(value)).toBe(false);
    }
  });
});

describe('why a season takes no applications (P1-12 ruling 42)', () => {
  const dates = { registrationOpensOn: '2027-03-10', registrationClosesOn: '2027-03-20' };
  const at = (state: string, now: string, timeZone = 'Europe/Bucharest'): unknown =>
    whyNot({ state, timeZone, ...dates }, new Date(now));

  test('before its first day it is early, with that day; after its last day it is closed', () => {
    expect(at('registration_open', '2027-03-01T12:00:00Z')).toEqual({
      why: 'early',
      opensOn: '2027-03-10',
    });
    expect(at('announced', '2027-03-15T12:00:00Z')).toEqual({ why: 'early', opensOn: undefined });
    expect(at('registration_open', '2027-03-21T12:00:00Z')).toEqual({ why: 'closed' });
  });

  test('past its registration by its state it is closed, its last day still to come or not', () => {
    for (const state of ['preparation', 'running', 'closed', 'archived']) {
      expect(at(state, '2027-03-15T12:00:00Z'), state).toEqual({ why: 'closed' });
      expect(at(state, '2027-03-01T12:00:00Z'), state).toEqual({ why: 'closed' });
    }
  });

  test("the day is the season's own: on one moment two zones stand on either side of it", () => {
    // 23:30 on 20 March in London is 01:30 on 21 March in Bucharest.
    const moment = '2027-03-20T23:30:00Z';
    expect(at('registration_open', moment, 'Europe/Bucharest')).toEqual({ why: 'closed' });
    expect(at('registration_open', moment, 'Europe/London')).toEqual({
      why: 'early',
      opensOn: undefined,
    });
  });
});

describe('the texts of the consents (P1-12 rulings 66 and 67)', () => {
  const TEXTS = {
    privacy: 'page:privacy@6f1c1de0-5f4e-4c52-9a0e-0d5c1f2a3b4c',
    photo: 'text:consent.photo.text@0123456789abcdef',
    newsletter: 'text:consent.newsletter.text@0123456789abcdef',
  };

  test('the hidden field is read back as it was written, a page not published among them', () => {
    expect(readTexts(textsField(TEXTS))).toEqual(TEXTS);
    for (const field of [undefined, '', '- - -', '- - - - -', '- - - nothing']) {
      expect(readTexts(field), String(field)).toBeUndefined();
    }
  });

  test('an answer under another reference, or under none, is left out and named', () => {
    const values: Values = new Map([
      ['consents.privacy', ['yes']],
      ['consents.conduct', ['yes']],
      ['consents.photo', ['no']],
    ]);
    const same = underTexts(values, TEXTS, TEXTS);
    // The rules have no text: a tick under none is no answer, though both sides name none.
    expect([...same.renewed]).toEqual(['conduct']);
    expect([...same.values.keys()]).toEqual(['consents.privacy', 'consents.photo']);
    const other = underTexts(values, { ...TEXTS, photo: 'text:other@0123456789abcdef' }, TEXTS);
    expect([...other.renewed]).toEqual(['conduct', 'photo']);
    expect([...underTexts(values, {}, TEXTS).values.keys()]).toEqual([]);
  });
});

describe('the status of a failure (P1-12 ruling 72)', () => {
  test("a database that takes the connection and never answers is 503 by the driver's own limit", async () => {
    const sockets: Socket[] = [];
    const server = createServer((socket) => {
      sockets.push(socket);
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('no port');
    const pool = createPool(`postgresql://app_rw@127.0.0.1:${String(address.port)}/nothing`, 1);
    pool.on('error', () => undefined);
    pool.options.connectionTimeoutMillis = 200;
    try {
      // The first waits for the server, the second for a connection of the pool.
      const failures = await Promise.all(
        [pool.connect(), pool.connect()].map((connecting) =>
          connecting.then(
            () => undefined,
            (error: unknown) => error,
          ),
        ),
      );
      for (const failure of failures) {
        expect(failure).toBeInstanceOf(Error);
        expect((failure as { code?: unknown }).code).toBeUndefined();
        expect(failureStatus(failure)).toBe(503);
      }
    } finally {
      await pool.end();
      for (const socket of sockets) socket.destroy();
      server.close();
    }
  });

  test('a code says it as before, and anything else is 500', () => {
    for (const code of ['08006', '53300', '57P01', 'ECONNREFUSED', 'ETIMEDOUT']) {
      expect(failureStatus(Object.assign(new Error('x'), { code })), code).toBe(503);
    }
    for (const failure of [
      new Error('Some other words'),
      Object.assign(new Error('timeout expired'), { code: '23505' }),
      'timeout expired',
      undefined,
    ]) {
      expect(failureStatus(failure)).toBe(500);
    }
  });
});

describe('what was typed on a stale step of the questions (P1-12 ruling 73)', () => {
  const definition: Definition = {
    questions: [
      {
        key: 'q1',
        type: 'short_text',
        label: { en: 'A short text' },
        required: false,
        class: 'C2',
      },
      {
        key: 'q2',
        type: 'number',
        label: { en: 'A number' },
        required: false,
        class: 'C2',
        max: 9,
      },
    ],
  } as unknown as Definition;

  test('an answer out of form is listed as typed, and one that is saved already is not', () => {
    const lines = (typed: Record<string, unknown>): unknown =>
      typedAnswers(definition, typed, { q2: 7 }, 'en');
    expect(lines({ q1: 'x'.repeat(1_200), q2: '7' })).toEqual([
      { label: 'A short text', value: 'x'.repeat(1_200) },
    ]);
    expect(lines({ q1: ' ', q2: '700' })).toEqual([{ label: 'A number', value: '700' }]);
  });
});
