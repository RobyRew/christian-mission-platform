/**
 * The tables of the platform's database as Drizzle describes them, for queries
 * (docs/plan/02-architecture.md §2). The migrations create the tables; a test compares the two
 * (docs/slices/P0-02a.md).
 */
import {
  bigint,
  boolean,
  date,
  integer,
  jsonb,
  pgTable,
  text,
  time,
  timestamp,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

const instant = (name: string) => timestamp(name, { withTimezone: true });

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
  /** The identity provider's id of the person's account. */
  accountSub: text('account_sub').unique(),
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
});

/** A role a person holds, in a scope: the organisation, or a season. */
export const roleAssignment = pgTable('role_assignment', {
  id: uuid('id').primaryKey().defaultRandom(),
  personId: uuid('person_id')
    .notNull()
    .references(() => person.id),
  role: text('role').notNull(),
  scopeType: text('scope_type').notNull(),
  seasonId: uuid('season_id').references(() => season.id),
  startsAt: instant('starts_at').notNull().defaultNow(),
  endsAt: instant('ends_at'),
  grantedBy: uuid('granted_by').references(() => person.id),
  delegatedFrom: uuid('delegated_from').references((): AnyPgColumn => roleAssignment.id),
  reason: text('reason'),
  revokedAt: instant('revoked_at'),
  active: boolean('active').notNull().default(true),
  createdAt: instant('created_at').notNull().defaultNow(),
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

/** Every table, by the name it has in the database. */
export const TABLES = {
  person,
  season,
  role_assignment: roleAssignment,
  audit_event: auditEvent,
  data_access_event: dataAccessEvent,
} as const;
