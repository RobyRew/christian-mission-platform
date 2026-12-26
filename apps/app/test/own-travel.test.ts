// The travel details given on the page of the application (docs/slices/P1-22.md, section 3.10; docs/slices/P1-23.md, step
// B, parcel B7): the one post of a trip that somebody with the code of an email alone reaches. Its guards are those of
// the other posts of the page, and the details are written for the person of the request and the season of the address,
// whatever else the post holds. The writing itself is a stand-in here; that `saveTravel` takes the person's own
// accepted application alone is in packages/apply/test/rules-p2-04.integration.test.ts. Every value is invented.
import { issueFormToken } from '@platform/apply/token';
import { TripError } from '@platform/apply/trip/errors';
import { saveTravel } from '@platform/apply/trip/travel';
import type { LimitContext } from '@platform/core/http/client-address';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { ApplyContext, OwnPage } from '../src/components/apply/contract.ts';
import {
  type Answered,
  type DrawnAgain,
  ownToken,
  performOwn,
  type Visitor,
} from '../src/components/application/actions.ts';

import { aContext, anOwn, anOwnPage, PERSON } from './support/own-status.ts';

vi.mock('@platform/apply/trip/travel', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, saveTravel: vi.fn() };
});
vi.mock('../src/applicant.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    asOwn: (_pool: unknown, _person: string, work: (client: unknown) => unknown) => work(CLIENT),
  };
});

const CLIENT = { query: () => Promise.reject(new Error('Nothing is asked of the database')) };
/** Typed in a field; the word without a space is looked for in the log, however a line would write the rest. */
const PLACE = 'Station Exampleville-7Q2';
const ALLOWED = { allowed: true, retryAfterSeconds: 0 };
const save = vi.mocked(saveTravel);

const lines: string[] = [];
const write = (...parts: unknown[]): void => void lines.push(JSON.stringify(parts));
const log = { info: write, warn: write, error: write, child: () => log };

function context(more: Partial<ApplyContext['request']> = {}): ApplyContext {
  const made = aContext();
  return {
    ...made,
    log: log as unknown as ApplyContext['log'],
    request: { ...made.request, ...more },
  };
}

const page = (status: OwnPage['own']['status'] = 'accepted'): OwnPage =>
  anOwnPage(anOwn({ status }));

function visitor(taken: NonNullable<Visitor['taken']> = ALLOWED): Visitor {
  return {
    from: {} as unknown as LimitContext,
    trusted: [] as unknown as Visitor['trusted'],
    taken,
  };
}

/** The post the card sends, a minute after it was drawn. */
function posted(more: Record<string, string> = {}, of: ApplyContext = context()): URLSearchParams {
  return new URLSearchParams({
    action: 'travel',
    token: ownToken(of, page(), Date.now() - 60_000),
    expected: '3',
    travelVersion: '',
    transport: 'train',
    arrivalOn: '2027-08-01',
    arrivalTime: '16:40',
    arrivalPlace: PLACE,
    departureOn: '2027-08-14',
    departureTime: '',
    departurePlace: '',
    meeting: 'own_way',
    ...more,
  });
}

function drawn(answer: Answered): DrawnAgain {
  if ('done' in answer) throw new Error('The post was taken');
  return answer;
}

beforeEach(() => {
  save.mockReset();
  save.mockResolvedValue(undefined);
  lines.length = 0;
});

