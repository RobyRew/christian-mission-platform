/**
 * The sheet of a survey's results (packages/season/src/surveys/results.ts, resultsSheet). docs/hardening.md,
 * review H4, P3-07.4: the sheet held every team whatever the results page showed, so the download of a page
 * narrowed to one team gave the named answers and notes of every team. `team` narrows the sheet's rows, and
 * the export is recorded with it.
 *
 * The survey's read is a stand-in, and the transaction answers the respondents and records what is written to
 * it. Every name and id is invented.
 */
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { resultsSheet, type SheetWords } from '../src/surveys/results.ts';
import { getSurvey, type Survey } from '../src/surveys/surveys.ts';

vi.mock('../src/surveys/surveys.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, getSurvey: vi.fn() };
});

const SURVEY = '5eed0307-0000-4000-8000-000000000001';
const TEAM_A = '5eed0307-0000-4000-8000-0000000000a1';
const TEAM_B = '5eed0307-0000-4000-8000-0000000000b1';

const RESPONDENTS = [
  { family: 'Alder', given: 'Ana', team: TEAM_A, teamName: 'Team Lantern' },
  { family: 'Birch', given: 'Bo', team: TEAM_B, teamName: 'Team Harbour' },
  { family: 'Cedar', given: 'Cai', team: null, teamName: null },
].map((each, index) => ({
  assignment: `5eed0307-0000-4000-8000-00000000010${String(index)}`,
  person: `5eed0307-0000-4000-8000-00000000020${String(index)}`,
  given_name: each.given,
  family_name: each.family,
  team: each.team,
  team_name: each.teamName,
  invited_at: null,
  reminded_at: null,
  state: null,
  sent_at: null,
}));

const WORDS: SheetWords = {
  sheet: 'Results',
  familyName: 'Family name',
  givenName: 'Given name',
  team: 'Team',
  stateHead: 'State',
  state: (state) => state,
  sentAt: 'Sent',
  day: (day) => day,
};

/** A transaction that answers the survey's respondents and keeps the records of access written to it. */
function clientOf(records: unknown[][]) {
  return {
    query: (text: string, values?: unknown[]) => {
      if (text.includes('from survey_respondents($1)')) {
        return Promise.resolve({ rows: RESPONDENTS });
      }
      if (text.includes('insert into data_access_event')) {
        records.push(values ?? []);
        return Promise.resolve({ rows: [] });
      }
      return Promise.reject(new Error(`Unexpected statement: ${text}`));
    },
  };
}

/** The family names of a sheet's rows. */
function familiesOf(rows: readonly (readonly unknown[])[]): unknown[] {
  return rows.map((row) => (row[0] as { value: string } | null)?.value);
}

/** The filter of the export's record. */
function exportFilter(records: unknown[][]): unknown {
  const found = records.find((each) => each[0] === 'export');
  return found === undefined ? undefined : JSON.parse(String(found[2]));
}

beforeEach(() => {
  vi.mocked(getSurvey).mockResolvedValue({
    id: SURVEY,
    seasonSlug: 'season-example',
    formDefinition: null,
    dailyNotes: false,
    startsOn: null,
    endsOn: null,
  } as unknown as Survey);
});

describe("the sheet holds the results page's team (P3-07.4)", () => {
  test("a team of the survey gives that team's rows alone, and the record names the team", async () => {
    const records: unknown[][] = [];

    const { sheet, team } = await resultsSheet(clientOf(records), SURVEY, {
      locale: 'en',
      words: WORDS,
      ownTeams: [],
      team: TEAM_A,
    });

    expect(team).toBe(TEAM_A);
    expect(familiesOf(sheet.rows)).toEqual(['Alder']);
    expect(exportFilter(records)).toEqual({ survey: SURVEY, team: TEAM_A });
  });

  test('`none` gives the rows of the people in no team', async () => {
    const { sheet, team } = await resultsSheet(clientOf([]), SURVEY, {
      locale: 'en',
      words: WORDS,
      ownTeams: [],
      team: 'none',
    });

    expect(team).toBe('none');
    expect(familiesOf(sheet.rows)).toEqual(['Cedar']);
  });

  test('no team, or a team the survey does not have, gives every team (the controls)', async () => {
    const records: unknown[][] = [];
    const every = await resultsSheet(clientOf(records), SURVEY, {
      locale: 'en',
      words: WORDS,
      ownTeams: [],
    });
    const other = await resultsSheet(clientOf([]), SURVEY, {
      locale: 'en',
      words: WORDS,
      ownTeams: [],
      team: '5eed0307-0000-4000-8000-0000000000c1',
    });

    expect(familiesOf(every.sheet.rows)).toEqual(['Alder', 'Birch', 'Cedar']);
    expect(every.team).toBeNull();
    expect(exportFilter(records)).toEqual({ survey: SURVEY });
    expect(familiesOf(other.sheet.rows)).toEqual(['Alder', 'Birch', 'Cedar']);
  });
});
