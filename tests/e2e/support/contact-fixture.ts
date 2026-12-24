/**
 * The contact forms' fixture (docs/slices/P1-09.md, acceptance tests 18 to 24): what a test reads of the
 * seeded contact page, what it reads back of the rows a form stored in the database of the fifth instance
 * of the site (`WEB_HOME_ORIGIN`), and the requests a test makes without the browser. And the inbox's
 * (tests 26 and 27): the messages it finds waiting, what another member of staff does to one meanwhile, and
 * what its actions left behind.
 *
 * Every address a test types ends in `TEST_MAIL_DOMAIN`, so that the rows the tests stored are told apart
 * from the seed's messages: `storedMessages` reads those rows only, and `emptyStoredMessages` removes those
 * rows only. Both run as the superuser (`withHomeAdmin`), which reads past the tables' row security.
 */
import { randomUUID } from 'node:crypto';

import type { APIRequestContext, APIResponse, TestInfo } from '@playwright/test';

import { type Block, type BlockOf, parseStoredBlock } from '@platform/content/blocks';
import { resolvedText } from '@platform/content/values';
import { withContext } from '@platform/db/context';
import { SEED_PAGE_REVISIONS, SEED_PAGES } from '@platform/db/seed/data';

import { withHomeAdmin } from './home-fixture.ts';
import { clientHeaders, WEB_HOME_ORIGIN } from './servers.ts';

/** The languages of the site (packages/i18n, `LOCALES`). */
export type PageLocale = 'en' | 'ro' | 'es';

type Translated = BlockOf<'people'>['people'][number]['role'];

// ---------------------------------------------------------------------------------------------------------
// The seeded contact page (decision 20)
// ---------------------------------------------------------------------------------------------------------

/** What `/contact` shows of the seed's page `contact`, in one language. */
export interface SeededContactPage {
  /** The headline of the page's hero, which the page draws as its `h1`. */
  headline: string;
  /** The sentence of the page's hero, which the page draws as its lead under the `h1`. */
  introduction: string;
  /** The people of the page's people block, each with the monogram its card draws without a picture. */
  people: { name: string; role: string; monogram: string }[];
}

/** The blocks of the seed's latest published revision of the page `contact`, as the library reads them. */
function seededContactBlocks(): Block[] {
  const page = SEED_PAGES.find((candidate) => candidate.key === 'contact');
  if (page === undefined) throw new Error('The seed holds no page `contact` (decision 20)');
  const revision = SEED_PAGE_REVISIONS.filter(
    (candidate) => candidate.pageId === page.id && candidate.status === 'published',
  )
    .sort((a, b) => b.number - a.number)
    .at(0);
  if (revision === undefined)
    throw new Error('The seed publishes no revision of the page `contact`');
  const stored: unknown = revision.blocks;
  if (!Array.isArray(stored))
    throw new Error('The seeded revision of `contact` holds no list of blocks');
  return stored.map((value: unknown) => {
    const block = parseStoredBlock(value);
    if (block === null) throw new Error('A block of the seeded page `contact` does not parse');
    return block;
  });
}

/** The text in `locale` of a seeded text (the page's language, or English), with no variable in it. */
function textOf(text: Translated, locale: PageLocale): string {
  const resolved = resolvedText(text, locale, undefined);
  if (resolved === null) throw new Error('A seeded text of `contact` holds a variable');
  return resolved;
}

/**
 * The monogram of a card without a picture, as P1-04's people block draws it: the first letter of the
 * first and of the last word of the name, in capitals of the page's language.
 */
export function monogramOf(name: string, locale: PageLocale): string {
  const words = name.split(/\s+/u).filter((word) => word !== '');
  const initial = (word: string | undefined): string =>
    word === undefined ? '' : (Array.from(word).at(0) ?? '');
  const last = words.length > 1 ? words.at(-1) : undefined;
  return `${initial(words.at(0))}${initial(last)}`.toLocaleUpperCase(locale);
}

/**
 * What `/contact` in `locale` shows of the seeded page: its headline and introduction (the hero's, in the
 * page's language or in English) and its people cards.
 */