describe('the travel details of somebody accepted', () => {
  test('are written for the person of the request and the season of the address, and lead back to the page', async () => {
    const answer = await performOwn(
      context(),
      page(),
      posted({
        // What a form of another hand may add: none of it is read.
        person: '00000000-0000-4000-8000-000000000009',
        application: '00000000-0000-4000-8000-000000000008',
        slug: 'another-season',
        season: 'another-season',
      }),
      visitor(),
    );
    expect(answer).toEqual({ done: '/apply/summer-camps-2027?travel=1' });
    expect(save).toHaveBeenCalledTimes(1);
    const [call] = save.mock.calls;
    expect(call?.[1]).toBe(PERSON);
    expect(call?.[2]).toMatchObject({
      slug: 'summer-camps-2027',
      expected: null,
      values: { transport: 'train', arrivalOn: '2027-08-01', arrivalPlace: PLACE },
    });
  });

  test('changed ones are held against the version they were drawn from', async () => {
    await performOwn(context(), page(), posted({ travelVersion: '4' }), visitor());
    expect(save.mock.calls[0]?.[2].expected).toBe(4);
    await performOwn(context(), page(), posted({ travelVersion: 'x' }), visitor());
    expect(save.mock.calls[1]?.[2].expected).toBeNull();
  });

  test('without a person, or a token of this form, nothing is written', async () => {
    const other = context();
    const claim = {
      application: page().own.id,
      season: 'summer-camps-2027',
      step: 'review' as const,
      at: Date.now() - 60_000,
      submission: '0b9a8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d',
    };
    const key = other.services.secrets.form;
    const refused: [string, ApplyContext, Record<string, string>, number][] = [
      ['nobody', context({ person: undefined }), {}, 404],
      ['no token', other, { token: '' }, 400],
      ['another key', other, { token: issueFormToken(new Uint8Array(32).fill(9), claim) }, 400],
      [
        'another application',
        other,
        { token: issueFormToken(key, { ...claim, application: claim.submission }) },
        400,
      ],
      ['another season', other, { token: issueFormToken(key, { ...claim, season: 'x' }) }, 400],
      ['at once', other, { token: issueFormToken(key, { ...claim, at: Date.now() }) }, 400],
    ];
    for (const [name, of, more, status] of refused) {
      expect(drawn(await performOwn(of, page(), posted(more), visitor())).status, name).toBe(
        status,
      );
    }
    expect(save).not.toHaveBeenCalled();
  });

  test('past the limit of the network address nothing is written, and the wait is told', async () => {
    const answer = drawn(
      await performOwn(
        context(),
        page(),
        posted(),
        visitor({ allowed: false, retryAfterSeconds: 40 }),
      ),
    );
    expect(answer).toMatchObject({ status: 429, refusal: { code: 'limit' }, retryAfter: 40 });
    expect(save).not.toHaveBeenCalled();
  });

  test('with fields at fault they are drawn again as typed, each with its fault', async () => {
    const answer = drawn(
      await performOwn(
        context(),
        page(),
        posted({ transport: 'rocket', arrivalOn: '' }),
        visitor(),
      ),
    );
    expect(answer).toMatchObject({ status: 422, cause: 'travel', expected: 3 });
    expect([...(answer.travel?.faults ?? [])].sort()).toEqual(['arrivalOn', 'transport']);
    expect(JSON.stringify(answer.travel?.typed?.values)).toContain(PLACE);
    expect(save).not.toHaveBeenCalled();
  });

  test('details changed meanwhile are drawn as they are now, so that the next press writes over nothing unseen', async () => {
    save.mockRejectedValue(new TripError('stale'));
    const answer = drawn(
      await performOwn(context(), page(), posted({ travelVersion: '4' }), visitor()),
    );
    expect(answer).toMatchObject({ status: 409, refusal: { code: 'stale' }, expected: 3 });
    expect(answer.travel).toEqual({ faults: [] });
  });

  test.each([
    ['closed', 409],
    ['archived', 409],
    ['not_accepted', 409],
    ['not_found', 404],
  ] as const)('%s is told as such, with nothing to send again', async (code, status) => {
    save.mockRejectedValue(new TripError(code));
    const answer = drawn(await performOwn(context(), page(), posted(), visitor()));
    expect(answer.status).toBe(status);
    expect(answer.travel).toBeUndefined();
  });

  test('what was typed stands there again after a page that was too old, the limit and a failure, with its version', async () => {
    const claim = {
      application: page().own.id,
      season: 'summer-camps-2027',
      step: 'review' as const,
    };
    const old = issueFormToken(context().services.secrets.form, {
      ...claim,
      at: Date.now() - 25 * 3_600_000,
      submission: '0b9a8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d',
    });
    const kept = async (more: Record<string, string>, who = visitor()) => {
      const answer = drawn(
        await performOwn(context(), page(), posted({ travelVersion: '4', ...more }), who),
      );
      expect(JSON.stringify(answer.travel?.typed?.values), String(answer.status)).toContain(PLACE);
      expect(answer.travel?.typed?.version, String(answer.status)).toBe(4);
      return answer.status;
    };
    expect(await kept({ token: old })).toBe(400);
    expect(await kept({}, visitor({ allowed: false, retryAfterSeconds: 40 }))).toBe(429);
    save.mockRejectedValue(new Error('An invented failure'));
    expect(await kept({})).toBe(500);
  });

  test('a form of another account or browser is drawn again with nothing it held', async () => {
    const answer = drawn(await performOwn(context(), page(), posted({ token: '' }), visitor()));
    expect(answer.refusal).toEqual({ code: 'token' });
    expect(answer.travel).toBeUndefined();
  });

  test('no line of the log holds a detail that was typed', async () => {
    await performOwn(context(), page(), posted(), visitor());
    await performOwn(context(), page(), posted({ transport: 'rocket' }), visitor());
    save.mockRejectedValue(new Error(`An invented failure at ${PLACE}`));
    await performOwn(context(), page(), posted(), visitor());
    expect(lines).toHaveLength(3);
    expect(lines.join('\n')).not.toContain('Exampleville-7Q2');
  });
});
