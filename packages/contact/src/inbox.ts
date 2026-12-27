/**
 * The contact inbox (docs/slices/P1-09.md, decisions 5, 15 to 17, "The pieces", inbox.ts; migration
 * 0018_contact.sql): the list and the detail of messages and location proposals, their status, assignee and
 * spam mark, and the replies sent from the panel with their queued email.
 *
 * Every function runs as `app_rw` inside its caller's `withContext`, on the connection of that transaction,
 * and sends raw SQL with bound values only. Row security decides which messages a context reads: every one
 * under `inbox.manage` held plainly, those addressed to the actor under `addressed_to_actor`.
 *
 * A change names the version the caller read (`expected`): the message is locked and compared first
 * (`not_found` when the context does not see it, `stale` when its version is another), and the write raises
 * the version by one in the same statement, as `contact_message_guard` asks. Each change records one entry
 * of the audit trail with the names of the fields, never a value; each list and each detail read records
 * one read with its filter and the number of rows (docs/plan/03-data-and-permissions.md §5, note 6). A
 * change returns the message as it stands after the write without recording a read: the change itself is
 * recorded, and the reader recorded the read that gave them the version.
 */
import { isId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { type AccessValue, RecordError, recordAccess, recordChange } from '@platform/db/records';
import { EmailError } from '@platform/email/errors';
import { sendTemplate, type TemplateSettings } from '@platform/email/templates/render';
import { charCount } from '@platform/forms/text';
import type { Locale } from '@platform/i18n';

import type { ContactKind, SiteKind } from './fields.ts';

export type Status = 'new' | 'open' | 'closed';

/** The messages of one page of the list. */
export const INBOX_PAGE_SIZE = 50;

/** The code points of a message's body the list shows. */
export const EXCERPT_LENGTH = 120;

/** The most code points a reply holds, as `contact_reply`'s check allows. */
export const REPLY_LONGEST = 8000;

export interface InboxFilter {
  status?: Status;
  kind?: ContactKind;
  /**
   * `me`, the context's person; `none`, unassigned; or a person's id. Written as `string`: the spec's
   * `'me' | 'none' | string` is the same type, which the linter refuses as redundant.
   */
  assignee?: string;
  /** True lists only the messages marked spam; otherwise they are left out. Recorded either way. */
  spam?: boolean;
  /** From 1; 50 messages a page. */
  page?: number;
}

export interface InboxRow {
  id: string;
  kind: ContactKind;
  status: Status;
  name: string;
  /** The first 120 code points of the body, or the place of a proposal. */
  excerpt: string;
  addressedPerson: string | null;
  addressedRole: string | null;
  assignee: string | null;
  spam: boolean;
  createdAt: Date;
  replies: number;
  /** It waits for an answer (`TO_ANSWER`). */
  toAnswer: boolean;
  /** Who wrote the last reply; null while there is none. */
  answeredBy: string | null;
  version: number;
}

export interface Proposal {
  phone: string | null;
  /** ISO 3166-1 alpha-2. */
  country: string;
  region: string | null;
  place: string;
  site: SiteKind;
  siteDetail: string | null;
  /** Who is there and why this place; with a `reason` beside it, what the mission could do there. */
  aim: string;
  /** Null since the form asks one text (0082_place_reason.sql); an older proposal keeps the one it was sent with. */
  reason: string | null;
}

export interface Reply {
  id: string;
  /** The person who wrote it. */
  author: string;
  body: string;
  createdAt: Date;
}

/** What a row and an open message have alike. */
type BaseRow = Omit<InboxRow, 'replies' | 'toAnswer' | 'answeredBy'>;

/** A message with everything it holds: its proposal when it is one, and its thread of replies. */
export interface MessageDetail extends BaseRow {
  route: string;
  /** The language the visitor wrote in, which a reply goes out in. */
  locale: Locale;
  email: string;
  /** The visitor's text; null for a proposal. */
  body: string | null;
  spamAt: Date | null;
  spamBy: string | null;
  updatedAt: Date;
  proposal: Proposal | null;
  /** Oldest first. */
  replies: Reply[];
}

export type InboxErrorReason =
  'not_found' | 'stale' | 'transition' | 'spam' | 'closed' | 'assignee' | 'body';

const MESSAGES: Readonly<Record<InboxErrorReason, string>> = {
  not_found: 'There is no such message in reach',
  stale: 'The message has changed since it was read',
  transition: 'A message moves new to open or closed, open to closed, closed to open',
  spam: 'A message marked spam is not replied to or reopened',
  closed: 'A closed message is reopened before it is replied to',
  assignee: 'The person could not read the message',
  body: 'The reply is not one the email takes',
};

/**
 * What the inbox refuses. The message names the reason and never a value a person typed.
 *
 * - `not_found`: no such message, or none the context reads.
 * - `stale`: the message changed since the caller read it.
 * - `transition`: a move of status decision 16 does not list.
 * - `spam`: a reply to, or a reopening of, a message marked spam.
 * - `closed`: a reply to a closed message.
 * - `assignee`: a person who could not read the message.
 * - `body`: a reply the template `contact.reply` or the table refuses.
 */
export class InboxError extends Error {
  readonly reason: InboxErrorReason;

  constructor(reason: InboxErrorReason) {
    super(MESSAGES[reason]);
    this.name = 'InboxError';
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------------------------------------

const STATUSES: readonly Status[] = ['new', 'open', 'closed'];
const KINDS: readonly ContactKind[] = ['message', 'location'];

/** The moves of status decision 16 allows; nothing goes back to `new`. */
const MOVES: Readonly<Record<Status, readonly Status[]>> = {
  new: ['open', 'closed'],
  open: ['closed'],
  closed: ['open'],
};

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

function rowCountOf(result: unknown): number {
  return (result as { rowCount: number | null }).rowCount ?? 0;
}

function dateOf(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

/** An id in the one spelling the database gives, or `null` for a value that is no id. */
function idOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const id = value.toLowerCase();
  return isId(id) ? id : null;
}

function isVersion(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= 2_147_483_647
  );
}

function isStatus(value: unknown): value is Status {
  return STATUSES.some((status) => status === value);
}

function isKind(value: unknown): value is ContactKind {
  return KINDS.some((kind) => kind === value);
}

/**
 * What waits for an answer, over `m` (docs/slices/P1-23.md, section 10): neither spam nor closed, and nobody has replied.
 * The list, its chips, the row of Today and the number on Messages ask this one condition.
 */
export const TO_ANSWER = `m.spam_at is null and m.status <> 'closed'
        and not exists (select from contact_reply w where w.message_id = m.id)`;

/** The columns of a list row; `m` is `contact_message`, `p` its `location_proposal`. */
const ROW_COLUMNS = `m.id, m.kind, m.status, m.name,
  coalesce(left(m.body, ${String(EXCERPT_LENGTH)}), p.place, '') as excerpt,
  m.addressed_person, m.addressed_role, m.assignee, m.spam_at is not null as spam, m.created_at, m.version`;

interface RowColumns {
  id: string;
  kind: ContactKind;
  status: Status;
  name: string;
  excerpt: string;
  addressed_person: string | null;
  addressed_role: string | null;
  assignee: string | null;
  spam: boolean;
  created_at: Date | string;
  version: number;
}

interface ListRow extends RowColumns {
  replies: number;
  to_answer: boolean;
  answered_by: string | null;
}

interface DetailRow extends RowColumns {
  route: string;
  locale: Locale;
  email: string;
  body: string | null;
  spam_at: Date | string | null;
  spam_by: string | null;
  updated_at: Date | string;
}

interface ProposalRow {
  phone: string | null;
  country: string;
  region: string | null;
  place: string;
  site: SiteKind;
  site_detail: string | null;
  aim: string;
  reason: string | null;
}

interface ReplyRow {
  id: string;
  author: string;
  body: string;
  created_at: Date | string;
}

function baseOf(row: RowColumns): BaseRow {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    name: row.name,
    excerpt: row.excerpt,
    addressedPerson: row.addressed_person,
    addressedRole: row.addressed_role,
    assignee: row.assignee,
    spam: row.spam,
    createdAt: dateOf(row.created_at),
    version: row.version,
  };
}

/** The message with this id as the context sees it, with its proposal and replies; no read is recorded. */
async function detailOf(client: Queryable, id: string): Promise<MessageDetail | null> {
  const [row] = rowsOf<DetailRow>(
    await client.query(
      `select ${ROW_COLUMNS}, m.route, m.locale, m.email, m.body, m.spam_at, m.spam_by, m.updated_at
         from contact_message m
         left join location_proposal p on p.message_id = m.id
        where m.id = $1`,
      [id],
    ),
  );
  if (row === undefined) return null;
  let proposal: Proposal | null = null;
  if (row.kind === 'location') {
    const [found] = rowsOf<ProposalRow>(
      await client.query(
        `select phone, country, region, place, site, site_detail, aim, reason
           from location_proposal where message_id = $1`,
        [id],
      ),
    );
    if (found !== undefined) {
      proposal = {
        phone: found.phone,
        country: found.country,
        region: found.region,
        place: found.place,
        site: found.site,
        siteDetail: found.site_detail,
        aim: found.aim,
        reason: found.reason,
      };
    }
  }
  const replies = rowsOf<ReplyRow>(
    await client.query(
      `select id, author, body, created_at from contact_reply
        where message_id = $1 order by created_at, id`,
      [id],
    ),
  ).map((reply) => ({
    id: reply.id,
    author: reply.author,
    body: reply.body,
    createdAt: dateOf(reply.created_at),
  }));
  return {
    ...baseOf(row),
    route: row.route,
    locale: row.locale,
    email: row.email,
    body: row.body,
    spamAt: row.spam_at === null ? null : dateOf(row.spam_at),
    spamBy: row.spam_by,
    updatedAt: dateOf(row.updated_at),
    proposal,
    replies,
  };
}

/** What a change reads of the message it locks. */
interface Locked {
  id: string;
  status: Status;
  spam: boolean;
  assignee: string | null;
  email: string;
  locale: Locale;
  version: number;
}

/**
 * The message, locked for the transaction, when its version is `expected`: `not_found` when the context
 * does not see it, `stale` when its version is another.
 */
async function lockedMessage(client: Queryable, id: unknown, expected: unknown): Promise<Locked> {
  const messageId = idOf(id);
  if (messageId === null) throw new InboxError('not_found');
  const [row] = rowsOf<Locked>(
    await client.query(
      `select id, status, spam_at is not null as spam, assignee, email, locale, version
         from contact_message where id = $1 for update`,
      [messageId],
    ),
  );
  if (row === undefined) throw new InboxError('not_found');
  if (!isVersion(expected) || row.version !== expected) throw new InboxError('stale');
  return row;
}

/** The message read again after a write of this transaction. */
async function reread(client: Queryable, id: string): Promise<MessageDetail> {
  const detail = await detailOf(client, id);
  if (detail === null) throw new InboxError('not_found');
  return detail;
}

/**
 * Runs a write and turns a refusal of `contact_message_guard` into `transition`, and of `contact_reply`'s
 * check of its body into `body`. Any other error is thrown on.
 */
async function refused<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (typeof error === 'object' && error !== null) {
      const { code, constraint } = error as { code?: unknown; constraint?: unknown };
      if (code === '23514' && constraint === 'contact_message_guard') {
        throw new InboxError('transition');
      }
      if (code === '23514' && constraint === 'contact_reply_body_check') {
        throw new InboxError('body');
      }
    }
    throw error;
  }
}