export function seededContactPage(locale: PageLocale): SeededContactPage {
  const blocks = seededContactBlocks();
  const hero = blocks.find((block): block is BlockOf<'hero'> => block.type === 'hero');
  if (hero?.sentence === undefined) {
    throw new Error('The seeded page `contact` has no hero with a sentence');
  }
  const headline = textOf(hero.headline, locale);
  const introduction = textOf(hero.sentence, locale);

  const grid = blocks.find((block): block is BlockOf<'people'> => block.type === 'people');
  if (grid === undefined) throw new Error('The seeded page `contact` has no people grid');
  const people = grid.people.map((person) => ({
    name: person.name,
    role: textOf(person.role, locale),
    monogram: monogramOf(person.name, locale),
  }));
  return { headline, introduction, people };
}

// ---------------------------------------------------------------------------------------------------------
// What a test stored
// ---------------------------------------------------------------------------------------------------------

/** The domain of every address a test types: invented (P-63), and the mark of a test's rows. */
export const TEST_MAIL_DOMAIN = 'contact-tests.example.org';

/** An address of a test: `local` at `TEST_MAIL_DOMAIN`, in lower case as the form stores it. */
export function testAddress(local: string): string {
  return `${local.toLowerCase()}@${TEST_MAIL_DOMAIN}`;
}

/** The fields of a stored proposal (`location_proposal`). */
export interface StoredProposal {
  phone: string | null;
  country: string;
  region: string | null;
  place: string;
  site: string;
  siteDetail: string | null;
  aim: string;
  /** Null for a proposal of the form that asks one text. */
  reason: string | null;
}

/** A row of `contact_message` a test stored, with its proposal when it is one. */
export interface StoredMessage {
  kind: string;
  route: string;
  addressedPerson: string | null;
  addressedRole: string | null;
  locale: string;
  name: string;
  email: string;
  body: string | null;
  status: string;
  assignee: string | null;
  spam: boolean;
  proposal: StoredProposal | null;
}

interface StoredRow {
  kind: string;
  route: string;
  addressed_person: string | null;
  addressed_role: string | null;
  locale: string;
  name: string;
  email: string;
  body: string | null;
  status: string;
  assignee: string | null;
  spam: boolean;
  message_id: string | null;
  phone: string | null;
  country: string | null;
  region: string | null;
  place: string | null;
  site: string | null;
  site_detail: string | null;
  aim: string | null;
  reason: string | null;
}

const TEST_ADDRESSES = `%@${TEST_MAIL_DOMAIN}`;

/** The messages and proposals the tests stored, oldest first, read as the superuser. */
export async function storedMessages(): Promise<StoredMessage[]> {
  const { rows } = await withHomeAdmin((client) =>
    client.query<StoredRow>(
      `select m.kind, m.route, m.addressed_person, m.addressed_role, m.locale, m.name, m.email, m.body,
              m.status, m.assignee, m.spam_at is not null as spam,
              p.message_id, p.phone, p.country, p.region, p.place, p.site, p.site_detail, p.aim, p.reason
         from contact_message m
         left join location_proposal p on p.message_id = m.id
        where m.email like $1
        order by m.created_at, m.id`,
      [TEST_ADDRESSES],
    ),
  );
  return rows.map((row) => ({
    kind: row.kind,
    route: row.route,
    addressedPerson: row.addressed_person,
    addressedRole: row.addressed_role,
    locale: row.locale,
    name: row.name,
    email: row.email,
    body: row.body,
    status: row.status,
    assignee: row.assignee,
    spam: row.spam,
    proposal:
      row.message_id === null
        ? null
        : {
            phone: row.phone,
            country: row.country ?? '',
            region: row.region,
            place: row.place ?? '',
            site: row.site ?? '',
            siteDetail: row.site_detail,
            aim: row.aim ?? '',
            reason: row.reason,
          },
  }));
}

/**
 * Removes the messages and proposals the tests stored, their replies and the emails queued with them, and
 * nothing of the seed's. The message's guard lets the retention job alone remove a message, so the removal
 * runs under that system context; the guards of a proposal and of a reply refuse every removal, so each is
 * set aside for the length of this one transaction, which nobody else sees half done. The entries of the
 * audit trail stay: that table refuses every removal, and they name ids no other spec reads.
 */
