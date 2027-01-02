/**
 * The record a reading of the history leaves (packages/db/src/reports/audit.ts; docs/hardening.md, P2-13): its filter
 * names what narrows the list, and leaves out the place `before`, which is a row of the piece before.
 */
import { describe, expect, it } from 'vitest';

import type { Queryable } from '../src/context.ts';
import { exportHistory, historyFilterOf, type Reach, readHistory } from '../src/reports/audit.ts';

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

const ANA = '00000000-0000-4000-8000-0000000000a1';
const REACH: Reach = { sealed: [], zone: 'Europe/Madrid' };
const filterOf = (query: string): ReturnType<typeof historyFilterOf> =>
  historyFilterOf(new URLSearchParams(query));
/** What each record says: how, of what, under which filter, and how many rows. */
const said = (recorded: unknown[][]): unknown[] =>
  recorded.map(([kind, subject, filter, rows]) => [
    kind,
    subject,
    JSON.parse(String(filter)) as unknown,
    rows,
  ]);

describe('the record of a reading of the history', () => {
  it('is of both records for a list of everything, and names nothing it did not narrow', async () => {
    const { client, recorded } = recordingClient();
    await readHistory(client, filterOf(''), REACH);
    expect(said(recorded)).toEqual([
      ['read', 'audit_event', {}, 0],
      ['read', 'data_access_event', {}, 0],
    ]);
  });

  it('is of the one record the list may hold', async () => {
    const { client, recorded } = recordingClient();
    await readHistory(client, filterOf('show=changes'), REACH);
    await readHistory(client, filterOf('show=opened'), REACH);
    await readHistory(client, filterOf('show=exported'), REACH);
    expect(said(recorded)).toEqual([
      ['read', 'audit_event', { show: 'changes' }, 0],
      ['read', 'data_access_event', { show: 'opened' }, 0],
      ['read', 'data_access_event', { show: 'exported' }, 0],
    ]);
  });

  it('names whom the list is about by their identifier, and its days', async () => {
    const { client, recorded } = recordingClient();
    await readHistory(
      client,
      filterOf(`show=opened&about=${ANA}&from=2027-02-01&to=2027-02-28`),
      REACH,
    );
    expect(said(recorded)).toEqual([
      [
        'read',
        'data_access_event',
        { show: 'opened', about: ANA, from: '2027-02-01', to: '2027-02-28' },
        0,
      ],
    ]);
  });

  it('is the same for the first piece and a later one', async () => {
    const { client, recorded } = recordingClient();
    await readHistory(client, filterOf('show=changes&what=teams'), REACH);
    await readHistory(client, filterOf('show=changes&what=teams&before=c7'), REACH);
    expect(recorded.map((values) => values[2])).toEqual([recorded[0]?.[2], recorded[0]?.[2]]);
  });

  it('of a file is an export', async () => {
    const { client, recorded } = recordingClient();
    await exportHistory(client, filterOf(''), REACH, 10);
    expect(said(recorded)).toEqual([
      ['export', 'audit_event', {}, 0],
      ['export', 'data_access_event', {}, 0],
    ]);
  });
});