/** Raises the message's version by one with the columns `sets` writes; `stale` when another write came first. */
async function writeMessage(
  client: Queryable,
  message: Locked,
  sets: string,
  values: unknown[],
): Promise<void> {
  const result = await refused(() =>
    client.query(
      `update contact_message set ${sets}, version = version + 1, updated_at = now()
        where id = $1 and version = $2`,
      [message.id, message.version, ...values],
    ),
  );
  if (rowCountOf(result) !== 1) throw new InboxError('stale');
}

// ---------------------------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------------------------

const FILTER_NAMES: ReadonlySet<string> = new Set(['status', 'kind', 'assignee', 'spam', 'page']);

/** The most pages a list reaches: what keeps the offset within the database's integer. */
const MOST_PAGE = Math.floor(2_147_483_647 / INBOX_PAGE_SIZE);

interface CheckedFilter {
  /** Conditions over `m`, joined by `and`; their values start at `$1`. */
  conditions: string[];
  values: unknown[];
  page: number;
  /** The filter as recorded: the names given, each with its checked value. */
  recorded: Record<string, AccessValue>;
}

/**
 * The filter checked before any statement: only its five names, each with a value of its form. Anything
 * else, a free text among it, is `RecordError('filter')`, the refusal the record of a read gives such a
 * filter.
 */