export async function emptyStoredMessages(): Promise<void> {
  await withHomeAdmin((client) =>
    withContext(client, { system: 'retention' }, async (inside) => {
      const stored = 'select id from contact_message where email like $1';
      await inside.query('alter table contact_reply disable trigger contact_reply_guard');
      await inside.query('alter table location_proposal disable trigger location_proposal_guard');
      await inside.query(`delete from contact_reply where message_id in (${stored})`, [
        TEST_ADDRESSES,
      ]);
      await inside.query(`delete from location_proposal where message_id in (${stored})`, [
        TEST_ADDRESSES,
      ]);
      await inside.query('alter table contact_reply enable always trigger contact_reply_guard');
      await inside.query(
        'alter table location_proposal enable always trigger location_proposal_guard',
      );
      await inside.query('delete from contact_message where email like $1', [TEST_ADDRESSES]);
      await inside.query(
        `delete from email_outbox where kind = 'contact.reply' and recipient like $1`,
        [TEST_ADDRESSES],
      );
    }),
  );
}

// ---------------------------------------------------------------------------------------------------------
// The inbox (part 2, tests 26 and 27)
// ---------------------------------------------------------------------------------------------------------

/** A message or a proposal a test of the inbox finds waiting. */
export interface GivenMessage {
  name: string;
  /** The part of the address before `TEST_MAIL_DOMAIN`. */
  local: string;
  locale: PageLocale;
  /** The text of a message to the route `general`; a proposal has `proposal` in its place. */
  body?: string;
  proposal?: StoredProposal;
}

/**
 * Stores messages through the function the public site stores its forms with (`submit_contact_message`), so
 * that each carries the addressee its route has, and gives their ids in order. Each is stored in a
 * transaction of its own, so each has a time of its own: the last given is the newest of the list.
 */
export async function giveMessages(given: readonly GivenMessage[]): Promise<string[]> {
  return withHomeAdmin(async (client) => {
    const ids: string[] = [];
    for (const message of given) {
      const submission = randomUUID();
      const { proposal } = message;
      await client.query('select submit_contact_message($1, $2, $3, $4, $5, $6, $7, $8::jsonb)', [
        submission,
        proposal === undefined ? 'message' : 'location',
        proposal === undefined ? 'general' : null,
        message.locale,
        message.name,
        testAddress(message.local),
        message.body ?? null,
        proposal === undefined
          ? null
          : JSON.stringify({
              phone: proposal.phone,
              country: proposal.country,
              region: proposal.region,
              place: proposal.place,
              site: proposal.site,
              site_detail: proposal.siteDetail,
              aim: proposal.aim,
              reason: proposal.reason,
            }),
      ]);
      const { rows } = await client.query<{ id: string }>(
        'select id from contact_message where submission_id = $1',
        [submission],
      );
      const id = rows.at(0)?.id;
      if (id === undefined) throw new Error('The message was not stored');
      ids.push(id);
    }
    return ids;
  });
}

/**
 * What another member of staff does to a message while a test has it open, written by the superuser with
 * the version raised, as the table's guard asks: a reply by `author`, or a new status.
 */
export async function changeMeanwhile(
  id: string,
  change: { reply: { author: string; body: string } } | { status: 'open' | 'closed' },
): Promise<void> {
  await withHomeAdmin(async (client) => {
    if ('reply' in change) {
      await client.query(
        'insert into contact_reply (message_id, author, body, outbox_id) values ($1, $2, $3, $4)',
        [id, change.reply.author, change.reply.body, randomUUID()],
      );
    }
    await client.query(
      `update contact_message
          set status = coalesce($2, status), version = version + 1, updated_at = now()
        where id = $1`,
      [id, 'status' in change ? change.status : null],
    );
  });
}

/** An entry of the audit trail: what was done, and the person who did it. */
export interface AuditEntry {
  action: string;
  actor: string | null;
}

/** The entries of the audit trail of a message and of its replies, in order. */
export async function auditOfMessage(id: string): Promise<AuditEntry[]> {
  return withHomeAdmin(async (client) => {
    const { rows } = await client.query<AuditEntry>(
      `select action, actor_person::text as actor from audit_event
        where (entity = 'contact_message' and entity_id = $1)
           or (entity = 'contact_reply'
               and entity_id in (select id::text from contact_reply where message_id = $1::uuid))
        order by id`,
      [id],
    );
    return rows;
  });
}

/** The emails queued with the replies of a message, oldest first: whom each goes to and in which language. */
export async function replyMailOf(id: string): Promise<{ recipient: string; locale: string }[]> {
  return withHomeAdmin(async (client) => {
    const { rows } = await client.query<{ recipient: string; locale: string }>(
      `select o.recipient, o.locale from contact_reply r join email_outbox o on o.id = r.outbox_id
        where r.message_id = $1 order by r.created_at, r.id`,
      [id],
    );
    return rows;
  });
}

