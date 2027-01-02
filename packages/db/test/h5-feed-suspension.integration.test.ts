/**
 * The hardening review H5 (docs/hardening.md, "Hardening review H5"), findings P2-07.1, P2-07.2, P2-07.3 and
 * P4-07.1, each as a test of 0072_feed_suspension.sql: the calendar feed of a suspended person, the feed's
 * system context `calendar-feed`, the guard of feed tokens against the erasures, and the notices of 0058 to a
 * suspended person. The erasures run on a fill with a row in every table, written as the fill of
 * roles.integration.test.ts writes it; each erasure runs as `worker_rw` in the system context `retention`,
 * as the daily job runs it. Rows are written as the superuser; names and addresses are invented.
 */
import { createHash, randomBytes } from 'node:crypto';

import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { type FeedEvent, readFeed } from '../../season/src/events/feed.ts';
import { createPool, withClient } from '../src/client.ts';
import { type Context, withContext } from '../src/context.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 120_000;

/** The loader of the feed's route (apps/app/src/components/events/load.ts). */
type LoadFeed = (
  pool: pg.Pool,
  hash: Uint8Array,
) => Promise<{ locale: string; events: FeedEvent[] } | null>;

/**
 * The route's loader, imported when the test runs: by an address the compiler does not follow, because the
 * app's modules need the app's own ambient types (Astro's `Locals`, Vite's `import.meta.glob`), which this
 * package's program does not hold.
 */
async function routeLoader(): Promise<LoadFeed> {
  const address = new URL('../../../apps/app/src/components/events/load.ts', import.meta.url).href;
  const loaded = (await import(address)) as { loadFeed: LoadFeed };
  return loaded.loadFeed;
}

const FEED: Context = { system: 'calendar-feed' };
const RETENTION: Context = { system: 'retention' };
const REMINDERS: Context = { system: 'reminders' };

// A value the test relies on, or a failed test.
function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('A value the test relies on is missing.');
  return value;
}

interface Hand {
  person?: string;
  system?: string;
  purpose?: string;
  permissions?: string[];
  seasons?: string[];
}

/** Writes the context `hand` into the transaction open on `client`, as `withContext` writes one. */
async function writeContext(client: pg.Client, hand: Hand): Promise<void> {
  await client.query(
    `select set_config('platform.at', now()::text, true),
            set_config('platform.person', $1, true), set_config('platform.system', $2, true),
            set_config('platform.purpose', $3, true), set_config('platform.permissions', $4, true),
            set_config('platform.regions', '', true), set_config('platform.seasons', $5, true),
            set_config('platform.teams', '', true), set_config('platform.reason', '', true),
            set_config('platform.conditions', '', true)`,
    [
      hand.person ?? '',
      hand.system ?? '',
      hand.purpose ?? '',
      (hand.permissions ?? []).join(','),
      (hand.seasons ?? []).join(','),
    ],
  );
}

/** The refusal a promise ends in, as the driver gives it, or null when it went through. */
async function refusalOf(
  work: Promise<unknown>,
): Promise<{ code: string | undefined; constraint: string | undefined } | null> {
  try {
    await work;
    return null;
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return { code, constraint };
  }
}

/** Runs `work` as the superuser in one transaction that is rolled back. */
async function rolledBack<T>(url: string, work: (client: pg.Client) => Promise<T>): Promise<T> {
  return withClient(url, async (client) => {
    await client.query('begin');
    try {
      return await work(client);
    } finally {
      await client.query('rollback');
    }
  });
}

/** The tables with a foreign key to `target`, each with its columns that hold one. */
async function tablesNaming(
  client: pg.Client,
  target: 'person' | 'season',
): Promise<Map<string, string[]>> {
  const { rows } = await client.query<{ name: string; column: string }>(
    `select c.conrelid::regclass::text as name, a.attname as column
       from pg_constraint c
       join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
      where c.contype = 'f' and c.confrelid = $1::regclass
      order by 1, 2`,
    [`public.${target}`],
  );
  const tables = new Map<string, string[]>();
  for (const row of rows) tables.set(row.name, [...(tables.get(row.name) ?? []), row.column]);
  return tables;
}

/** Of the tables with a foreign key to `target`, those with no row that names `id`. */
async function tablesWithoutRow(
  url: string,
  target: 'person' | 'season',
  id: string,
): Promise<string[]> {
  return withClient(url, async (client) => {
    const missing: string[] = [];
    for (const [name, named] of await tablesNaming(client, target)) {
      // The row of the person or season itself names it too.
      const columns = name === target ? ['id', ...named] : named;
      const where = columns.map((column) => `${client.escapeIdentifier(column)} = $1`).join(' or ');
      const { rows } = await client.query<{ found: boolean }>(
        `select exists (select from ${name} where ${where}) as found`,
        [id],
      );
      if (!must(rows[0]).found) missing.push(name);
    }
    return missing;
  });
}

/** The tables a lister of the lifecycle (`lifecycle_rows`, `season_rows`) names, as its body names them. */
async function entitiesOf(url: string, lister: string): Promise<string[]> {
  return withClient(url, async (client) => {
    const { rows } = await client.query<{ entity: string }>(
      `select distinct m[1] as entity
         from regexp_matches(pg_get_functiondef($1::regprocedure), 'select ''([a-z0-9_]+)'',', 'g') as m
        order by 1`,
      [lister],
    );
    return rows.map((row) => row.entity);
  });
}

/** The tables of which `lister` gives rows for `id`, with how many. */
async function rowsListed(
  url: string,
  lister: string,
  id: string,
): Promise<Record<string, number>> {
  return withClient(url, async (client) => {
    const { rows } = await client.query<{ entity: string; rows: number }>(
      `select r.entity, count(*)::integer as rows from ${lister}($1) r group by r.entity order by 1`,
      [id],
    );
    return Object.fromEntries(rows.map((row) => [row.entity, row.rows]));
  });
}

