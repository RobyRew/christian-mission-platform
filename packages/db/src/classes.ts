/**
 * The class of every table of the platform's database (docs/plan/03-data-and-permissions.md §1). A table
 * gets its class here in the migration that creates it; a test reads the database against this list and
 * fails on a table without a class, and on a C2 or C3 table without forced row security
 * (docs/slices/P0-02a.md).
 */

/**
 * - `C0` public: published rows, which the public site reads through views.
 * - `C1` internal.
 * - `C2` personal: row security by the actor's scopes.
 * - `C3` sensitive: C2, and one table, one policy and one key per kind.
 * - `record`: rows are added and never changed (the audit trail and the record of reads).
 * - `ledger`: the migration runner's own table.
 */
export type TableClass = 'C0' | 'C1' | 'C2' | 'C3' | 'record' | 'ledger';

export const TABLE_CLASSES: Readonly<Record<string, TableClass>> = {
  schema_migration: 'ledger',
  audit_event: 'record',
  data_access_event: 'record',
  person: 'C2',
  season: 'C1',
  role_assignment: 'C2',
  // Who invited whom to which role, with the address masked (0061_role_invitation.sql).
  role_invitation: 'C2',
  // Facts about a file, not personal data: who may open it is decided by the row that refers to it.
  media_asset: 'C1',
  // Questions, not answers.
  form_definition: 'C1',
  // The roles and what they hold: no person is in them.
  role: 'C1',
  role_scope: 'C1',
  permission: 'C1',
  role_permission: 'C1',
  // The queue: ids and small values, no personal data.
  job: 'C1',
  job_schedule: 'C1',
  // Addresses, and until a message is sent its words: read by the worker's lane alone, under its context.
  email_outbox: 'C2',
  email_suppression: 'C2',
  // Counts of hits under a limit: what is counted is kept as an HMAC, never as an address or an id.
  rate_counter: 'C1',
  // Keys wrapped under the master key: no personal data, and nothing opens without that key.
  c3_key: 'C1',
  // Pages: drafts are internal, and what is published is read by the public site through a view.
  page: 'C1',
  page_revision: 'C1',
  page_revision_media: 'C1',
  // A page's scheduled publication (docs/slices/P2-10.md): a moment and the staff member who chose it, a
  // person tied to a role, read under its row security.
  page_schedule: 'C2',
  // The words of messages a staff member wrote over the defaults: no person's data.
  email_template: 'C1',
  // A person's own choice of notices, their address, and when they were last alerted.
  notification_pref: 'C2',
  // The daily digest of one season a person switched off (docs/slices/P2-11.md): their own choice.
  notification_season_pref: 'C2',
  // The address, its phone, and when and by what (the provider, an invitation's link or a code: 0078, 0081) it was
  // verified: all of it the person's, of the table's class.
  person_contact: 'C2',
  notification_state: 'C2',
  // Seasons, their regions, costs, words and history: the organisation's facts, no person's data.
  region: 'C1',
  country_region: 'C1',
  season_transition: 'C1',
  season_cost: 'C1',
  season_state_text: 'C1',
  // That a season was cloned from another (docs/slices/P2-10.md): ids, years and the staff member who
  // cloned it, a person tied to a role, read under its row security.
  season_clone: 'C2',
  // A season's private thank-you to its participants (docs/slices/P4-01.md): words meant for those who took
  // part alone, read by its row security, as an announcement is.
  season_thanks: 'C2',
  // A person tied to a region of a season.
  season_region_contact: 'C2',
  // The lowest age a season takes an application at (docs/slices/P1-22.md, P-297): no person's, but a staff value
  // that no applicant, visitor or view may read, so its row security holds it to seasons.manage.
  season_lowest_age: 'C2',
  // Public resources, their season tags and their file or link per language: the organisation's material.
  resource: 'C1',
  resource_season: 'C1',
  resource_item: 'C1',
  // A song's recording, video link and lyrics, and the set lists of the seasons (docs/slices/P2-05.md,
  // choice 7): the organisation's material, as the resources it belongs to.
  song: 'C1',
  song_lyrics: 'C1',
  season_setlist: 'C1',
  // The routes a visitor's message takes: a key, a label, and a person by id or a role.
  contact_route: 'C1',
  // What a visitor sent, with a name and an address, and the replies to it.
  contact_message: 'C2',
  location_proposal: 'C2',
  contact_reply: 'C2',
  // An application, its history, consents, the request sent to a guardian, dependents and file answers:
  // a person's data.
  application: 'C2',
  application_event: 'C2',
  // What an application was before its latest decision, for the 30 seconds in which it can be taken back: who
  // decided, and the place in a team that ended with it (0085_answer_undone.sql).
  application_undo: 'C2',
  consent: 'C2',
  guardian_consent_request: 'C2',
  dependent: 'C2',
  document: 'C2',
  // A code an applicant asked for, as keyed marks of the address, the browser and the code; and the pass a right
  // one gives, tied to its person (0081_one_page_application.sql).
  applicant_code: 'C2',
  applicant_pass: 'C2',
  // What was typed in a form whose act asks a fresh sign-in, sealed by `app` for 15 minutes, with two keyed
  // marks (0087_held_form.sql): it was typed by a person and may name another.
  held_form: 'C2',
  // When an account was signed out on every device, under a keyed mark (0111_signed_out_everywhere.sql).
  signed_out_everywhere: 'C2',
  // The four kinds of sensitive answers: a key and a sealed value in every row.
  application_medical: 'C3',
  application_pastor: 'C3',
  application_guardian: 'C3',
  application_sensitive_answer: 'C3',
  // Internal notes about a person, sealed, with their author and moment in clear.
  application_note: 'C3',
  // Why a System Admin opened the sensitive data of an application, and when.
  c3_access_reason: 'C2',
  // Sessions: a blob sealed under the session secret and two keyed digests; nothing opens without it.
  app_session: 'C1',
  // The map of the old site's addresses, and the content tool's ledger of what it loaded: no person's data.
  redirect: 'C1',
  content_load: 'C1',
  // How often the donate action was used, by day, country and the host a visitor came from: no visitor in it.
  stat_counter: 'C1',
  page_visit: 'C1',
  // The digests that ran: a slot and its window.
  digest_run: 'C1',
  // A person's choice of the two reports; the daily totals of visits by country, no visitor; what the probes
  // of uptime, certificates and backups saw (docs/slices/P2-13.md).
  report_pref: 'C2',
  visit_day: 'C1',
  system_probe: 'C1',
  // The teams of a season and who is in which (docs/slices/P2-03.md, choice 10): a location's note may name
  // its host, a team holds the link of an album of photos of its camp, and a membership is a person's. An
  // opening names who opened and holds an hour that is a secret for the season's people, and a move kept for its
  // Undo is a membership (0089_team_opening.sql), as is each person of a move of several (0093_team_places.sql). Each
  // is read by its row security.
  location: 'C2',
  team: 'C2',
  team_opening: 'C2',
  team_member: 'C2',
  team_move: 'C2',
  team_act: 'C2',
  team_act_person: 'C2',
  // How a day of the mission went for a team, in its leader's words (0100_leader_day.sql). Read by its row security:
  // the leaders of the team, and the office.
  team_day_note: 'C2',
  // The tasks of a team, their assignees and checklist items (docs/slices/P3-05.md, choice 1): an assignee is
  // a person, and a description may name one. Each is read by its row security.
  task: 'C2',
  task_assignee: 'C2',
  task_check_item: 'C2',
  // Campaigns, their recipients, announcements, the newsletter's subscribers and the tokens of the
  // unsubscribe links (docs/slices/P2-08.md): addresses, an audience that names people, a season's private
  // words and who wrote them. Each is read by its row security.
  newsletter_subscription: 'C2',
  campaign: 'C2',
  campaign_recipient: 'C2',
  announcement: 'C2',
  // A person's notifications and the devices they receive push on (docs/slices/P2-12.md).
  notification: 'C2',
  push_subscription: 'C2',
  mail_unsubscribe: 'C2',
  // The requests of the newsletter box (docs/slices/P1-S3.md) and the saved views of a staff screen
  // (docs/slices/P1-S4.md): addresses, and a view that names its owner.
  newsletter_request: 'C2',
  // The submission ids the box has seen, with their moment and no address, kept two days (hardening review
  // H5, P1-S3.1): read through its functions alone, under forced row security.
  newsletter_submission_seen: 'C2',
  saved_view: 'C2',
  // The chat's tickets, unread totals and reset requests are a person's; the state of a season's roster as
  // sent holds counts alone (docs/slices/P2-14.md).
  chat_ticket: 'C2',
  chat_roster_sync: 'C1',
  chat_unread: 'C2',
  chat_reset_request: 'C2',
  // A person's request to export or erase their data, and who closed it (docs/slices/P2-02.md).
  data_request: 'C2',
  // The data lifecycle (docs/slices/P4-02.md): the periods and the counts of runs name no one; an export of a
  // person's data and an erasure are a person's.
  retention_period: 'C1',
  retention_run: 'C1',
  data_export: 'C2',
  erasure: 'C2',
  // docs/slices/P4-06.md: a season's export holds its people's data; its deletion names who decided.
  season_export: 'C2',
  // docs/slices/P4-09.md: a pack names who asked it, and its list of files the receipts' merchants and teams.
  money_export_pack: 'C2',
  season_erasure: 'C2',
  // docs/slices/P4-07.md: what happened to a delegation names its assignment, and so two people.
  delegation_notice: 'C2',
  // docs/slices/P4-08.md: an assignment that became active names it, and so its person and its granter.
  role_activation_notice: 'C2',
  // Events and the personal feed links (docs/slices/P2-07.md): an event may name a team, a role, a region
  // and who made it; a feed link is a person's. Each is read by its row security.
  event: 'C2',
  calendar_feed_token: 'C2',
  // Testimonials, the gallery and the social posts (docs/slices/P2-09.md): a testimonial holds a person's
  // name, portrait, words and consent; a picture of the gallery shows people who can be recognised, and a
  // post's caption may name or tag them. All three are read by their row security.
  testimonial: 'C2',
  gallery_item: 'C2',
  // The photographs chosen for a season's pictures and the pictures drawn (docs/slices/P1-21.md): their rows
  // name pictures that show people. Both are read by their row security, the public ones through a view.
  season_photo: 'C2',
  season_picture: 'C2',
  // The public copies an erasure left to be deleted (0109_erased_public_files.sql): while the file stands, a name is
  // the address of somebody's photograph.
  erased_public_file: 'C2',
  social_post: 'C2',
  // The known churches and their spelling variants (docs/slices/P2-01.md): names of churches, no person.
  church: 'C1',
  church_alias: 'C1',
  // That a person took part in a season before the platform, as the import wrote it.
  participation: 'C2',
  // A person's ticks of a season's checklists and their acknowledgements of the rules (docs/slices/P2-06.md).
  checklist_state: 'C2',
  rules_ack: 'C2',
  // How an accepted person travels, and the state of their contribution (docs/slices/P2-04.md).
  travel_details: 'C2',
  contribution: 'C2',
  // The reminders of what an accepted person, or the parent of a minor, still has to do (0086_reminder.sql): what a
  // named person owes a season. Read and written through functions alone.
  reminder: 'C2',
  // Whom the organisation invited to a season, and for which one (0102_everyone.sql). No address stands in it.
  season_invitation: 'C2',
  // The money of a season (docs/slices/P3-01.md): the categories are the organisation's catalogue, no
  // person; a budget, its lines and allocations name who set them, an advance its leader, an expense its
  // author. Each is read by its row security.
  expense_category: 'C1',
  expense_category_hidden: 'C1',
  budget: 'C2',
  budget_line: 'C2',
  allocation: 'C2',
  cash_advance: 'C2',
  expense: 'C2',
  expense_revision: 'C2',
  expense_event: 'C2',
  // The photographs of receipts and what was read of them name who added them and are a person's spending
  // (docs/slices/P3-02.md); a register's merchant names a shop, no person.
  receipt_file: 'C2',
  receipt_extraction: 'C2',
  register_merchant: 'C1',
  // The keys of the writes a person's devices sent, with their labels and outcomes (docs/slices/P3-06.md).
  sync_write: 'C2',
  // A daily rate names no person: who entered or corrected one is the audit trail's (docs/slices/P3-03.md).
  // The conversion of an expense is read as its expense is, by row security.
  fx_rate: 'C1',
  expense_rate: 'C2',
  // A team's reconciliation and the close of a season's money name who confirmed, reviewed and closed them
  // (docs/slices/P3-04.md). Each is read by its row security.
  team_reconciliation: 'C2',
  season_money_close: 'C2',
  // A survey, the people it was sent to and their named answers (docs/slices/P3-07.md): an audience may
  // name people, and a response is a person's. Each is read by its row security.
  survey: 'C2',
  survey_assignment: 'C2',
  survey_response: 'C2',
};

/**
 * What a table of class C3 lacks to hold a sealed value (docs/slices/P0-10.md, decision 14): `key_id` and
 * `sealed`, both of which a row must have. Nothing when the table has both.
 */
export function sealColumnsMissing(
  columns: readonly { name: string; nullable: boolean }[],
): string[] {
  return ['key_id', 'sealed'].filter(
    (name) => !columns.some((column) => column.name === name && !column.nullable),
  );
}
