import { randomBytes } from 'node:crypto';

import type pg from 'pg';
import { describe, expect, test } from 'vitest';

import { withClient } from '../../packages/db/src/client.ts';
import { migrate, readMigrations } from '../../packages/db/src/migrate.ts';
import { environmentOf } from '../../packages/db/src/seed/seed.ts';
import {
  adminUrl,
  MIGRATIONS_DIRECTORY,
  migratorUrl,
} from '../../packages/db/test/support/database.ts';
import { bootstrap, reset, seedLocal, withDatabase } from './local.ts';

// docs/slices/P0-03b.md, acceptance tests 20 to 24.

const LONG_TIMEOUT = 60_000;
// The pages of P1-07 (decision 16) and P1-09 (decision 20, the page contact), the archived season and the
// resources of P1-08 ("The seed") with the support letter of P1-07 (part 3), the route director of P1-09 (decision 20), and the application questions,
// the two applications with their Applicant roles, consents, history and message of P1-12 (decision 31) join
// the seed's rows.
const COUNTS = {
  // docs/slices/P4-02.md: and the person an erasure left.
  // docs/slices/P4-06.md: and the Treasurer.
  // docs/slices/P4-08.md: and Samuel, an imported record to merge.
  person: 29,
  season: 2,
  // docs/slices/P2-11.md: and the delegation of Sam to Dan; docs/slices/P4-01.md: and Nadia's Alumni role.
  // docs/slices/P4-06.md: and the Treasurer's role.
  role_assignment: 42,
  page: 8,
  // docs/slices/P2-10.md: the eight published revisions and the scheduled draft of the mission page.
  page_revision: 9,
  // docs/slices/P4-06.md: and the Treasurer's address.
  // docs/slices/P4-08.md: and Samuel's address.
  person_contact: 28,
  notification_pref: 1,
  region: 3,
  country_region: 5,
  season_cost: 3,
  season_state_text: 2,
  season_region_contact: 1,
  resource: 8,
  resource_season: 7,
  resource_item: 9,
  contact_route: 1,
  redirect: 5,
  contact_message: 4,
  location_proposal: 1,
  contact_reply: 1,
  // The application's questions, and the two versions of the survey questions of P3-07.
  form_definition: 3,
  application: 19,
  // docs/slices/P4-06.md: and the two consents of the guardian of the teams' minor.
  consent: 6,
  application_event: 21,
  email_outbox: 2,
  // docs/slices/P4-02.md: and Mihai's request to erase his data.
  data_request: 3,
  church: 4,
  church_alias: 1,
  // docs/slices/P4-08.md: and Samuel's.
  participation: 3,
  location: 5,
  team: 3,
  team_member: 8,
  team_publication: 1,
  // docs/slices/P3-05.md: six tasks, seven assignees, five checklist items.
  task: 6,
  task_assignee: 7,
  task_check_item: 5,
  // docs/slices/P2-07.md: eight events, one of each audience and four public.
  event: 8,
  // docs/slices/P2-06.md: eighteen ticks of six people, five readings of the rules.
  checklist_state: 18,
  rules_ack: 5,
  // docs/slices/P2-04.md: seven travel details, six contributions, two travelling children.
  travel_details: 7,
  contribution: 6,
  dependent: 2,
  // docs/slices/P2-05.md: two songs with five texts, the set list of the featured season.
  song: 2,
  song_lyrics: 5,
  season_setlist: 2,
  // docs/slices/P2-08.md: four campaigns with their recipients, two announcements, five subscribers;
  // docs/slices/P1-S3.md: one subscriber from the box who has not confirmed; docs/slices/P4-07.md: the notice
  // of an event and its four recipients.
  campaign: 5,
  campaign_recipient: 31,
  announcement: 2,
  newsletter_subscription: 6,
  // docs/slices/P2-12.md: four notifications and a push device; docs/slices/P4-07.md: two more.
  notification: 6,
  push_subscription: 1,
  // docs/slices/P2-14.md: the featured season's roster as sent, two unread totals, two reset requests.
  chat_roster_sync: 1,
  chat_unread: 2,
  chat_reset_request: 2,
  // docs/slices/P2-11.md: Mara's choice of one season's digest.
  notification_season_pref: 1,
  // docs/slices/P2-10.md: the schedule of that draft, and the record that the 2027 season is a clone.
  page_schedule: 1,
  season_clone: 1,
  // docs/slices/P2-13.md: twenty days of donate presses, thirty days of visits from four countries,
  // twenty-eight probes, three choices of the report emails.
  stat_counter: 20,
  visit_day: 120,
  system_probe: 28,
  report_pref: 3,
  // docs/slices/P2-09.md: three published testimonials, one waiting, one declined.
  testimonial: 5,
  // docs/slices/P1-S4.md: Sam's two saved views (one shared) and Ana's shared one.
  saved_view: 3,
  // docs/slices/P3-01.md: the featured season's hidden category, budget, three lines and four allocations;
  // three advances; eight expenses with nine revisions and eleven events.
  expense_category_hidden: 1,
  budget: 1,
  budget_line: 3,
  allocation: 4,
  cash_advance: 3,
  expense: 8,
  expense_revision: 9,
  expense_event: 11,
  // docs/slices/P3-02.md: what was read of two receipts, and the register the market's was confirmed for.
  receipt_extraction: 2,
  register_merchant: 1,
  // docs/slices/P3-03.md: three rates a day from 23 November to 4 December, and one correction.
  fx_rate: 37,
  // docs/slices/P3-04.md: Riverside's reconciliation, confirmed by its leader and reviewed.
  team_reconciliation: 1,
  money_export_pack: 2,
  // docs/slices/P4-01.md: the thank-you of the archived season and the draft of the featured one.
  season_thanks: 2,
  // docs/slices/P4-02.md: the counts of three nightly runs of four rules and of one erasure, Elena's export,
  // the erasure done.
  retention_run: 13,
  data_export: 1,
  erasure: 1,
  // docs/slices/P3-07.md: a closed check-in, the open leader evaluation and a draft; the fourteen people they
  // were sent to; eight answers to the check-in, Radu's sent evaluation and Nadia's draft.
  survey: 3,
  survey_assignment: 14,
  survey_response: 10,
  sync_write: 7,
};
const NONE = {
  person: 0,
  season: 0,
  role_assignment: 0,
  page: 0,
  page_revision: 0,
  person_contact: 0,
  notification_pref: 0,
  region: 0,
  country_region: 0,
  season_cost: 0,
  season_state_text: 0,
  season_region_contact: 0,
  resource: 0,
  resource_season: 0,
  resource_item: 0,
  contact_route: 0,
  redirect: 0,
  contact_message: 0,
  location_proposal: 0,
  contact_reply: 0,
  form_definition: 0,
  application: 0,
  consent: 0,
  application_event: 0,
  email_outbox: 0,
  data_request: 0,
  church: 0,
  church_alias: 0,
  participation: 0,
  location: 0,
  team: 0,
  team_member: 0,
  team_publication: 0,
  task: 0,
  task_assignee: 0,
  task_check_item: 0,
  event: 0,
  checklist_state: 0,
  rules_ack: 0,
  travel_details: 0,
  contribution: 0,
  dependent: 0,
  song: 0,
  song_lyrics: 0,
  season_setlist: 0,
  campaign: 0,
  campaign_recipient: 0,
  announcement: 0,
  newsletter_subscription: 0,
  notification: 0,
  push_subscription: 0,
  chat_roster_sync: 0,
  chat_unread: 0,
  chat_reset_request: 0,
  notification_season_pref: 0,
  page_schedule: 0,
  season_clone: 0,
  stat_counter: 0,
  visit_day: 0,
  system_probe: 0,
  report_pref: 0,
  testimonial: 0,
  saved_view: 0,
  expense_category_hidden: 0,
  budget: 0,
  budget_line: 0,
  allocation: 0,
  cash_advance: 0,
  expense: 0,
  expense_revision: 0,
  expense_event: 0,
  receipt_extraction: 0,
  register_merchant: 0,
  fx_rate: 0,
  team_reconciliation: 0,
  money_export_pack: 0,
  season_thanks: 0,
  retention_run: 0,
  data_export: 0,
  erasure: 0,
  survey: 0,
  survey_assignment: 0,
  survey_response: 0,
  sync_write: 0,
};

