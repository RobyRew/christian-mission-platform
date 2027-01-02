import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { withDatabase } from '../src/address.ts';
import { readMigrations } from '../src/migrate.ts';
import { adminUrl, freshDatabase, migratedDatabase } from './support/database.ts';

type Migrated = Awaited<ReturnType<typeof migratedDatabase>>;

const LONG_TIMEOUT = 60_000;
const INSUFFICIENT_PRIVILEGE = '42501';
const ROLES = ['migrator', 'web_ro', 'app_rw', 'worker_rw', 'backup_ro'] as const;

let database: Migrated;

beforeAll(async () => {
  database = await migratedDatabase();
  await seed(database.urls.admin);
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

// A value the test relies on, or a failed test.
function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('A value the test relies on is missing.');
  return value;
}

// Runs work on one connection to the address and closes it afterwards.
async function withClient<T>(url: string, work: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

async function rows<T extends pg.QueryResultRow>(url: string, text: string): Promise<T[]> {
  return withClient(url, async (client) => (await client.query<T>(text)).rows);
}

// The PostgreSQL error code a statement ends with; fails the test when the statement succeeds.
async function refusal(url: string, text: string): Promise<string | undefined> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(text);
  } catch (error) {
    return (error as { code?: string }).code ?? 'no-code';
  } finally {
    await client.end();
  }
  throw new Error(`the statement was not refused: ${text}`);
}