/** The entries of the audit trail of the route `key` since the entry `after`, in order. */
export async function auditOfRoute(key: string, after: string): Promise<AuditEntry[]> {
  return withHomeAdmin(async (client) => {
    const { rows } = await client.query<AuditEntry>(
      `select action, actor_person::text as actor from audit_event
        where entity = 'contact_route' and entity_id = $1 and id > $2::bigint order by id`,
      [key, after],
    );
    return rows;
  });
}

/** The id of the last entry of the audit trail, or `0` when it holds none. */
export async function lastAudit(): Promise<string> {
  return withHomeAdmin(async (client) => {
    const { rows } = await client.query<{ last: string }>(
      'select coalesce(max(id), 0)::text as last from audit_event',
    );
    return rows.at(0)?.last ?? '0';
  });
}

/** Removes the route `key` when a test left it behind. No test sends a message through such a route. */
export async function removeTestRoute(key: string): Promise<void> {
  await withHomeAdmin(async (client) => {
    await client.query('delete from contact_route where key = $1 and not built_in', [key]);
  });
}

// ---------------------------------------------------------------------------------------------------------
// The clients of the limit
// ---------------------------------------------------------------------------------------------------------

/**
 * The headers of the test client `client` (servers.ts, `clientHeaders`), moved by 100 on each retry of the
 * test: the instance's buckets outlive a failed attempt, and a retry that posted again as the same client
 * would meet the limit its first attempt used. The spec's numbers stay under 100.
 */
export function clientOf(testInfo: TestInfo, client: number): Record<string, string> {
  return clientHeaders(client + 100 * testInfo.retry);
}

// ---------------------------------------------------------------------------------------------------------
// Forms read and sent without the browser
// ---------------------------------------------------------------------------------------------------------

/** The characters Astro escapes in an attribute's value, read back. */
function decoded(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** The attributes of one tag's source, by name in lower case. */
function attributesOf(tag: string): Map<string, string> {
  const attributes = new Map<string, string>();
  const inner = tag.replace(/^<[a-zA-Z]+/, '').replace(/\/?>$/, '');
  for (const match of inner.matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
    const name = match[1];
    if (name === undefined) continue;
    attributes.set(name.toLowerCase(), decoded(match[2] ?? match[3] ?? match[4] ?? ''));
  }
  return attributes;
}

/**
 * The hidden fields, by name and value, of the form in `html` that carries the honeypot (`website`,
 * decision 8, step 4): the contact or the proposal form, never the frame's donate form. The widget's field
 * is not among them, since the widget's script writes it in the browser.
 */
export function hiddenFieldsOf(html: string): [string, string][] {
  const form = [...html.matchAll(/<form\b[\s\S]*?<\/form>/gi)]
    .map((match) => match[0])
    .find((source) => /\bname\s*=\s*"website"/.test(source));
  if (form === undefined) throw new Error('The answer holds no form with the honeypot');
  const fields: [string, string][] = [];
  for (const match of form.matchAll(/<input\b[^>]*>/gi)) {
    const attributes = attributesOf(match[0]);
    const name = attributes.get('name');
    if (attributes.get('type')?.toLowerCase() === 'hidden' && name !== undefined) {
      fields.push([name, attributes.get('value') ?? '']);
    }
  }
  return fields;
}

/** Draws `path` of the fifth instance without the browser, as the client of `headers`. */
export async function drawPage(
  request: APIRequestContext,
  path: string,
  headers: Record<string, string>,
): Promise<string> {
  const response = await request.get(`${WEB_HOME_ORIGIN}${path}`, { headers });
  if (response.status() !== 200) {
    throw new Error(`${path} answered ${String(response.status())} to a GET`);
  }
  return response.text();
}

/**
 * Posts `fields` to `path` of the fifth instance as a browser on the site would (its `Origin`, a form
 * body), as the client of `headers`, following no redirect.
 */
export function postFields(
  request: APIRequestContext,
  path: string,
  headers: Record<string, string>,
  fields: readonly (readonly [string, string])[],
): Promise<APIResponse> {
  const body = new URLSearchParams(fields.map(([name, value]) => [name, value]));
  return request.post(`${WEB_HOME_ORIGIN}${path}`, {
    headers: {
      ...headers,
      Origin: WEB_HOME_ORIGIN,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    data: body.toString(),
    maxRedirects: 0,
  });
}