// One row in each table, written as the superuser as the fill of roles.integration.test.ts writes it (copied
// from it, so that this file stands alone), with these changes: every column that names a person names the
// person (who wrote, queued, scheduled, decided or changed a row among them), the contact message is from the
// person's own verified address, the person ticked the task's item, the subscription names the person, the
// person has an unsubscribe link of their own, and the gallery's item and an email template name the season.
// Gives the person and the season.
async function fillEveryTable(url: string): Promise<{ person: string; season: string }> {
  return withClient(url, async (client) => {
    const person = await client.query<{ id: string }>(
      `INSERT INTO person (given_name, family_name, birth_date, country, city, source)
       VALUES ('Ada', 'Seed', '1990-01-01', 'PT', 'Braga', 'staff') RETURNING id`,
    );
    const personId = must(person.rows[0]).id;
    const season = await client.query<{ id: string }>(
      `INSERT INTO season (slug, name, time_zone, featured, registration_opens_on, registration_closes_on,
         training_day, starts_on, ends_on, evaluation_day, training_venue, training_address, training_hour)
       VALUES ('seed-season', '{"en":"Seed"}', 'Europe/Lisbon', false, '2027-01-01', '2027-02-01',
         '2027-03-01', '2027-07-01', '2027-07-15', '2027-09-01', 'Hall', 'Street 1', '10:00') RETURNING id`,
    );
    const seasonId = must(season.rows[0]).id;
    await client.query(
      `INSERT INTO role_assignment (person_id, role, scope_type, season_id, starts_at, granted_by)
       VALUES ($1, 'missionary', 'season', $2, now(), $1)`,
      [personId, seasonId],
    );
    await client.query(
      `INSERT INTO audit_event (actor_person, action, entity, entity_id, fields)
       VALUES ($1::uuid, 'create', 'person', $1::text, '{given_name}')`,
      [personId],
    );
    await client.query(
      `INSERT INTO data_access_event (actor_person, kind, subject, filter, row_count)
       VALUES ($1, 'read', 'person', '{}', 1)`,
      [personId],
    );
    await client.query(
      `INSERT INTO media_asset (kind, content_type, hash, byte_size, state, uploaded_by)
       VALUES ('pdf', 'application/pdf', repeat('a', 64), 1, 'ready', $1)`,
      [personId],
    );
    // A job is queued inside a context: the table's trigger refuses one outside, a superuser's included.
    await client.query('BEGIN');
    await client.query(
      `SELECT set_config('platform.at', now()::text, true), set_config('platform.system', 'digest', true)`,
    );
    await client.query(`INSERT INTO job (kind) VALUES ('digest')`);
    await client.query('COMMIT');
    await client.query(`INSERT INTO job_schedule (name, last_slot) VALUES ('digest', now())`);
    await client.query(
      `INSERT INTO email_outbox (id, priority, kind, recipient, locale, subject, body_text, body_html, queued_by_person)
       VALUES (gen_random_uuid(), 0, 'test', 'ana@example.org', 'en', 'A subject', 'A text', '<p>A text</p>', $1)`,
      [personId],
    );
    await client.query(
      `INSERT INTO email_suppression (address, reason, source) VALUES ('gone@example.org', 'hard_bounce', 'smtp')`,
    );
    await client.query(
      `INSERT INTO rate_counter (name, subject, window_start, hits)
       VALUES ('test.limit', decode(repeat('ab', 32), 'hex'), date_trunc('minute', now()), 1)`,
    );
    await client.query(
      `INSERT INTO c3_key (id, kind, master_key_id, wrapped)
       VALUES (gen_random_uuid(), 'medical', 'test-1', decode(repeat('cd', 60), 'hex'))`,
    );
    await client.query(
      `INSERT INTO form_definition (season_id, kind, version, schema, created_by)
       VALUES ($1, 'application', 1, '{"questions":[]}', $2)`,
      [seasonId, personId],
    );
    const page = await client.query<{ id: string }>(
      `INSERT INTO page (key) VALUES ('home') RETURNING id`,
    );
    const revision = await client.query<{ id: string }>(
      `INSERT INTO page_revision (page_id, number, blocks, created_by)
       VALUES ($1, 1, '[]', $2) RETURNING id`,
      [must(page.rows[0]).id, personId],
    );
    await client.query(
      `INSERT INTO page_revision_media (revision_id, asset_id)
       SELECT $1, id FROM media_asset LIMIT 1`,
      [must(revision.rows[0]).id],
    );
    // docs/slices/P2-10.md: the draft scheduled, and a draft season recorded as a clone of the season.
    await client.query(
      `INSERT INTO page_schedule (page_id, revision_id, version, publish_at, scheduled_by)
       VALUES ($1, $2, 1, '2030-01-01T08:00Z', $3)`,
      [must(page.rows[0]).id, must(revision.rows[0]).id, personId],
    );
    const cloned = await client.query<{ id: string }>(
      `INSERT INTO season (slug, name, time_zone) VALUES ('seed-season-clone', '{"en":"Seed clone"}',
         'Europe/Lisbon') RETURNING id`,
    );
    await client.query(
      `INSERT INTO season_clone (season_id, source_id, years, cloned_by) VALUES ($1, $2, 1, $3)`,
      [must(cloned.rows[0]).id, seasonId, personId],
    );
    // docs/slices/P1-14.md, part 1.
    await client.query(
      `INSERT INTO email_template (key, subject, heading, paragraphs, updated_by, season_id)
       VALUES ('application.accepted', '{"en":"A subject"}', '{"en":"A heading"}', '[{"en":"A text"}]', $1, $2)`,
      [personId, seasonId],
    );
    await client.query(
      `INSERT INTO notification_pref (person_id, kind, enabled) VALUES ($1, 'contact_alert', false)`,
      [personId],
    );
    await client.query(
      `INSERT INTO person_contact (person_id, email, verified_at) VALUES ($1, 'ana@example.org', now())`,
      [personId],
    );
    await client.query(
      `INSERT INTO notification_state (person_id, kind, sent_on_day) VALUES ($1, 'contact_alert', 1)`,
      [personId],
    );
    // docs/slices/P1-01.md, part 1.
    const region = await client.query<{ id: string }>(
      `INSERT INTO region (key, name) VALUES ('east', '{"en":"East"}') RETURNING id`,
    );
    const regionId = must(region.rows[0]).id;
    await client.query(`INSERT INTO country_region (country, region_id) VALUES ('RO', $1)`, [
      regionId,
    ]);
    await client.query(
      `INSERT INTO season_cost (season_id, region_id, amount_minor, currency) VALUES ($1, $2, 10000, 'EUR')`,
      [seasonId, regionId],
    );
    await client.query(
      `INSERT INTO season_region_contact (season_id, region_id, person_id) VALUES ($1, $2, $3)`,
      [seasonId, regionId, personId],
    );
    await client.query(
      `INSERT INTO season_state_text (season_id, state, headline) VALUES ($1, 'announced', '{"en":"Soon"}')`,
      [seasonId],
    );
    // A change of state, inside a context, writes the one row of the history.
    await client.query('BEGIN');
    await client.query(
      `SELECT set_config('platform.at', now()::text, true), set_config('platform.person', $1, true),
              set_config('platform.permissions', 'seasons.manage', true)`,
      [personId],
    );
    await client.query(
      `UPDATE season SET state = 'announced', registration_opens_on = '2027-01-01',
              starts_on = '2027-07-01', ends_on = '2027-07-10', version = version + 1 WHERE id = $1`,
      [seasonId],
    );
    await client.query('COMMIT');
    // docs/slices/P1-08.md, part 1.
    const resource = await client.query<{ id: string }>(
      `INSERT INTO resource (kind, title, position) VALUES ('lesson', '{"en":"A lesson"}', 1) RETURNING id`,
    );
    const resourceId = must(resource.rows[0]).id;
    await client.query(`INSERT INTO resource_season (resource_id, season_id) VALUES ($1, $2)`, [
      resourceId,
      seasonId,
    ]);
    await client.query(
      `INSERT INTO resource_item (resource_id, locale, url) VALUES ($1, 'en', 'https://example.org/lesson')`,
      [resourceId],
    );
    // docs/slices/P1-09.md, part 1: the migration writes the built-in routes; a proposal, which is a
    // message with its own row, and a reply to it.
    const message = await client.query<{ id: string }>(
      `INSERT INTO contact_message (submission_id, kind, route, addressed_role, locale, name, email, assignee)
       VALUES (gen_random_uuid(), 'location', 'location', 'coordinator', 'en', 'Ada Seed', 'ana@example.org', $1)
       RETURNING id`,
      [personId],
    );
    // A route of the contact form, last changed by the person.
    await client.query(
      `UPDATE contact_route SET updated_by = $1 WHERE ctid = (SELECT ctid FROM contact_route LIMIT 1)`,
      [personId],
    );
    const messageId = must(message.rows[0]).id;
    await client.query(
      `INSERT INTO location_proposal (message_id, country, place, site, aim, reason)
       VALUES ($1, 'PT', 'Braga', 'school', 'A week of camp days', 'The school asked for one')`,
      [messageId],
    );
    await client.query(
      `INSERT INTO contact_reply (message_id, author, body, outbox_id)
       VALUES ($1, $2, 'Thank you for writing.', gen_random_uuid())`,
      [messageId, personId],
    );
    // docs/slices/P1-12.md, part 1: an application with a row in each of its tables. The superuser
    // writes with no context, so the guard asks only what it asks of every writer.
    const form = await client.query<{ id: string }>(
      `INSERT INTO form_definition (season_id, kind, version, status, schema, created_by, published_at, published_by)
       VALUES ($1, 'application', 2, 'published', '{"questions":[]}', $2, now(), $2) RETURNING id`,
      [seasonId, personId],
    );
    const application = await client.query<{ id: string }>(
      `INSERT INTO application (season_id, person_id, form_definition_id) VALUES ($1, $2, $3) RETURNING id`,
      [seasonId, personId, must(form.rows[0]).id],
    );
    const applicationId = must(application.rows[0]).id;
    await client.query(
      `INSERT INTO consent (person_id, application_id, kind, text_ref, locale, given, given_by)
       VALUES ($1, $2, 'photo', 'text:consent.photo@0123456789abcdef', 'en', true, 'self')`,
      [personId, applicationId],
    );
    await client.query(
      `INSERT INTO application_event (application_id, kind, actor_person) VALUES ($1, 'created', $2)`,
      [applicationId, personId],
    );
    await client.query(
      `INSERT INTO dependent (application_id, position, name, age, tshirt_size) VALUES ($1, 0, 'Tudor', 6, '5-6')`,
      [applicationId],
    );
    const asset = await client.query<{ id: string }>(`SELECT id FROM media_asset LIMIT 1`);
    await client.query(
      `INSERT INTO document (application_id, question_key, asset_id, uploaded_by)
       VALUES ($1, 'qaaaaaaaaaa', $2, $3)`,
      [applicationId, must(asset.rows[0]).id, personId],
    );
    const sealed = `decode(repeat('ef', 40), 'hex')`;
    for (const [table, kind, columns, values] of [
      ['application_medical', 'medical', '', ''],
      ['application_pastor', 'pastor', '', ''],
      ['application_guardian', 'guardian', ', part', `, 'details'`],
      ['application_sensitive_answer', 'sensitive_answer', ', question_key', `, 'qaaaaaaaaaa'`],
      // The author of a note is the context's person; here there is none.
      ['application_note', 'note', ', author', `, '${personId}'`],
    ] as const) {
      // One key of a kind is current at a time; the medical one is written above.
      const current = await client.query<{ id: string }>(
        `SELECT id FROM c3_key WHERE kind = $1 AND retired_at IS NULL`,
        [kind],
      );
      const key =
        current.rows.length > 0
          ? current
          : await client.query<{ id: string }>(
              `INSERT INTO c3_key (id, kind, master_key_id, wrapped)
               VALUES (gen_random_uuid(), $1, 'test-1', decode(repeat('cd', 60), 'hex')) RETURNING id`,
              [kind],
            );
      await client.query(
        `INSERT INTO ${table} (id, application_id${columns}, key_id, sealed)
         VALUES (gen_random_uuid(), $1${values}, $2, ${sealed})`,
        [applicationId, must(key.rows[0]).id],
      );
    }
    await client.query(
      `INSERT INTO guardian_consent_request (application_id, token_hash, locale, created_by)
       VALUES ($1, decode(repeat('ab', 32), 'hex'), 'en', $2)`,
      [applicationId, personId],
    );
    // docs/slices/P0-02c.md, part 2: a session as the helper's store writes one.
    await client.query(
      `INSERT INTO app_session (id, data, created_at, expires_at, user_key)
       VALUES ('seed-session', 'sealed', 1, 2, 'seed-user')`,
    );
    // docs/slices/P1-15.md, part 1: an old address and a row of the content tool's ledger.
    await client.query(
      `INSERT INTO c3_access_reason (person_id, application_id, reason) VALUES ($1, $2, 'An invented reason')`,
      [personId, applicationId],
    );
    await client.query(`INSERT INTO redirect (source, target) VALUES ('/old', '/about')`);
    await client.query(
      `INSERT INTO content_load (item, entity, entity_id, digest)
       VALUES ('redirects:old', 'redirect', '/old', repeat('a', 64))`,
    );
    await client.query(
      `INSERT INTO stat_counter (day, kind, country, referrer) VALUES ('2026-12-01', 'donate', 'ZZ', '')`,
    );
    await client.query(`INSERT INTO page_visit (day, page) VALUES ('2026-12-01', 'home')`);
    await client.query(
      `INSERT INTO digest_run (slot, window_start, window_end)
       VALUES ('2026-12-01T06:00Z', '2026-11-30T06:00Z', '2026-12-01T06:00Z')`,
    );
    // docs/slices/P2-13.md: a person's choice of the health email, a day of visits and a probe.
    await client.query(
      `INSERT INTO report_pref (person_id, report, cadence) VALUES ($1, 'health', 'weekly')`,
      [personId],
    );
    await client.query(
      `INSERT INTO visit_day (day, country, visitors, views) VALUES ('2026-12-01', 'ZZ', 3, 9)`,
    );
    await client.query(
      `INSERT INTO system_probe (kind, target, ok, value) VALUES ('uptime', 'app.example.org', true, 42)`,
    );
    // docs/slices/P2-03.md: a location, a team of the season, the person placed in it once their application
    // is accepted, and the season's publication.
    const located = await client.query<{ id: string }>(
      `INSERT INTO location (name) VALUES ('Example Village') RETURNING id`,
    );
    const placed = await client.query<{ id: string }>(
      `INSERT INTO team (season_id, location_id, name) VALUES ($1, $2, 'Example Village') RETURNING id`,
      [seasonId, must(located.rows[0]).id],
    );
    await client.query(
      `UPDATE application SET status = 'submitted', submitted_at = now(),
              idempotency_key = gen_random_uuid(), version = version + 1
        WHERE id = $1`,
      [applicationId],
    );
    await client.query(
      `UPDATE application SET status = 'accepted', version = version + 1 WHERE id = $1`,
      [applicationId],
    );
    await client.query(
      // docs/slices/P3-01.md: the person leads the team, so that an advance can be handed to them below.
      `INSERT INTO team_member (team_id, season_id, person_id, function) VALUES ($1, $2, $3, 'leader')`,
      [must(placed.rows[0]).id, seasonId, personId],
    );
    // docs/slices/P1-24.md: who opened the team, who planned the opening, and a last move of the person's place.
    await client.query(
      `INSERT INTO team_opening (season_id, participants, set_by) VALUES ($1, 'placed', $2)`,
      [seasonId, personId],
    );
    await client.query(`UPDATE team SET opened_at = now(), opened_by = $2 WHERE id = $1`, [
      must(placed.rows[0]).id,
      personId,
    ]);
    await client.query(
      `INSERT INTO team_move (member_id, team_id, function, updated_at, moved_by)
       SELECT id, team_id, 'helper', updated_at, $2 FROM team_member WHERE person_id = $2 AND team_id = $1`,
      [must(placed.rows[0]).id, personId],
    );
    // The act by which somebody was placed, which is kept for as long as it can be taken back (0093_team_places.sql).
    await client.query(
      `WITH act AS (
         INSERT INTO team_act (season_id, team_id, acted_by) VALUES ($1, $2, $3) RETURNING id
       )
       INSERT INTO team_act_person (act_id, person_id, application_id, outcome)
       SELECT act.id, $3, $4, 'moved' FROM act`,
      [seasonId, must(placed.rows[0]).id, personId, applicationId],
    );
    // docs/slices/P1-22.md, 3.11: how a day went, in the words of the leader (0100_leader_day.sql).
    await client.query(
      `INSERT INTO team_day_note (team_id, season_id, day, mood, words, author_id, application_id)
       VALUES ($1, $2, '2027-08-02', 'good', 'Example words', $3, $4)`,
      [must(placed.rows[0]).id, seasonId, personId, applicationId],
    );
    // docs/slices/P3-05.md: a task of the team, given to the person placed in it, with one checklist item.
    const tasked = await client.query<{ id: string }>(
      `INSERT INTO task (team_id, season_id, title, created_by) VALUES ($1, $2, 'Example task', $3) RETURNING id`,
      [must(placed.rows[0]).id, seasonId, personId],
    );
    await client.query(
      `INSERT INTO task_assignee (task_id, team_id, person_id) VALUES ($1, $2, $3)`,
      [must(tasked.rows[0]).id, must(placed.rows[0]).id, personId],
    );
    await client.query(
      `INSERT INTO task_check_item (task_id, team_id, label, done, done_by, done_at)
       VALUES ($1, $2, 'Example item', true, $3, now())`,
      [must(tasked.rows[0]).id, must(placed.rows[0]).id, personId],
    );
    // docs/slices/P2-01.md: a known church, a spelling merged into it, and a season the person took part in.
    const church = await client.query<{ id: string }>(
      `INSERT INTO church (name) VALUES ('Example Church') RETURNING id`,
    );
    await client.query(`INSERT INTO church_alias (church_id, name) VALUES ($1, 'Example Chapel')`, [
      must(church.rows[0]).id,
    ]);
    await client.query(
      `INSERT INTO participation (person_id, season_id, church) VALUES ($1, $2, 'Example Church')`,
      [personId, seasonId],
    );
    // docs/slices/P2-02.md: a person's request for a copy of their data.
    await client.query(`INSERT INTO data_request (person_id, kind) VALUES ($1, 'export')`, [
      personId,
    ]);
    // docs/slices/P2-07.md: a public event of the season, and a person's feed link kept as its digest.
    await client.query(
      `INSERT INTO event (season_id, kind, visibility, title, starts_at, ends_at, time_zone, created_by)
       VALUES ($1, 'meeting', 'public', '{"en":"Example meeting"}', '2027-01-16T08:00Z', '2027-01-16T10:00Z',
               'Europe/Bucharest', $2)`,
      [seasonId, personId],
    );
    await client.query(`INSERT INTO calendar_feed_token (person_id, token_hash) VALUES ($1, $2)`, [
      personId,
      Buffer.alloc(32, 7),
    ]);
    // docs/slices/P2-08.md: a subscriber, a campaign with a recipient, the token of an unsubscribe link, and
    // an announcement of the season.
    const subscribed = await client.query<{ id: string }>(
      `INSERT INTO newsletter_subscription (email, source, person_id)
       VALUES ('friend.example@example.org', 'box', $1) RETURNING id`,
      [personId],
    );
    const campaigned = await client.query<{ id: string }>(
      `INSERT INTO campaign (name, season_id, created_by) VALUES ('Example campaign', $1, $2) RETURNING id`,
      [seasonId, personId],
    );
    await client.query(
      `INSERT INTO campaign_recipient (campaign_id, person_id, email, locale)
       VALUES ($1, $2, 'friend.example@example.org', 'en')`,
      [must(campaigned.rows[0]).id, personId],
    );
    await client.query(
      `INSERT INTO mail_unsubscribe (token_hash, subscription_id, campaign_id) VALUES ($1, $2, $3)`,
      [Buffer.alloc(32, 8), must(subscribed.rows[0]).id, must(campaigned.rows[0]).id],
    );
    // An unsubscribe link of the person's own, beside the subscription's.
    await client.query(
      `INSERT INTO mail_unsubscribe (token_hash, person_id, campaign_id) VALUES ($1, $2, $3)`,
      [Buffer.alloc(32, 10), personId, must(campaigned.rows[0]).id],
    );
    await client.query(
      `INSERT INTO announcement (season_id, title, body, author_id)
       VALUES ($1, '{"en":"Example news"}', '{"en":"Example text."}', $2)`,
      [seasonId, personId],
    );
    // docs/slices/P1-S3.md: a request of the newsletter box; docs/slices/P1-S4.md: a saved view of the table.
    await client.query(
      `INSERT INTO newsletter_request (id, submission_id, email, locale, consent_version)
       VALUES (gen_random_uuid(), gen_random_uuid(), 'box.example@example.org', 'en', '1')`,
    );
    await client.query(
      `INSERT INTO saved_view (owner_id, screen, query, name) VALUES ($1, 'applications', 'status=submitted', 'Example view')`,
      [personId],
    );
    // docs/slices/P4-01.md: the season's thank-you to its participants.
    await client.query(
      `INSERT INTO season_thanks (season_id, title, body)
       VALUES ($1, '{"en":"Example thanks"}', '{"en":"Example text."}')`,
      [seasonId],
    );
    // docs/slices/P2-12.md: a notification of the person and a device they receive push on.
    await client.query(
      `INSERT INTO notification (person_id, kind, season_id, detail) VALUES ($1, 'application_status', $2, 'accepted')`,
      [personId, seasonId],
    );
    await client.query(
      `INSERT INTO push_subscription (person_id, endpoint, p256dh, auth, locale)
       VALUES ($1, 'https://fcm.googleapis.com/fcm/send/example', $2, 'AAAAAAAAAAAAAAAAAAAAAA', 'en')`,
      [personId, `B${'A'.repeat(86)}`],
    );
    // docs/slices/P2-14.md: a ticket of the chat's hand-off, the season's roster as sent, an unread total and
    // a request to reset the person's chat access.
    await client.query(`INSERT INTO chat_ticket (person_id, digest) VALUES ($1, $2)`, [
      personId,
      Buffer.alloc(32, 9),
    ]);
    await client.query(`INSERT INTO chat_roster_sync (season_id, people) VALUES ($1, 3)`, [
      seasonId,
    ]);
    await client.query(`INSERT INTO chat_unread (person_id, unread) VALUES ($1, 2)`, [personId]);
    await client.query(`INSERT INTO chat_reset_request (person_id, requested_by) VALUES ($1, $1)`, [
      personId,
    ]);
    // docs/slices/P2-09.md: a testimonial of the season waiting for moderation, and a synced post whose
    // picture is an item of the gallery.
    await client.query(
      `INSERT INTO testimonial (author_id, season_id, name, quote, original_locale)
       VALUES ($1, $2, 'Ada', '{"en":"An invented testimonial."}', 'en')`,
      [personId, seasonId],
    );
    const pictured = await client.query<{ id: string }>(
      `INSERT INTO media_asset (kind, content_type, hash, byte_size, state, uploaded_by)
       VALUES ('image', 'image/png', repeat('b', 64), 1, 'pending', $1) RETURNING id`,
      [personId],
    );
    const posted = await client.query<{ id: string }>(
      `INSERT INTO social_post (provider, external_id, posted_at, image_asset_id)
       VALUES ('instagram', 'example-1', now(), $1) RETURNING id`,
      [must(pictured.rows[0]).id],
    );
    await client.query(
      `INSERT INTO gallery_item (source, social_post_id, asset_id, season_id, created_by)
       VALUES ('instagram', $1, $2, $3, $4)`,
      [must(posted.rows[0]).id, must(pictured.rows[0]).id, seasonId, personId],
    );
    // docs/slices/P3-07.md: an open survey asking a published version of the season's survey questions, the
    // person it was sent to and their sent answers.
    const asked = await client.query<{ id: string }>(
      `INSERT INTO form_definition (season_id, kind, version, status, schema, created_by, published_at, published_by)
       VALUES ($1, 'survey', 1, 'published', '{"questions":[]}', $2, now(), $2) RETURNING id`,
      [seasonId, personId],
    );
    const surveyed = await client.query<{ id: string }>(
      `INSERT INTO survey (season_id, title, state, form_definition_id, closes_on, opened_at, opened_by, created_by)
       VALUES ($1, '{"en":"Example survey"}', 'open', $2, '2027-08-20', now(), $3, $3) RETURNING id`,
      [seasonId, must(asked.rows[0]).id, personId],
    );
    const assigned = await client.query<{ id: string }>(
      `INSERT INTO survey_assignment (survey_id, season_id, person_id) VALUES ($1, $2, $3) RETURNING id`,
      [must(surveyed.rows[0]).id, seasonId, personId],
    );
    await client.query(
      `INSERT INTO survey_response (survey_id, season_id, assignment_id, person_id, form_definition_id, state,
                                    sent_at)
       VALUES ($1, $2, $3, $4, $5, 'sent', now())`,
      [
        must(surveyed.rows[0]).id,
        seasonId,
        must(assigned.rows[0]).id,
        personId,
        must(asked.rows[0]).id,
      ],
    );
    // docs/slices/P2-11.md: the digest of one season switched off.
    await client.query(
      `INSERT INTO notification_season_pref (person_id, season_id, enabled) VALUES ($1, $2, false)`,
      [personId, seasonId],
    );
    // docs/slices/P2-04.md: the accepted application's travel and its contribution.
    await client.query(
      `INSERT INTO travel_details (application_id, season_id, person_id, arrival_on, departure_on, transport,
                                   meeting)
       VALUES ($1, $2, $3, '2027-07-01', '2027-07-10', 'train', 'own_way')`,
      [applicationId, seasonId, personId],
    );
    await client.query(
      `INSERT INTO contribution (application_id, season_id, set_by) VALUES ($1, $2, $3)`,
      [applicationId, seasonId, personId],
    );
    // What the application was before its latest decision, for its Undo (0085_answer_undone.sql).
    await client.query(
      `INSERT INTO application_undo (application_id, decided_by, from_status, version, updated_at)
       VALUES ($1, $2, 'submitted', 1, now())`,
      [applicationId, personId],
    );
    // One reminder of what is still missing (0086_reminder.sql).
    await client.query(
      `INSERT INTO reminder (application_id, season_id, person_id, recipient, things, day, sent_by)
       VALUES ($1, $2, $3, 'person', array['contribution'], '2027-06-01', $3)`,
      [applicationId, seasonId, personId],
    );
    // One invitation to the season out of All people (0102_everyone.sql).
    await client.query(
      `INSERT INTO season_invitation (season_id, person_id, recipient, sent_by)
       VALUES ($1, $2, 'person', $2)`,
      [seasonId, personId],
    );
    // docs/slices/P3-01.md: a hidden category, the season's budget, a line and the team's allocation; cash a
    // second person handed to the leader; an expense of the team with its revision and its submission.
    const teamId = must(placed.rows[0]).id;
    const food = 'ca7e0000-0000-4000-8000-000000000001';
    await client.query(
      `INSERT INTO expense_category_hidden (season_id, category_id)
       VALUES ($1, 'ca7e0000-0000-4000-8000-000000000008')`,
      [seasonId],
    );
    await client.query(
      `INSERT INTO budget (season_id, total_minor, set_by) VALUES ($1, 100000, $2)`,
      [seasonId, personId],
    );
    await client.query(
      `INSERT INTO budget_line (season_id, category_id, amount_minor, set_by) VALUES ($1, $2, 50000, $3)`,
      [seasonId, food, personId],
    );
    await client.query(
      `INSERT INTO allocation (season_id, team_id, amount_minor, currency, set_by)
       VALUES ($1, $2, 60000, 'USD', $3)`,
      [seasonId, teamId, personId],
    );
    const hander = await client.query<{ id: string }>(
      `INSERT INTO person (given_name, family_name, source) VALUES ('Bea', 'Seed', 'staff') RETURNING id`,
    );
    await client.query(
      `INSERT INTO cash_advance (season_id, team_id, leader_id, amount_minor, currency, handed_on, handed_by)
       VALUES ($1, $2, $3, 5000, 'MDL', '2026-12-01', $4)`,
      [seasonId, teamId, personId, must(hander.rows[0]).id],
    );
    const spentRow = await client.query<{ id: string }>(
      `INSERT INTO expense (season_id, team_id, author_id) VALUES ($1, $2, $3) RETURNING id`,
      [seasonId, teamId, personId],
    );
    const expenseId = must(spentRow.rows[0]).id;
    await client.query(
      `INSERT INTO expense_revision (expense_id, number, amount_minor, currency, spent_on, category_id, document,
                                     paid_from, written_by)
       VALUES ($1, 1, 1500, 'MDL', '2026-12-01', $2, 'fiscal_receipt', 'advance', $3)`,
      [expenseId, food, personId],
    );
    await client.query(
      `INSERT INTO expense_event (expense_id, kind, person_id) VALUES ($1, 'submitted', $2)`,
      [expenseId, personId],
    );
    // docs/slices/P3-03.md: a rate of the day the expense was spent; the expense's revision is rated again
    // with it (expense_rate has its row from the revision).
    await client.query(
      `INSERT INTO fx_rate (rate_on, currency, mdl_per_unit, source) VALUES ('2026-12-01', 'USD', 17.05, 'bnm')`,
    );
    // docs/slices/P3-02.md: a photograph of the expense's receipt, what was read of it, and the merchant its
    // register was confirmed for.
    const photographed = await client.query<{ id: string }>(
      `INSERT INTO media_asset (kind, content_type, hash, byte_size, state, uploaded_by)
       VALUES ('image', 'image/jpeg', repeat('c', 64), 1, 'pending', $1) RETURNING id`,
      [personId],
    );
    const receipt = await client.query<{ id: string }>(
      `INSERT INTO receipt_file (season_id, team_id, expense_id, asset_id, added_by)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [seasonId, teamId, expenseId, must(photographed.rows[0]).id, personId],
    );
    await client.query(
      `INSERT INTO receipt_extraction (season_id, team_id, file_id, captured_by, code_text, expense_id)
       VALUES ($1, $2, $3, $4, 'EXAMPLE-CODE', $5)`,
      [seasonId, teamId, must(receipt.rows[0]).id, personId, expenseId],
    );
    await client.query(
      `INSERT INTO register_merchant (register, merchant) VALUES ('EXAMPLE1', 'Example Shop')`,
    );
    // docs/slices/P3-04.md: the team's reconciliation, confirmed by its leader, and the close of the season's
    // money, written last of the money: nothing of the season's money is written after it.
    await client.query(
      `INSERT INTO team_reconciliation (team_id, season_id, confirmed_by) VALUES ($1, $2, $3)`,
      [teamId, seasonId, personId],
    );
    await client.query(`INSERT INTO season_money_close (season_id, closed_by) VALUES ($1, $2)`, [
      seasonId,
      personId,
    ]);
    // docs/slices/P2-05.md: a song with a text, in the season's set list.
    const sung = await client.query<{ id: string }>(
      `INSERT INTO resource (kind, title, position) VALUES ('song', '{"en":"A song"}', 2) RETURNING id`,
    );
    const songId = must(sung.rows[0]).id;
    await client.query(`INSERT INTO song (resource_id) VALUES ($1)`, [songId]);
    await client.query(
      `INSERT INTO song_lyrics (resource_id, locale, lyrics) VALUES ($1, 'en', 'An invented line')`,
      [songId],
    );
    await client.query(
      `INSERT INTO season_setlist (season_id, resource_id, position) VALUES ($1, $2, 1)`,
      [seasonId, songId],
    );
    // docs/slices/P2-06.md: a tick of the person's checklist and a reading of the rules as a revision holds them.
    await client.query(
      `INSERT INTO checklist_state (person_id, season_id, item_key) VALUES ($1, $2, 'iaaaaaaaaaa')`,
      [personId, seasonId],
    );
    await client.query(
      `INSERT INTO rules_ack (person_id, revision_id)
       SELECT $1, id FROM page_revision ORDER BY id LIMIT 1`,
      [personId],
    );
    // docs/slices/P4-02.md: a count of a retention run, an export of the person's data a second person
    // made, and the erasure that person decided.
    await client.query(`INSERT INTO retention_run (rule, removed) VALUES ('unsent_draft', 0)`);
    await client.query(
      `INSERT INTO data_export (person_id, made_by, expires_at, file, entries)
       VALUES ($1, $2, now() + interval '7 days', $3, 1)`,
      [personId, must(hander.rows[0]).id, Buffer.alloc(22)],
    );
    await client.query(`INSERT INTO erasure (person_id, decided_by) VALUES ($1, $2)`, [
      personId,
      must(hander.rows[0]).id,
    ]);
    // docs/slices/P4-06.md: an export of the season's personal data, and the season's deletion after it.
    await client.query(
      `INSERT INTO season_export (season_id, made_by, expires_at, file, entries)
       VALUES ($1, $2, now() + interval '7 days', $3, 1)`,
      [seasonId, personId, Buffer.alloc(22)],
    );
    await client.query(`INSERT INTO season_erasure (season_id, decided_by) VALUES ($1, $2)`, [
      seasonId,
      personId,
    ]);
    // docs/slices/P4-07.md: what happened to an assignment, as the notice of a delegation holds it.
    await client.query(
      `INSERT INTO delegation_notice (assignment_id, happened)
       SELECT id, 'made' FROM role_assignment ORDER BY created_at, id LIMIT 1`,
    );
    // docs/slices/P4-08.md: an assignment that became active, as the notice to its granter holds it.
    await client.query(
      `INSERT INTO role_activation_notice (assignment_id)
       SELECT id FROM role_assignment ORDER BY created_at, id LIMIT 1`,
    );
    // docs/slices/P3-06.md: a key a device gave a write the person sent.
    await client.query(
      `INSERT INTO sync_write (person_id, key, kind, label, made_at, outcome, link)
       VALUES ($1, gen_random_uuid(), 'checklist', 'Checklist · An item', now(), 'done', '/checklists')`,
      [personId],
    );
    // docs/slices/P4-09.md: a pack of the season's receipt photographs, as its seed writes one.
    await client.query(
      `INSERT INTO money_export_pack (season_id, asked_by, expires_at, name, manifest, photos)
       VALUES ($1, $2, now() + interval '7 days', 'money-example.zip', '{}', 0)`,
      [seasonId, personId],
    );
    // An applicant's code and pass (0081_one_page_application.sql).
    await client.query(
      `INSERT INTO applicant_code (purpose, season_id, address_mark, limit_mark, browser_mark, code_hash)
       VALUES ('send', $1, decode(repeat('4a', 32), 'hex'), decode(repeat('4e', 32), 'hex'), decode(repeat('4b', 32), 'hex'),
         decode(repeat('4c', 32), 'hex'))`,
      [seasonId],
    );
    await client.query(
      `INSERT INTO applicant_pass (person_id, token_hash) VALUES ($1, decode(repeat('4d', 32), 'hex'))`,
      [personId],
    );
    // An invitation to a role by email, open (0061_role_invitation.sql).
    await client.query(
      `INSERT INTO role_invitation (token_hash, address_hash, masked, role, scope_type, season_id, invited_by, expires_at)
       VALUES (sha256('example'), sha256('address'), 's…@example.org', 'coordinator', 'season', $1, $2, now() + interval '7 days')`,
      [seasonId, personId],
    );
    // A photograph chosen for the season's pictures, and a picture drawn (0084_season_pictures.sql).
    await client.query(
      `INSERT INTO season_photo (season_id, asset_id, position)
       SELECT $1, id, 1 FROM media_asset ORDER BY created_at, id LIMIT 1`,
      [seasonId],
    );
    await client.query(
      `INSERT INTO season_picture (season_id, style, language, format, name, width, height, bytes, recipe)
       VALUES ($1, 'waves', 'en', 'link', repeat('5a', 16) || '.jpg', 1200, 630, 1000, repeat('5a', 32))`,
      [seasonId],
    );
    // The lowest age the season takes (0088_season_promises.sql), made up and refusing nobody: it says no age.
    await client.query(`INSERT INTO season_lowest_age (season_id, age) VALUES ($1, 40)`, [
      seasonId,
    ]);
    // A form held for the second step of its act (0087_held_form.sql).
    await client.query(
      `INSERT INTO held_form (mark, holder_mark, sealed)
       VALUES (decode(repeat('6a', 32), 'hex'), decode(repeat('6b', 32), 'hex'), decode(repeat('6c', 40), 'hex'))`,
    );
    // An account signed out on every device (0111_signed_out_everywhere.sql).
    await client.query(
      `INSERT INTO signed_out_everywhere (account) VALUES (decode(repeat('6d', 32), 'hex'))`,
    );
    // A public copy an erasure left to be deleted (0109_erased_public_files.sql).
    await client.query(
      `INSERT INTO erased_public_file (name) VALUES (repeat('6d', 16) || '.webp')`,
    );
    return { person: personId, season: seasonId };
  });
}

/**
 * Moves the season five years back and archives it, as h1-season-erasure.integration.test.ts does: past
 * `season_guard`, which moves a season one state at a time, in one transaction of the superuser in the
 * person's context for seasons, so that the history row and the archiving's own triggers run.
 */
async function archive(url: string, filled: { person: string; season: string }): Promise<void> {
  await withClient(url, (client) =>
    withContext(
      client,
      {
        actor: {
          person: filled.person,
          purpose: 'seasons.manage',
          permissions: ['seasons.manage'],
          regions: [],
          seasons: [],
          teams: [],
        },
      },
      async (inner) => {
        await inner.query('alter table season disable trigger season_guard');
        const archived = await inner.query(
          `update season
              set registration_opens_on = registration_opens_on - interval '5 years',
                  registration_closes_on = registration_closes_on - interval '5 years',
                  training_day = training_day - interval '5 years',
                  starts_on = starts_on - interval '5 years',
                  ends_on = ends_on - interval '5 years',
                  evaluation_day = evaluation_day - interval '5 years',
                  featured = false,
                  state = 'archived'
            where id = $1`,
          [filled.season],
        );
        if (archived.rowCount !== 1)
          throw new Error('The season the test relies on was not archived.');
        await inner.query('alter table season enable always trigger season_guard');
      },
    ),
  );
}

/** The two states an erasure meets a season in: still announced, and archived. */
const STATES = ['announced', 'archived'] as const;

describe('the feed and the notices of a suspended person', () => {
  let database: MigratedDatabase;
  let app: pg.Pool;
  let worker: pg.Pool;
  let actor: string;
  // Ana reads the feed season's portal through a live role, and holds a live feed link.
  let ana: string;
  let feedEvent: string;
  const token = Buffer.from(randomBytes(32));
  // Mara and Sorin read the reminders season's portal; Sorin is suspended before each question asks.
  let reminded: string;
  let mara: string;
  let sorin: string;
  let survey: string;

  async function adminValue<T>(text: string, values: unknown[] = []): Promise<T> {
    return withClient(database.urls.admin, async (client) => {
      const { rows } = await client.query<{ value: T }>(text, values);
      return must(rows[0]).value;
    });
  }

  async function addPerson(givenName: string): Promise<string> {
    return adminValue<string>(
      `insert into person (given_name, family_name, source, locale)
       values ($1, 'Example', 'staff', 'en') returning id::text as value`,
      [givenName],
    );
  }

  async function addSeason(slug: string): Promise<string> {
    return adminValue<string>(
      `insert into season (slug, name, kind, time_zone, state, registration_opens_on, registration_closes_on,
                           starts_on, ends_on)
       values ($1, jsonb_build_object('en', 'Example Season'), 'mission', 'Europe/Bucharest', 'preparation',
               current_date - 10, current_date + 10, current_date + 60, current_date + 70)
       returning id::text as value`,
      [slug],
    );
  }

  async function addMissionary(person: string, season: string): Promise<void> {
    await adminValue<string>(
      `insert into role_assignment (person_id, role, scope_type, season_id, starts_at, granted_by)
       values ($1, 'missionary', 'season', $2, now() - interval '1 day', $3) returning id::text as value`,
      [person, season, actor],
    );
  }

  /** An event of the season's audience, starting in three hours. */
  async function addEvent(season: string, title: string): Promise<string> {
    return adminValue<string>(
      `insert into event (season_id, kind, visibility, title, starts_at, ends_at, time_zone)
       values ($1, 'meeting', 'season', jsonb_build_object('en', $2::text), now() + interval '3 hours',
               now() + interval '4 hours', 'Europe/Bucharest')
       returning id::text as value`,
      [season, title],
    );
  }

  /** Suspends the person, or lifts their suspension, in the actor's context for system.manage. */
  async function setSuspended(person: string, suspended: boolean): Promise<void> {
    await withClient(database.urls.admin, async (client) => {
      await client.query('begin');
      await writeContext(client, {
        person: actor,
        purpose: 'system.manage',
        permissions: ['system.manage'],
      });
      await client.query(
        `update person set suspended_at = case when $2 then now() end,
                           suspended_by = case when $2 then $3::uuid end
          where id = $1`,
        [person, suspended, actor],
      );
      await client.query('commit');
    });
  }

  /** What the feed's two functions answer for a digest, as `app_rw`, in `context` or in none. */
  async function feedOf(
    hash: Buffer,
    context: Context | null,
  ): Promise<{ locale: string | null; events: string[] }> {
    const ask = async (client: pg.ClientBase) => {
      const { rows: owner } = await client.query<{ locale: string | null }>(
        'select calendar_feed_locale($1) as locale',
        [hash],
      );
      const { rows: events } = await client.query<{ id: string }>(
        'select id::text as id from calendar_feed_events($1)',
        [hash],
      );
      return { locale: must(owner[0]).locale, events: events.map((row) => row.id) };
    };
    return context === null ? withClient(database.urls.app, ask) : withContext(app, context, ask);
  }

  beforeAll(async () => {
    database = await migratedDatabase({ environment: 'ci' });
    app = createPool(database.urls.app, 2);
    worker = createPool(database.urls.worker, 2);
    actor = await addPerson('Ilie');

    const feedSeason = await addSeason('example-h5-feed');
    ana = await addPerson('Ana');
    await addMissionary(ana, feedSeason);
    feedEvent = await addEvent(feedSeason, 'Example meeting');
    await adminValue<string>(
      `insert into calendar_feed_token (person_id, token_hash) values ($1, sha256($2))
       returning id::text as value`,
      [ana, token],
    );

    reminded = await addSeason('example-h5-reminders');
    mara = await addPerson('Mara');
    sorin = await addPerson('Sorin');
    await addMissionary(mara, reminded);
    await addMissionary(sorin, reminded);
    const form = await adminValue<string>(
      `insert into form_definition (season_id, kind, version, status, schema, created_by, published_at,
                                    published_by)
       values ($1, 'survey', 1, 'published', '{"questions":[]}', $2, now(), $2) returning id::text as value`,
      [reminded, actor],
    );
    survey = await adminValue<string>(
      `insert into survey (season_id, title, state, form_definition_id, closes_on, opened_at)
       values ($1, '{"en":"Example survey"}', 'open', $2, current_date + 30, now())
       returning id::text as value`,
      [reminded, form],
    );
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await app.end();
    await worker.end();
    await database.drop();
  }, LONG_TIMEOUT);

  /** The SHA-256 of a token, as the database keeps it. */
  function digestOf(bytes: Buffer): Buffer {
    return createHash('sha256').update(bytes).digest();
  }

  test(
    'P2-07.1: a suspended person’s feed answers as an unknown link, and lifting the suspension brings it back',
    async () => {
      const hash = digestOf(token);
      const live = { locale: 'en', events: [feedEvent] };
      const none = { locale: null, events: [] };
      // The control: the live link answers, an unknown digest answers nothing.
      expect(await feedOf(hash, FEED)).toEqual(live);
      expect(await feedOf(digestOf(Buffer.from(randomBytes(32))), FEED)).toEqual(none);

      await setSuspended(ana, true);
      try {
        expect(await feedOf(hash, FEED)).toEqual(none);
        const day = { zone: 'Europe/Bucharest', now: new Date() };
        expect(await withContext(app, FEED, (client) => readFeed(client, hash, day))).toBeNull();
        expect(await (await routeLoader())(app, hash)).toBeNull();
      } finally {
        await setSuspended(ana, false);
      }
      expect(await feedOf(hash, FEED)).toEqual(live);
    },
    LONG_TIMEOUT,
  );

  test(
    'P2-07.3: the feed’s functions answer nothing outside the context calendar-feed, and its loader sets it',
    async () => {
      const hash = digestOf(token);
      const none = { locale: null, events: [] };
      expect(await feedOf(hash, null)).toEqual(none);
      expect(await feedOf(hash, { system: 'mail-unsubscribe' })).toEqual(none);
      expect(
        await feedOf(hash, {
          actor: { person: ana, permissions: [], regions: [], seasons: [], teams: [] },
        }),
      ).toEqual(none);
      // The control: under the feed's context the same digest answers.
      expect(await feedOf(hash, FEED)).toEqual({ locale: 'en', events: [feedEvent] });

      // The route's loader reads under the feed's context.
      const feed = await (await routeLoader())(app, hash);
      expect(feed?.locale).toBe('en');
      expect(feed?.events.map((event) => event.id)).toEqual([feedEvent]);
    },
    LONG_TIMEOUT,
  );

  test(
    'P2-07.2: the guard of feed tokens lets a delete through under retention_runs(), and nothing else',
    async () => {
      const remove = 'delete from calendar_feed_token where person_id = $1';
      // The superuser reads past every policy, so the guard alone answers. Outside every context, and
      // under another system context, the delete is refused.
      const outside = await rolledBack(database.urls.admin, (client) =>
        refusalOf(client.query(remove, [ana])),
      );
      expect(outside).toEqual({ code: '23514', constraint: 'calendar_feed_token_guard' });
      const digest = await rolledBack(database.urls.admin, async (client) => {
        await writeContext(client, { system: 'digest' });
        return refusalOf(client.query(remove, [ana]));
      });
      expect(digest).toEqual({ code: '23514', constraint: 'calendar_feed_token_guard' });
      // An `app_rw` session that sets `retention` is not one `retention_runs()` admits: the owner's
      // removal policy then gives it no row, and the guard would refuse it.
      const asApp = await rolledBack(database.urls.admin, async (client) => {
        await client.query('set local role app_rw');
        await writeContext(client, { system: 'retention' });
        return client.query<{ runs: boolean }>('select retention_runs() as runs');
      });
      expect(must(asApp.rows[0]).runs).toBe(false);
      // Under `retention`, in a session `retention_runs()` admits, the token is removed.
      const removed = await rolledBack(database.urls.admin, async (client) => {
        await writeContext(client, { system: 'retention' });
        return (await client.query(remove, [ana])).rowCount;
      });
      expect(removed).toBe(1);
      // A truncate is refused under `retention` too.
      const truncated = await rolledBack(database.urls.admin, async (client) => {
        await writeContext(client, { system: 'retention' });
        return refusalOf(client.query('truncate calendar_feed_token'));
      });
      expect(truncated).toEqual({ code: '23514', constraint: 'calendar_feed_token_guard' });
    },
    LONG_TIMEOUT,
  );

  test(
    'P4-07.1: the reminder of an event tells the readers of its portal and no suspended person',
    async () => {
      const event = await addEvent(reminded, 'Example reminder meeting');
      await setSuspended(sorin, true);
      try {
        const told = await withContext(worker, REMINDERS, async (client) => {
          const { rows } = await client.query<{ told: number }>(
            'select event_reminder_notices() as told',
          );
          return must(rows[0]).told;
        });
        expect(told).toBeGreaterThanOrEqual(1);
        const people = await withClient(database.urls.admin, async (client) => {
          const { rows } = await client.query<{ person: string }>(
            `select person_id::text as person from notification
              where kind = 'event_reminder' and subject_id = $1 order by 1`,
            [event],
          );
          return rows.map((row) => row.person);
        });
        expect(people).toEqual([mara]);
      } finally {
        await setSuspended(sorin, false);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'P4-07.1: a survey’s opening and its reminder tell no suspended person',
    async () => {
      await setSuspended(sorin, true);
      try {
        const told = await rolledBack(database.urls.admin, async (client) => {
          const toldOf = async (kind: string) => {
            const { rows } = await client.query<{ person: string }>(
              `select person_id::text as person from notification
                where kind = $1 and subject_id = $2 order by 1`,
              [kind, survey],
            );
            return rows.map((row) => row.person);
          };
          // The opening: the assignments are written in a staff member's context, so that the trigger
          // tells; the audience's guard is left out of this transaction, which is rolled back.
          await client.query(
            'alter table survey_assignment disable trigger survey_assignment_guard',
          );
          await writeContext(client, {
            person: actor,
            purpose: 'surveys.manage',
            permissions: ['surveys.manage'],
            seasons: [reminded],
          });
          await client.query(
            `insert into survey_assignment (survey_id, season_id, person_id)
             values ($1, $2, $3), ($1, $2, $4)`,
            [survey, reminded, mara, sorin],
          );
          const opened = await toldOf('survey_open');
          // The reminder, sent by the same staff member.
          await client.query('update survey set reminders = reminders + 1 where id = $1', [survey]);
          return { opened, reminded: await toldOf('survey_reminder') };
        });
        expect(told).toEqual({ opened: [mara], reminded: [mara] });
      } finally {
        await setSuspended(sorin, false);
      }
    },
    LONG_TIMEOUT,
  );
});

describe.each(STATES)(
  'P2-07.2: the erasure of a person with a row in every table that names a person, the season %s',
  (state) => {
    let database: MigratedDatabase;
    let worker: pg.Pool;
    let filled: { person: string; season: string };

    beforeAll(async () => {
      database = await migratedDatabase({ environment: 'ci' });
      worker = createPool(database.urls.worker, 2);
      filled = await fillEveryTable(database.urls.admin);
      if (state === 'archived') await archive(database.urls.admin, filled);
    }, LONG_TIMEOUT);

    afterAll(async () => {
      await worker.end();
      await database.drop();
    }, LONG_TIMEOUT);

    test(
      'erasure_carry_out ends without an exception and leaves only what an erasure keeps',
      async () => {
        const { person } = filled;
        // The fill names the person in every table with a key to a person, and in every table the lifecycle
        // lists, the ones reached by address among them.
        expect(await tablesWithoutRow(database.urls.admin, 'person', person)).toEqual([]);
        const listed = await rowsListed(database.urls.admin, 'lifecycle_rows', person);
        expect(
          (await entitiesOf(database.urls.admin, 'lifecycle_rows(uuid)')).filter(
            (entity) => listed[entity] === undefined,
          ),
        ).toEqual([]);

        // An exception here fails the test with the guard's message.
        const erased = await withContext(worker, RETENTION, async (client) => {
          const { rows } = await client.query<{ person: string }>(
            'select person::text as person from erasure_carry_out()',
          );
          return rows.map((row) => row.person);
        });
        expect(erased).toEqual([person]);

        // Of what the lifecycle lists, only what an erasure keeps is left (0055's `lifecycle_kept`).
        const left = await withClient(database.urls.admin, async (client) => {
          const { rows } = await client.query<{ entity: string }>(
            `select distinct r.entity from lifecycle_rows($1) r where not lifecycle_kept(r.entity) order by 1`,
            [person],
          );
          return rows.map((row) => row.entity);
        });
        expect(left).toEqual([]);
        const kept = await withClient(database.urls.admin, async (client) => {
          const { rows } = await client.query<{
            given: string;
            family: string;
            birth: Date | null;
            account: string | null;
            live: number;
            state: string;
          }>(
            `select p.given_name as given, p.family_name as family, p.birth_date as birth,
                  p.account_sub as account,
                  (select count(*)::integer from role_assignment a
                    where a.person_id = p.id and a.revoked_at is null
                      and (a.ends_at is null or a.ends_at > now())) as live,
                  (select e.state from erasure e where e.person_id = p.id) as state
             from person p where p.id = $1`,
            [person],
          );
          return must(rows[0]);
        });
        expect(kept).toEqual({
          given: 'Erased',
          family: 'person',
          birth: null,
          account: null,
          live: 0,
          state: 'done',
        });
      },
      LONG_TIMEOUT,
    );
  },
);

describe.each(STATES)(
  'P2-07.2: the deletion of a season with a row in every table that names a season, the season %s',
  (state) => {
    let database: MigratedDatabase;
    let worker: pg.Pool;
    let filled: { person: string; season: string };

    beforeAll(async () => {
      database = await migratedDatabase({ environment: 'ci' });
      worker = createPool(database.urls.worker, 2);
      filled = await fillEveryTable(database.urls.admin);
      if (state === 'archived') await archive(database.urls.admin, filled);
    }, LONG_TIMEOUT);

    afterAll(async () => {
      await worker.end();
      await database.drop();
    }, LONG_TIMEOUT);

    test(
      'season_erasure_carry_out ends without an exception and leaves none of the rows it removes',
      async () => {
        const { season } = filled;
        expect(await tablesWithoutRow(database.urls.admin, 'season', season)).toEqual([]);
        const listed = await rowsListed(database.urls.admin, 'season_rows', season);
        expect(
          (await entitiesOf(database.urls.admin, 'season_rows(uuid)')).filter(
            (entity) => listed[entity] === undefined,
          ),
        ).toEqual([]);

        // An exception here fails the test with the guard's message.
        const erased = await withContext(worker, RETENTION, async (client) => {
          const { rows } = await client.query<{ season: string }>(
            'select of_season::text as season from season_erasure_carry_out()',
          );
          return rows.map((row) => row.season);
        });
        expect(erased).toEqual([season]);

        expect(await rowsListed(database.urls.admin, 'season_rows', season)).toEqual({});
        const state = await withClient(database.urls.admin, async (client) => {
          const { rows } = await client.query<{ state: string }>(
            'select state from season_erasure where season_id = $1',
            [season],
          );
          return must(rows[0]).state;
        });
        expect(state).toBe('done');
      },
      LONG_TIMEOUT,
    );
  },
);
