/**
 * The tables of the platform's database as Drizzle describes them, for queries
 * (docs/plan/02-architecture.md §2). The migrations create the tables; a test compares the two
 * (docs/slices/P0-02a.md).
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  customType,
  date,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
  timestamp,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

const instant = (name: string) => timestamp(name, { withTimezone: true });

/** A column of bytes. */
const bytes = customType<{ data: Uint8Array }>({ dataType: () => 'bytea' });

/** The number of a transaction, which the driver gives as text. */
const transaction = customType<{ data: string }>({ dataType: () => 'xid8' });

/** One row per human, with or without an account. */
export const person = pgTable('person', {
  id: uuid('id').primaryKey().defaultRandom(),
  givenName: text('given_name').notNull(),
  familyName: text('family_name').notNull(),
  birthDate: date('birth_date'),
  /** ISO 3166-1, two capital letters. */
  country: text('country'),
  city: text('city'),
  locale: text('locale').notNull().default('en'),
  source: text('source').notNull(),
  /** Copied from the person's application when it is sent (docs/slices/P1-12.md, decision 26). */
  regionId: uuid('region_id').references((): AnyPgColumn => region.id),
  tshirtSize: text('tshirt_size'),
  tshirtFit: text('tshirt_fit'),
  /** 1 to 3, set by staff who place people in teams (docs/slices/P2-03.md; A-19). */
  experienceLevel: smallint('experience_level'),
  /** The identity provider's id of the person's account. */
  accountSub: text('account_sub').unique(),
  /** The person this record was folded into as a duplicate (docs/slices/P2-01.md, choice 2). */
  mergedInto: uuid('merged_into').references((): AnyPgColumn => person.id),
  mergedAt: instant('merged_at'),
  /** When the account was suspended, and by whom (docs/slices/P2-01.md, choice 3). */
  suspendedAt: instant('suspended_at'),
  suspendedBy: uuid('suspended_by').references((): AnyPgColumn => person.id),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

/** One mission trip or event. Its dates are days in its own time zone. */
export const season = pgTable('season', {
  id: uuid('id').primaryKey().defaultRandom(),
  slug: text('slug').notNull().unique(),
  /** A text per language; English is always there. */
  name: jsonb('name').$type<Record<string, string>>().notNull(),
  kind: text('kind').notNull().default('mission'),
  timeZone: text('time_zone').notNull(),
  featured: boolean('featured').notNull().default(false),
  state: text('state').notNull().default('draft'),
  registrationOpensOn: date('registration_opens_on'),
  registrationClosesOn: date('registration_closes_on'),
  trainingDay: date('training_day'),
  startsOn: date('starts_on'),
  endsOn: date('ends_on'),
  evaluationDay: date('evaluation_day'),
  trainingVenue: text('training_venue'),
  trainingAddress: text('training_address'),
  trainingHour: time('training_hour'),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
  /** The hour of the start day; null means 10:00 in the season's zone (docs/slices/P1-01.md, decision 3). */
  startHour: time('start_hour'),
  autoAdvance: boolean('auto_advance').notNull().default(true),
  /** Raised by one by every write: what an editor saves against. */
  version: integer('version').notNull().default(1),
  heroAssetId: uuid('hero_asset_id').references((): AnyPgColumn => mediaAsset.id),
  heroAlt: jsonb('hero_alt').$type<Record<string, string>>(),
  /** The town or region, as visitors read it; never a camp's address (docs/slices/P1-21.md). */
  place: jsonb('place').$type<Record<string, string>>(),
  /** What the season promises (docs/slices/P1-22.md, P-297): an empty one promises nothing. */
  answersOn: date('answers_on'),
  contributionDueOn: date('contribution_due_on'),
  travelDueOn: date('travel_due_on'),
  statedAge: smallint('stated_age'),
});

/** A region (03 §2): a configurable list, with the countries that belong to each. */
export const region = pgTable('region', {
  id: uuid('id').primaryKey().defaultRandom(),
  key: text('key').notNull().unique(),
  name: jsonb('name').$type<Record<string, string>>().notNull(),
  position: smallint('position').notNull().default(0),
  createdAt: instant('created_at').notNull().defaultNow(),
});

/** The region of each country, by its ISO code. */
export const countryRegion = pgTable('country_region', {
  country: text('country').primaryKey(),
  regionId: uuid('region_id')
    .notNull()
    .references(() => region.id),
});

/**
 * A role: one of those the platform came with, or one a System Admin added. The catalogue in code
 * (packages/core/src/access) is the source of the built-in ones (docs/slices/P0-02b.md).
 */
export const role = pgTable('role', {
  key: text('key').primaryKey(),
  name: text('name').notNull(),
  /** It came with the platform. */
  system: boolean('system').notNull().default(false),
  /** Given by the platform when something else happens, never by hand. */
  automatic: boolean('automatic').notNull().default(false),
  /** A staff role counts only in a session with a second factor. */
  staff: boolean('staff').notNull().default(true),
});

/** A kind of scope a role is held in: org, season, region or team. */
export const roleScope = pgTable(
  'role_scope',
  {
    role: text('role')
      .notNull()
      .references(() => role.key, { onDelete: 'cascade' }),
    scopeType: text('scope_type').notNull(),
  },
  (table) => [primaryKey({ columns: [table.role, table.scopeType] })],
);

/** A permission of the catalogue, by its key. */
export const permission = pgTable('permission', {
  key: text('key').primaryKey(),
});

/** What a role holds, and what limits it beyond the scope the role is held in. */
export const rolePermission = pgTable(
  'role_permission',
  {
    role: text('role')
      .notNull()
      .references(() => role.key, { onDelete: 'cascade' }),
    permission: text('permission')
      .notNull()
      .references(() => permission.key, { onDelete: 'cascade' }),
    conditions: text('conditions').array().notNull().default([]),
    /** How far the permission reaches from the role's scope: scope, season or org. */
    reach: text('reach').notNull().default('scope'),
  },
  (table) => [primaryKey({ columns: [table.role, table.permission] })],
);

/** A role a person holds, in a scope: the organisation, or a season. */
export const roleAssignment = pgTable('role_assignment', {
  id: uuid('id').primaryKey().defaultRandom(),
  personId: uuid('person_id')
    .notNull()
    .references(() => person.id),
  /** With `scopeType`, a kind of scope the role is held in (`role_scope`). */
  role: text('role').notNull(),
  scopeType: text('scope_type').notNull(),
  seasonId: uuid('season_id').references(() => season.id),
  regionId: uuid('region_id').references(() => region.id),
  /** The team of a Team Leader's or an Assistant Leader's role (docs/slices/P2-03.md). */
  teamId: uuid('team_id').references((): AnyPgColumn => team.id),
  startsAt: instant('starts_at').notNull().defaultNow(),
  endsAt: instant('ends_at'),
  grantedBy: uuid('granted_by').references(() => person.id),
  delegatedFrom: uuid('delegated_from').references((): AnyPgColumn => roleAssignment.id),
  /** A delegation of one permission of its role gives that permission alone (docs/slices/P2-11.md). */
  permission: text('permission').references(() => permission.key),
  reason: text('reason'),
  revokedAt: instant('revoked_at'),
  active: boolean('active').notNull().default(true),
  createdAt: instant('created_at').notNull().defaultNow(),
  /** Who revoked it; nobody when a system context did (docs/slices/P1-02.md, decision 15). */
  revokedBy: uuid('revoked_by').references(() => person.id),
});

/** Who did what to which thing: the names of the fields changed, never their values. */
export const auditEvent = pgTable('audit_event', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  occurredAt: instant('occurred_at').notNull().defaultNow(),
  actorPerson: uuid('actor_person'),
  actorSystem: text('actor_system'),
  action: text('action').notNull(),
  entity: text('entity').notNull(),
  entityId: text('entity_id'),
  fields: text('fields').array().notNull().default([]),
});

/** Who read or exported which personal data, with which filter, and how many rows. */
export const dataAccessEvent = pgTable('data_access_event', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  occurredAt: instant('occurred_at').notNull().defaultNow(),
  actorPerson: uuid('actor_person'),
  actorSystem: text('actor_system'),
  kind: text('kind').notNull(),
  subject: text('subject').notNull(),
  filter: jsonb('filter').$type<Record<string, unknown>>().notNull().default({}),
  rowCount: integer('row_count').notNull(),
});

/** One variant of an image, as the list in `media_asset.variants` holds it. */
export interface MediaVariantRow {
  format: 'avif' | 'webp';
  width: number;
  height: number;
  bytes: number;
  /** The name of the variant's copy in the public store, once the file is published. */
  public_name?: string;
}

/**
 * One file the platform keeps: what it is, how large, whether the variants of an image were made, whether it
 * is published. The bytes are in the file stores (docs/slices/P1-03.md).
 */
export const mediaAsset = pgTable('media_asset', {
  id: uuid('id').primaryKey().defaultRandom(),
  kind: text('kind').notNull(),
  contentType: text('content_type').notNull(),
  /** The SHA-256 of the file as it was uploaded. */
  hash: text('hash').notNull(),
  byteSize: bigint('byte_size', { mode: 'number' }).notNull(),
  /** The name a download is offered under; none for a file that belongs to one person. */
  name: text('name'),
  width: integer('width'),
  height: integer('height'),
  state: text('state').notNull().default('pending'),
  failure: text('failure'),
  variants: jsonb('variants').$type<MediaVariantRow[]>().notNull().default([]),
  /** The name of a published PDF's copy in the public store. */
  publicName: text('public_name'),
  visibility: text('visibility').notNull().default('private'),
  uploadedBy: uuid('uploaded_by').references(() => person.id, { onDelete: 'set null' }),
  createdAt: instant('created_at').notNull().defaultNow(),
  processedAt: instant('processed_at'),
  publishedAt: instant('published_at'),
});

/**
 * The questions of one of a season's forms, in versions: a draft may change, a published version never does
 * (docs/slices/P1-11.md).
 */
export const formDefinition = pgTable('form_definition', {
  id: uuid('id').primaryKey().defaultRandom(),
  seasonId: uuid('season_id')
    .notNull()
    .references(() => season.id),
  kind: text('kind').notNull(),
  version: integer('version').notNull(),
  status: text('status').notNull().default('draft'),
  /** The questions as the form engine describes them. */
  schema: jsonb('schema').$type<{ questions: unknown[] }>().notNull(),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => person.id),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
  publishedAt: instant('published_at'),
  publishedBy: uuid('published_by').references(() => person.id),
});

/**
 * Work the platform does later or on a schedule (docs/slices/P0-09.md). A job belongs to the context that
 * queued it: the trigger of the table writes the actor.
 */
export const job = pgTable('job', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  kind: text('kind').notNull(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  actorPerson: uuid('actor_person'),
  actorSystem: text('actor_system'),
  state: text('state').notNull().default('pending'),
  runAt: instant('run_at').notNull().defaultNow(),
  attempts: integer('attempts').notNull().default(0),
  maxAttempts: smallint('max_attempts').notNull().default(5),
  leaseSeconds: integer('lease_seconds').notNull().default(300),
  lockedUntil: instant('locked_until'),
  dedupeKey: text('dedupe_key'),
  /** The name and the code of the last error, never its message. */
  lastError: text('last_error'),
  createdAt: instant('created_at').notNull().defaultNow(),
  finishedAt: instant('finished_at'),
});