// Works in a database named for this test alone, never the one called platform, and drops it at the end
// through the superuser's address.
async function inNamedDatabase(
  work: (name: string, migrator: string, admin: string) => Promise<void>,
): Promise<void> {
  const name = `test_seed_${randomBytes(6).toString('hex')}`;
  try {
    await work(name, withDatabase(migratorUrl(), name), withDatabase(adminUrl(), name));
  } finally {
    await withClient(adminUrl(), async (client) => {
      await client.query(`drop database if exists ${client.escapeIdentifier(name)} with (force)`);
    });
  }
}

async function storedMark(admin: string): Promise<string | undefined> {
  return withClient(admin, (client) => environmentOf(client));
}

async function markRows(name: string): Promise<number> {
  return withClient(adminUrl(), async (client: pg.Client) => {
    const found = await client.query<{ n: string }>(
      `select count(*) as n
         from pg_db_role_setting s
         join pg_database d on d.oid = s.setdatabase
        where d.datname = $1 and s.setrole = 0`,
      [name],
    );
    return Number(found.rows[0]?.n);
  });
}

async function counts(admin: string): Promise<Record<string, number>> {
  return withClient(admin, async (client) => {
    const found = await client.query<Record<keyof typeof COUNTS, string>>(
      `select (select count(*) from person) as person,
              (select count(*) from season) as season,
              (select count(*) from role_assignment) as role_assignment,
              (select count(*) from page) as page,
              (select count(*) from page_revision) as page_revision,
              (select count(*) from person_contact) as person_contact,
              (select count(*) from notification_pref) as notification_pref,
              (select count(*) from region) as region,
              (select count(*) from country_region) as country_region,
              (select count(*) from season_cost) as season_cost,
              (select count(*) from season_state_text) as season_state_text,
              (select count(*) from season_region_contact) as season_region_contact,
              (select count(*) from resource) as resource,
              (select count(*) from resource_season) as resource_season,
              (select count(*) from resource_item) as resource_item,
              -- The routes the migration writes (built in) are not the seed's.
              (select count(*) from contact_route where not built_in) as contact_route,
              (select count(*) from redirect) as redirect,
              (select count(*) from contact_message) as contact_message,
              (select count(*) from location_proposal) as location_proposal,
              (select count(*) from contact_reply) as contact_reply,
              (select count(*) from form_definition) as form_definition,
              (select count(*) from application) as application,
              (select count(*) from consent) as consent,
              (select count(*) from application_event) as application_event,
              (select count(*) from email_outbox) as email_outbox,
              (select count(*) from data_request) as data_request,
              (select count(*) from church) as church,
              (select count(*) from church_alias) as church_alias,
              (select count(*) from participation) as participation,
              (select count(*) from location) as location,
              (select count(*) from team) as team,
              (select count(*) from team_member) as team_member,
              (select count(*) from team_publication) as team_publication,
              (select count(*) from task) as task,
              (select count(*) from task_assignee) as task_assignee,
              (select count(*) from task_check_item) as task_check_item,
              (select count(*) from event) as event,
              (select count(*) from checklist_state) as checklist_state,
              (select count(*) from rules_ack) as rules_ack,
              (select count(*) from travel_details) as travel_details,
              (select count(*) from contribution) as contribution,
              (select count(*) from dependent) as dependent,
              (select count(*) from song) as song,
              (select count(*) from song_lyrics) as song_lyrics,
              (select count(*) from season_setlist) as season_setlist,
              (select count(*) from campaign) as campaign,
              (select count(*) from campaign_recipient) as campaign_recipient,
              (select count(*) from announcement) as announcement,
              (select count(*) from newsletter_subscription) as newsletter_subscription,
              (select count(*) from notification) as notification,
              (select count(*) from push_subscription) as push_subscription,
              (select count(*) from chat_roster_sync) as chat_roster_sync,
              (select count(*) from chat_unread) as chat_unread,
              (select count(*) from chat_reset_request) as chat_reset_request,
              (select count(*) from notification_season_pref) as notification_season_pref,
              (select count(*) from page_schedule) as page_schedule,
              (select count(*) from season_clone) as season_clone,
              (select count(*) from stat_counter) as stat_counter,
              (select count(*) from visit_day) as visit_day,
              (select count(*) from system_probe) as system_probe,
              (select count(*) from report_pref) as report_pref,
              (select count(*) from testimonial) as testimonial,
              (select count(*) from saved_view) as saved_view,
              (select count(*) from expense_category_hidden) as expense_category_hidden,
              (select count(*) from budget) as budget,
              (select count(*) from budget_line) as budget_line,
              (select count(*) from allocation) as allocation,
              (select count(*) from cash_advance) as cash_advance,
              (select count(*) from expense) as expense,
              (select count(*) from expense_revision) as expense_revision,
              (select count(*) from expense_event) as expense_event,
              (select count(*) from receipt_extraction) as receipt_extraction,
              (select count(*) from register_merchant) as register_merchant,
              (select count(*) from fx_rate) as fx_rate,
              (select count(*) from team_reconciliation) as team_reconciliation,
              (select count(*) from money_export_pack) as money_export_pack,
              (select count(*) from season_thanks) as season_thanks,
              (select count(*) from retention_run) as retention_run,
              (select count(*) from data_export) as data_export,
              (select count(*) from erasure) as erasure,
              (select count(*) from survey) as survey,
              (select count(*) from survey_assignment) as survey_assignment,
              (select count(*) from survey_response) as survey_response,
              (select count(*) from sync_write) as sync_write`,
    );
    const row = found.rows[0];
    return {
      person: Number(row?.person),
      season: Number(row?.season),
      role_assignment: Number(row?.role_assignment),
      page: Number(row?.page),
      page_revision: Number(row?.page_revision),
      person_contact: Number(row?.person_contact),
      notification_pref: Number(row?.notification_pref),
      region: Number(row?.region),
      country_region: Number(row?.country_region),
      season_cost: Number(row?.season_cost),
      season_state_text: Number(row?.season_state_text),
      season_region_contact: Number(row?.season_region_contact),
      resource: Number(row?.resource),
      resource_season: Number(row?.resource_season),
      resource_item: Number(row?.resource_item),
      contact_route: Number(row?.contact_route),
      redirect: Number(row?.redirect),
      contact_message: Number(row?.contact_message),
      location_proposal: Number(row?.location_proposal),
      contact_reply: Number(row?.contact_reply),
      form_definition: Number(row?.form_definition),
      application: Number(row?.application),
      consent: Number(row?.consent),
      application_event: Number(row?.application_event),
      email_outbox: Number(row?.email_outbox),
      data_request: Number(row?.data_request),
      church: Number(row?.church),
      church_alias: Number(row?.church_alias),
      participation: Number(row?.participation),
      location: Number(row?.location),
      team: Number(row?.team),
      team_member: Number(row?.team_member),
      team_publication: Number(row?.team_publication),
      task: Number(row?.task),
      task_assignee: Number(row?.task_assignee),
      task_check_item: Number(row?.task_check_item),
      event: Number(row?.event),
      checklist_state: Number(row?.checklist_state),
      rules_ack: Number(row?.rules_ack),
      travel_details: Number(row?.travel_details),
      contribution: Number(row?.contribution),
      dependent: Number(row?.dependent),
      song: Number(row?.song),
      song_lyrics: Number(row?.song_lyrics),
      season_setlist: Number(row?.season_setlist),
      campaign: Number(row?.campaign),
      campaign_recipient: Number(row?.campaign_recipient),
      announcement: Number(row?.announcement),
      newsletter_subscription: Number(row?.newsletter_subscription),
      notification: Number(row?.notification),
      push_subscription: Number(row?.push_subscription),
      chat_roster_sync: Number(row?.chat_roster_sync),
      chat_unread: Number(row?.chat_unread),
      chat_reset_request: Number(row?.chat_reset_request),
      notification_season_pref: Number(row?.notification_season_pref),
      page_schedule: Number(row?.page_schedule),
      season_clone: Number(row?.season_clone),
      stat_counter: Number(row?.stat_counter),
      visit_day: Number(row?.visit_day),
      system_probe: Number(row?.system_probe),
      report_pref: Number(row?.report_pref),
      testimonial: Number(row?.testimonial),
      saved_view: Number(row?.saved_view),
      expense_category_hidden: Number(row?.expense_category_hidden),
      budget: Number(row?.budget),
      budget_line: Number(row?.budget_line),
      allocation: Number(row?.allocation),
      cash_advance: Number(row?.cash_advance),
      expense: Number(row?.expense),
      expense_revision: Number(row?.expense_revision),
      expense_event: Number(row?.expense_event),
      receipt_extraction: Number(row?.receipt_extraction),
      register_merchant: Number(row?.register_merchant),
      fx_rate: Number(row?.fx_rate),
      team_reconciliation: Number(row?.team_reconciliation),
      money_export_pack: Number(row?.money_export_pack),
      season_thanks: Number(row?.season_thanks),
      retention_run: Number(row?.retention_run),
      data_export: Number(row?.data_export),
      erasure: Number(row?.erasure),
      survey: Number(row?.survey),
      survey_assignment: Number(row?.survey_assignment),
      survey_response: Number(row?.survey_response),
      sync_write: Number(row?.sync_write),
    };
  });
}

