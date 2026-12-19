// docs/hardening.md, review H4, P3-07.4: the export of a survey's results read no `?team=`, so the download of
// a results page narrowed to one team held the named answers and notes of every team. The route now passes the
// page's team to the sheet, and names the file after it.
//
// The sheet and the transaction are stand-ins: what is checked is the team the route asks the sheet for. Every
// id is invented.
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { resultsSheet, type SheetWords } from '@platform/season/surveys/results';
import type { APIContext } from 'astro';

import { GET } from '../src/pages/admin/surveys/[survey]/export.ts';

vi.mock('@platform/season/surveys/results', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, resultsSheet: vi.fn() };
});

vi.mock('../src/staff.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    asStaff: (
      _pool: unknown,
      _actor: unknown,
      _permission: unknown,
      work: (client: unknown) => unknown,
    ) => work({}),
  };
});

const SURVEY = '5eed0307-0000-4000-8000-000000000001';
const TEAM_A = '5eed0307-0000-4000-8000-0000000000a1';

function contextOf(query: string): APIContext {
  const who = PERSONAS.find((each) => each.name === 'coordinator of the organisation');
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error('The harness has no coordinator');
  const url = new URL(`https://app.example.org/admin/surveys/${SURVEY}/export${query}`);
  return {
    url,
    params: { survey: SURVEY },
    request: new Request(url, { headers: { 'accept-language': 'en' } }),
    cookies: { get: () => undefined },
    locals: {
      requestId: 'example-request-id',
      access: { actor },
      services: () => ({ pool: {} }),
    },
  } as unknown as APIContext;
}

/** The team the route asked the sheet for. */
function askedTeam(): unknown {
  const call = vi.mocked(resultsSheet).mock.calls[0];
  return (call?.[2] as { team?: unknown; words: SheetWords } | undefined)?.team;
}

beforeEach(() => {
  vi.mocked(resultsSheet).mockImplementation((_client, _id, options) =>
    Promise.resolve({
      survey: { id: SURVEY, seasonSlug: 'season-example' },
      team: options.team ?? null,
      sheet: { name: 'Results', columns: [{ header: 'Family name', width: 20 }], rows: [] },
    } as unknown as Awaited<ReturnType<typeof resultsSheet>>),
  );
});

describe("the export asks the sheet for the results page's team (P3-07.4)", () => {
  test("a page's team is passed to the sheet, and the file is named after it", async () => {
    const response = await GET(contextOf(`?format=csv&team=${TEAM_A.toUpperCase()}`));

    expect(response.status).toBe(200);
    expect(askedTeam()).toBe(TEAM_A);
    expect(response.headers.get('content-disposition')).toContain(`-${TEAM_A.slice(0, 8)}.csv`);
  });

  test('`none` is passed as it is', async () => {
    await GET(contextOf('?format=csv&team=none'));

    expect(askedTeam()).toBe('none');
  });

  test('without a team, or with one that is no id, every team is asked (the controls)', async () => {
    await GET(contextOf('?format=csv'));
    await GET(contextOf('?format=csv&team=everyone'));

    const teams = vi.mocked(resultsSheet).mock.calls.map((call) => call[2].team);
    expect(teams).toEqual([null, null]);
  });
});
