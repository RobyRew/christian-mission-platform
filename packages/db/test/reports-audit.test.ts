/**
 * The record a read of the audit explorer leaves (packages/db/src/reports/audit.ts; docs/hardening.md, P2-13):
 * its filter names what narrows the list and leaves out the page cursor `before`.
 */
import { describe, expect, it } from 'vitest';

import type { Queryable } from '../src/context.ts';
import {
  accessFilterOf,
  auditFilterOf,
  readAccessTrail,
  readAuditTrail,
} from '../src/reports/audit.ts';

/** A client that answers every list with no rows and keeps the values of each record of a read. */
function recordingClient(): { client: Queryable; recorded: unknown[][] } {
  const recorded: unknown[][] = [];
  const client = {
    query: (text: string, values?: unknown[]) => {
      if (text.includes('insert into data_access_event')) recorded.push(values ?? []);
      return Promise.resolve({ rows: [], rowCount: 0 });
    },
  } as unknown as Queryable;
  return { client, recorded };
}

const NOW = new Date('2027-03-01T12:00:00Z');

describe('the record of a read of the audit lists', () => {
  it('leaves the cursor out of the filter of a page of the changes', async () => {
    const { client, recorded } = recordingClient();
    await readAuditTrail(
      client,
      auditFilterOf(new URLSearchParams('action=application&days=30&before=12345')),
      NOW,
    );
    expect(recorded).toHaveLength(1);
    const [kind, subject, filter, rows] = recorded[0] ?? [];
    expect([kind, subject, rows]).toEqual(['read', 'audit_event', 0]);
    expect(JSON.parse(String(filter))).toEqual({ action: 'application', days: 30 });
  });

  it('leaves the cursor out of the filter of a page of the reads', async () => {
    const { client, recorded } = recordingClient();
    await readAccessTrail(
      client,
      accessFilterOf(new URLSearchParams('kind=read&subject=audit_event&before=999')),
      NOW,
    );
    expect(recorded).toHaveLength(1);
    const [kind, subject, filter, rows] = recorded[0] ?? [];
    expect([kind, subject, rows]).toEqual(['read', 'data_access_event', 0]);
    expect(JSON.parse(String(filter))).toEqual({ kind: 'read', subject: 'audit_event' });
  });

  it('records the first page with the same filter as a later one', async () => {
    const { client, recorded } = recordingClient();
    await readAuditTrail(client, auditFilterOf(new URLSearchParams('action=survey')), NOW);
    await readAuditTrail(client, auditFilterOf(new URLSearchParams('action=survey&before=7')), NOW);
    expect(recorded.map((values) => values[2])).toEqual([recorded[0]?.[2], recorded[0]?.[2]]);
  });
});