describe('the mark the bootstrap writes', () => {
  test(
    'is the environment given, rewritten on every run, in one row of the database settings',
    async () => {
      await inNamedDatabase(async (name, migrator, admin) => {
        await bootstrap({ adminUrl: adminUrl(), migratorUrl: migrator, environment: 'ci' });

        expect(await storedMark(admin)).toBe('ci');
        expect(await markRows(name)).toBe(1);

        await bootstrap({
          adminUrl: adminUrl(),
          migratorUrl: migrator,
          environment: 'development',
        });

        expect(await storedMark(admin)).toBe('development');
        expect(await markRows(name)).toBe(1);

        await bootstrap({ adminUrl: adminUrl(), migratorUrl: migrator, environment: 'ci' });
        await bootstrap({ adminUrl: adminUrl(), migratorUrl: migrator });

        expect(await storedMark(admin)).toBe('development');
        expect(await markRows(name)).toBe(1);
      });
    },
    LONG_TIMEOUT,
  );
});

describe('four bootstraps at the same moment', () => {
  test(
    'on one database that is not there yet all end without error, and leave one database with the last mark',
    async () => {
      await inNamedDatabase(async (name, migrator, admin) => {
        // Without their lock the four change the same roles and create the same database.
        await Promise.all(
          [1, 2, 3, 4].map(() =>
            bootstrap({ adminUrl: adminUrl(), migratorUrl: migrator, environment: 'ci' }),
          ),
        );

        expect(await storedMark(admin)).toBe('ci');
        expect(await markRows(name)).toBe(1);
        const found = await withClient(adminUrl(), (client) =>
          client.query('select 1 from pg_database where datname = $1', [name]),
        );
        expect(found.rowCount).toBe(1);
      });
    },
    LONG_TIMEOUT,
  );
});

