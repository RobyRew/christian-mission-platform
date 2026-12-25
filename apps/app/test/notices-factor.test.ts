// docs/hardening.md, review H4, P2-15.1 and its second round: the page of a person's notices
// (/settings/notifications, components/notifications/notices.ts) read the person's actor with a second factor
// whatever the session held, so a session without one listed, and could switch, the notices of a staff role
// and read the names of the seasons of its digest. The actor is now read with the factor the session has, as
// the portal reads it since the first round (`withSessionFactor`, set by the middleware).
//
// The read of the actor and the reads of the person's choices are stand-ins. Every id and name is invented.
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { readActor } from '@platform/db/actor';
import type pg from 'pg';

import { loadNotices, switchNotice } from '../src/components/notifications/notices.ts';
import { withSessionFactor } from '../src/components/portal/load.ts';
import { UnknownAction } from '../src/components/staff/form.ts';

vi.mock('@platform/db/actor', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, readActor: vi.fn() };
});

vi.mock('@platform/email/campaigns/choice', () => ({
  campaignsOn: () => Promise.resolve(true),
  remindersOn: () => Promise.resolve(true),
  setCampaigns: () => Promise.resolve(),
}));

vi.mock('@platform/email/notifications', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    notificationsOf: () => Promise.resolve({ application_digest: true, contact_alert: true }),
    seasonDigestsOf: () => Promise.resolve(new Map()),
    setNotification: vi.fn(() => Promise.resolve()),
    setSeasonDigest: vi.fn(() => Promise.resolve()),
  };
});

const SEASON = '5ca1e000-0000-4000-8000-0000000000a1';

/** The transaction: the seasons that are not archived. */
const CLIENT = {
  query: () => Promise.resolve({ rows: [{ id: SEASON, name: { en: 'Season Example' } }] }),
} as unknown as pg.PoolClient;

/** The coordinator of the organisation, a staff role, as stored: without a second factor. */
function coordinator(): Actor {
  const persona = PERSONAS.find((each) => each.name === 'coordinator of the organisation');
  const actor = persona === undefined ? undefined : actorOf(persona);
  if (actor === undefined) throw new Error('The harness has no coordinator');
  return { ...actor, secondFactor: false };
}

const COORDINATOR = coordinator();

beforeEach(() => {
  vi.mocked(readActor).mockImplementation((_client, _id, options) =>
    Promise.resolve({ ...COORDINATOR, secondFactor: options.secondFactor }),
  );
});

describe("the notices page reads the actor with the session's second factor (P2-15.1)", () => {
  test.each([
    ['answers no', false],
    ['could not be learnt', 'unknown'],
  ] as const)(
    "a coordinator whose session factor %s is listed no staff role's notice and no season",
    async (_name, factor) => {
      const page = await withSessionFactor(
        () => Promise.resolve(factor),
        () => loadNotices(CLIENT, COORDINATOR.person),
      );

      expect(page.kinds).toEqual([]);
      expect(page.seasons).toEqual([]);
      expect(page.campaigns).toBe(true);
    },
  );

  test("a coordinator whose session factor answers no cannot switch a staff role's notice", async () => {
    const posted = withSessionFactor(
      () => Promise.resolve(false),
      () =>
        switchNotice(
          CLIENT,
          COORDINATOR.person,
          new URLSearchParams({ kind: 'application_digest', enabled: 'false' }),
        ),
    );

    await expect(posted).rejects.toBeInstanceOf(UnknownAction);
  });

  test('a coordinator whose session factor answers yes is listed both notices and the season (the control)', async () => {
    const page = await withSessionFactor(
      () => Promise.resolve(true),
      () => loadNotices(CLIENT, COORDINATOR.person),
    );

    expect(page.kinds.map((each) => each.kind)).toEqual(['application_digest', 'contact_alert']);
    expect(page.seasons.map((each) => each.id)).toEqual([SEASON]);
  });
});