/** The last slot of each schedule that was turned into a job. */
export const jobSchedule = pgTable('job_schedule', {
  name: text('name').primaryKey(),
  lastSlot: instant('last_slot').notNull(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

/**
 * The messages the platform sends (docs/slices/P0-08.md): each as it will be sent, written inside a context
 * by the code that causes it, and sent by a lane of the worker. The subject and the bodies are emptied by
 * the database when a message reaches a final state.
 */
export const emailOutbox = pgTable('email_outbox', {
  /** Made by the code that queues the message. */
  id: uuid('id').primaryKey(),
  /** 0 transactional, 1 digest, 2 bulk. */
  priority: smallint('priority').notNull(),
  kind: text('kind').notNull(),
  state: text('state').notNull().default('queued'),
  /** Emptied when a message to a sensitive address reaches a final state (0022). */
  recipient: text('recipient'),
  /** `C3` for a sensitive address, whose row also carries a keyed digest of it. */
  recipientClass: text('recipient_class').notNull().default('C2'),
  recipientKey: bytes('recipient_key'),
  locale: text('locale').notNull(),
  replyTo: text('reply_to'),
  subject: text('subject'),
  bodyText: text('body_text'),
  bodyHtml: text('body_html'),
  listUnsubscribe: text('list_unsubscribe'),
  /** The context that queued the message: the database writes it, no statement can. */
  queuedByPerson: uuid('queued_by_person').references(() => person.id, { onDelete: 'set null' }),
  queuedBySystem: text('queued_by_system'),
  attempts: smallint('attempts').notNull().default(0),
  nextAttemptAt: instant('next_attempt_at').notNull().defaultNow(),
  lockedUntil: instant('locked_until'),
  providerId: text('provider_id'),
  /** A short form of the last error, never a server's answer in full. */
  lastError: text('last_error'),
  createdAt: instant('created_at').notNull().defaultNow(),
  sentAt: instant('sent_at'),
  /** The act the message tells of, while it can be taken back (0085); such a message waits 30 seconds. */
  act: uuid('act'),
});

/** The addresses that get no mail: a server refused the recipient for good, or the recipient complained. */
export const emailSuppression = pgTable('email_suppression', {
  address: text('address').primaryKey(),
  reason: text('reason').notNull(),
  source: text('source').notNull(),
  createdAt: instant('created_at').notNull().defaultNow(),
});

/**
 * How many times one subject asked under one limit in one window (docs/slices/P0-10.md): the counters of
 * the limits that must outlive a process.
 */
export const rateCounter = pgTable(
  'rate_counter',
  {
    name: text('name').notNull(),
    /** The HMAC-SHA256 of what is counted, never the address or the id itself. */
    subject: bytes('subject').notNull(),
    windowStart: instant('window_start').notNull(),
    hits: integer('hits').notNull(),
  },
  (table) => [primaryKey({ columns: [table.name, table.subject, table.windowStart] })],
);

/**
 * The data keys of the sensitive kinds (docs/slices/P0-10.md): each wrapped under the master key, which
 * the database never holds.
 */
export const c3Key = pgTable('c3_key', {
  id: uuid('id').primaryKey(),
  kind: text('kind').notNull(),
  masterKeyId: text('master_key_id').notNull(),
  wrapped: bytes('wrapped').notNull(),
  createdAt: instant('created_at').notNull().defaultNow(),
  /** Null while new rows are sealed under the key. */
  retiredAt: instant('retired_at'),
});

/** A page of the public site, named by its key (docs/slices/P1-04.md). */
export const page = pgTable('page', {
  id: uuid('id').primaryKey().defaultRandom(),
  key: text('key').notNull().unique(),
  createdAt: instant('created_at').notNull().defaultNow(),
});

/**
 * A revision of a page: its one draft, or a published one, which never changes. The current revision of a
 * page is its published one with the highest number.
 */
export const pageRevision = pgTable('page_revision', {
  id: uuid('id').primaryKey().defaultRandom(),
  pageId: uuid('page_id')
    .notNull()
    .references(() => page.id),
  number: integer('number').notNull(),
  status: text('status').notNull().default('draft'),
  /** The blocks as the block library describes them. */
  blocks: jsonb('blocks').$type<unknown[]>().notNull(),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => person.id),
  /** Raised by one by every write of the row: what an editor saves against. */
  version: integer('version').notNull().default(1),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
  publishedAt: instant('published_at'),
  publishedBy: uuid('published_by').references(() => person.id),
});

/** Which pictures a revision uses. */
export const pageRevisionMedia = pgTable(
  'page_revision_media',
  {
    revisionId: uuid('revision_id')
      .notNull()
      .references(() => pageRevision.id, { onDelete: 'cascade' }),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => mediaAsset.id),
  },
  (table) => [primaryKey({ columns: [table.revisionId, table.assetId] })],
);

/** The scheduled publication of a page's draft (docs/slices/P2-10.md): one per page, at the version scheduled. */
export const pageSchedule = pgTable('page_schedule', {
  pageId: uuid('page_id')
    .primaryKey()
    .references(() => page.id),
  revisionId: uuid('revision_id')
    .notNull()
    .references(() => pageRevision.id, { onDelete: 'cascade' }),
  version: integer('version').notNull(),
  publishAt: instant('publish_at').notNull(),
  scheduledBy: uuid('scheduled_by')
    .notNull()
    .references(() => person.id),
  createdAt: instant('created_at').notNull().defaultNow(),
});

/**
 * An override of an email template (docs/slices/P1-14.md, decision 6): the organisation's when `seasonId` is
 * null, a season's otherwise. The defaults are code (packages/email/src/templates).
 */
export const emailTemplate = pgTable('email_template', {
  id: uuid('id').primaryKey().defaultRandom(),
  key: text('key').notNull(),
  seasonId: uuid('season_id').references(() => season.id),
  /** Null where the code's subject always applies (the status emails). */
  subject: jsonb('subject').$type<Record<string, string>>(),
  preheader: jsonb('preheader').$type<Record<string, string>>(),
  heading: jsonb('heading').$type<Record<string, string>>().notNull(),
  paragraphs: jsonb('paragraphs').$type<Record<string, string>[]>().notNull(),
  action: jsonb('action').$type<Record<string, string>>(),
  updatedBy: uuid('updated_by')
    .notNull()
    .references(() => person.id),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

/** A notice a person switched off or on (COM-06); no row means on. */
export const notificationPref = pgTable(
  'notification_pref',
  {
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    enabled: boolean('enabled').notNull(),
    updatedAt: instant('updated_at').notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.personId, table.kind] })],
);

/** The daily digest of one season a person switched off or on (docs/slices/P2-11.md); no row means on. */
export const notificationSeasonPref = pgTable(
  'notification_season_pref',
  {
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id, { onDelete: 'cascade' }),
    seasonId: uuid('season_id')
      .notNull()
      .references(() => season.id),
    kind: text('kind').notNull().default('application_digest'),
    enabled: boolean('enabled').notNull(),
    updatedAt: instant('updated_at').notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.personId, table.seasonId, table.kind] })],
);

/** A person's address, and when it was verified (03 §2; docs/slices/P1-14.md, decision 16). */
export const personContact = pgTable('person_contact', {
  personId: uuid('person_id')
    .primaryKey()
    .references(() => person.id, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  verifiedAt: instant('verified_at'),
  updatedAt: instant('updated_at').notNull().defaultNow(),
  /** E.164, copied from the person's application when it is sent. */
  phone: text('phone'),
  /**
   * Where the verification came from, read only where `verifiedAt` is set: `provider` (the identity
   * provider's verified claim), `code` (a code sent to it, migrations/0081_one_page_application.sql) or
   * `link` (an address typed on an invitation's page), which gives way to the other two
   * (migrations/0078_address_by_link.sql).
   */
  verifiedBy: text('verified_by').notNull().default('provider'),
});

/** When a person was last alerted to contact messages (docs/slices/P1-14.md, decision 20). */
export const notificationState = pgTable(
  'notification_state',
  {
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    alertedUntil: instant('alerted_until'),
    lastSentAt: instant('last_sent_at'),
    day: date('day'),
    sentOnDay: smallint('sent_on_day').notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.personId, table.kind] })],
);

/** The history of a season's states, written by a trigger alone (docs/slices/P1-01.md, decision 9). */
export const seasonTransition = pgTable('season_transition', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  seasonId: uuid('season_id')
    .notNull()
    .references(() => season.id),
  fromState: text('from_state').notNull(),
  toState: text('to_state').notNull(),
  actorPerson: uuid('actor_person').references(() => person.id),
  actorSystem: text('actor_system'),
  automatic: boolean('automatic').generatedAlwaysAs(sql`actor_system is not null`),
  occurredAt: instant('occurred_at').notNull().defaultNow(),
});

/** A season's cost for a region: an amount in minor units with its currency, a note, or both (decision 5). */
export const seasonCost = pgTable(
  'season_cost',
  {
    seasonId: uuid('season_id')
      .notNull()
      .references(() => season.id),
    regionId: uuid('region_id')
      .notNull()
      .references(() => region.id),
    amountMinor: bigint('amount_minor', { mode: 'number' }),
    currency: text('currency'),
    note: jsonb('note').$type<Record<string, string>>(),
    updatedAt: instant('updated_at').notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.seasonId, table.regionId] })],
);

/** The contact person of a season for a region (decision 6). */
export const seasonRegionContact = pgTable(
  'season_region_contact',
  {
    seasonId: uuid('season_id')
      .notNull()
      .references(() => season.id),
    regionId: uuid('region_id')
      .notNull()
      .references(() => region.id),
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id),
    updatedAt: instant('updated_at').notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.seasonId, table.regionId] })],
);

/** The lowest age a season takes an application at, which `seasons.manage` alone reads (P-297). */
export const seasonLowestAge = pgTable('season_lowest_age', {
  seasonId: uuid('season_id')
    .primaryKey()
    .references(() => season.id, { onDelete: 'cascade' }),
  age: smallint('age').notNull(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

/** The words of a season's public state (decision 11). */
export const seasonStateText = pgTable(
  'season_state_text',
  {
    seasonId: uuid('season_id')
      .notNull()
      .references(() => season.id),
    state: text('state').notNull(),
    headline: jsonb('headline').$type<Record<string, string>>().notNull(),
    sentence: jsonb('sentence').$type<Record<string, string>>(),
    updatedAt: instant('updated_at').notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.seasonId, table.state] })],
);

/** That a season was made by cloning another, and by how many years its dates moved (docs/slices/P2-10.md). */
export const seasonClone = pgTable('season_clone', {
  seasonId: uuid('season_id')
    .primaryKey()
    .references(() => season.id),
  sourceId: uuid('source_id')
    .notNull()
    .references(() => season.id),
  years: smallint('years').notNull(),
  clonedBy: uuid('cloned_by')
    .notNull()
    .references(() => person.id),
  clonedAt: instant('cloned_at').notNull().defaultNow(),
});

/**
 * A season's private thank-you to the people who took part (docs/slices/P4-01.md): read by them once the
 * season is in thanks or archived, written by staff who manage the season.
 */