describe('the database a bootstrap creates', () => {
  test(
    'is UTF-8 and compares text by the built-in locale C.UTF-8, whatever the locale of its cluster',
    async () => {
      // In CI the cluster has its image's locale, so this fails there when the statement names none; the
      // local cluster has the built-in one already (packages/db/test/database.test.ts reads the statement).
      await inNamedDatabase(async (name, migrator) => {
        await bootstrap({ adminUrl: adminUrl(), migratorUrl: migrator });

        const found = await withClient(adminUrl(), (client) =>
          client.query<{ provider: string; locale: string | null; encoding: string }>(
            `select datlocprovider as provider, datlocale as locale,
                    pg_encoding_to_char(encoding) as encoding
               from pg_database where datname = $1`,
            [name],
          ),
        );

        expect(found.rows).toEqual([{ provider: 'b', locale: 'C.UTF-8', encoding: 'UTF8' }]);
      });
    },
    LONG_TIMEOUT,
  );
});

describe('seedLocal', () => {
  test(
    'writes 26, 2 and 39 rows and the others of the seed into the database of the migration address, and none the second time',
    async () => {
      await inNamedDatabase(async (_name, migrator, admin) => {
        await bootstrap({ adminUrl: adminUrl(), migratorUrl: migrator });
        await migrate({
          connectionString: migrator,
          migrations: readMigrations(MIGRATIONS_DIRECTORY),
        });

        const first = await seedLocal({ adminUrl: adminUrl(), migratorUrl: migrator });

        expect(first.inserted).toEqual(COUNTS);
        expect(first.environment).toBe('development');
        expect(await counts(admin)).toEqual(COUNTS);

        const second = await seedLocal({ adminUrl: adminUrl(), migratorUrl: migrator });

        expect(second.inserted).toEqual(NONE);
        expect(await counts(admin)).toEqual(COUNTS);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'names the database of the migration address in its result, whatever database the superuser address names',
    async () => {
      await inNamedDatabase(async (name, migrator) => {
        await bootstrap({ adminUrl: adminUrl(), migratorUrl: migrator, environment: 'ci' });
        await migrate({
          connectionString: migrator,
          migrations: readMigrations(MIGRATIONS_DIRECTORY),
        });

        const result = await seedLocal({ adminUrl: adminUrl(), migratorUrl: migrator });

        expect(result.database).toBe(name);
        expect(result.environment).toBe('ci');
      });
    },
    LONG_TIMEOUT,
  );
});

describe('a reset that is refused', () => {
  test(
    'leaves the database and its rows as they were',
    async () => {
      await inNamedDatabase(async (name, migrator, admin) => {
        await bootstrap({ adminUrl: adminUrl(), migratorUrl: migrator });
        await migrate({
          connectionString: migrator,
          migrations: readMigrations(MIGRATIONS_DIRECTORY),
        });
        await seedLocal({ adminUrl: adminUrl(), migratorUrl: migrator });

        // What the bootstrap inside a reset refuses: an environment it does not write.
        const outcome = await reset({
          adminUrl: adminUrl(),
          migratorUrl: migrator,
          migrations: readMigrations(MIGRATIONS_DIRECTORY),
          environment: 'staging' as unknown as 'ci',
        }).then(
          () => undefined,
          (error: unknown) => error,
        );

        expect(outcome).toBeInstanceOf(Error);
        expect((outcome as Error).message).toContain('staging');
        expect(await markRows(name)).toBe(1);
        expect(await counts(admin)).toEqual(COUNTS);
      });
    },
    LONG_TIMEOUT,
  );
});

describe('reset of a seeded database', () => {
  test(
    'leaves it marked, with its three tables empty',
    async () => {
      await inNamedDatabase(async (name, migrator, admin) => {
        await bootstrap({ adminUrl: adminUrl(), migratorUrl: migrator });
        await migrate({
          connectionString: migrator,
          migrations: readMigrations(MIGRATIONS_DIRECTORY),
        });
        await seedLocal({ adminUrl: adminUrl(), migratorUrl: migrator });
        expect(await counts(admin)).toEqual(COUNTS);

        await reset({
          adminUrl: adminUrl(),
          migratorUrl: migrator,
          migrations: readMigrations(MIGRATIONS_DIRECTORY),
          environment: 'ci',
        });

        expect(await storedMark(admin)).toBe('ci');
        expect(await markRows(name)).toBe(1);
        expect(await counts(admin)).toEqual(NONE);
      });
    },
    LONG_TIMEOUT,
  );
});