// One row in each table, put in through the superuser, so that the readers have something to see. A slice
// that adds a table adds its row here: the test of backup_ro below fails on a table without one.
async function seed(url: string): Promise<void> {
  await withClient(url, async (client) => {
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
      `INSERT INTO email_outbox (id, priority, kind, recipient, locale, subject, body_text, body_html, queued_by_system)
       VALUES (gen_random_uuid(), 0, 'test', 'ana@example.org', 'en', 'A subject', 'A text', '<p>A text</p>', 'digest')`,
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
      `INSERT INTO email_template (key, subject, heading, paragraphs, updated_by)
       VALUES ('application.accepted', '{"en":"A subject"}', '{"en":"A heading"}', '[{"en":"A text"}]', $1)`,
      [personId],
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
      `INSERT INTO contact_message (submission_id, kind, route, addressed_role, locale, name, email)
       VALUES (gen_random_uuid(), 'location', 'location', 'coordinator', 'en', 'Ada Seed', 'ada@example.org')
       RETURNING id`,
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
    // docs/slices/P1-23.md, section 8: a move that one Undo takes back, with the one person in it.
    await client.query(
      `WITH act AS (
         INSERT INTO team_act (season_id, team_id, acted_by) VALUES ($1, $2, $3) RETURNING id
       )
       INSERT INTO team_act_person (act_id, person_id, application_id, outcome)
       SELECT id, $3, $4, 'same' FROM act`,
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
      `INSERT INTO task (team_id, season_id, title) VALUES ($1, $2, 'Example task') RETURNING id`,
      [must(placed.rows[0]).id, seasonId],
    );
    await client.query(
      `INSERT INTO task_assignee (task_id, team_id, person_id) VALUES ($1, $2, $3)`,
      [must(tasked.rows[0]).id, must(placed.rows[0]).id, personId],
    );
    await client.query(
      `INSERT INTO task_check_item (task_id, team_id, label) VALUES ($1, $2, 'Example item')`,
      [must(tasked.rows[0]).id, must(placed.rows[0]).id],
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
      `INSERT INTO event (season_id, kind, visibility, title, starts_at, ends_at, time_zone)
       VALUES ($1, 'meeting', 'public', '{"en":"Example meeting"}', '2027-01-16T08:00Z', '2027-01-16T10:00Z',
               'Europe/Bucharest')`,
      [seasonId],
    );
    await client.query(`INSERT INTO calendar_feed_token (person_id, token_hash) VALUES ($1, $2)`, [
      personId,
      Buffer.alloc(32, 7),
    ]);
    // docs/slices/P2-08.md: a subscriber, a campaign with a recipient, the token of an unsubscribe link, and
    // an announcement of the season.
    const subscribed = await client.query<{ id: string }>(
      `INSERT INTO newsletter_subscription (email, source) VALUES ('friend.example@example.org', 'box')
       RETURNING id`,
    );
    const campaigned = await client.query<{ id: string }>(
      `INSERT INTO campaign (name, season_id) VALUES ('Example campaign', $1) RETURNING id`,
      [seasonId],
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
    await client.query(
      `INSERT INTO announcement (season_id, title, body)
       VALUES ($1, '{"en":"Example news"}', '{"en":"Example text."}')`,
      [seasonId],
    );
    // docs/slices/P1-S3.md: a request of the newsletter box; docs/slices/P1-S4.md: a saved view of the table.
    await client.query(
      `INSERT INTO newsletter_request (id, submission_id, email, locale, consent_version)
       VALUES (gen_random_uuid(), gen_random_uuid(), 'box.example@example.org', 'en', '1')`,
    );
    // The hardening review H5, P1-S3.1 (0073): a submission id the box has seen.
    await client.query(
      `INSERT INTO newsletter_submission_seen (submission_id) VALUES (gen_random_uuid())`,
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
      `INSERT INTO gallery_item (source, social_post_id, asset_id) VALUES ('instagram', $1, $2)`,
      [must(posted.rows[0]).id, must(pictured.rows[0]).id],
    );
    // docs/slices/P3-07.md: an open survey asking a published version of the season's survey questions, the
    // person it was sent to and their sent answers.
    const asked = await client.query<{ id: string }>(
      `INSERT INTO form_definition (season_id, kind, version, status, schema, created_by, published_at, published_by)
       VALUES ($1, 'survey', 1, 'published', '{"questions":[]}', $2, now(), $2) RETURNING id`,
      [seasonId, personId],
    );
    const surveyed = await client.query<{ id: string }>(
      `INSERT INTO survey (season_id, title, state, form_definition_id, closes_on, opened_at)
       VALUES ($1, '{"en":"Example survey"}', 'open', $2, '2027-08-20', now()) RETURNING id`,
      [seasonId, must(asked.rows[0]).id],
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
      [seasonId, must(hander.rows[0]).id, Buffer.alloc(22)],
    );
    await client.query(`INSERT INTO season_erasure (season_id, decided_by) VALUES ($1, $2)`, [
      seasonId,
      must(hander.rows[0]).id,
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
  });
}

// Every table of the database, the ledger included.
async function allTables(url: string): Promise<{ name: string; column: string }[]> {
  const found = await rows<{ name: string; column: string }>(
    url,
    `SELECT t.table_name AS name,
            (SELECT c.column_name FROM information_schema.columns c
             WHERE c.table_schema = t.table_schema AND c.table_name = t.table_name
               -- An identity column is refused before any right is looked at.
               AND c.is_identity = 'NO'
             ORDER BY c.ordinal_position LIMIT 1) AS "column"
     FROM information_schema.tables t
     WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE'
     ORDER BY t.table_name`,
  );
  return found;
}

describe('roles and rights', () => {
  test(
    'each of the five roles has exactly the attributes of the bootstrap',
    async () => {
      const found = await rows<{
        rolname: string;
        rolsuper: boolean;
        rolcreaterole: boolean;
        rolcreatedb: boolean;
        rolcanlogin: boolean;
        rolreplication: boolean;
        rolbypassrls: boolean;
      }>(
        database.urls.admin,
        `SELECT rolname, rolsuper, rolcreaterole, rolcreatedb, rolcanlogin, rolreplication, rolbypassrls
         FROM pg_roles WHERE rolname IN (${ROLES.map((role) => `'${role}'`).join(', ')}) ORDER BY rolname`,
      );

      expect(found.map((row) => row.rolname)).toEqual([...ROLES].sort());
      for (const role of found) {
        // The four service roles log in and are no superuser, create no role or database, do not replicate.
        expect(role.rolcanlogin, role.rolname).toBe(true);
        expect(role.rolsuper, role.rolname).toBe(false);
        expect(role.rolcreaterole, role.rolname).toBe(false);
        expect(role.rolreplication, role.rolname).toBe(false);
        // Only backup_ro bypasses row security.
        expect(role.rolbypassrls, role.rolname).toBe(role.rolname === 'backup_ro');
        if (role.rolname !== 'migrator') expect(role.rolcreatedb, role.rolname).toBe(false);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'a role that is none of the five cannot connect to the database',
    async () => {
      const name = `stray_${randomBytes(6).toString('hex')}`;
      const password = randomBytes(12).toString('hex');
      const app = new URL(database.urls.app);
      const config = (user: string, secret: string): pg.ClientConfig => ({
        host: app.hostname,
        port: Number(app.port),
        user,
        password: secret,
        database: database.name,
      });
      await withClient(database.urls.admin, (client) =>
        client.query(`CREATE ROLE ${name} LOGIN PASSWORD '${password}'`),
      );
      try {
        // The same address with the password of app_rw is the control: the refusal is about the role.
        const control = new pg.Client(
          config(decodeURIComponent(app.username), decodeURIComponent(app.password)),
        );
        await control.connect();
        await control.end();

        const stray = new pg.Client(config(name, password));
        let code: string | undefined;
        try {
          await stray.connect();
        } catch (error) {
          code = (error as { code?: string }).code;
        } finally {
          await stray.end().catch(() => undefined);
        }
        expect(code).toBeDefined();
        expect([INSUFFICIENT_PRIVILEGE, '28000', '28P01']).toContain(code);
      } finally {
        await withClient(database.urls.admin, (client) => client.query(`DROP ROLE ${name}`));
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'web_ro connects and can read no table, create nothing and execute no ctx_ function',
    async () => {
      const web = database.urls.web;
      expect(await rows(web, 'SELECT 1 AS one')).toEqual([{ one: 1 }]);

      const tables = await allTables(database.urls.admin);
      expect(tables.length).toBeGreaterThanOrEqual(6);
      for (const table of tables) {
        expect(await refusal(web, `SELECT * FROM public.${table.name}`), table.name).toBe(
          INSUFFICIENT_PRIVILEGE,
        );
      }

      expect(await refusal(web, 'CREATE TABLE public.web_made (id integer)')).toBe(
        INSUFFICIENT_PRIVILEGE,
      );
      expect(await refusal(web, 'CREATE SCHEMA web_made')).toBe(INSUFFICIENT_PRIVILEGE);
      expect(await refusal(web, 'CREATE TEMPORARY TABLE web_made (id integer)')).toBe(
        INSUFFICIENT_PRIVILEGE,
      );

      const functions = await rows<{ proname: string }>(
        database.urls.admin,
        `SELECT proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public' AND proname LIKE 'ctx\\_%' ORDER BY proname`,
      );
      expect(functions.map((row) => row.proname)).toContain('ctx_person');
      for (const { proname } of functions) {
        const call = ['ctx_has', 'ctx_for'].includes(proname)
          ? `public.${proname}('x')`
          : `public.${proname}()`;
        expect(await refusal(web, `SELECT ${call}`), proname).toBe(INSUFFICIENT_PRIVILEGE);
        // The same call as app_rw is the control: the refusal is about the role.
        expect(await rows(database.urls.app, `SELECT ${call}`), proname).toHaveLength(1);
      }
    },
    LONG_TIMEOUT,
  );

  test.each(['app', 'worker'] as const)(
    '%s_rw cannot create a table, alter one, or read the ledger',
    async (which) => {
      const url = database.urls[which];
      expect(await refusal(url, 'CREATE TABLE public.service_made (id integer)')).toBe(
        INSUFFICIENT_PRIVILEGE,
      );
      expect(await refusal(url, 'CREATE SCHEMA service_made')).toBe(INSUFFICIENT_PRIVILEGE);
      expect(await refusal(url, 'ALTER TABLE public.person ADD COLUMN extra integer')).toBe(
        INSUFFICIENT_PRIVILEGE,
      );
      expect(await refusal(url, 'ALTER TABLE public.season DISABLE ROW LEVEL SECURITY')).toBe(
        INSUFFICIENT_PRIVILEGE,
      );
      expect(await refusal(url, 'DROP TABLE public.season')).toBe(INSUFFICIENT_PRIVILEGE);
      expect(await refusal(url, 'SELECT * FROM public.schema_migration')).toBe(
        INSUFFICIENT_PRIVILEGE,
      );
      // A table it may read is the control: the refusals are about the table and not the connection. The
      // fill holds two seasons: the season and its clone (docs/slices/P2-10.md).
      expect(await rows(url, 'SELECT id FROM public.season')).toHaveLength(2);
    },
    LONG_TIMEOUT,
  );

  test(
    'backup_ro reads every row of every table with no context, and can insert, update and delete nothing',
    async () => {
      const tables = await allTables(database.urls.admin);
      const names = tables.map((table) => table.name);
      for (const expected of [
        'person',
        'season',
        'role_assignment',
        'audit_event',
        'data_access_event',
        'schema_migration',
      ]) {
        expect(names).toContain(expected);
      }

      for (const table of tables) {
        const [mine, theirs] = await Promise.all([
          rows<{ n: string }>(
            database.urls.backup,
            `SELECT count(*) AS n FROM public.${table.name}`,
          ),
          rows<{ n: string }>(
            database.urls.admin,
            `SELECT count(*) AS n FROM public.${table.name}`,
          ),
        ]);
        expect(Number(must(theirs[0]).n), table.name).toBeGreaterThan(0);
        expect(mine, table.name).toEqual(theirs);
      }

      for (const table of tables) {
        const target = `public.${table.name}`;
        const statements = [
          `INSERT INTO ${target} DEFAULT VALUES`,
          `UPDATE ${target} SET "${table.column}" = "${table.column}"`,
          `DELETE FROM ${target}`,
          `TRUNCATE ${target}`,
        ];
        for (const statement of statements) {
          expect(await refusal(database.urls.backup, statement), statement).toBe(
            INSUFFICIENT_PRIVILEGE,
          );
        }
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'the first migration, run where a role is missing, stops with a message that names the bootstrap',
    async () => {
      const fresh = await freshDatabase();
      try {
        const migration = must(
          readMigrations(fileURLToPath(new URL('../migrations/', import.meta.url))).find(
            (candidate) => candidate.name === '0001_roles',
          ),
        );
        const gone = `renamed_${randomBytes(6).toString('hex')}`;
        const client = new pg.Client({
          connectionString: withDatabase(adminUrl(), fresh.name),
        });
        await client.connect();
        let message: string | undefined;
        try {
          // The rename lives in a transaction that is never committed, so no other connection sees the role gone.
          await client.query('BEGIN');
          await client.query(`ALTER ROLE web_ro RENAME TO ${gone}`);
          try {
            await client.query(migration.sql);
          } catch (error) {
            message = (error as Error).message;
          }
        } finally {
          await client.query('ROLLBACK').catch(() => undefined);
          await client.end();
        }
        expect(message).toBeDefined();
        expect(message).toMatch(/bootstrap/i);
        const present = await rows<{ rolname: string }>(
          database.urls.admin,
          `SELECT rolname FROM pg_roles WHERE rolname = 'web_ro'`,
        );
        expect(present).toHaveLength(1);
      } finally {
        await fresh.drop();
      }
    },
    LONG_TIMEOUT,
  );
});