export const seasonThanks = pgTable('season_thanks', {
  seasonId: uuid('season_id')
    .primaryKey()
    .references(() => season.id),
  title: jsonb('title').$type<Record<string, string>>().notNull(),
  body: jsonb('body').$type<Record<string, string>>().notNull(),
  version: integer('version').notNull().default(1),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

/**
 * A public resource (docs/slices/P1-08.md): a lesson, a song, a planning document or a game, published only
 * while it is visible.
 */
export const resource = pgTable('resource', {
  id: uuid('id').primaryKey().defaultRandom(),
  kind: text('kind').notNull(),
  title: jsonb('title').$type<Record<string, string>>().notNull(),
  description: jsonb('description').$type<Record<string, string>>(),
  /** The place among the resources of its kind. */
  position: integer('position').notNull(),
  /** Raised by one by every write of the row: what an editor saves against. */
  version: integer('version').notNull().default(1),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
  publishedAt: instant('published_at'),
  /** Who may read it: `public`, `missionaries` or `leaders` (docs/slices/P2-05.md). */
  accessLevel: text('access_level').notNull().default('public'),
  /** Whether a reader's device keeps it for reading offline (OFF-02). */
  offline: boolean('offline').notNull().default(false),
});

/** The seasons a resource is tagged with. */
export const resourceSeason = pgTable(
  'resource_season',
  {
    resourceId: uuid('resource_id')
      .notNull()
      .references(() => resource.id, { onDelete: 'cascade' }),
    seasonId: uuid('season_id')
      .notNull()
      .references(() => season.id),
  },
  (table) => [primaryKey({ columns: [table.resourceId, table.seasonId] })],
);

/** A resource in one language: a PDF of the media library or a link, never both. */
export const resourceItem = pgTable(
  'resource_item',
  {
    resourceId: uuid('resource_id')
      .notNull()
      .references(() => resource.id, { onDelete: 'cascade' }),
    locale: text('locale').notNull(),
    assetId: uuid('asset_id').references(() => mediaAsset.id),
    url: text('url'),
  },
  (table) => [primaryKey({ columns: [table.resourceId, table.locale] })],
);

/** A song (docs/slices/P2-05.md): a resource of the kind song, its recording and its video link. */
export const song = pgTable('song', {
  resourceId: uuid('resource_id')
    .primaryKey()
    .references(() => resource.id, { onDelete: 'cascade' }),
  audioAssetId: uuid('audio_asset_id').references(() => mediaAsset.id),
  videoUrl: text('video_url'),
});

/** A song's lyrics in one language, with its chords. */
export const songLyrics = pgTable(
  'song_lyrics',
  {
    resourceId: uuid('resource_id')
      .notNull()
      .references(() => song.resourceId, { onDelete: 'cascade' }),
    locale: text('locale').notNull(),
    lyrics: text('lyrics').notNull(),
    chords: text('chords'),
  },
  (table) => [primaryKey({ columns: [table.resourceId, table.locale] })],
);

/** A season's set list: its songs, each at a place. */
export const seasonSetlist = pgTable(
  'season_setlist',
  {
    seasonId: uuid('season_id')
      .notNull()
      .references(() => season.id),
    resourceId: uuid('resource_id')
      .notNull()
      .references(() => song.resourceId, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
  },
  (table) => [primaryKey({ columns: [table.seasonId, table.resourceId] })],
);

/**
 * A route a visitor's message takes (docs/slices/P1-09.md, decision 3): a key, a label, and the person or
 * the role it is addressed to.
 */
export const contactRoute = pgTable('contact_route', {
  key: text('key').primaryKey(),
  /** None for a built-in route, whose words are the messages'. */
  label: jsonb('label').$type<Record<string, string>>(),
  addressedPerson: uuid('addressed_person').references(() => person.id),
  addressedRole: text('addressed_role').references(() => role.key),
  listed: boolean('listed').notNull().default(true),
  position: smallint('position').notNull(),
  builtIn: boolean('built_in').notNull().default(false),
  version: integer('version').notNull().default(1),
  updatedBy: uuid('updated_by').references(() => person.id),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

/** A visitor's message, or the message part of a location proposal: kept as it was sent. */
export const contactMessage = pgTable('contact_message', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** The form's own id of the submission: a second arrival of the same form stores nothing. */
  submissionId: uuid('submission_id').notNull().unique(),
  kind: text('kind').notNull(),
  route: text('route')
    .notNull()
    .references(() => contactRoute.key),
  addressedPerson: uuid('addressed_person').references(() => person.id),
  addressedRole: text('addressed_role').references(() => role.key),
  locale: text('locale').notNull(),
  name: text('name').notNull(),
  email: text('email').notNull(),
  /** None for a proposal, whose words are in `location_proposal`. */
  body: text('body'),
  status: text('status').notNull().default('new'),
  assignee: uuid('assignee').references(() => person.id),
  spamAt: instant('spam_at'),
  spamBy: uuid('spam_by').references(() => person.id),
  version: integer('version').notNull().default(1),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

/** What a location proposal adds to its message (decision 7). */
export const locationProposal = pgTable('location_proposal', {
  messageId: uuid('message_id').primaryKey(),
  /** Always `location`: with `message_id` it names a message of that kind. */
  kind: text('kind').notNull().default('location'),
  phone: text('phone'),
  country: text('country').notNull(),
  region: text('region'),
  place: text('place').notNull(),
  site: text('site').notNull(),
  siteDetail: text('site_detail'),
  /** What the place is offered for: who is there and why this place, one text since 0080. */
  aim: text('aim').notNull(),
  /** Why this place, for a proposal sent while the form asked it apart. */
  reason: text('reason'),
});

/** A reply sent to a visitor, kept as it was sent (decision 17). */
export const contactReply = pgTable('contact_reply', {
  id: uuid('id').primaryKey().defaultRandom(),
  messageId: uuid('message_id')
    .notNull()
    .references(() => contactMessage.id),
  author: uuid('author')
    .notNull()
    .references(() => person.id),
  body: text('body').notNull(),
  /** The outbox row that carried it; no key, because those rows are emptied and later removed. */
  outboxId: uuid('outbox_id').notNull(),
  createdAt: instant('created_at').notNull().defaultNow(),
});

/**
 * An application to a season (docs/slices/P1-12.md): the draft while its status is `draft`, the application
 * once sent. One per person and season.
 */
export const application = pgTable('application', {
  id: uuid('id').primaryKey().defaultRandom(),
  seasonId: uuid('season_id')
    .notNull()
    .references(() => season.id),
  personId: uuid('person_id')
    .notNull()
    .references(() => person.id),
  status: text('status').notNull().default('draft'),
  /** The published version of the season's questions these answers answer. */
  formDefinitionId: uuid('form_definition_id')
    .notNull()
    .references(() => formDefinition.id),
  /** The core answers and, until sending, the consents' answers: no sensitive value. */
  core: jsonb('core').$type<Record<string, unknown>>().notNull().default({}),
  /** The answers to the season's questions that are not marked sensitive, under the questions' keys. */
  extra: jsonb('extra').$type<Record<string, unknown>>().notNull().default({}),
  /** The furthest step reached. */
  step: text('step'),
  /** Derived by the database at every write: no service writes these four. */
  minor: boolean('minor').notNull().default(false),
  returnee: boolean('returnee').notNull().default(false),
  country: text('country'),
  regionId: uuid('region_id').references(() => region.id),
  idempotencyKey: uuid('idempotency_key').unique(),
  submittedAt: instant('submitted_at'),
  withdrawnAt: instant('withdrawn_at'),
  /** Raised by one by every write of the row: what a step is saved against. */
  version: integer('version').notNull().default(1),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

/** A consent as it was given: one row per answer, never changed. */
export const consent = pgTable('consent', {
  id: uuid('id').primaryKey().defaultRandom(),
  personId: uuid('person_id')
    .notNull()
    .references(() => person.id),
  applicationId: uuid('application_id').references(() => application.id),
  kind: text('kind').notNull(),
  /** The text that was shown: a published revision of a page, or a text of the messages by its digest. */
  textRef: text('text_ref').notNull(),
  locale: text('locale').notNull(),
  given: boolean('given').notNull(),
  givenBy: text('given_by').notNull(),
  /** The staff member who recorded a guardian's consent given by phone or on paper. */
  recordedBy: uuid('recorded_by').references(() => person.id),
  createdAt: instant('created_at').notNull().defaultNow(),
});

/** The history of an application: what happened, with the names of fields and never a value. */
export const applicationEvent = pgTable('application_event', {
  id: uuid('id').primaryKey().defaultRandom(),
  applicationId: uuid('application_id')
    .notNull()
    .references(() => application.id),
  kind: text('kind').notNull(),
  fromStatus: text('from_status'),
  toStatus: text('to_status'),
  fields: text('fields').array().notNull().default([]),
  actorPerson: uuid('actor_person').references(() => person.id),
  actorSystem: text('actor_system'),
  createdAt: instant('created_at').notNull().defaultNow(),
  /** For a change of status: the message it queued (no key), or that its sender held it back. */
  outboxId: uuid('outbox_id'),
  mailHeld: boolean('mail_held').notNull().default(false),
});

/**
 * What an application was before its latest decision (0085_answer_undone.sql), for the 30 seconds in which the
 * person who made it can take it back. Reached through three functions alone.
 */
export const applicationUndo = pgTable('application_undo', {
  act: uuid('act').primaryKey().defaultRandom(),
  applicationId: uuid('application_id')
    .notNull()
    .unique()
    .references(() => application.id, { onDelete: 'cascade' }),
  decidedBy: uuid('decided_by')
    .notNull()
    .references(() => person.id, { onDelete: 'cascade' }),
  fromStatus: text('from_status').notNull(),
  version: integer('version').notNull(),
  withdrawnAt: instant('withdrawn_at'),
  updatedAt: instant('updated_at').notNull(),
  member: jsonb('member'),
  tasks: jsonb('tasks').notNull().default([]),
  decidedAt: instant('decided_at').notNull().defaultNow(),
  /** The transaction that takes it back, while it does. */
  undoing: transaction('undoing'),
});

/** A child travelling with the applicant. */
export const dependent = pgTable('dependent', {
  id: uuid('id').primaryKey().defaultRandom(),
  applicationId: uuid('application_id')
    .notNull()
    .references(() => application.id),
  position: smallint('position').notNull(),
  name: text('name').notNull(),
  age: smallint('age').notNull(),
  tshirtSize: text('tshirt_size'),
});

/** A file given as the answer to a question. */
export const document = pgTable('document', {
  id: uuid('id').primaryKey().defaultRandom(),
  applicationId: uuid('application_id')
    .notNull()
    .references(() => application.id),
  /** Null for a file staff added, which answers no question and has a name. */
  questionKey: text('question_key'),
  assetId: uuid('asset_id')
    .notNull()
    .references(() => mediaAsset.id),
  uploadedBy: uuid('uploaded_by')
    .notNull()
    .references(() => person.id),
  createdAt: instant('created_at').notNull().defaultNow(),
  /** The name the file was uploaded under, cleaned: it is kept here and not with the asset. */
  name: text('name'),
});

/** The medical answers of an application, sealed (class C3). */
export const applicationMedical = pgTable('application_medical', {
  id: uuid('id').primaryKey(),
  applicationId: uuid('application_id')
    .notNull()
    .references(() => application.id),
  keyId: uuid('key_id')
    .notNull()
    .references(() => c3Key.id),
  sealed: bytes('sealed').notNull(),
  /** Whether the value passed the rules of sending when it was saved. */
  complete: boolean('complete').notNull().default(false),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

/** The pastor's name and contact, sealed (class C3). Replaced whole, never read back by the applicant. */
export const applicationPastor = pgTable('application_pastor', {
  id: uuid('id').primaryKey(),
  applicationId: uuid('application_id')
    .notNull()
    .references(() => application.id),
  keyId: uuid('key_id')
    .notNull()
    .references(() => c3Key.id),
  sealed: bytes('sealed').notNull(),
  complete: boolean('complete').notNull().default(false),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

/** The guardian's details, or the evidence of a guardian's consent, sealed (class C3). */
export const applicationGuardian = pgTable('application_guardian', {
  id: uuid('id').primaryKey(),
  applicationId: uuid('application_id')
    .notNull()
    .references(() => application.id),
  part: text('part').notNull(),
  keyId: uuid('key_id')
    .notNull()
    .references(() => c3Key.id),
  sealed: bytes('sealed').notNull(),
  complete: boolean('complete').notNull().default(false),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

/** The answer to one question marked sensitive, sealed (class C3). */
export const applicationSensitiveAnswer = pgTable('application_sensitive_answer', {
  id: uuid('id').primaryKey(),
  applicationId: uuid('application_id')
    .notNull()
    .references(() => application.id),
  questionKey: text('question_key').notNull(),
  keyId: uuid('key_id')
    .notNull()
    .references(() => c3Key.id),
  sealed: bytes('sealed').notNull(),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

/** An internal note of an application: sealed, its author and its moment in clear (docs/slices/P1-13.md). */
export const applicationNote = pgTable('application_note', {
  id: uuid('id').primaryKey(),
  applicationId: uuid('application_id')
    .notNull()
    .references(() => application.id),
  author: uuid('author')
    .notNull()
    .references(() => person.id),
  keyId: uuid('key_id')
    .notNull()
    .references(() => c3Key.id),
  sealed: bytes('sealed').notNull(),
  createdAt: instant('created_at').notNull().defaultNow(),
});

/** Why a System Admin opened the sensitive data of an application, for thirty minutes (decision 15). */
export const c3AccessReason = pgTable('c3_access_reason', {
  id: uuid('id').primaryKey().defaultRandom(),
  personId: uuid('person_id')
    .notNull()
    .references(() => person.id),
  applicationId: uuid('application_id')
    .notNull()
    .references(() => application.id),
  reason: text('reason').notNull(),
  createdAt: instant('created_at').notNull().defaultNow(),
  expiresAt: instant('expires_at').notNull(),
});

/** A link sent to a guardian: the digest of its token, never the token. */
export const guardianConsentRequest = pgTable('guardian_consent_request', {
  id: uuid('id').primaryKey().defaultRandom(),
  applicationId: uuid('application_id')
    .notNull()
    .references(() => application.id),
  tokenHash: bytes('token_hash').notNull().unique(),
  locale: text('locale').notNull(),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => person.id),
  createdAt: instant('created_at').notNull().defaultNow(),
  expiresAt: instant('expires_at').notNull(),
  usedAt: instant('used_at'),
  supersededAt: instant('superseded_at'),
  outcome: text('outcome'),
  // The message that carried the link; no key, since the outbox's rows are emptied and later removed.
  outboxId: uuid('outbox_id'),
});

/**
 * A code an applicant asked for (0081_one_page_application.sql): keyed marks of the address, the browser and
 * the code, whose key is `app`'s and never here. Reached through the functions of the context
 * `applicant-code` alone.
 */
export const applicantCode = pgTable('applicant_code', {
  id: uuid('id').primaryKey().defaultRandom(),
  purpose: text('purpose').notNull(),
  seasonId: uuid('season_id').references(() => season.id),
  addressMark: bytes('address_mark').notNull(),
  limitMark: bytes('limit_mark').notNull(),
  browserMark: bytes('browser_mark').notNull(),
  codeHash: bytes('code_hash').notNull(),
  tries: smallint('tries').notNull().default(0),
  createdAt: instant('created_at').notNull().defaultNow(),
  expiresAt: instant('expires_at')
    .notNull()
    .default(sql`now() + interval '15 minutes'`),
  usedAt: instant('used_at'),
  endedAt: instant('ended_at'),
});

/** The pass a right code gives a browser for a day: the hash of its token, and whose it is (0081). */
export const applicantPass = pgTable('applicant_pass', {
  id: uuid('id').primaryKey().defaultRandom(),
  personId: uuid('person_id')
    .notNull()
    .references(() => person.id),
  tokenHash: bytes('token_hash').notNull().unique(),
  createdAt: instant('created_at').notNull().defaultNow(),
  endsAt: instant('ends_at')
    .notNull()
    .default(sql`now() + interval '24 hours'`),
  endedAt: instant('ended_at'),
});

/**
 * What was typed in a form whose act asks a fresh sign-in, for 15 minutes (0087_held_form.sql): keyed marks and
 * sealed fields, whose keys are `app`'s and never here. Reached through three functions alone.
 */
export const heldForm = pgTable('held_form', {
  id: uuid('id').primaryKey().defaultRandom(),
  mark: bytes('mark').notNull().unique(),
  holderMark: bytes('holder_mark').notNull(),
  sealed: bytes('sealed').notNull(),
  createdAt: instant('created_at').notNull().defaultNow(),
  expiresAt: instant('expires_at')
    .notNull()
    .default(sql`now() + interval '15 minutes'`),
});

/**
 * When an account was signed out on every device (0111_signed_out_everywhere.sql), under a keyed mark whose key is
 * `app`'s and never here. Reached through four functions alone.
 */
export const signedOutEverywhere = pgTable('signed_out_everywhere', {
  account: bytes('account').primaryKey(),
  at: instant('at').notNull().defaultNow(),
  keptUntil: instant('kept_until')
    .notNull()
    .default(sql`now() + interval '30 days'`),
});

/**
 * The sessions of the application (docs/slices/P0-02c.md, part 2): the session helper's store writes a
 * sealed blob and two keyed digests, with times in milliseconds since the epoch.
 */
export const appSession = pgTable('app_session', {
  id: text('id').primaryKey(),
  data: text('data').notNull(),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  expiresAt: bigint('expires_at', { mode: 'number' }).notNull(),
  userKey: text('user_key'),
});

/**
 * The map of old addresses (docs/slices/P1-15.md, decision 12): an old address as `redirectSource` reduces
 * it, and the path of the site it leads to. The public site reads it through the view `redirect_public`.
 */
export const redirect = pgTable('redirect', {
  source: text('source').primaryKey(),
  target: text('target').notNull(),
  createdAt: instant('created_at').notNull().defaultNow(),
});

/**
 * The content tool's ledger (docs/slices/P1-15.md, decision 9): for each item of a bundle, the row it made
 * and the digest of the item and of the bytes of the files it names.
 */
export const contentLoad = pgTable('content_load', {
  item: text('item').primaryKey(),
  entity: text('entity').notNull(),
  entityId: text('entity_id').notNull(),
  digest: text('digest').notNull(),
  loadedAt: instant('loaded_at').notNull().defaultNow(),
});

/**
 * How often an action of the public site was used (docs/slices/P1-10.md, part 2), by day, country and the
 * host a visitor came from; written by `count_stat` alone.
 */
export const statCounter = pgTable(
  'stat_counter',
  {
    day: date('day').notNull(),
    kind: text('kind').notNull(),
    country: text('country').notNull(),
    referrer: text('referrer').notNull(),
    count: bigint('count', { mode: 'number' }).notNull().default(1),
  },
  (table) => [primaryKey({ columns: [table.day, table.kind, table.country, table.referrer] })],
);

/**
 * How often each page of the site is opened, by day (docs/slices/P1-22.md, repair 40; 0107_page_visits.sql): written by
 * `count_page_visit` alone and read by `page_visit_figures`. Nothing of a visitor.
 */
export const pageVisit = pgTable(
  'page_visit',
  {
    day: date('day').notNull(),
    page: text('page')
      .notNull()
      .references(() => page.key),
    count: bigint('count', { mode: 'number' }).notNull().default(1),
  },
  (table) => [primaryKey({ columns: [table.day, table.page] })],
);

/** The daily digests that ran (docs/slices/P1-14.md, decision 18): a slot of the schedule and its window. */
export const digestRun = pgTable('digest_run', {
  slot: instant('slot').primaryKey(),
  windowStart: instant('window_start').notNull(),
  windowEnd: instant('window_end').notNull(),
  createdAt: instant('created_at').notNull().defaultNow(),
});

/**
 * A person's choice of the health email and the weekly statistics email (docs/slices/P2-13.md, choice 8): no
 * row is daily for the health email and none for the statistics email.
 */
export const reportPref = pgTable(
  'report_pref',
  {
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id, { onDelete: 'cascade' }),
    report: text('report').notNull(),
    cadence: text('cadence').notNull(),
    updatedAt: instant('updated_at').notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.personId, table.report] })],
);

/** The daily totals of the analytics service (docs/slices/P2-13.md, choice 4), by day and country. */
export const visitDay = pgTable(
  'visit_day',
  {
    day: date('day').notNull(),
    country: text('country').notNull(),
    visitors: integer('visitors').notNull(),
    views: integer('views').notNull(),
  },
  (table) => [primaryKey({ columns: [table.day, table.country] })],
);

/** What a probe of uptime, a certificate or a backup saw (docs/slices/P2-13.md, choice 7). */
export const systemProbe = pgTable('system_probe', {
  id: uuid('id').primaryKey().defaultRandom(),
  kind: text('kind').notNull(),
  target: text('target').notNull(),
  ok: boolean('ok').notNull(),
  value: bigint('value', { mode: 'number' }),
  observedAt: instant('observed_at').notNull().defaultNow(),
  // The name of a copy, for a backup alone (0080_loose_ends.sql).
  copy: text('copy'),
});

/** A place teams go to, reused across seasons (docs/slices/P2-03.md, TEA-01). */
export const location = pgTable('location', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  place: text('place'),
  note: text('note'),
  archived: boolean('archived').notNull().default(false),
  version: integer('version').notNull().default(1),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

/** A location in a season (TEA-01): its name, the children expected, its age groups, its album. */
export const team = pgTable('team', {
  id: uuid('id').primaryKey().defaultRandom(),
  seasonId: uuid('season_id')
    .notNull()
    .references(() => season.id),
  locationId: uuid('location_id')
    .notNull()
    .references(() => location.id),
  name: text('name').notNull(),
  expectedChildren: integer('expected_children'),
  /** Ranges of whole years, `[{ from, to }]`. */
  ageGroups: jsonb('age_groups').$type<{ from: number; to: number }[]>().notNull().default([]),
  albumUrl: text('album_url'),
  version: integer('version').notNull().default(1),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
  /** When the office opened this team by itself (docs/slices/P1-24.md), and who. */
  openedAt: instant('opened_at'),
  openedBy: uuid('opened_by').references(() => person.id),
  /** How many places it has, when somebody said so (0093_team_places.sql); a full team takes one more. */
  places: integer('places'),
});

/**
 * A person in a team, with their function (TEA-02); `notifiedAt` is when they were told of it, `openedAt` when they
 * opened it (docs/slices/P1-24.md). The marks of an opening are written by the database's functions alone.
 */
export const teamMember = pgTable('team_member', {
  id: uuid('id').primaryKey().defaultRandom(),
  teamId: uuid('team_id').notNull(),
  seasonId: uuid('season_id')
    .notNull()
    .references(() => season.id),
  personId: uuid('person_id')
    .notNull()
    .references(() => person.id),
  function: text('function').notNull().default('helper'),
  placedBy: uuid('placed_by').references(() => person.id),
  notifiedAt: instant('notified_at'),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
  openedAt: instant('opened_at'),
  /** `pressed` by the person, or `day`: from the morning after the season's first day in its place. */
  openedHow: text('opened_how'),
  /** When they had opened it before the office closed it again. */
  knewAt: instant('knew_at'),
});

/** Who may know a season's teams, and how the office opens them (docs/slices/P1-24.md, sections 2 and 4). */
export const teamOpening = pgTable('team_opening', {
  seasonId: uuid('season_id')
    .primaryKey()
    .references(() => season.id),
  participants: text('participants').notNull().default('secret'),
  leaders: text('leaders').notNull().default('with_all'),
  chosenAt: instant('chosen_at').notNull().defaultNow(),
  way: text('way'),
  opensAt: instant('opens_at'),
  countdown: boolean('countdown').notNull().default(false),
  leadersAt: instant('leaders_at'),
  endedAt: instant('ended_at'),
  setBy: uuid('set_by').references(() => person.id),
  setAt: instant('set_at').notNull().defaultNow(),
  version: integer('version').notNull().default(0),
});

/** A membership as it stood before its last move, for the seconds of its Undo; the owner's functions alone read it. */
export const teamMove = pgTable('team_move', {
  memberId: uuid('member_id')
    .primaryKey()
    .references(() => teamMember.id, { onDelete: 'cascade' }),
  teamId: uuid('team_id')
    .notNull()
    .references(() => team.id, { onDelete: 'cascade' }),
  function: text('function').notNull(),
  notifiedAt: instant('notified_at'),
  openedAt: instant('opened_at'),
  openedHow: text('opened_how'),
  knewAt: instant('knew_at'),
  updatedAt: instant('updated_at').notNull(),
  movedBy: uuid('moved_by')
    .notNull()
    .references(() => person.id, { onDelete: 'cascade' }),
  movedAt: instant('moved_at').notNull().defaultNow(),
  undoing: transaction('undoing'),
});

/**
 * One move of one or several people between the teams of a season, for the seconds of its Undo
 * (0093_team_places.sql; docs/slices/P1-23.md, section 8); the owner's functions alone read it.
 */
export const teamAct = pgTable('team_act', {
  id: uuid('id').primaryKey().defaultRandom(),
  seasonId: uuid('season_id')
    .notNull()
    .references(() => season.id, { onDelete: 'cascade' }),
  /** Where they went; null for a move out of their teams. */
  teamId: uuid('team_id').references(() => team.id, { onDelete: 'cascade' }),
  actedBy: uuid('acted_by')
    .notNull()
    .references(() => person.id, { onDelete: 'cascade' }),
  actedAt: instant('acted_at')
    .notNull()
    .default(sql`clock_timestamp()`),
  undoneAt: instant('undone_at'),
  undoing: transaction('undoing'),
});

/** What became of each person of a move, with the membership and the tasks they had before it. */
export const teamActPerson = pgTable(
  'team_act_person',
  {
    actId: uuid('act_id')
      .notNull()
      .references(() => teamAct.id, { onDelete: 'cascade' }),
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id, { onDelete: 'cascade' }),
    /** The application they are in the season by; what is kept of them goes with it. */
    applicationId: uuid('application_id')
      .notNull()
      .references(() => application.id, { onDelete: 'cascade' }),
    /** `moved`, `same`, or why they stayed: `self`, `candidate`, `consent`, `changed`. */
    outcome: text('outcome').notNull(),
    told: boolean('told').notNull().default(false),
    knew: boolean('knew').notNull().default(false),
    cash: boolean('cash').notNull().default(false),
    member: jsonb('member'),
    tasks: jsonb('tasks'),
    memberId: uuid('member_id'),
    leftAt: instant('left_at'),
  },
  (table) => [primaryKey({ columns: [table.actId, table.personId] })],
);

/**
 * How a day of the mission went for a team, in the words of its leader (docs/slices/P1-22.md, 3.11; 0100_leader_day.sql):
 * one note a day, written that evening and until the next morning. The leaders of the team and the office read it.
 */
export const teamDayNote = pgTable('team_day_note', {
  id: uuid('id').primaryKey().defaultRandom(),
  teamId: uuid('team_id').notNull(),
  seasonId: uuid('season_id')
    .notNull()
    .references(() => season.id),
  day: date('day').notNull(),
  mood: text('mood').$type<'good' | 'mixed' | 'hard'>().notNull(),
  words: text('words'),
  /** Whoever wrote it last. */
  authorId: uuid('author_id')
    .notNull()
    .references(() => person.id),
  applicationId: uuid('application_id')
    .notNull()
    .references(() => application.id, { onDelete: 'cascade' }),
  version: integer('version').notNull().default(1),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

/** A task of a team (docs/slices/P3-05.md, TSK-01): its words, due date, state and one optional file. */
export const task = pgTable('task', {
  id: uuid('id').primaryKey().defaultRandom(),
  teamId: uuid('team_id').notNull(),
  seasonId: uuid('season_id')
    .notNull()
    .references(() => season.id),
  title: text('title').notNull(),
  description: text('description'),
  dueOn: date('due_on'),
  state: text('state').$type<'todo' | 'doing' | 'done'>().notNull().default('todo'),
  attachmentId: uuid('attachment_id').references(() => mediaAsset.id),
  attachmentName: text('attachment_name'),
  createdBy: uuid('created_by').references(() => person.id),
  version: integer('version').notNull().default(1),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
  doneAt: instant('done_at'),
  /** The task given to several teams this one is part of: the same id in each (0092_shared_tasks.sql). */
  sharedId: uuid('shared_id'),
});

/**
 * A member of the task's team given the task (TSK-01); `dueToldOn` is the due date they were told of, and `waits` that
 * they were not told of the task yet, because their team is not open to them (0090).
 */
export const taskAssignee = pgTable(
  'task_assignee',
  {
    taskId: uuid('task_id').notNull(),
    teamId: uuid('team_id').notNull(),
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id),
    assignedBy: uuid('assigned_by').references(() => person.id),
    createdAt: instant('created_at').notNull().defaultNow(),
    dueToldOn: date('due_told_on'),
    waits: boolean('waits').notNull().default(false),
  },
  (table) => [primaryKey({ columns: [table.taskId, table.personId] })],
);

/** One item of a task's checklist (TSK-01), and who ticked it. */
export const taskCheckItem = pgTable('task_check_item', {
  id: uuid('id').primaryKey().defaultRandom(),
  taskId: uuid('task_id').notNull(),
  teamId: uuid('team_id').notNull(),
  label: text('label').notNull(),
  done: boolean('done').notNull().default(false),
  doneBy: uuid('done_by').references(() => person.id),
  doneAt: instant('done_at'),
  createdAt: instant('created_at').notNull().defaultNow(),
});

/** A subscriber of the newsletter (docs/slices/P2-08.md, COM-04): one row has not left per address. */
export const newsletterSubscription = pgTable('newsletter_subscription', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull(),
  locale: text('locale').notNull().default('en'),
  /** `application` (the application's checkbox) or `box` (the public box, P1-S3). */
  source: text('source').notNull(),
  personId: uuid('person_id').references(() => person.id),
  consentRef: text('consent_ref'),
  confirmedAt: instant('confirmed_at'),
  unsubscribedAt: instant('unsubscribed_at'),
  createdAt: instant('created_at').notNull().defaultNow(),
  // The box's request and its confirmation link (docs/slices/P1-S3.md).
  requestedAt: instant('requested_at'),
  submissionId: uuid('submission_id'),
  confirmHash: bytes('confirm_hash'),
  confirmExpiresAt: instant('confirm_expires_at'),
  confirmSentAt: instant('confirm_sent_at'),
  confirmDay: date('confirm_day'),
  confirmCount: smallint('confirm_count').notNull().default(0),
});

/** A request of the newsletter box, until the job of the confirmations takes it (docs/slices/P1-S3.md). */
export const newsletterRequest = pgTable('newsletter_request', {
  id: uuid('id').primaryKey(),
  submissionId: uuid('submission_id').notNull().unique(),
  email: text('email').notNull(),
  locale: text('locale').notNull(),
  consentVersion: text('consent_version').notNull(),
  createdAt: instant('created_at').notNull().defaultNow(),
});

/**
 * A submission id the newsletter box has seen, without its address, for two days (hardening review H5,
 * P1-S3.1; 0073_money_content_rules.sql): a form token posted again is a duplicate after its request is gone.
 */
export const newsletterSubmissionSeen = pgTable('newsletter_submission_seen', {
  submissionId: uuid('submission_id').primaryKey(),
  seenAt: instant('seen_at').notNull().defaultNow(),
});

/** A saved view of a staff screen (docs/slices/P1-S4.md; APL-15). */
export const savedView = pgTable('saved_view', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id')
    .notNull()
    .references(() => person.id, { onDelete: 'cascade' }),
  screen: text('screen').notNull(),
  query: text('query').notNull(),
  name: text('name').notNull(),
  shared: boolean('shared').notNull().default(false),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

/** A campaign or a newsletter's notice of a season (docs/slices/P2-08.md, COM-02, COM-04, COM-11). */
export const campaign = pgTable('campaign', {
  id: uuid('id').primaryKey().defaultRandom(),
  kind: text('kind').notNull().default('campaign'),
  name: text('name').notNull(),
  seasonId: uuid('season_id').references(() => season.id),
  regionId: uuid('region_id').references(() => region.id),
  audience: jsonb('audience').$type<Record<string, string[]>>().notNull().default({}),
  subject: jsonb('subject').$type<Record<string, string>>().notNull().default({}),
  body: jsonb('body').$type<Record<string, string>>().notNull().default({}),
  fallbackLocale: text('fallback_locale').notNull().default('en'),
  starter: text('starter'),
  notice: text('notice'),
  /** The event a notice of the kind `event` tells (docs/slices/P4-07.md, choice 9); no foreign key. */
  eventId: uuid('event_id'),
  state: text('state').notNull().default('draft'),
  scheduledAt: instant('scheduled_at'),
  scheduledBy: uuid('scheduled_by').references(() => person.id),
  startedAt: instant('started_at'),
  sentAt: instant('sent_at'),
  recipients: integer('recipients').notNull().default(0),
  tests: smallint('tests').notNull().default(0),
  createdBy: uuid('created_by').references(() => person.id),
  version: integer('version').notNull().default(1),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

/** Someone a campaign was fixed for, and what became of their message. */
export const campaignRecipient = pgTable('campaign_recipient', {
  id: uuid('id').primaryKey().defaultRandom(),
  campaignId: uuid('campaign_id')
    .notNull()
    .references(() => campaign.id, { onDelete: 'cascade' }),
  personId: uuid('person_id').references(() => person.id),
  subscriptionId: uuid('subscription_id').references(() => newsletterSubscription.id),
  email: text('email'),
  locale: text('locale').notNull(),
  regionKey: text('region_key'),
  givenName: text('given_name'),
  state: text('state').notNull().default('waiting'),
  skipped: text('skipped'),
  outboxId: uuid('outbox_id'),
  createdAt: instant('created_at').notNull().defaultNow(),
  queuedAt: instant('queued_at'),
});

/**
 * An announcement to everyone in a season, or to some of its teams (docs/slices/P2-08.md, COM-05;
 * 0099_messages_sent.sql). `waits` says that it was written during an evening on the big screen, and that its people
 * are told when that is over.
 */
export const announcement = pgTable('announcement', {
  id: uuid('id').primaryKey().defaultRandom(),
  seasonId: uuid('season_id')
    .notNull()
    .references(() => season.id),
  title: jsonb('title').$type<Record<string, string>>().notNull(),
  body: jsonb('body').$type<Record<string, string>>().notNull(),
  emailed: boolean('emailed').notNull().default(false),
  authorId: uuid('author_id').references(() => person.id),
  createdAt: instant('created_at').notNull().defaultNow(),
  teams: uuid('teams').array().notNull().default([]),
  waits: boolean('waits').notNull().default(false),
});

/**
 * A person's notification (docs/slices/P2-12.md): written by the database's own functions, read and marked
 * read by its person; `pushedAt` is when the worker handled its push.
 */
export const notification = pgTable('notification', {
  id: uuid('id').primaryKey().defaultRandom(),
  personId: uuid('person_id')
    .notNull()
    .references(() => person.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  seasonId: uuid('season_id').references(() => season.id),
  subjectId: uuid('subject_id'),
  detail: text('detail'),
  createdAt: instant('created_at').notNull().defaultNow(),
  readAt: instant('read_at'),
  pushedAt: instant('pushed_at'),
});

/** A device a person receives web push on (docs/slices/P2-12.md): its endpoint and keys (RFC 8291). */
export const pushSubscription = pgTable('push_subscription', {
  id: uuid('id').primaryKey().defaultRandom(),
  personId: uuid('person_id')
    .notNull()
    .references(() => person.id, { onDelete: 'cascade' }),
  endpoint: text('endpoint').notNull().unique(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  locale: text('locale').notNull(),
  createdAt: instant('created_at').notNull().defaultNow(),
  sentAt: instant('sent_at'),
  failures: smallint('failures').notNull().default(0),
});

/** The token of an unsubscribe link, as its SHA-256, and what it stops. */
export const mailUnsubscribe = pgTable('mail_unsubscribe', {
  tokenHash: bytes('token_hash').primaryKey(),
  personId: uuid('person_id').references(() => person.id),
  subscriptionId: uuid('subscription_id').references(() => newsletterSubscription.id),
  campaignId: uuid('campaign_id').references(() => campaign.id, { onDelete: 'set null' }),
  createdAt: instant('created_at').notNull().defaultNow(),
  usedAt: instant('used_at'),
});

/** A ticket of the chat's sign-in hand-off, as its SHA-256 (docs/slices/P2-14.md). */
export const chatTicket = pgTable('chat_ticket', {
  id: uuid('id').primaryKey().defaultRandom(),
  personId: uuid('person_id')
    .notNull()
    .references(() => person.id, { onDelete: 'cascade' }),
  digest: bytes('digest').notNull().unique(),
  createdAt: instant('created_at').notNull().defaultNow(),
  expiresAt: instant('expires_at').notNull(),
  usedAt: instant('used_at'),
});

/** A season's roster as last sent to the chat service, and its counts (docs/slices/P2-14.md). */
export const chatRosterSync = pgTable('chat_roster_sync', {
  seasonId: uuid('season_id')
    .primaryKey()
    .references(() => season.id, { onDelete: 'cascade' }),
  digest: text('digest'),
  people: integer('people').notNull().default(0),
  conversations: integer('conversations').notNull().default(0),
  closed: integer('closed').notNull().default(0),
  gated: integer('gated').notNull().default(0),
  supervised: integer('supervised').notNull().default(0),
  triedAt: instant('tried_at').notNull().defaultNow(),
  sentAt: instant('sent_at'),
  failure: text('failure'),
});

/** A person's unread total in the chat, as the service returns it; a row only above 0. */
export const chatUnread = pgTable('chat_unread', {
  personId: uuid('person_id')
    .primaryKey()
    .references(() => person.id, { onDelete: 'cascade' }),
  unread: integer('unread').notNull(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

/** A request to reset a person's chat access, and what the service answered (CHT-12). */
export const chatResetRequest = pgTable('chat_reset_request', {
  id: uuid('id').primaryKey().defaultRandom(),
  personId: uuid('person_id')
    .notNull()
    .references(() => person.id),
  requestedBy: uuid('requested_by')
    .notNull()
    .references(() => person.id),
  requestedAt: instant('requested_at').notNull().defaultNow(),
  sentAt: instant('sent_at'),
  effectiveAt: instant('effective_at'),
  failure: text('failure'),
  tries: smallint('tries').notNull().default(0),
});

/** A known church (docs/slices/P2-01.md, APL-22); `folded` is written by the database. */
export const church = pgTable('church', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  folded: text('folded').notNull().default(''),
  version: integer('version').notNull().default(1),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

/** A spelling merged into a church. */
export const churchAlias = pgTable('church_alias', {
  id: uuid('id').primaryKey().defaultRandom(),
  churchId: uuid('church_id')
    .notNull()
    .references(() => church.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  folded: text('folded').notNull().default(''),
  createdAt: instant('created_at').notNull().defaultNow(),
});

/** That a person took part in a season before the platform, as the import wrote it (APL-21). */
export const participation = pgTable('participation', {
  id: uuid('id').primaryKey().defaultRandom(),
  personId: uuid('person_id')
    .notNull()
    .references(() => person.id),
  seasonId: uuid('season_id')
    .notNull()
    .references(() => season.id),
  church: text('church'),
  source: text('source').notNull().default('imported'),
  createdBy: uuid('created_by').references(() => person.id),
  createdAt: instant('created_at').notNull().defaultNow(),
});

/**
 * A person's request to export or erase their data (docs/slices/P2-02.md, decision 8): open until its person
 * withdraws it or staff mark it done; the moment of its closing is the database's.
 */
export const dataRequest = pgTable('data_request', {
  id: uuid('id').primaryKey().defaultRandom(),
  personId: uuid('person_id')
    .notNull()
    .references(() => person.id),
  kind: text('kind').notNull(),
  /** What is wrong, in the person's own words: of an open correction alone (0106_correction.sql). */
  words: text('words'),
  state: text('state').notNull().default('open'),
  createdAt: instant('created_at').notNull().defaultNow(),
  closedAt: instant('closed_at'),
  closedBy: uuid('closed_by').references(() => person.id),
});

/**
 * The periods of the retention job, a setting per rule (docs/slices/P4-02.md, choice 7), changed only through
 * `retention_period_set`.
 */
export const retentionPeriod = pgTable('retention_period', {
  rule: text('rule').primaryKey(),
  days: integer('days').notNull(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

/**
 * What a run of the retention job removed, by rule (docs/slices/P4-02.md): counts, no person. One row a rule
 * and an instant (the index `retention_run_once`).
 */
export const retentionRun = pgTable('retention_run', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  rule: text('rule').notNull(),
  removed: integer('removed').notNull(),
  ranAt: instant('ran_at').notNull().defaultNow(),
});

/** The export of one person's data as a ZIP, kept for the days of `export_file` (docs/slices/P4-02.md). */
export const dataExport = pgTable('data_export', {
  id: uuid('id').primaryKey().defaultRandom(),
  personId: uuid('person_id')
    .notNull()
    .references(() => person.id),
  requestId: uuid('request_id').references(() => dataRequest.id),
  madeBy: uuid('made_by')
    .notNull()
    .references(() => person.id),
  createdAt: instant('created_at').notNull().defaultNow(),
  expiresAt: instant('expires_at').notNull(),
  file: bytes('file').notNull(),
  entries: integer('entries').notNull(),
});

/** The erasure of one person's personal data: decided by staff, carried out by `retention` (P4-02). */
export const erasure = pgTable('erasure', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** One erasure a person (the index `erasure_one`). */
  personId: uuid('person_id')
    .notNull()
    .references(() => person.id),
  requestId: uuid('request_id').references(() => dataRequest.id),
  decidedBy: uuid('decided_by')
    .notNull()
    .references(() => person.id),
  decidedAt: instant('decided_at').notNull().defaultNow(),
  state: text('state').notNull().default('scheduled'),
  doneAt: instant('done_at'),
  removed: jsonb('removed').$type<Record<string, number>>().notNull().default({}),
});

/**
 * The export of one season's personal data as a ZIP, made before its deletion and kept for the days of
 * `export_file` (docs/slices/P4-06.md).
 */
export const seasonExport = pgTable('season_export', {
  id: uuid('id').primaryKey().defaultRandom(),
  seasonId: uuid('season_id')
    .notNull()
    .references(() => season.id),
  madeBy: uuid('made_by')
    .notNull()
    .references(() => person.id),
  createdAt: instant('created_at').notNull().defaultNow(),
  expiresAt: instant('expires_at').notNull(),
  file: bytes('file').notNull(),
  entries: integer('entries').notNull(),
});

/**
 * What happened to a delegation, for the emails to its delegate and its delegator (docs/slices/P4-07.md,
 * choice 7): made, waiting for a second factor, or ended; when the job handled it.
 */
export const delegationNotice = pgTable('delegation_notice', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** The delegation, a row of `role_assignment`; no foreign key (0058_more_gaps.sql). */
  assignmentId: uuid('assignment_id').notNull(),
  happened: text('happened').notNull(),
  createdAt: instant('created_at').notNull().defaultNow(),
  sentAt: instant('sent_at'),
});

/**
 * A staff assignment or a delegation that became active, for the mail `role.activated` to the person who
 * granted it (docs/slices/P4-08.md, choice 1); when the job handled it.
 */
export const roleActivationNotice = pgTable('role_activation_notice', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** The assignment, a row of `role_assignment`; no foreign key (0059_owed_notices.sql). One notice each. */
  assignmentId: uuid('assignment_id').notNull().unique(),
  createdAt: instant('created_at').notNull().defaultNow(),
  sentAt: instant('sent_at'),
});

/** The deletion of one season's personal data: decided by staff, carried out by `retention` (P4-06). */
export const seasonErasure = pgTable('season_erasure', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** One deletion a season. */
  seasonId: uuid('season_id')
    .notNull()
    .unique()
    .references(() => season.id),
  decidedBy: uuid('decided_by')
    .notNull()
    .references(() => person.id),
  decidedAt: instant('decided_at').notNull().defaultNow(),
  exportedAt: instant('exported_at').notNull().defaultNow(),
  state: text('state').notNull().default('scheduled'),
  doneAt: instant('done_at'),
  removed: jsonb('removed').$type<Record<string, number>>().notNull().default({}),
});

/**
 * An event of the calendar (docs/slices/P2-07.md): its kind, its audience (`visibility`) with the season,
 * region, team or role that audience names, its words per language, and its instants in its zone.
 */
export const event = pgTable('event', {
  id: uuid('id').primaryKey().defaultRandom(),
  seasonId: uuid('season_id').references(() => season.id),
  kind: text('kind').notNull(),
  visibility: text('visibility').notNull(),
  regionId: uuid('region_id').references(() => region.id),
  teamId: uuid('team_id'),
  role: text('role').references(() => role.key),
  title: jsonb('title').$type<Record<string, string>>().notNull(),
  description: jsonb('description').$type<Record<string, string>>(),
  place: text('place'),
  startsAt: instant('starts_at').notNull(),
  endsAt: instant('ends_at').notNull(),
  allDay: boolean('all_day').notNull().default(false),
  timeZone: text('time_zone').notNull(),
  cancelled: boolean('cancelled').notNull().default(false),
  version: integer('version').notNull().default(1),
  createdBy: uuid('created_by').references(() => person.id),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
  /** The start its reminder was written for (docs/slices/P4-07.md, choice 2). */
  remindedFor: instant('reminded_for'),
  /** The version its people were last told of (docs/slices/P1-24.md, section 6). */
  toldVersion: integer('told_version'),
  /** The teams of an event for several; one for a single team has it in `teamId` (0101_day_programme.sql). */
  teams: uuid('teams').array().notNull().default([]),
  /** The programme row this one stands in the place of, for its own team (0101_day_programme.sql). */
  replaces: uuid('replaces'),
});

/**
 * A person's calendar links, five live ones at most (docs/slices/P2-07.md, choice 7): the token's SHA-256 alone, the
 * kind of calendar it was made for and the day it was last read; revoked once.
 */
export const calendarFeedToken = pgTable('calendar_feed_token', {
  id: uuid('id').primaryKey().defaultRandom(),
  personId: uuid('person_id')
    .notNull()
    .references(() => person.id),
  tokenHash: bytes('token_hash').notNull(),
  createdAt: instant('created_at').notNull().defaultNow(),
  revokedAt: instant('revoked_at'),
  madeFor: text('made_for').notNull().default('other'),
  lastReadOn: date('last_read_on'),
});

/**
 * How a person accepted for a season travels (docs/slices/P2-04.md, APL-18); the season and the person are
 * written by the database from the application.
 */
export const travelDetails = pgTable('travel_details', {
  applicationId: uuid('application_id')
    .primaryKey()
    .references(() => application.id),
  seasonId: uuid('season_id')
    .notNull()
    .references(() => season.id),
  personId: uuid('person_id')
    .notNull()
    .references(() => person.id),
  arrivalOn: date('arrival_on').notNull(),
  arrivalTime: time('arrival_time'),
  arrivalPlace: text('arrival_place'),
  departureOn: date('departure_on').notNull(),
  departureTime: time('departure_time'),
  departurePlace: text('departure_place'),
  transport: text('transport').notNull(),
  meeting: text('meeting').notNull(),
  details: text('details'),
  special: text('special'),
  version: integer('version').notNull().default(1),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
  /**
   * Who fetches the person (docs/slices/P1-22.md, section 6, item 4): a person of the office or of a team, or a name
   * in words, never both. No service reads these columns: the functions of 0091_arrivals_figures.sql do.
   */
  fetcherId: uuid('fetcher_id').references(() => person.id, { onDelete: 'set null' }),
  fetcherName: text('fetcher_name'),
  fetchSetBy: uuid('fetch_set_by').references(() => person.id, { onDelete: 'set null' }),
  fetchSetAt: instant('fetch_set_at'),
  fetchVersion: integer('fetch_version').notNull().default(0),
});

/**
 * The state of an accepted person's contribution (docs/slices/P2-04.md, APL-19); without an amount the
 * season's cost for the region is expected. Who set it and when are written by the database, and so is the sum it
 * had when it was marked paid (0098_contribution_paid.sql), which a later price leaves as it was.
 */
export const contribution = pgTable('contribution', {
  applicationId: uuid('application_id')
    .primaryKey()
    .references(() => application.id),
  seasonId: uuid('season_id')
    .notNull()
    .references(() => season.id),
  state: text('state').notNull().default('pending'),
  amountMinor: bigint('amount_minor', { mode: 'number' }),
  currency: text('currency'),
  paidMinor: bigint('paid_minor', { mode: 'number' }),
  paidCurrency: text('paid_currency'),
  setBy: uuid('set_by')
    .notNull()
    .references(() => person.id),
  setAt: instant('set_at').notNull().defaultNow(),
  version: integer('version').notNull().default(1),
  createdAt: instant('created_at').notNull().defaultNow(),
});

/**
 * A reminder of what a person still has to do for a season (docs/slices/P1-22.md; 0086_reminder.sql): one a day at
 * most for the person, and one for the parent of a minor. Written by `reminder_take` and read by `reminder_last`.
 */
export const reminder = pgTable('reminder', {
  id: uuid('id').primaryKey().defaultRandom(),
  applicationId: uuid('application_id')
    .notNull()
    .references(() => application.id, { onDelete: 'cascade' }),
  seasonId: uuid('season_id')
    .notNull()
    .references(() => season.id),
  personId: uuid('person_id')
    .notNull()
    .references(() => person.id),
  /** `person` or `guardian`. */
  recipient: text('recipient').notNull(),
  /** What the email named: `contribution`, `travel`, `rules`, `guardian`. */
  things: text('things').array().notNull(),
  /** The day it was sent on, in the season's time zone. */
  day: date('day').notNull(),
  sentBy: uuid('sent_by').references(() => person.id),
  createdAt: instant('created_at').notNull().defaultNow(),
});

/**
 * An invitation to a season, sent out of All people (docs/slices/P1-23.md, section 7; 0102_everyone.sql): one a person
 * or a subscriber of the news and a season. It goes with the address it was written to. Written and read by the functions of
 * 0102 alone.
 */
export const seasonInvitation = pgTable('season_invitation', {
  id: uuid('id').primaryKey().defaultRandom(),
  seasonId: uuid('season_id')
    .notNull()
    .references(() => season.id),
  personId: uuid('person_id').references(() => personContact.personId, { onDelete: 'cascade' }),
  subscriptionId: uuid('subscription_id').references(() => newsletterSubscription.id, {
    onDelete: 'cascade',
  }),
  /** Who read it: `person`, or `guardian` for the parent of somebody under 18. */
  recipient: text('recipient').$type<'person' | 'guardian'>().notNull(),
  sentBy: uuid('sent_by').references(() => person.id),
  createdAt: instant('created_at').notNull().defaultNow(),
});

/**
 * An item of a checklist a person ticked in a season (docs/slices/P2-06.md): the key of an item of a `note`
 * or `bring` card of the Rules page. A row is a tick; clearing it removes the row.
 */
export const checklistState = pgTable(
  'checklist_state',
  {
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id),
    seasonId: uuid('season_id')
      .notNull()
      .references(() => season.id),
    itemKey: text('item_key').notNull(),
    checkedAt: instant('checked_at').notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.personId, table.seasonId, table.itemKey] })],
);

/**
 * That a person read a revision of the rules (docs/slices/P2-06.md): once a revision; `text_ref` names it as
 * a consent names a page, and is written by the database.
 */
export const rulesAck = pgTable('rules_ack', {
  id: uuid('id').primaryKey().defaultRandom(),
  personId: uuid('person_id')
    .notNull()
    .references(() => person.id),
  revisionId: uuid('revision_id')
    .notNull()
    .references(() => pageRevision.id),
  textRef: text('text_ref')
    .notNull()
    .generatedAlwaysAs(sql`'page:rules@' || revision_id::text`),
  acknowledgedAt: instant('acknowledged_at').notNull().defaultNow(),
});

/**
 * A testimonial (docs/slices/P2-09.md): a participant's or one staff added, its words per language, the
 * consent it is published under and its state. Who recorded the consent and who published it are written
 * by the database from the context.
 */
export const testimonial = pgTable('testimonial', {
  id: uuid('id').primaryKey().defaultRandom(),
  authorId: uuid('author_id').references(() => person.id),
  seasonId: uuid('season_id').references(() => season.id),
  name: text('name').notNull(),
  quote: jsonb('quote').$type<Record<string, string>>().notNull(),
  originalLocale: text('original_locale').notNull(),
  place: jsonb('place').$type<Record<string, string>>(),
  photoAssetId: uuid('photo_asset_id')
    .unique()
    .references(() => mediaAsset.id),
  status: text('status').notNull().default('pending'),
  consentGivenBy: text('consent_given_by'),
  consentMeans: text('consent_means'),
  consentRecordedBy: uuid('consent_recorded_by').references(() => person.id),
  consentRecordedAt: instant('consent_recorded_at'),
  publishedAt: instant('published_at'),
  publishedBy: uuid('published_by').references(() => person.id),
  version: integer('version').notNull().default(1),
  createdBy: uuid('created_by').references(() => person.id),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

/** A post of the organisation's own social accounts, as the job `social-sync` keeps it (P2-09). */
export const socialPost = pgTable('social_post', {
  id: uuid('id').primaryKey().defaultRandom(),
  // Unique with `external_id` (`social_post_external`).
  provider: text('provider').notNull(),
  externalId: text('external_id').notNull(),
  permalink: text('permalink'),
  caption: text('caption'),
  likeCount: integer('like_count'),
  commentCount: integer('comment_count'),
  postedAt: instant('posted_at').notNull(),
  imageAssetId: uuid('image_asset_id')
    .unique()
    .references(() => mediaAsset.id),
  fetchedAt: instant('fetched_at').notNull().defaultNow(),
});

/** A picture of the gallery (P2-09): an upload, or the copy of a synced post's picture. */
export const galleryItem = pgTable('gallery_item', {
  id: uuid('id').primaryKey().defaultRandom(),
  source: text('source').notNull().default('upload'),
  socialPostId: uuid('social_post_id')
    .unique()
    .references(() => socialPost.id),
  assetId: uuid('asset_id')
    .notNull()
    .unique()
    .references(() => mediaAsset.id),
  alt: jsonb('alt').$type<Record<string, string>>(),
  caption: jsonb('caption').$type<Record<string, string>>(),
  seasonId: uuid('season_id').references(() => season.id),
  // 0108: that whoever can be recognised agreed to it. Who recorded it is written by the database.
  consentRecordedAt: instant('consent_recorded_at'),
  consentRecordedBy: uuid('consent_recorded_by').references(() => person.id),
  publishedAt: instant('published_at'),
  publishedBy: uuid('published_by').references(() => person.id),
  version: integer('version').notNull().default(1),
  createdBy: uuid('created_by').references(() => person.id),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

/** A photograph chosen for the pictures of a season (docs/slices/P1-21.md): three at most, by position. */
export const seasonPhoto = pgTable(
  'season_photo',
  {
    seasonId: uuid('season_id')
      .notNull()
      .references(() => season.id),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => mediaAsset.id, { onDelete: 'cascade' }),
    position: smallint('position').notNull(),
  },
  (table) => [primaryKey({ columns: [table.seasonId, table.assetId] })],
);

/** A picture the worker drew into the public store (docs/slices/P1-21.md); retired, its file is to be deleted. */
export const seasonPicture = pgTable('season_picture', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** None: the organisation's card. */
  seasonId: uuid('season_id').references(() => season.id),
  style: text('style').notNull(),
  photoAssetId: uuid('photo_asset_id'),
  language: text('language').notNull(),
  format: text('format').notNull(),
  name: text('name').notNull(),
  width: integer('width').notNull(),
  height: integer('height').notNull(),
  bytes: integer('bytes').notNull(),
  recipe: text('recipe').notNull(),
  drawnAt: instant('drawn_at').notNull().defaultNow(),
  retiredAt: instant('retired_at'),
});

/**
 * A copy in the public store of a file an erasure deleted (0109_erased_public_files.sql), until the worker has deleted
 * it too. Written by `lifecycle_free_assets` and reached through two functions alone.
 */
export const erasedPublicFile = pgTable('erased_public_file', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  erasedAt: instant('erased_at').notNull().defaultNow(),
});

/** A survey of a season (docs/slices/P3-07.md, SUR-01, SUR-02): its words, audience and the version it asks. */
export const survey = pgTable('survey', {
  id: uuid('id').primaryKey().defaultRandom(),
  seasonId: uuid('season_id')
    .notNull()
    .references(() => season.id),
  title: jsonb('title').$type<Record<string, string>>().notNull(),
  intro: jsonb('intro').$type<Record<string, string>>().notNull().default({}),
  audience: jsonb('audience').$type<Record<string, string[]>>().notNull().default({}),
  dailyNotes: boolean('daily_notes').notNull().default(false),
  closesOn: date('closes_on'),
  state: text('state').notNull().default('draft'),
  formDefinitionId: uuid('form_definition_id').references(() => formDefinition.id),
  openedAt: instant('opened_at'),
  openedBy: uuid('opened_by').references(() => person.id),
  closedAt: instant('closed_at'),
  remindedAt: instant('reminded_at'),
  reminders: smallint('reminders').notNull().default(0),
  createdBy: uuid('created_by').references(() => person.id),
  version: integer('version').notNull().default(1),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

/**
 * Someone a survey was sent to when it opened, with their team then (docs/slices/P3-07.md); none while it was a secret,
 * and `waits` while the team the survey is for is not open to them (0090).
 */
export const surveyAssignment = pgTable('survey_assignment', {
  id: uuid('id').primaryKey().defaultRandom(),
  surveyId: uuid('survey_id').notNull(),
  seasonId: uuid('season_id').notNull(),
  personId: uuid('person_id')
    .notNull()
    .references(() => person.id),
  teamId: uuid('team_id').references(() => team.id, { onDelete: 'set null' }),
  invitedAt: instant('invited_at'),
  remindedAt: instant('reminded_at'),
  createdAt: instant('created_at').notNull().defaultNow(),
  waits: boolean('waits').notNull().default(false),
});

/** A person's named answers to a survey and their notes per mission day (docs/slices/P3-07.md, SUR-01). */
export const surveyResponse = pgTable('survey_response', {
  id: uuid('id').primaryKey().defaultRandom(),
  surveyId: uuid('survey_id').notNull(),
  seasonId: uuid('season_id').notNull(),
  assignmentId: uuid('assignment_id').notNull().unique(),
  personId: uuid('person_id')
    .notNull()
    .references(() => person.id),
  formDefinitionId: uuid('form_definition_id')
    .notNull()
    .references(() => formDefinition.id),
  answers: jsonb('answers').$type<Record<string, unknown>>().notNull().default({}),
  days: jsonb('days').$type<Record<string, string>>().notNull().default({}),
  state: text('state').notNull().default('draft'),
  sentAt: instant('sent_at'),
  version: integer('version').notNull().default(1),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

/**
 * The organisation's expense categories (docs/slices/P3-01.md, FIN-04): the ten built-in ones carry a key;
 * a name per language, English always.
 */
export const expenseCategory = pgTable('expense_category', {
  id: uuid('id').primaryKey().defaultRandom(),
  key: text('key').unique(),
  name: jsonb('name').$type<Record<string, string>>().notNull(),
  position: integer('position').notNull().default(100),
  archived: boolean('archived').notNull().default(false),
  version: integer('version').notNull().default(1),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

/** A category a season hides (docs/slices/P3-01.md, FIN-04). */
export const expenseCategoryHidden = pgTable(
  'expense_category_hidden',
  {
    seasonId: uuid('season_id')
      .notNull()
      .references(() => season.id),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => expenseCategory.id),
    createdAt: instant('created_at').notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.seasonId, table.categoryId] })],
);

/** A season's budget in its base currency (docs/slices/P3-01.md, FIN-01); who set it is the database's. */
export const budget = pgTable('budget', {
  seasonId: uuid('season_id')
    .primaryKey()
    .references(() => season.id),
  currency: text('currency').notNull().default('USD'),
  totalMinor: bigint('total_minor', { mode: 'number' }).notNull(),
  note: text('note'),
  reason: text('reason'),
  setBy: uuid('set_by')
    .notNull()
    .references(() => person.id),
  setAt: instant('set_at').notNull().defaultNow(),
  version: integer('version').notNull().default(1),
  createdAt: instant('created_at').notNull().defaultNow(),
});

/** A line of a budget for one category, in the budget's currency (docs/slices/P3-01.md, FIN-01). */
export const budgetLine = pgTable(
  'budget_line',
  {
    seasonId: uuid('season_id')
      .notNull()
      .references(() => budget.seasonId),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => expenseCategory.id),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    setBy: uuid('set_by')
      .notNull()
      .references(() => person.id),
    setAt: instant('set_at').notNull().defaultNow(),
    version: integer('version').notNull().default(1),
    createdAt: instant('created_at').notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.seasonId, table.categoryId] })],
);

/** A part of a budget for a team, or for the season's pot without one (docs/slices/P3-01.md, FIN-02). */
export const allocation = pgTable('allocation', {
  id: uuid('id').primaryKey().defaultRandom(),
  seasonId: uuid('season_id')
    .notNull()
    .references(() => budget.seasonId),
  teamId: uuid('team_id'),
  amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
  currency: text('currency').notNull(),
  note: text('note'),
  reason: text('reason'),
  setBy: uuid('set_by')
    .notNull()
    .references(() => person.id),
  setAt: instant('set_at').notNull().defaultNow(),
  version: integer('version').notNull().default(1),
  createdAt: instant('created_at').notNull().defaultNow(),
});

/** Cash handed to a team's leader (docs/slices/P3-01.md, FIN-03); the leader confirms it. */
export const cashAdvance = pgTable('cash_advance', {
  id: uuid('id').primaryKey().defaultRandom(),
  seasonId: uuid('season_id')
    .notNull()
    .references(() => season.id),
  teamId: uuid('team_id').notNull(),
  leaderId: uuid('leader_id')
    .notNull()
    .references(() => person.id),
  amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
  currency: text('currency').notNull(),
  handedOn: date('handed_on').notNull(),
  note: text('note'),
  handedBy: uuid('handed_by')
    .notNull()
    .references(() => person.id),
  recordedAt: instant('recorded_at').notNull().defaultNow(),
  confirmedAt: instant('confirmed_at'),
  voidedAt: instant('voided_at'),
  voidedBy: uuid('voided_by').references(() => person.id),
  version: integer('version').notNull().default(1),
});

/**
 * An expense of a team or of the season's pot (docs/slices/P3-01.md, FIN-05, FIN-09): its values are its
 * revisions, its state follows its events.
 */
export const expense = pgTable('expense', {
  id: uuid('id').primaryKey().defaultRandom(),
  seasonId: uuid('season_id')
    .notNull()
    .references(() => season.id),
  teamId: uuid('team_id'),
  authorId: uuid('author_id')
    .notNull()
    .references(() => person.id),
  state: text('state').notNull().default('draft'),
  corrects: uuid('corrects').references((): AnyPgColumn => expense.id),
  enteredByTreasurer: boolean('entered_by_treasurer').notNull().default(false),
  version: integer('version').notNull().default(1),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

/** One revision of an expense's values, kept as written (docs/slices/P3-01.md, FIN-10). */
export const expenseRevision = pgTable(
  'expense_revision',
  {
    expenseId: uuid('expense_id')
      .notNull()
      .references(() => expense.id),
    number: integer('number').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    currency: text('currency').notNull(),
    spentOn: date('spent_on').notNull(),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => expenseCategory.id),
    merchant: text('merchant'),
    document: text('document').notNull(),
    paidFrom: text('paid_from').notNull(),
    note: text('note'),
    writtenBy: uuid('written_by')
      .notNull()
      .references(() => person.id),
    writtenAt: instant('written_at').notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.expenseId, table.number] })],
);

/** A move of an expense's state, kept as written (docs/slices/P3-01.md, FIN-09). */
export const expenseEvent = pgTable('expense_event', {
  id: uuid('id').primaryKey().defaultRandom(),
  expenseId: uuid('expense_id')
    .notNull()
    .references(() => expense.id),
  kind: text('kind').notNull(),
  note: text('note'),
  personId: uuid('person_id')
    .notNull()
    .references(() => person.id),
  at: instant('at').notNull().defaultNow(),
});

/**
 * A photograph of a receipt (docs/slices/P3-02.md, FIN-07): a private file of a season or a team, joined to
 * its expense once one is entered from it or it is added to one.
 */
export const receiptFile = pgTable('receipt_file', {
  id: uuid('id').primaryKey().defaultRandom(),
  seasonId: uuid('season_id')
    .notNull()
    .references(() => season.id),
  teamId: uuid('team_id'),
  expenseId: uuid('expense_id').references(() => expense.id),
  assetId: uuid('asset_id')
    .notNull()
    .unique()
    .references(() => mediaAsset.id),
  addedBy: uuid('added_by')
    .notNull()
    .references(() => person.id),
  createdAt: instant('created_at').notNull().defaultNow(),
  joinedAt: instant('joined_at'),
});

/**
 * What was read of a receipt (docs/slices/P3-02.md, FIN-07): the code's raw text and what it filled, the
 * reading service's raw answer and proposal, kept beside the expense entered from it.
 */
export const receiptExtraction = pgTable('receipt_extraction', {
  id: uuid('id').primaryKey().defaultRandom(),
  seasonId: uuid('season_id')
    .notNull()
    .references(() => season.id),
  teamId: uuid('team_id'),
  fileId: uuid('file_id')
    .unique()
    .references(() => receiptFile.id),
  capturedBy: uuid('captured_by')
    .notNull()
    .references(() => person.id),
  codeText: text('code_text'),
  codeFields: jsonb('code_fields').$type<Record<string, unknown>>(),
  reader: text('reader').notNull().default('none'),
  readerAnswer: jsonb('reader_answer').$type<unknown>(),
  proposed: jsonb('proposed').$type<Record<string, unknown>>().notNull().default({}),
  expenseId: uuid('expense_id')
    .unique()
    .references(() => expense.id),
  createdAt: instant('created_at').notNull().defaultNow(),
  joinedAt: instant('joined_at'),
  /** How far the reading of its photograph is (0083_receipt_reading.sql). */
  reading: text('reading')
    .$type<'none' | 'asked' | 'reading' | 'read' | 'failed'>()
    .notNull()
    .default('none'),
  readingAt: instant('reading_at'),
});

/**
 * A key a device gave a write it sent (docs/slices/P3-06.md, OFF-03): the write's kind, its label, when it was
 * written and sent, and its outcome, so that a key that arrives again changes nothing.
 */
export const syncWrite = pgTable(
  'sync_write',
  {
    personId: uuid('person_id')
      .notNull()
      .references(() => person.id),
    key: uuid('key').notNull(),
    kind: text('kind').notNull(),
    label: text('label'),
    madeAt: instant('made_at').notNull(),
    sentAt: instant('sent_at').notNull().defaultNow(),
    queued: boolean('queued').notNull().default(false),
    outcome: text('outcome').notNull(),
    reason: text('reason'),
    link: text('link'),
  },
  (table) => [primaryKey({ columns: [table.personId, table.key] })],
);

/** The merchant a cash register was confirmed for (docs/slices/P3-02.md, 07 §2 rule 5). */
export const registerMerchant = pgTable('register_merchant', {
  register: text('register').primaryKey(),
  merchant: text('merchant').notNull(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
});

/**
 * An exact decimal of `precision` digits, `scale` after the point, read as its text (docs/slices/P3-03.md):
 * the type is written as PostgreSQL names it, `numeric(p,s)`.
 */
const decimal = (name: string, precision: number, scale: number) =>
  customType<{ data: string; driverData: string }>({
    dataType: () => `numeric(${String(precision)},${String(scale)})`,
  })(name);

/**
 * A daily rate, MDL per unit of EUR, USD or RON, kept as written (docs/slices/P3-03.md, FIN-08, 07 §4): the
 * bank's or one entered by a person; a correction is a new row naming the one it replaces.
 */
export const fxRate = pgTable('fx_rate', {
  id: uuid('id').primaryKey().defaultRandom(),
  rateOn: date('rate_on').notNull(),
  currency: text('currency').notNull(),
  mdlPerUnit: decimal('mdl_per_unit', 14, 6).notNull(),
  source: text('source').notNull().default('entered'),
  note: text('note'),
  replaces: uuid('replaces').references((): AnyPgColumn => fxRate.id),
  createdAt: instant('created_at').notNull().defaultNow(),
});

/**
 * The conversion of one revision of an expense into its season's base currency (docs/slices/P3-03.md,
 * FIN-08), written by the database alone.
 */
export const expenseRate = pgTable(
  'expense_rate',
  {
    expenseId: uuid('expense_id').notNull(),
    number: integer('number').notNull(),
    baseCurrency: text('base_currency').notNull(),
    baseMinor: bigint('base_minor', { mode: 'number' }),
    rate: decimal('rate', 24, 10),
    rateOn: date('rate_on'),
    source: text('source').notNull(),
    provisional: boolean('provisional').notNull(),
    ratedAt: instant('rated_at').notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.expenseId, table.number] })],
);

/**
 * The reconciliation of a team's cash at the season's end (docs/slices/P3-04.md, FIN-11): confirmed by a
 * leader with the figures the database counted, reviewed, sent back or closed.
 */
export const teamReconciliation = pgTable('team_reconciliation', {
  teamId: uuid('team_id').primaryKey(),
  seasonId: uuid('season_id')
    .notNull()
    .references(() => season.id),
  state: text('state').notNull().default('confirmed'),
  figures: jsonb('figures').$type<Record<string, unknown>[]>().notNull().default([]),
  confirmedBy: uuid('confirmed_by')
    .notNull()
    .references(() => person.id),
  confirmedAt: instant('confirmed_at').notNull().defaultNow(),
  reviewedBy: uuid('reviewed_by').references(() => person.id),
  reviewedAt: instant('reviewed_at'),
  returnedBy: uuid('returned_by').references(() => person.id),
  returnedAt: instant('returned_at'),
  closedBy: uuid('closed_by').references(() => person.id),
  closedAt: instant('closed_at'),
  /** Who received the cash the team gave back, and on which day (0097): written when it is closed. */
  cashReceivedBy: uuid('cash_received_by').references(() => person.id),
  cashReceivedOn: date('cash_received_on'),
  note: text('note'),
  version: integer('version').notNull().default(1),
  createdAt: instant('created_at').notNull().defaultNow(),
});

/** The close of a season's money (docs/slices/P3-04.md): nothing of it changes after. */
export const seasonMoneyClose = pgTable('season_money_close', {
  seasonId: uuid('season_id')
    .primaryKey()
    .references(() => season.id),
  note: text('note'),
  closedBy: uuid('closed_by')
    .notNull()
    .references(() => person.id),
  closedAt: instant('closed_at').notNull().defaultNow(),
});

/**
 * An invitation to a role by email (0061_role_invitation.sql): the hash of its link's token and the masked
 * address, never the token or the address themselves.
 */
export const roleInvitation = pgTable('role_invitation', {
  id: uuid('id').primaryKey().defaultRandom(),
  tokenHash: bytes('token_hash').notNull().unique(),
  addressHash: bytes('address_hash').notNull(),
  masked: text('masked').notNull(),
  role: text('role').notNull(),
  scopeType: text('scope_type').notNull(),
  seasonId: uuid('season_id'),
  regionId: uuid('region_id'),
  endsAt: timestamp('ends_at', { withTimezone: true }),
  reason: text('reason'),
  invitedBy: uuid('invited_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  acceptedAt: timestamp('accepted_at', { withTimezone: true }),
  acceptedBy: uuid('accepted_by'),
  /** The assignment it became, a row of `role_assignment`; no foreign key. */
  assignmentId: uuid('assignment_id'),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  revokedBy: uuid('revoked_by'),
  /** HMAC-SHA256 of the address under a key of `app`, for a resend (0074_invitation_resend.sql). */
  addressMark: bytes('address_mark'),
  /** The invitation a resend ended; no foreign key (0074_invitation_resend.sql). */
  resentFrom: uuid('resent_from'),
});

/**
 * A pack of a season's receipt photographs (docs/slices/P4-09.md): asked in a request, made by the worker as
 * the person who asked, kept for the days of the setting `export_file`.
 */
export const moneyExportPack = pgTable('money_export_pack', {
  id: uuid('id').primaryKey().defaultRandom(),
  seasonId: uuid('season_id')
    .notNull()
    .references(() => season.id),
  askedBy: uuid('asked_by')
    .notNull()
    .references(() => person.id),
  askedAt: instant('asked_at').notNull().defaultNow(),
  expiresAt: instant('expires_at').notNull(),
  state: text('state').notNull().default('asked'),
  filter: jsonb('filter').$type<Record<string, string>>().notNull().default({}),
  name: text('name').notNull(),
  manifest: jsonb('manifest').$type<Record<string, unknown>>().notNull(),
  photos: integer('photos').notNull(),
  startedAt: instant('started_at'),
  madeAt: instant('made_at'),
  file: text('file'),
  size: bigint('size', { mode: 'number' }),
  missing: integer('missing'),
});

/** Every table, by the name it has in the database. */
export const TABLES = {
  person,
  season,
  role_assignment: roleAssignment,
  role_invitation: roleInvitation,
  audit_event: auditEvent,
  data_access_event: dataAccessEvent,
  media_asset: mediaAsset,
  form_definition: formDefinition,
  role,
  role_scope: roleScope,
  permission,
  role_permission: rolePermission,
  job,
  job_schedule: jobSchedule,
  email_outbox: emailOutbox,
  email_suppression: emailSuppression,
  rate_counter: rateCounter,
  c3_key: c3Key,
  page,
  page_revision: pageRevision,
  page_revision_media: pageRevisionMedia,
  page_schedule: pageSchedule,
  email_template: emailTemplate,
  notification_pref: notificationPref,
  notification_season_pref: notificationSeasonPref,
  notification,
  push_subscription: pushSubscription,
  person_contact: personContact,
  notification_state: notificationState,
  region,
  country_region: countryRegion,
  season_transition: seasonTransition,
  season_cost: seasonCost,
  season_region_contact: seasonRegionContact,
  season_lowest_age: seasonLowestAge,
  season_state_text: seasonStateText,
  season_clone: seasonClone,
  season_thanks: seasonThanks,
  resource,
  resource_season: resourceSeason,
  resource_item: resourceItem,
  song,
  song_lyrics: songLyrics,
  season_setlist: seasonSetlist,
  contact_route: contactRoute,
  contact_message: contactMessage,
  location_proposal: locationProposal,
  contact_reply: contactReply,
  application,
  consent,
  application_event: applicationEvent,
  application_undo: applicationUndo,
  dependent,
  document,
  application_medical: applicationMedical,
  application_pastor: applicationPastor,
  application_guardian: applicationGuardian,
  application_sensitive_answer: applicationSensitiveAnswer,
  application_note: applicationNote,
  c3_access_reason: c3AccessReason,
  guardian_consent_request: guardianConsentRequest,
  applicant_code: applicantCode,
  applicant_pass: applicantPass,
  held_form: heldForm,
  app_session: appSession,
  signed_out_everywhere: signedOutEverywhere,
  redirect,
  content_load: contentLoad,
  stat_counter: statCounter,
  page_visit: pageVisit,
  digest_run: digestRun,
  report_pref: reportPref,
  visit_day: visitDay,
  system_probe: systemProbe,
  location,
  team,
  team_member: teamMember,
  team_act: teamAct,
  team_act_person: teamActPerson,
  team_day_note: teamDayNote,
  team_move: teamMove,
  team_opening: teamOpening,
  task,
  task_assignee: taskAssignee,
  task_check_item: taskCheckItem,
  newsletter_subscription: newsletterSubscription,
  newsletter_request: newsletterRequest,
  newsletter_submission_seen: newsletterSubmissionSeen,
  saved_view: savedView,
  campaign,
  campaign_recipient: campaignRecipient,
  announcement,
  mail_unsubscribe: mailUnsubscribe,
  chat_ticket: chatTicket,
  chat_roster_sync: chatRosterSync,
  chat_unread: chatUnread,
  chat_reset_request: chatResetRequest,
  data_request: dataRequest,
  // docs/slices/P4-02.md: the periods of retention, their runs, the exports and the erasures.
  retention_period: retentionPeriod,
  retention_run: retentionRun,
  data_export: dataExport,
  erasure,
  // docs/slices/P4-06.md: a season's export and the deletion of its personal data.
  season_export: seasonExport,
  season_erasure: seasonErasure,
  delegation_notice: delegationNotice,
  role_activation_notice: roleActivationNotice,
  event,
  calendar_feed_token: calendarFeedToken,
  church,
  church_alias: churchAlias,
  participation,
  checklist_state: checklistState,
  rules_ack: rulesAck,
  travel_details: travelDetails,
  contribution,
  reminder,
  season_invitation: seasonInvitation,
  // docs/slices/P3-01.md: categories, budgets, allocations, advances and expenses.
  expense_category: expenseCategory,
  expense_category_hidden: expenseCategoryHidden,
  budget,
  budget_line: budgetLine,
  allocation,
  cash_advance: cashAdvance,
  expense,
  expense_revision: expenseRevision,
  expense_event: expenseEvent,
  // docs/slices/P3-02.md: the photographs of receipts, what was read of them, the registers' merchants.
  receipt_file: receiptFile,
  receipt_extraction: receiptExtraction,
  register_merchant: registerMerchant,
  // docs/slices/P3-06.md: the keys of the writes devices sent.
  sync_write: syncWrite,
  // docs/slices/P3-03.md: the daily rates and the conversion of each revision of an expense.
  fx_rate: fxRate,
  expense_rate: expenseRate,
  // docs/slices/P3-04.md: the reconciliation of each team and the close of a season's money.
  team_reconciliation: teamReconciliation,
  season_money_close: seasonMoneyClose,
  // docs/slices/P4-09.md: the packs of a season's receipt photographs.
  money_export_pack: moneyExportPack,
  testimonial,
  survey,
  survey_assignment: surveyAssignment,
  survey_response: surveyResponse,
  social_post: socialPost,
  gallery_item: galleryItem,
  // docs/slices/P1-21.md: the photographs chosen for a season's pictures, and the pictures drawn.
  season_photo: seasonPhoto,
  season_picture: seasonPicture,
  erased_public_file: erasedPublicFile,
} as const;