function checkFilter(filter: unknown): CheckedFilter {
  if (typeof filter !== 'object' || filter === null || Array.isArray(filter)) {
    throw new RecordError('filter');
  }
  const given = filter as Record<string, unknown>;
  const checked: CheckedFilter = { conditions: [], values: [], page: 1, recorded: {} };
  for (const name of Object.keys(given)) {
    if (!FILTER_NAMES.has(name)) throw new RecordError('filter');
  }
  const { status, kind, assignee, spam, page } = given;
  if (status !== undefined) {
    if (!isStatus(status)) throw new RecordError('filter');
    checked.values.push(status);
    checked.conditions.push(`m.status = $${String(checked.values.length)}`);
    checked.recorded['status'] = status;
  }
  if (kind !== undefined) {
    if (!isKind(kind)) throw new RecordError('filter');
    checked.values.push(kind);
    checked.conditions.push(`m.kind = $${String(checked.values.length)}`);
    checked.recorded['kind'] = kind;
  }
  if (assignee !== undefined) {
    if (assignee === 'me') {
      checked.conditions.push('m.assignee = ctx_person()');
      checked.recorded['assignee'] = 'me';
    } else if (assignee === 'none') {
      checked.conditions.push('m.assignee is null');
      checked.recorded['assignee'] = 'none';
    } else {
      const person = idOf(assignee);
      if (person === null) throw new RecordError('filter');
      checked.values.push(person);
      checked.conditions.push(`m.assignee = $${String(checked.values.length)}`);
      checked.recorded['assignee'] = person;
    }
  }
  if (spam !== undefined && typeof spam !== 'boolean') throw new RecordError('filter');
  // A message marked spam is left out unless the spam filter asks for it (decision 16). Every record of a
  // read says which of the two it was, the filter naming spam or not (ruling 18 after the review).
  checked.conditions.push(spam === true ? 'm.spam_at is not null' : 'm.spam_at is null');
  checked.recorded['spam'] = spam === true;
  if (page !== undefined) {
    if (typeof page !== 'number' || !Number.isSafeInteger(page) || page < 1 || page > MOST_PAGE) {
      throw new RecordError('filter');
    }
    checked.page = page;
    checked.recorded['page'] = page;
  }
  return checked;
}

