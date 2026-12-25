/**
 * Surveys as staff define, open, remind and close them (docs/slices/P3-07.md; SUR-01, SUR-02), in a context
 * made for `surveys.manage` that reaches the survey's season, which the database holds (`survey_manage`).
 * Each function takes the client of that context's transaction and refuses with a `SurveyError`.
 *
 * Opening fixes the version of the season's survey questions it asks and its people (choices 1 and 4), and
 * queues each an invitation; a reminder goes to those who have not sent their answers (choice 5).
 */
import { isId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { recordAccess, recordChange } from '@platform/db/records';
import {
  AUDIENCE_ROLES,
  AUDIENCE_STATUSES,
  type AudienceRole,
  type AudienceStatus,
} from '@platform/email/campaigns/campaigns';
import { sendTemplate, type SendSettings } from '@platform/email/templates/render';
import { type Definition, isCalendarDate } from '@platform/forms/definition';
import { formatDate } from '@platform/forms/format';
import { leaderEvaluation } from '@platform/forms/starters';
import {
  currentPublished,
  getDefinition,
  listVersions,
  openDraft,
  type Queryable as FormsClient,
  saveDraft,
  type StoredDefinition,
} from '@platform/forms/store';
import { charCount, normaliseText } from '@platform/forms/text';
import { isLocale, LOCALES, type Locale } from '@platform/i18n';

import { refusing, SurveyError } from './errors.ts';

export type SurveyState = 'draft' | 'open' | 'closed';

/** A text in the platform's languages, English always there. */
export type Translated = { en: string } & Partial<Record<Locale, string>>;

/** Who a survey is for (choice 3): every list may be empty. */
export interface SurveyAudience {
  statuses: AudienceStatus[];
  teams: string[];
  regions: string[];
  roles: AudienceRole[];
  people: string[];
}

export const EMPTY_SURVEY_AUDIENCE: SurveyAudience = {
  statuses: [],
  teams: [],
  regions: [],
  roles: [],
  people: [],
};

/** How a new survey starts: blank, or as the leader evaluation (SUR-01). */
export const SURVEY_STARTERS = ['blank', 'leader'] as const;
export type SurveyStarter = (typeof SURVEY_STARTERS)[number];

export interface Survey {
  id: string;
  season: string;
  seasonSlug: string;
  seasonName: Record<string, string>;
  seasonState: string;
  timeZone: string;
  /** The season's first and last day, `YYYY-MM-DD`: the mission days a note is for. */
  startsOn: string | null;
  endsOn: string | null;
  title: Translated;
  intro: Partial<Record<Locale, string>>;
  audience: SurveyAudience;
  dailyNotes: boolean;
  closesOn: string | null;
  state: SurveyState;
  /** The version of the season's survey questions it asks, once open. */
  formDefinition: string | null;
  questionsVersion: number | null;
  openedAt: Date | null;
  closedAt: Date | null;
  remindedAt: Date | null;
  reminders: number;
  version: number;
  createdAt: Date;
  /** Whether its closing day has passed, in the season's time zone. */
  ended: boolean;
  /** The people it was sent to, and how many sent their answers. */
  people: number;
  sent: number;
}

/** The most items of an audience's list and the longest texts, as the table holds them. */
const MOST_ITEMS = 200;
const TITLE_LONGEST = 120;
const INTRO_LONGEST = 1000;
/** The least time between two reminders (choice 5). */
const REMINDER_GAP_MS = 20 * 3_600_000;

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** The caller's connection, typed as the store of forms takes it; each query goes to it unchanged. */
function formsClient(client: Queryable): FormsClient {
  return {
    async query(text, values) {
      return (await client.query(text, values)) as { rows: unknown[]; rowCount: number | null };
    },
  };
}

function textsOf(value: unknown): Partial<Record<Locale, string>> {
  const texts: Partial<Record<Locale, string>> = {};
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    for (const [locale, text] of Object.entries(value)) {
      if (isLocale(locale) && typeof text === 'string') texts[locale] = text;
    }
  }
  return texts;
}

