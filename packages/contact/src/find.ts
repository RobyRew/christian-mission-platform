/**
 * Messages of the contact form by the name of who wrote them, for the search of the panel (docs/slices/P1-22.md, 3.2).
 * In a context made for `inbox.manage`, as the inbox is read (inbox.ts): row security gives the messages, all of them
 * to who keeps the inbox and the ones addressed to them to a coordinator. What was marked as spam is not looked among.
 * Each reading leaves one record: that a search was made, and how many it gave.
 */
import type { Queryable } from '@platform/db/context';
import { recordAccess } from '@platform/db/records';
import { beginsWords, holdsWords } from '@platform/db/search';

/** How much of a message a line of the search says. */
const EXCERPT = 56;

/** A message as a line of the search. */
export interface FoundMessage {
  id: string;
  name: string;
  /** The first words of the message, or the place of a proposed location. */
  excerpt: string;
  /** Whether the excerpt leaves something out. */
  cut: boolean;
  createdAt: Date;
}

interface FoundRow {
  id: string;
  name: string;
  text: string;
  cut: boolean;
  created_at: Date;
}

const MESSAGE = `select m.id::text as id, m.name, m.created_at,
         left(said.text, ${String(EXCERPT)}) as text, length(said.text) > ${String(EXCERPT)} as cut
    from contact_message m
    left join location_proposal p on p.message_id = m.id
    cross join lateral (select btrim(regexp_replace(coalesce(m.body, p.place, ''), '\\s+', ' ', 'g')) as text) said`;

function messageOf(row: FoundRow): FoundMessage {
  return {
    id: row.id,
    name: row.name,
    excerpt: row.text,
    cut: row.cut,
    createdAt: new Date(row.created_at),
  };
}

/** The messages whose writer's name holds `words`, those whose words begin with them first, then the latest. */
export async function findMessages(
  client: Queryable,
  words: readonly string[],
  most: number,
): Promise<FoundMessage[]> {
  if (words.length === 0) return [];
  const { rows } = (await client.query(
    `${MESSAGE}
      where m.spam_at is null and ${holdsWords('m.name', '$1')}
      order by ${beginsWords('m.name', '$1')} desc, m.created_at desc, m.id
      limit $2`,
    [[...words], most],
  )) as { rows: FoundRow[] };
  await recordAccess(client, {
    kind: 'read',
    subject: 'contact_message',
    filter: { search: true },
    rowCount: rows.length,
  });
  return rows.map(messageOf);
}

/** The messages of these ids the context reaches; the others are left out. The record names none. */
export async function messagesById(
  client: Queryable,
  ids: readonly string[],
): Promise<FoundMessage[]> {
  if (ids.length === 0) return [];
  const { rows } = (await client.query(`${MESSAGE} where m.id = any ($1::uuid[])`, [[...ids]])) as {
    rows: FoundRow[];
  };
  if (rows.length > 0) {
    await recordAccess(client, {
      kind: 'read',
      subject: 'contact_message',
      filter: { recent: true },
      rowCount: rows.length,
    });
  }
  return rows.map(messageOf);
}