/**
 * One page of the messages the context reads, and how many match the filter in all: what is to be answered first, then
 * what was answered, then what was closed without an answer, each newest first. Records the read with the filter, `spam`
 * always among it, and the number of rows given.
 */
export async function listMessages(
  client: Queryable,
  filter: InboxFilter,
): Promise<{ rows: InboxRow[]; total: number }> {
  const checked = checkFilter(filter);
  const where = checked.conditions.join(' and ');
  const [counted] = rowsOf<{ total: number }>(
    await client.query(
      `select count(*)::integer as total from contact_message m where ${where}`,
      checked.values,
    ),
  );
  const limit = checked.values.length + 1;
  const result = await client.query(
    `select ${ROW_COLUMNS},
            (select count(*) from contact_reply r where r.message_id = m.id)::integer as replies,
            (${TO_ANSWER}) as to_answer, last.author as answered_by
       from contact_message m
       left join location_proposal p on p.message_id = m.id
       left join lateral (
         select r.author from contact_reply r
          where r.message_id = m.id order by r.created_at desc, r.id desc limit 1
       ) last on true
      where ${where}
      order by case when ${TO_ANSWER} then 0 when last.author is not null then 1 else 2 end,
               m.created_at desc, m.id desc
      limit $${String(limit)} offset $${String(limit + 1)}`,
    [...checked.values, INBOX_PAGE_SIZE, (checked.page - 1) * INBOX_PAGE_SIZE],
  );
  const rows = rowsOf<ListRow>(result).map((row) => ({
    ...baseOf(row),
    replies: row.replies,
    toAnswer: row.to_answer,
    answeredBy: row.answered_by,
  }));
  await recordAccess(client, {
    kind: 'read',
    subject: 'contact_message',
    filter: checked.recorded,
    rowCount: rows.length,
  });
  return { rows, total: counted?.total ?? 0 };
}

/** The numbers the list says: what waits for an answer in all, and of the reader's own. */
export interface InboxCounts {
  toAnswer: number;
  mine: number;
  /** When the last reply was written, for the sentence of an inbox where nothing waits. */
  lastReply: Date | null;
}

/** Counts what waits for an answer. It gives no row's content, so no read is recorded. */
export async function countMessages(client: Queryable): Promise<InboxCounts> {
  const [row] = rowsOf<{ waiting: number; mine: number; last_reply: Date | string | null }>(
    await client.query(
      `select count(*) filter (where ${TO_ANSWER})::integer as waiting,
              count(*) filter (where m.assignee = ctx_person() and ${TO_ANSWER})::integer as mine,
              (select max(r.created_at) from contact_reply r) as last_reply
         from contact_message m`,
    ),
  );
  return {
    toAnswer: row?.waiting ?? 0,
    mine: row?.mine ?? 0,
    lastReply: row === undefined || row.last_reply === null ? null : dateOf(row.last_reply),
  };
}