function namesOf(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

function listOf(value: unknown, key: string): string[] {
  if (typeof value !== 'object' || value === null) return [];
  const list: unknown = (value as Record<string, unknown>)[key];
  return Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : [];
}

function audienceOf(value: unknown): SurveyAudience {
  const known = <W extends string>(list: string[], words: readonly W[]): W[] =>
    list.filter((item): item is W => (words as readonly string[]).includes(item));
  return {
    statuses: known(listOf(value, 'statuses'), AUDIENCE_STATUSES),
    teams: listOf(value, 'teams'),
    regions: listOf(value, 'regions'),
    roles: known(listOf(value, 'roles'), AUDIENCE_ROLES),
    people: listOf(value, 'people'),
  };
}

function isState(value: string): value is SurveyState {
  return value === 'draft' || value === 'open' || value === 'closed';
}

interface Row {
  id: string;
  season_id: string;
  slug: string;
  season_name: unknown;
  season_state: string;
  time_zone: string;
  starts_on: string | null;
  ends_on: string | null;
  title: unknown;
  intro: unknown;
  audience: unknown;
  daily_notes: boolean;
  closes_on: string | null;
  state: string;
  form_definition_id: string | null;
  questions_version: number | null;
  opened_at: Date | null;
  closed_at: Date | null;
  reminded_at: Date | null;
  reminders: number;
  version: number;
  created_at: Date;
  ended: boolean;
  people: number;
  sent: number;
}

/** A survey with its season, as every reader of this module reads one; the counts by the context's rows. */
export const SURVEY_SELECT = `
  select s.id::text as id, s.season_id::text as season_id, se.slug, se.name as season_name,
         se.state as season_state, se.time_zone, se.starts_on::text as starts_on, se.ends_on::text as ends_on,
         s.title, s.intro, s.audience, s.daily_notes, s.closes_on::text as closes_on, s.state,
         s.form_definition_id::text as form_definition_id, f.version as questions_version, s.opened_at,
         s.closed_at, s.reminded_at, s.reminders, s.version, s.created_at,
         coalesce(s.closes_on < (now() at time zone se.time_zone)::date, false) as ended,
         (select count(*) from survey_assignment a where a.survey_id = s.id)::int as people,
         (select count(*) from survey_response r where r.survey_id = s.id and r.state = 'sent')::int as sent
    from survey s
    join season se on se.id = s.season_id
    left join form_definition f on f.id = s.form_definition_id`;

/** A row of `SURVEY_SELECT` as the module reads it. */
export function surveyOf(value: unknown): Survey {
  const row = value as Row;
  const title = textsOf(row.title);
  return {
    id: row.id,
    season: row.season_id,
    seasonSlug: row.slug,
    seasonName: namesOf(row.season_name),
    seasonState: row.season_state,
    timeZone: row.time_zone,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    title: { ...title, en: title.en ?? '' },
    intro: textsOf(row.intro),
    audience: audienceOf(row.audience),
    dailyNotes: row.daily_notes,
    closesOn: row.closes_on,
    state: isState(row.state) ? row.state : 'draft',
    formDefinition: row.form_definition_id,
    questionsVersion: row.questions_version,
    openedAt: row.opened_at,
    closedAt: row.closed_at,
    remindedAt: row.reminded_at,
    reminders: row.reminders,
    version: row.version,
    createdAt: row.created_at,
    ended: row.ended,
    people: row.people,
    sent: row.sent,
  };
}

/** The surveys the context reads, the newest first. */
export async function listSurveys(client: Queryable): Promise<Survey[]> {
  return rowsOf(await client.query(`${SURVEY_SELECT} order by s.created_at desc, s.id`)).map(
    surveyOf,
  );
}

/** One survey the context reads, or null. A text that is no id names none. */
export async function getSurvey(client: Queryable, id: string): Promise<Survey | null> {
  if (!isId(id)) return null;
  const [row] = rowsOf(await client.query(`${SURVEY_SELECT} where s.id = $1`, [id]));
  return row === undefined ? null : surveyOf(row);
}

/** The survey locked for a change, at the version the page read. */
async function lockedSurvey(
  client: Queryable,
  id: string,
  expected: number | null,
): Promise<Survey> {
  if (!isId(id)) throw new SurveyError('not_found');
  await client.query(`select id from survey where id = $1 for update`, [id]);
  const survey = await getSurvey(client, id);
  if (survey === null) throw new SurveyError('not_found');
  if (expected === null || survey.version !== expected) throw new SurveyError('stale');
  if (survey.seasonState === 'archived') throw new SurveyError('archived');
  return survey;
}

/** One line of a form's text of at most `longest` characters; empty is none. */
function oneText(value: unknown, longest: number, lines: boolean): string | undefined | null {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') return null;
  const normal = normaliseText(value, lines);
  if (!('text' in normal)) return null;
  if (normal.text === '') return undefined;
  return charCount(normal.text) <= longest ? normal.text : null;
}

/** What a survey's form gives, before it is written. */
export interface SurveyInput {
  title: Translated;
  intro: Partial<Record<Locale, string>>;
  audience: SurveyAudience;
  dailyNotes: boolean;
  closesOn: string | null;
}

/**
 * The fields of a survey's form, read and checked: a title per language (English required), an introduction
 * per language, the audience's lists, the notes per day and the closing day. `invalid` names each field at
 * fault: `title.en`, `intro.ro`, `teams`, `closesOn`.
 */
export function readSurveyInput(given: {
  title: Readonly<Partial<Record<Locale, unknown>>>;
  intro: Readonly<Partial<Record<Locale, unknown>>>;
  audience: Readonly<Record<keyof SurveyAudience, readonly unknown[]>>;
  dailyNotes: unknown;
  closesOn: unknown;
}): SurveyInput {
  const faults: string[] = [];
  const title: Partial<Record<Locale, string>> = {};
  const intro: Partial<Record<Locale, string>> = {};
  for (const locale of LOCALES) {
    const heading = oneText(given.title[locale], TITLE_LONGEST, false);
    if (heading === null) faults.push(`title.${locale}`);
    else if (heading !== undefined) title[locale] = heading;
    const words = oneText(given.intro[locale], INTRO_LONGEST, true);
    if (words === null) faults.push(`intro.${locale}`);
    else if (words !== undefined) intro[locale] = words;
  }
  if (title.en === undefined && !faults.includes('title.en')) faults.push('title.en');

  const ids = (field: 'teams' | 'regions' | 'people'): string[] => {
    const values = [...new Set(given.audience[field])];
    if (values.length > MOST_ITEMS || values.some((value) => !isId(value))) faults.push(field);
    return values.filter((value): value is string => isId(value)).map((id) => id.toLowerCase());
  };
  const words = <W extends string>(field: 'statuses' | 'roles', known: readonly W[]): W[] => {
    const values = [...new Set(given.audience[field])];
    if (values.some((value) => !(known as readonly unknown[]).includes(value))) faults.push(field);
    return values.filter((value): value is W => (known as readonly unknown[]).includes(value));
  };
  const audience: SurveyAudience = {
    statuses: words('statuses', AUDIENCE_STATUSES),
    teams: ids('teams'),
    regions: ids('regions'),
    roles: words('roles', AUDIENCE_ROLES),
    people: ids('people'),
  };

  let closesOn: string | null = null;
  if (given.closesOn !== undefined && given.closesOn !== null && given.closesOn !== '') {
    if (typeof given.closesOn === 'string' && isCalendarDate(given.closesOn)) {
      closesOn = given.closesOn;
    } else faults.push('closesOn');
  }
  const dailyNotes = given.dailyNotes === 'yes';

  if (faults.length > 0 || title.en === undefined) throw new SurveyError('invalid', faults);
  return { title: { ...title, en: title.en }, intro, audience, dailyNotes, closesOn };
}

/** An audience as the table keeps it: the lists that are not empty. */
function audienceJson(audience: SurveyAudience): string {
  return JSON.stringify(
    Object.fromEntries(
      (Object.entries(audience) as [string, readonly string[]][]).filter(
        ([, list]) => list.length > 0,
      ),
    ),
  );
}

/** Whether the season has any version of its survey questions, a draft included. */
async function hasQuestions(client: Queryable, season: string): Promise<boolean> {
  return (await listVersions(formsClient(client), season, 'survey')).length > 0;
}

/**
 * A new draft survey of a season with an English title. Started as the leader evaluation it is for the
 * season's team leaders, takes notes per day, and, when the season has no survey questions yet, opens their
 * draft filled with the leader evaluation's questions for the builder (SUR-01).
 */
export async function createSurvey(
  client: Queryable,
  input: { season: string; title: unknown; starter: unknown; person: string },
): Promise<string> {
  if (!isId(input.season)) throw new SurveyError('invalid', ['season']);
  const starter = SURVEY_STARTERS.find((each) => each === input.starter);
  const title = oneText(input.title, TITLE_LONGEST, false);
  const faults = [
    ...(title === undefined || title === null ? ['title.en'] : []),
    ...(starter === undefined ? ['starter'] : []),
  ];
  if (faults.length > 0 || title === undefined || title === null) {
    throw new SurveyError('invalid', faults);
  }
  const [season] = rowsOf<{ state: string }>(
    await client.query(`select state from season where id = $1`, [input.season]),
  );
  if (season === undefined) throw new SurveyError('invalid', ['season']);
  if (season.state === 'archived') throw new SurveyError('archived');
  const leader = starter === 'leader';
  const [row] = rowsOf<{ id: string }>(
    await refusing(async () =>
      client.query(
        `insert into survey (season_id, title, audience, daily_notes)
         values ($1, $2::jsonb, $3::jsonb, $4) returning id::text as id`,
        [
          input.season,
          JSON.stringify({ en: title }),
          leader ? JSON.stringify({ roles: ['team_leader'] }) : '{}',
          leader,
        ],
      ),
    ),
  );
  if (row === undefined) throw new SurveyError('not_found');
  await recordChange(client, {
    action: 'survey.create',
    entity: 'survey',
    entityId: row.id,
    fields: ['season_id', 'title', 'audience', 'daily_notes'],
  });
  if (leader && !(await hasQuestions(client, input.season))) {
    const draft = await openDraft(formsClient(client), {
      seasonId: input.season,
      kind: 'survey',
      personId: input.person,
    });
    await saveDraft(formsClient(client), { id: draft.id, definition: leaderEvaluation() });
  }
  return row.id;
}

/** Writes a draft's words, audience, notes and closing day, at the version read. */
export async function saveSurvey(
  client: Queryable,
  input: { id: string; expected: number | null; values: SurveyInput },
): Promise<void> {
  const survey = await lockedSurvey(client, input.id, input.expected);
  if (survey.state !== 'draft') throw new SurveyError('not_draft');
  const { values } = input;
  await refusing(async () =>
    client.query(
      `update survey
          set title = $2::jsonb, intro = $3::jsonb, audience = $4::jsonb, daily_notes = $5,
              closes_on = $6::date, version = version + 1
        where id = $1`,
      [
        survey.id,
        JSON.stringify(values.title),
        JSON.stringify(values.intro),
        audienceJson(values.audience),
        values.dailyNotes,
        values.closesOn,
      ],
    ),
  );
  await recordChange(client, {
    action: 'survey.save',
    entity: 'survey',
    entityId: survey.id,
    fields: ['title', 'intro', 'audience', 'daily_notes', 'closes_on'],
  });
}

/** Moves the closing day of an open survey, at the version read: today or later. */
export async function extendSurvey(
  client: Queryable,
  input: { id: string; expected: number | null; closesOn: unknown },
): Promise<void> {
  const survey = await lockedSurvey(client, input.id, input.expected);
  if (survey.state !== 'open') throw new SurveyError('not_open');
  const closesOn = input.closesOn;
  if (typeof closesOn !== 'string' || !isCalendarDate(closesOn)) {
    throw new SurveyError('invalid', ['closesOn']);
  }
  const changed = await refusing(async () =>
    client.query(
      `update survey s set closes_on = $2::date, version = s.version + 1
         from season se
        where s.id = $1 and se.id = s.season_id
          and $2::date >= (now() at time zone se.time_zone)::date
        returning s.id`,
      [survey.id, closesOn],
    ),
  );
  if (rowsOf(changed).length !== 1) throw new SurveyError('invalid', ['closesOn']);
  await recordChange(client, {
    action: 'survey.extend',
    entity: 'survey',
    entityId: survey.id,
    fields: ['closes_on'],
  });
}

/** Removes a draft survey, at the version read. */
export async function removeSurvey(
  client: Queryable,
  input: { id: string; expected: number | null },
): Promise<void> {
  const survey = await lockedSurvey(client, input.id, input.expected);
  if (survey.state !== 'draft') throw new SurveyError('not_draft');
  await refusing(async () => client.query(`delete from survey where id = $1`, [survey.id]));
  await recordChange(client, { action: 'survey.remove', entity: 'survey', entityId: survey.id });
}

/** A person an audience reaches now, as the page draws them before opening. */
export interface AudienceMember {
  person: string;
  givenName: string;
  familyName: string;
  team: string | null;
  teamName: string | null;
  /** They are in a team that is still a secret: all that is said of it here. */
  placed: boolean;
  /** Whether the person has a verified address an invitation can go to. */
  reachable: boolean;
}

interface AudienceRow {
  person: string;
  given_name: string;
  family_name: string;
  locale: string;
  email: string | null;
  team: string | null;
  team_name: string | null;
  placed: boolean;
  /** They have not opened the team the survey is for, so nothing is sent to them now; never drawn. */
  waits: boolean;
}

async function audienceRows(client: Queryable, id: string): Promise<AudienceRow[]> {
  return rowsOf<AudienceRow>(
    await client.query(
      `select person::text as person, given_name, family_name, locale, email, team::text as team,
              team_name, placed, waits
         from survey_audience($1)`,
      [id],
    ),
  );
}

/** Who a survey's audience reaches now (`survey_audience`), by family name: a read of personal data. */
export async function readAudienceMembers(
  client: Queryable,
  id: string,
): Promise<AudienceMember[]> {
  if (!isId(id)) return [];
  const rows = await audienceRows(client, id);
  await recordAccess(client, {
    kind: 'read',
    subject: 'survey_audience',
    filter: { survey: id },
    rowCount: rows.length,
  });
  return rows.map((row) => ({
    person: row.person,
    givenName: row.given_name,
    familyName: row.family_name,
    team: row.team,
    teamName: row.team_name,
    placed: row.placed,
    reachable: row.email !== null,
  }));
}

/** A person or a team an audience may pick. */
export interface Pickable {
  id: string;
  name: string;
}

/** Everyone in the survey's season, by name (`survey_people`). */
export async function readPeople(client: Queryable, id: string): Promise<Pickable[]> {
  if (!isId(id)) return [];
  return rowsOf<{ person: string; given_name: string; family_name: string }>(
    await client.query(
      `select person::text as person, given_name, family_name from survey_people($1)`,
      [id],
    ),
  ).map((row) => ({ id: row.person, name: `${row.given_name} ${row.family_name}` }));
}

/** A team an audience may pick, and whether it is out or still a secret. */
export interface PickableTeam extends Pickable {
  out: boolean;
}

/** The teams of the survey's season (`survey_teams`). */
export async function readTeams(client: Queryable, id: string): Promise<PickableTeam[]> {
  if (!isId(id)) return [];
  return rowsOf<{ team: string; name: string; is_out: boolean }>(
    await client.query(`select team::text as team, name, is_out from survey_teams($1)`, [id]),
  ).map((row) => ({ id: row.team, name: row.name, out: row.is_out }));
}

/** Refuses an audience that names a team that is still a secret (`secret_team`): nobody sends a survey to it. */
export async function refuseSecretTeams(
  client: Queryable,
  id: string,
  audience: Pick<SurveyAudience, 'teams'>,
): Promise<void> {
  if (audience.teams.length === 0) return;
  const teams = await readTeams(client, id);
  if (teams.some((team) => !team.out && audience.teams.includes(team.id))) {
    throw new SurveyError('secret_team', ['teams']);
  }
}

/** What the questions of a survey are: the version it asks, or for a draft the one it would ask now. */
export interface SurveyQuestions {
  asked: StoredDefinition | null;
  /** Whether the season's survey questions have a draft not yet published. */
  drafted: boolean;
}

export async function surveyQuestions(client: Queryable, survey: Survey): Promise<SurveyQuestions> {
  const versions = await listVersions(formsClient(client), survey.season, 'survey');
  const drafted = versions.some((version) => version.status === 'draft');
  const asked =
    survey.formDefinition === null
      ? await currentPublished(formsClient(client), survey.season, 'survey')
      : await getDefinition(formsClient(client), survey.formDefinition);
  return { asked, drafted };
}

/** Whether a survey can ask these questions: no sensitive and no file question (choice 2). */
export function unsupportedQuestions(definition: Definition): string[] {
  return definition.questions
    .filter((question) => question.class === 'C3' || question.type === 'file')
    .map((question) => question.key);
}

/** A season's name in a language, falling to English, then to its slug. */
function seasonText(survey: Survey, locale: Locale): string {
  return survey.seasonName[locale] ?? survey.seasonName['en'] ?? survey.seasonSlug;
}

/** What opening or reminding did. */
export interface Sent {
  /** The people it was sent to, or reminded. */
  people: number;
  /** The emails queued. */
  emailed: number;
  /** The people without a verified address: they find it in the portal all the same. */
  unreachable: number;
}

/**
 * Opens a draft at the version read: its closing day today or later, the season's survey questions
 * published and supported, an audience that reaches someone. Fixes the version and the people with their
 * team, and queues each an invitation (`survey.invitation`) with its button to `href`.
 */
export async function openSurvey(
  client: Queryable,
  input: { id: string; expected: number | null; href: string; settings: SendSettings },
): Promise<Sent> {
  const survey = await lockedSurvey(client, input.id, input.expected);
  if (survey.state !== 'draft') throw new SurveyError('not_draft');
  if (survey.closesOn === null) throw new SurveyError('invalid', ['closesOn']);
  const [today] = rowsOf<{ passed: boolean }>(
    await client.query(`select $1::date < (now() at time zone $2)::date as passed`, [
      survey.closesOn,
      survey.timeZone,
    ]),
  );
  if (today?.passed !== false) throw new SurveyError('invalid', ['closesOn']);
  const current = await currentPublished(formsClient(client), survey.season, 'survey');
  if (current === null || current.definition.questions.length === 0) {
    throw new SurveyError('no_questions');
  }
  if (unsupportedQuestions(current.definition).length > 0) {
    throw new SurveyError('unsupported_question');
  }
  await refuseSecretTeams(client, survey.id, survey.audience);
  const people = await audienceRows(client, survey.id);
  if (people.length === 0) throw new SurveyError('no_audience');

  await refusing(async () =>
    client.query(
      `update survey set state = 'open', form_definition_id = $2, version = version + 1 where id = $1`,
      [survey.id, current.id],
    ),
  );
  await recordChange(client, {
    action: 'survey.open',
    entity: 'survey',
    entityId: survey.id,
    fields: ['state', 'form_definition_id'],
  });
  await recordAccess(client, {
    kind: 'read',
    subject: 'survey_audience',
    filter: { survey: survey.id },
    rowCount: people.length,
  });

  let emailed = 0;
  for (const person of people) {
    await refusing(async () =>
      client.query(
        `insert into survey_assignment (survey_id, season_id, person_id, invited_at)
         values ($1, $2, $3, case when $4 then now() end)`,
        [survey.id, survey.season, person.person, person.email !== null],
      ),
    );
    // Whoever has not opened the team it is for is told by their own press. The day stands on their row all the same:
    // the list of the answers would say otherwise who has not opened theirs.
    if (person.email === null || person.waits) continue;
    const locale: Locale = isLocale(person.locale) ? person.locale : 'en';
    await sendTemplate(
      client,
      {
        key: 'survey.invitation',
        recipient: person.email,
        locale,
        seasonId: survey.season,
        values: {
          givenName: person.given_name,
          survey: survey.title[locale] ?? survey.title.en,
          due: formatDate(survey.closesOn, locale),
          season: seasonText(survey, locale),
          organisation: input.settings.orgName,
        },
        action: { href: input.href },
      },
      input.settings,
    );
    emailed += 1;
  }
  return { people: people.length, emailed, unreachable: people.length - emailed };
}

/**
 * Queues a reminder (`survey.reminder`) to everyone of an open survey who has not sent their answers, at the
 * version read: not after its closing day, and not within 20 hours of the last one (choice 5).
 */
export async function remindSurvey(
  client: Queryable,
  input: {
    id: string;
    expected: number | null;
    href: string;
    settings: SendSettings;
    now?: Date;
  },
): Promise<Sent> {
  const survey = await lockedSurvey(client, input.id, input.expected);
  if (survey.state !== 'open') throw new SurveyError('not_open');
  if (survey.ended || survey.closesOn === null) throw new SurveyError('closed');
  const now = input.now ?? new Date();
  if (survey.remindedAt !== null && now.getTime() - survey.remindedAt.getTime() < REMINDER_GAP_MS) {
    throw new SurveyError('too_soon');
  }
  const recipients = rowsOf<{
    assignment: string;
    given_name: string;
    locale: string;
    email: string | null;
  }>(
    await client.query(
      `select assignment::text as assignment, given_name, locale, email
         from survey_reminder_recipients($1)`,
      [survey.id],
    ),
  );
  let emailed = 0;
  for (const recipient of recipients) {
    if (recipient.email === null) continue;
    const locale: Locale = isLocale(recipient.locale) ? recipient.locale : 'en';
    await sendTemplate(
      client,
      {
        key: 'survey.reminder',
        recipient: recipient.email,
        locale,
        seasonId: survey.season,
        values: {
          givenName: recipient.given_name,
          survey: survey.title[locale] ?? survey.title.en,
          due: formatDate(survey.closesOn, locale),
          season: seasonText(survey, locale),
          organisation: input.settings.orgName,
        },
        action: { href: input.href },
      },
      input.settings,
    );
    await client.query(`update survey_assignment set reminded_at = now() where id = $1`, [
      recipient.assignment,
    ]);
    emailed += 1;
  }
  await refusing(async () =>
    client.query(
      `update survey set reminded_at = now(), reminders = reminders + 1, version = version + 1
        where id = $1`,
      [survey.id],
    ),
  );
  await recordChange(client, {
    action: 'survey.remind',
    entity: 'survey',
    entityId: survey.id,
    fields: ['reminded_at', 'reminders'],
  });
  return { people: recipients.length, emailed, unreachable: recipients.length - emailed };
}

/** Closes an open survey at the version read: no answer is taken after it. */
export async function closeSurvey(
  client: Queryable,
  input: { id: string; expected: number | null },
): Promise<void> {
  const survey = await lockedSurvey(client, input.id, input.expected);
  if (survey.state !== 'open') throw new SurveyError('not_open');
  await refusing(async () =>
    client.query(`update survey set state = 'closed', version = version + 1 where id = $1`, [
      survey.id,
    ]),
  );
  await recordChange(client, {
    action: 'survey.close',
    entity: 'survey',
    entityId: survey.id,
    fields: ['state'],
  });
}
