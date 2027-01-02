// A list of choices made of states never says the same words twice: two rows with one name are two answers nobody can
// tell apart. "Someone else" of a new message and the audience of a survey took the words an applicant is told, in which
// a submitted application and one in review are both "Sent" on purpose. Each list is read here as its screen makes it,
// in the three languages, and the applicant's words are kept to the applicant's own pages.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { describe, expect, test } from 'vitest';

import { PERSON_SOURCES, PERSON_STATES } from '@platform/apply/people/directory';
import { EVERYONE_GROUPS } from '@platform/apply/people/everyone';
import { COLUMNS } from '@platform/apply/staff/columns';
import { exportColumns } from '@platform/apply/staff/export';
import { AGE_BANDS, FLAGS, GROUPS, STATUSES, type View } from '@platform/apply/staff/view';
import { CONTRIBUTION_STATES } from '@platform/apply/trip/contributions';
import { MEETINGS, TRANSPORTS } from '@platform/apply/trip/travel';
import { AUDIENCE_ROLES } from '@platform/email/campaigns/campaigns';
import { LOCALES, translator, type Translate } from '@platform/i18n';
import { RESOURCE_KINDS } from '@platform/resources/input';
import { DOCUMENTS, EXPENSE_STATES, PAID_FROM } from '@platform/season/finance/expenses';
import { TASK_STATES } from '@platform/season/tasks/input';
import { FUNCTIONS } from '@platform/season/teams/input';

import {
  ageBandName,
  columnName,
  flagName,
  statusName,
} from '../src/components/applications/words.ts';
import { roleText, WHOM_WORDS } from '../src/components/campaigns/words.ts';
import { CHIPS } from '../src/components/finance/contributions/words.ts';
import {
  documentText,
  paidText,
  stateText as expenseState,
} from '../src/components/finance/words.ts';
import { sourceName, stateName } from '../src/components/people/words.ts';
import { KIND_WORDS } from '../src/components/resource-editor/list.ts';
import { AUDIENCE_FIELDS, audienceGroups } from '../src/components/surveys/audience.ts';
import type { SurveyPage } from '../src/components/surveys/load.ts';
import { stateText as taskState } from '../src/components/tasks/words.ts';
import { functionText } from '../src/components/teams/words.ts';
import {
  meetingText,
  stateText as contributionState,
  transportText,
} from '../src/components/trip/words.ts';

const SOURCES = new URL('../src', import.meta.url).pathname;

const sources = (readdirSync(SOURCES, { recursive: true }) as string[])
  .filter((file) => /\.(?:astro|ts)$/.test(file))
  .map((file) => ({ file, text: readFileSync(join(SOURCES, file), 'utf8') }));

/** A survey with nobody and nothing picked: its groups of choices are those every season has. */
const SURVEY = {
  survey: { audience: Object.fromEntries(AUDIENCE_FIELDS.map((field) => [field, []])) },
  teams: [],
  regions: [],
  people: [],
} as unknown as SurveyPage;

/** The lists, each as the screen that draws it makes its words. */
const LISTS: Readonly<Record<string, (t: Translate) => readonly string[]>> = {
  'the states of an application': (t) => STATUSES.map((status) => statusName(t, status)),
  'the groups of the applications': (t) => [
    t('applications.list.everyone'),
    ...GROUPS.map((group) => t(`applications.list.${group}`)),
  ],
  'the columns of the applications': (t) => COLUMNS.map(({ key }) => columnName(t, key)),
  'the flags': (t) => FLAGS.map((flag) => flagName(t, flag)),
  'the ages': (t) => AGE_BANDS.map((band) => ageBandName(t, band)),
  'the groups of all people': (t) => [
    t('applications.list.everyone'),
    ...EVERYONE_GROUPS.map((group) => t(`everyone.group.${group}`)),
  ],
  'the states of a person': (t) => PERSON_STATES.map((state) => stateName(t, state)),
  'where a person comes from': (t) => PERSON_SOURCES.map((source) => sourceName(t, source)),
  'to whom a message goes': (t) => Object.values(WHOM_WORDS).map((key) => t(key)),
  'the roles of an audience': (t) => AUDIENCE_ROLES.map((role) => roleText(t, role)),
  'the states of a contribution': (t) =>
    CONTRIBUTION_STATES.map((state) => contributionState(t, state)),
  'the chips of the contributions': (t) => Object.values(CHIPS).map((key) => t(key)),
  'the states of an expense': (t) => EXPENSE_STATES.map((state) => expenseState(t, state)),
  'the documents of an expense': (t) => DOCUMENTS.map((each) => documentText(t, each)),
  'what an expense was paid from': (t) => PAID_FROM.map((each) => paidText(t, each)),
  'the states of a task': (t) => TASK_STATES.map((state) => taskState(t, state)),
  'the functions in a team': (t) => FUNCTIONS.map((each) => functionText(t, each)),
  'how somebody travels': (t) => TRANSPORTS.map((each) => transportText(t, each)),
  'how somebody is met': (t) => MEETINGS.map((each) => meetingText(t, each)),
  'the kinds of a material': (t) => RESOURCE_KINDS.map((kind) => t(KIND_WORDS[kind])),
};

/** The words a list says more than once, as an eye reads them: a capital does not tell two rows apart. */
function twins(words: readonly string[]): string[] {
  const read = words.map((word) => word.trim().toLowerCase());
  return read.filter((word, at) => read.indexOf(word) !== at);
}

describe.each(LOCALES)('a list of choices in %s', (locale) => {
  const t = translator(locale);

  test.each(Object.keys(LISTS))('%s: no two alike', (name) => {
    const words = LISTS[name]?.(t) ?? [];
    expect(words.length).toBeGreaterThan(1);
    expect(twins(words)).toEqual([]);
  });

  test('the audience of a survey: no two alike, and a state by the name the office gives it', () => {
    const groups = audienceGroups(t, locale, SURVEY);
    expect(groups.map(({ name }) => name)).toEqual(['roles', 'statuses']);
    for (const { options } of groups) expect(twins(options.map(({ label }) => label))).toEqual([]);
    expect(groups[1]?.options.map(({ label }) => label)).toEqual(
      STATUSES.map((status) => statusName(t, status)),
    );
  });

  test('the columns of an export: no two alike', async () => {
    // Over every season the columns are the form's own, and no database is asked.
    const columns = await exportColumns({} as never, {} as View, locale);
    expect(twins(columns.map(({ header }) => header))).toEqual([]);
  });
});

test("the words an applicant is told of a state are said on the applicant's own pages alone", () => {
  const users = sources
    .filter(({ text }) =>
      /import \{[^}]*\bSTATUS\b[^}]*\} from '[^']*application\/words\.ts'/.test(text),
    )
    .map(({ file }) => relative('.', file));
  expect(users.sort()).toEqual([
    'components/apply/one/Applications.astro',
    'components/notifications/words.ts',
    'components/portal/SeasonCard.astro',
  ]);
});
