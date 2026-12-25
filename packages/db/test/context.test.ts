import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { describe, expect, test } from 'vitest';
import { ContextError, SYSTEM_CONTEXTS, withContext } from '../src/context.ts';
import type { ActorContext, Context } from '../src/context.ts';

// A stand-in for a connection: it records every query it is sent and answers each with no rows.
function recordingClient(): { client: pg.Client; sent: { text: string; values: unknown }[] } {
  const sent: { text: string; values: unknown }[] = [];
  const stand = {
    query: (text: unknown, values?: unknown) => {
      sent.push({ text: String(text), values });
      return Promise.resolve({ rows: [], rowCount: 0 });
    },
  };
  return { client: stand as unknown as pg.Client, sent };
}

// An actor whose every value is acceptable, for a test to spoil one value of.
function actor(): ActorContext {
  return {
    person: randomUUID(),
    permissions: ['person.read', 'season_edit', 'role-panel'],
    regions: [randomUUID()],
    seasons: [randomUUID()],
    teams: [randomUUID()],
    reason: randomUUID(),
  };
}

// Runs withContext on a recording client and expects a ContextError with no query sent and no work run.
async function expectRefusedBeforeAnyQuery(context: Context): Promise<void> {
  const { client, sent } = recordingClient();
  let worked = false;
  let caught: unknown;
  try {
    await withContext(client, context, () => {
      worked = true;
      return Promise.resolve();
    });
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ContextError);
  expect(sent).toEqual([]);
  expect(worked).toBe(false);
}

const NOT_UUIDS = ['', 'not-a-uuid', '1234', `${randomUUID()}x`, `'; drop table person; --`];

describe('withContext', () => {
  // A positive control: the acceptable actor and a known system name reach the connection, so the refusals
  // below are owed to the spoiled value alone.
  test('sends queries for an acceptable actor and for each known system name', async () => {
    const first = recordingClient();
    await withContext(first.client, { actor: actor() }, () => Promise.resolve(undefined));
    expect(first.sent.length).toBeGreaterThan(0);

    // The ten of docs/plan/03-data-and-permissions.md §3, the image pipeline's (docs/slices/P0-09.md), and
    // the unsubscribe link's (docs/slices/P2-08.md), the pages' schedule's (docs/slices/P2-10.md) and web
    // push's (docs/slices/P2-12.md), the newsletter box's confirmations (docs/slices/P1-S3.md), and the chat
    // service's (docs/slices/P2-14.md), the exchange rates' (docs/slices/P3-03.md), the calendar feed's
    // (the hardening review H5, P2-07.3), the season's pictures' (docs/slices/P1-21.md) and the teams' that were
    // opened (docs/slices/P1-24.md).
    expect(SYSTEM_CONTEXTS).toHaveLength(24);
    expect(SYSTEM_CONTEXTS).toContain('team-opening');
    expect(SYSTEM_CONTEXTS).toContain('season-pictures');
    expect(SYSTEM_CONTEXTS).toContain('applicant-code');
    expect(SYSTEM_CONTEXTS).toContain('calendar-feed');
    expect(SYSTEM_CONTEXTS).toContain('newsletter-confirm');
    expect(SYSTEM_CONTEXTS).toContain('contact-alert');
    expect(SYSTEM_CONTEXTS).toContain('mail-unsubscribe');
    expect(SYSTEM_CONTEXTS).toContain('media-processing');
    for (const name of SYSTEM_CONTEXTS) {
      const each = recordingClient();
      await withContext(each.client, { system: name }, () => Promise.resolve(undefined));
      expect(each.sent.length).toBeGreaterThan(0);
    }
  });

  test('refuses, before any query, a person that is not a UUID', async () => {
    for (const value of NOT_UUIDS) {
      await expectRefusedBeforeAnyQuery({ actor: { ...actor(), person: value } });
    }
  });

  test('refuses, before any query, a region, a season or a team that is not a UUID', async () => {
    for (const value of NOT_UUIDS) {
      await expectRefusedBeforeAnyQuery({ actor: { ...actor(), regions: [randomUUID(), value] } });
      await expectRefusedBeforeAnyQuery({ actor: { ...actor(), seasons: [value] } });
      await expectRefusedBeforeAnyQuery({ actor: { ...actor(), teams: [randomUUID(), value] } });
    }
  });

  test('refuses, before any query, a reason that is not a UUID', async () => {
    for (const value of NOT_UUIDS) {
      await expectRefusedBeforeAnyQuery({ actor: { ...actor(), reason: value } });
    }
  });

  test('refuses, before any query, a permission key with a comma, a quote, a space or a capital letter', async () => {
    // A comma would split one key into two in the setting, which is why it is refused.
    for (const key of [
      'person.read,season.edit',
      "person'read",
      'person"read',
      'person read',
      'Person.read',
    ]) {
      await expectRefusedBeforeAnyQuery({
        actor: { ...actor(), permissions: ['season.read', key] },
      });
    }
  });

  test('refuses, before any query, an unknown system name', async () => {
    for (const name of ['', 'no-such-context', 'SYSTEM', `${SYSTEM_CONTEXTS[0]}x`]) {
      await expectRefusedBeforeAnyQuery({ system: name });
    }
  });
});