/**
 * The message with this id, with its proposal and its replies, or `null` when the context does not see it.
 * Records the read, with the id and the number of messages found; a value that is no id reads nothing.
 */
export async function readMessage(client: Queryable, id: string): Promise<MessageDetail | null> {
  const messageId = idOf(id);
  if (messageId === null) return null;
  const detail = await detailOf(client, messageId);
  await recordAccess(client, {
    kind: 'read',
    subject: 'contact_message',
    filter: { id: messageId },
    rowCount: detail === null ? 0 : 1,
  });
  return detail;
}

// ---------------------------------------------------------------------------------------------------------
// Changes
// ---------------------------------------------------------------------------------------------------------

/**
 * Moves the message's status as decision 16 allows (`transition` otherwise, the same status among them). A
 * message marked spam is not reopened (`spam`): its mark is lifted first.
 */
export async function setStatus(
  client: Queryable,
  input: { id: string; status: Status; expected: number },
): Promise<MessageDetail> {
  if (!isStatus(input.status)) throw new InboxError('transition');
  const message = await lockedMessage(client, input.id, input.expected);
  if (!MOVES[message.status].includes(input.status)) throw new InboxError('transition');
  if (message.spam && input.status === 'open') throw new InboxError('spam');
  await writeMessage(client, message, 'status = $3', [input.status]);
  await recordChange(client, {
    action: 'contact_message.status',
    entity: 'contact_message',
    entityId: message.id,
    fields: ['status'],
  });
  return reread(client, message.id);
}

/**
 * Whether the person may be given the message: one of those it is already open to (decision 5), as
 * `contact_message_readers` names them from the message's addressee. The message is read under the
 * caller's own policies, so a message the caller cannot read has no reader here.
 */
async function mayBeAssigned(client: Queryable, message: string, person: string): Promise<boolean> {
  const [row] = rowsOf<{ found: boolean }>(
    await client.query(
      `select exists (
         select from contact_message m,
                     contact_message_readers(m.addressed_person, m.addressed_role) reader
          where m.id = $1::uuid and reader.person = $2::uuid
       ) as found`,
      [message, person],
    ),
  );
  return row?.found === true;
}

/**
 * The people a message may be given to: those it is already open to (decision 5), by family name, as
 * `assign` checks one. The message is read under the caller's own policies, so one the caller cannot read
 * names nobody. A read that gave somebody is recorded.
 */
export async function assignablePeople(
  client: Queryable,
  id: string,
): Promise<{ person: string; givenName: string; familyName: string }[]> {
  const messageId = idOf(id);
  if (messageId === null) return [];
  const people = rowsOf<{ person: string; given_name: string; family_name: string }>(
    await client.query(
      `select reader.person, reader.given_name, reader.family_name
         from contact_message m,
              contact_message_readers(m.addressed_person, m.addressed_role) reader
        where m.id = $1::uuid
        order by reader.family_name, reader.given_name, reader.person`,
      [messageId],
    ),
  ).map((row) => ({ person: row.person, givenName: row.given_name, familyName: row.family_name }));
  if (people.length > 0) {
    await recordAccess(client, {
      kind: 'read',
      subject: 'contact_message_readers',
      filter: { id: messageId },
      rowCount: people.length,
    });
  }
  return people;
}

/**
 * Gives the message to a person, or to nobody with `null`. The person is chosen among those who can read
 * this message (`assignee` otherwise); assigning opens the message to nobody new. The same assignee again
 * changes nothing and records nothing.
 */
export async function assign(
  client: Queryable,
  input: { id: string; assignee: string | null; expected: number },
): Promise<MessageDetail> {
  const assignee = input.assignee === null ? null : idOf(input.assignee);
  if (input.assignee !== null && assignee === null) throw new InboxError('assignee');
  const message = await lockedMessage(client, input.id, input.expected);
  if (message.assignee === assignee) return reread(client, message.id);
  if (assignee !== null && !(await mayBeAssigned(client, message.id, assignee))) {
    throw new InboxError('assignee');
  }
  await writeMessage(client, message, 'assignee = $3::uuid', [assignee]);
  await recordChange(client, {
    action: 'contact_message.assign',
    entity: 'contact_message',
    entityId: message.id,
    fields: ['assignee'],
  });
  return reread(client, message.id);
}

/**
 * Sets or lifts the spam mark, with the context's person and the moment. Marking closes the message;
 * lifting leaves its status as it is. A mark already as asked changes nothing and records nothing.
 */
export async function markSpam(
  client: Queryable,
  input: { id: string; spam: boolean; expected: number },
): Promise<MessageDetail> {
  const message = await lockedMessage(client, input.id, input.expected);
  if (typeof input.spam !== 'boolean' || message.spam === input.spam) {
    return reread(client, message.id);
  }
  if (input.spam) {
    await writeMessage(
      client,
      message,
      `spam_at = now(), spam_by = ctx_person(), status = 'closed'`,
      [],
    );
  } else {
    await writeMessage(client, message, 'spam_at = null, spam_by = null', []);
  }
  await recordChange(client, {
    action: 'contact_message.spam',
    entity: 'contact_message',
    entityId: message.id,
    fields:
      input.spam && message.status !== 'closed'
        ? ['spam_at', 'spam_by', 'status']
        : ['spam_at', 'spam_by'],
  });
  return reread(client, message.id);
}

/** A reply as it is kept and sent: line breaks as `\n`, NFC, trimmed, as the template normalises it. */
function replyText(body: string): string {
  return body.replace(/\r\n?/g, '\n').normalize('NFC').trim();
}

/**
 * Answers the message from the panel: the reply is kept in `contact_reply` with its author, and the email
 * `contact.reply` is queued to the message's address in its language with the reply-to of `settings`, on
 * the caller's transaction, so that both go or neither (decision 17). Refused for a message marked spam
 * (`spam`), a closed one (`closed`), and a body the template or the table refuses (`body`). The message's
 * version is raised, so a second reply made from the same reading is `stale`; `new` becomes `open`.
 */
export async function reply(
  client: Queryable,
  input: { id: string; body: string; expected: number },
  settings: TemplateSettings,
): Promise<MessageDetail> {
  if (typeof input.body !== 'string') throw new InboxError('body');
  const body = replyText(input.body);
  const message = await lockedMessage(client, input.id, input.expected);
  if (message.spam) throw new InboxError('spam');
  if (message.status === 'closed') throw new InboxError('closed');
  if (body === '' || charCount(body) > REPLY_LONGEST) throw new InboxError('body');

  let outbox: string;
  try {
    outbox = await sendTemplate(
      client,
      {
        key: 'contact.reply',
        recipient: message.email,
        locale: message.locale,
        values: { body, organisation: settings.orgName },
      },
      settings,
    );
  } catch (error) {
    if (error instanceof EmailError && error.code === 'invalid' && error.field === 'body') {
      throw new InboxError('body');
    }
    throw error;
  }

  const [stored] = rowsOf<{ id: string }>(
    await refused(() =>
      client.query(
        `insert into contact_reply (message_id, author, body, outbox_id)
         values ($1, ctx_person(), $2, $3::uuid)
         returning id`,
        [message.id, body, outbox],
      ),
    ),
  );
  if (stored === undefined) throw new InboxError('not_found');
  await writeMessage(
    client,
    message,
    `status = case when status = 'new' then 'open' else status end`,
    [],
  );
  await recordChange(client, {
    action: 'contact_reply.create',
    entity: 'contact_reply',
    entityId: stored.id,
    // The message's status is named with the reply's fields when the reply moved it from `new`.
    fields:
      message.status === 'new'
        ? ['message_id', 'author', 'body', 'outbox_id', 'status']
        : ['message_id', 'author', 'body', 'outbox_id'],
  });
  return reread(client, message.id);
}

/**
 * The people a route may name, among whom a message's assignee is chosen: those with a live assignment of
 * a role that holds `inbox.manage` in some way, where the grant or the assignment reaches the organisation
 * (`contact_inbox_people()`); nobody outside an inbox context. Records the read when it gave anybody.
 */
export async function inboxPeople(
  client: Queryable,
): Promise<{ person: string; givenName: string; familyName: string }[]> {
  const people = rowsOf<{ person: string; given_name: string; family_name: string }>(
    await client.query(`select person, given_name, family_name from contact_inbox_people()`),
  ).map((row) => ({ person: row.person, givenName: row.given_name, familyName: row.family_name }));
  // Outside an inbox context the function gives nobody, and a transaction without a context has no actor
  // a record could name: a read that returned nobody leaves no record.
  if (people.length > 0) {
    await recordAccess(client, {
      kind: 'read',
      subject: 'contact_inbox_people',
      rowCount: people.length,
    });
  }
  return people;
}
