/**
 * What the leader of a team has on its page and nobody else (src/pages/team/index.astro, src/pages/team/day.astro,
 * src/components/leader; docs/slices/P1-22.md, 3.11 and 3.13): the numbers of their people, the note of the day, and the
 * health of the team, which a press alone opens. The rules of the database are in packages/db/test/leader-day and
 * packages/apply/test/leader-health; here its readers are stand-ins which say what reached them, and the roles are those
 * of the access harness. Every name, number and need is invented.
 */
import type { TeamHealth } from '@platform/apply/staff/sensitive';
import { readTeamHealth } from '@platform/apply/staff/sensitive';
import type { AccessContext, Actor } from '@platform/core/access/authorize';
import { PLACES } from '@platform/core/access/harness';
import type * as ContextOf from '@platform/db/context';
import type { Locale } from '@platform/i18n';
import type { DayForm, DayNote, DayRefusal, TeamDays } from '@platform/season/teams/day';
import { readTeamPhones } from '@platform/season/teams/phones';
import type { OwnTeam } from '@platform/season/teams/portal';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type * as LoadOf from '../src/components/reveal/load.ts';
import type * as KeysOf from '../src/keys.ts';
import DayPage from '../src/pages/team/day.astro';
import TeamPage from '../src/pages/team/index.astro';
import type * as PersonOf from '../src/portal/person.ts';
import { door, ROSTER, team, teamPage } from './reveal-seasons.ts';
import { elementOf, linksOf, wordsOf } from './support/queue-world.ts';
import {
  actorNamed,
  GOER,
  LEADER,
  personOf,
  shellLocals,
  type Someone,
} from './support/shell-world.ts';

const world = vi.hoisted(
  (): {
    who: unknown;
    page: unknown;
    days: unknown;
    /** What the clock of the season says to the card that is drawn alone. */
    season: { time_zone: string; at: Date }[];
    /** The contexts something was read in, by what they were made for. */
    contexts: { actor?: { purpose: string; teams: string[]; conditions: string[] } }[];
    saved: unknown[];
    refusal: string | null;
    keys: boolean;
  } => ({
    who: undefined,
    page: undefined,
    days: { open: null, notes: [] },
    season: [],
    contexts: [],
    saved: [],
    refusal: null,
    keys: true,
  }),
);

vi.mock('@platform/db/context', async (importOriginal) => {
  const actual = await importOriginal<typeof ContextOf>();
  return {
    ...actual,
    withContext: (_: unknown, context: never, work: (client: unknown) => unknown) => {
      world.contexts.push(context);
      return Promise.resolve(work({ query: () => Promise.resolve({ rows: world.season }) }));
    },
  };
});
vi.mock('../src/portal/person.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof PersonOf>();
  return { ...actual, portalPerson: () => Promise.resolve(personOf(world.who as Someone)) };
});
vi.mock('../src/components/reveal/load.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof LoadOf>();
  return { ...actual, loadTeamDoor: () => Promise.resolve(world.page) };
});
vi.mock('../src/keys.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof KeysOf>();
  return {
    ...actual,
    appKeyRing: () => (world.keys ? { ring: () => Promise.resolve({}) } : undefined),
  };
});
vi.mock('@platform/season/teams/phones', () => ({ readTeamPhones: vi.fn() }));
vi.mock('@platform/season/teams/day', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    readOwnDays: () => Promise.resolve(world.days),
    saveDayNote: (_: unknown, form: unknown) => {
      world.saved.push(form);
      return Promise.resolve(world.refusal);
    },
  };
});
vi.mock('@platform/apply/staff/sensitive', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, readTeamHealth: vi.fn() };
});

const ORIGIN = 'https://app.example.org';
const OWN = ROSTER.map((entry, index) => ({ ...entry, own: index === 0 }));
const [IRIS, MIRIAM, SARA, ANDREI, OLGA] = OWN as [
  (typeof OWN)[number],
  (typeof OWN)[number],
  (typeof OWN)[number],
  (typeof OWN)[number],
  (typeof OWN)[number],
];
/** 21:00 on the third day of the mission, where the season is. */
const EVENING = new Date('2027-08-04T18:00:00Z');
const PHONES = new Map(OWN.map((entry, index) => [entry.person, `+4070000010${String(index)}`]));

const HEALTH: TeamHealth[] = [
  { person: MIRIAM.person, answers: { hasNeeds: true, allergies: 'Walnuts and hazelnuts' } },
  {
    person: SARA.person,
    answers: { hasNeeds: true, needs: 'An inhaler at night', diet: 'No pork' },
  },
  { person: ANDREI.person, answers: { hasNeeds: false } },
  { person: OLGA.person, answers: null },
  ...OWN.slice(5).map((entry) => ({ person: entry.person, answers: { hasNeeds: false } })),
];
const NEEDS = ['Walnuts', 'inhaler', 'No pork'];

const secondFactor = (who: Someone): Actor => ({ ...actorNamed(who.persona), secondFactor: true });
const ASSISTANT: Someone = { ...LEADER, persona: 'assistant leader of team A' };

/** The page of team A for `who`, whose function in it is `part`. */
function pageOf(who: Someone, over: Partial<OwnTeam> = {}, state = 'in_mission') {
  const own = team({
    team: PLACES.teamA,
    function: 'leader',
    roster: OWN,
    ...over,
    season: {
      id: PLACES.seasonA,
      slug: 'example-summer',
      name: { en: 'Example Summer 2027' },
      state: state as OwnTeam['season']['state'],
    },
  });
  return teamPage(door({ state: 'open', now: EVENING }), {
    teams: [own],
    actor: secondFactor(who),
  });
}

interface Drawn {
  status: number;
  headers: Headers;
  body: string;
  led: string | undefined;
}

async function draw(
  page: unknown,
  path: string,
  { who = LEADER, form, locale = 'en' }: { who?: Someone; form?: object; locale?: Locale } = {},
): Promise<Drawn> {
  world.who = who;
  const url = new URL(path, ORIGIN);
  if (locale !== 'en') url.searchParams.set('lang', locale);
  const locals = shellLocals(who);
  const body =
    form === undefined ? undefined : new URLSearchParams(Object.entries(form)).toString();
  const container = await AstroContainer.create();
  const answer = await container.renderToResponse(
    page as never,
    {
      request: new Request(
        url,
        body === undefined
          ? undefined
          : {
              method: 'POST',
              body,
              headers: {
                'content-type': 'application/x-www-form-urlencoded',
                'content-length': String(Buffer.byteLength(body)),
                origin: ORIGIN,
              },
            },
      ),
      routePattern: url.pathname,
      locals,
      partial: false,
    } as never,
  );
  return {
    status: answer.status,
    headers: answer.headers,
    body: await answer.text(),
    led: locals.seeOther,
  };
}
const see = (more: Parameters<typeof draw>[2] = {}): Promise<Drawn> =>
  draw(TeamPage, '/team', more);
const press = (more: object = {}, who = LEADER): Promise<Drawn> =>
  draw(TeamPage, '/team', { who, form: { action: 'health.open', team: PLACES.teamA, ...more } });

/** The contexts made for one permission: what was asked of the database under it. */
const madeFor = (purpose: string): Partial<AccessContext>[] =>
  world.contexts.flatMap(({ actor }) => (actor?.purpose === purpose ? [actor] : []));
const health = (body: string): string => elementOf(body, 'section', 'id="team-health"');
const card = (body: string): string => elementOf(body, 'section', 'id="team-day"');

beforeEach(() => {
  world.page = pageOf(LEADER);
  world.days = { open: null, notes: [] } satisfies TeamDays;
  world.season = [];
  world.contexts = [];
  world.saved = [];
  world.refusal = null;
  world.keys = true;
  vi.mocked(readTeamPhones).mockReset().mockResolvedValue(PHONES);
  vi.mocked(readTeamHealth).mockReset().mockResolvedValue(HEALTH);
});

describe('the numbers of the team', () => {
  test('a leader calls each of their people, from a list with a line for each', async () => {
    const { body } = await see();
    for (const entry of OWN.slice(1)) {
      const phone = PHONES.get(entry.person) ?? '';
      expect(body).toContain(`href="tel:${phone}"`);
      expect(body).toContain(`aria-label="Call ${entry.givenName} ${entry.familyName}, ${phone}"`);
    }
    // Nobody calls themselves, and the faces without a line are gone.
    expect(body).not.toContain(PHONES.get(IRIS.person));
    expect(body).not.toContain('class="rv-faces"');
    // The line that says who sees it stands under what only a leader sees of a journey, not under the numbers.
    expect(body).not.toContain('You see this as');
    expect(madeFor('applications.read')).toMatchObject([
      { teams: [PLACES.teamA], conditions: ['assignments_published'] },
    ]);
  });

  test.each([
    ['a member', GOER, { function: 'teacher' as const }],
    ['an assistant', ASSISTANT, { function: 'assistant_leader' as const }],
    ['a leader who knows first', LEADER, { secret: true }],
    ['a leader whose role waits', LEADER, { leaderWaits: true }],
  ])('%s is given none, and none is asked for', async (_, who, over) => {
    world.page = pageOf(who, over);
    const { body } = await see({ who });
    expect(readTeamPhones).not.toHaveBeenCalled();
    for (const phone of PHONES.values()) expect(body).not.toContain(phone);
  });

  test('the page stands without them when they cannot be read', async () => {
    vi.mocked(readTeamPhones).mockRejectedValue(new Error('Example'));
    const { status, body } = await see();
    expect(status).toBe(200);
    expect(wordsOf(elementOf(body, 'h1', ''))).toBe('Trei Fântâni');
    // Whoever leads is reached by the number the team's page always had.
    expect(body).toContain('href="tel:+40700000000"');
  });
});

describe('the note of the day', () => {
  const note = (day: string, more: Partial<DayNote> = {}): DayNote => ({
    day,
    mood: 'good',
    words: 'Forty-one came.',
    version: 1,
    at: new Date('2027-08-04T17:14:00Z'),
    ...more,
  });

  test('is asked for over the people, with nothing chosen, and names what it is of', async () => {
    world.days = { open: '2027-08-04', notes: [] };
    const { body } = await see();
    const asked = card(body);
    expect(wordsOf(asked)).toContain('How was today? How it was Good Mixed Hard');
    expect(asked).not.toMatch(/\bchecked\b/);
    expect(asked).toContain('action="/team/day"');
    for (const [name, value] of [
      ['team', PLACES.teamA],
      ['day', '2027-08-04'],
      ['expected', '0'],
      ['back', 'team'],
    ])
      expect(asked).toMatch(new RegExp(`name="${name ?? ''}" value="${value ?? ''}"`));
    expect(body.indexOf('id="team-day"')).toBeLessThan(body.indexOf('id="rv-people"'));
  });

  test.each([
    ['en', 'No signal now.'],
    ['ro', 'Acum nu ai semnal.'],
    ['es', 'Ahora no tienes cobertura.'],
  ] as const)(
    'its part and that of the health hold the words for a press without a signal (%s)',
    async (locale, words) => {
      world.days = { open: '2027-08-04', notes: [] };
      const { body } = await see({ locale });
      for (const [part, name] of [
        [card(body), 'day'],
        [health(body), 'health'],
      ] as const) {
        expect(part).toContain(`data-ld-part="${name}"`);
        const line = elementOf(part, 'p', 'data-ld-said');
        expect(line).toContain('role="status"');
        expect(line).toMatch(/data-offline="[^"]{10,}"/);
        // Nothing is said before a press.
        expect(wordsOf(line)).toBe('');
      }
      expect(card(body)).toContain(`data-offline="${words}`);
    },
  );

  test('says what was sent and when, with its form behind Change, and the days before by themselves', async () => {
    world.days = {
      open: '2027-08-04',
      notes: [
        note('2027-08-04'),
        note('2027-08-03', { mood: 'hard', words: 'Rain all afternoon.' }),
      ],
    };
    const { body } = await see();
    expect(wordsOf(card(body))).toMatch(/Good Sent at 20:14\. Forty-one came\. Change/);
    expect(card(body)).toMatch(/<details class="ld-change">/);
    expect(card(body)).toContain('name="expected" value="1"');
    const before = elementOf(body, 'section', 'aria-labelledby="team-days"');
    expect(wordsOf(before)).toBe('The days before Tuesday 3 August Hard Rain all afternoon.');
  });

  test('is not there by day, and neither for anybody else', async () => {
    expect(card((await see()).body)).toBe('');
    world.days = { open: '2027-08-04', notes: [note('2027-08-03')] };
    world.page = pageOf(ASSISTANT, { function: 'assistant_leader' });
    const { body } = await see({ who: ASSISTANT });
    expect(card(body)).toBe('');
    expect(body).not.toContain('Forty-one');
  });

  const send = (more: object = {}, path = '/team/day'): Promise<Drawn> =>
    draw(DayPage, path, {
      form: {
        team: PLACES.teamA,
        day: '2027-08-04',
        mood: 'mixed',
        words: 'Two songs were "enough".',
        expected: '3',
        back: 'today',
        ...more,
      },
    });

  test('is kept as it was typed, and leads back to the card it was sent from', async () => {
    expect((await send()).led).toBe('/home#team-day');
    expect(world.saved).toEqual([
      {
        team: PLACES.teamA,
        day: '2027-08-04',
        mood: 'mixed',
        words: 'Two songs were "enough".',
        version: 3,
      } satisfies DayForm,
    ]);
    expect((await send({ back: 'team' }, '/team/day?season=example-summer')).led).toBe(
      '/team?season=example-summer#team-day',
    );
    expect((await send({ back: 'https://example.com' })).led).toBe('/team#team-day');
  });

  test.each([
    ['mood', 422, 'Choose how it was.'],
    ['words', 422, '500 characters at the most.'],
    ['closed', 422, 'The note of a day is written from 20:00 to 6:00.'],
    ['changed', 409, 'It was changed in the meantime.'],
  ] as const)(
    'refused (%s), it is drawn again with why and what was typed',
    async (why, status, words) => {
      world.refusal = why satisfies DayRefusal;
      world.season = [{ time_zone: 'Europe/Bucharest', at: EVENING }];
      world.days = {
        open: '2027-08-04',
        notes: why === 'changed' ? [note('2027-08-04', { version: 4 })] : [],
      };
      const { body, status: answered, led } = await send();
      expect(led).toBeUndefined();
      expect(answered).toBe(status);
      expect(wordsOf(elementOf(body, 'h1', ''))).toBe('How was today?');
      const asked = card(body);
      expect(wordsOf(elementOf(asked, 'p', 'role="alert"'))).toContain(words);
      expect(asked).toMatch(/Two songs were (&#34;|&quot;|")enough/);
      expect(/<input\b[^>]*\bvalue="mixed"[^>]*>/.exec(asked)?.[0]).toContain('checked');
      expect(asked).toContain(`name="expected" value="${why === 'changed' ? '4' : '0'}"`);
    },
  );

  test('of a team the person does not lead there is nothing to write', async () => {
    world.refusal = 'closed';
    const { body, status } = await send();
    expect(status).toBe(404);
    expect(card(body)).toBe('');
  });

  test('its address has no page of its own', async () => {
    const { led, body } = await draw(DayPage, '/team/day');
    expect(led).toBe('/team');
    expect(body).not.toContain('<h1');
  });
});

describe('the health of the team', () => {
  test('is one row with a button, and nothing of it is read or written before the press', async () => {
    const { body } = await see();
    expect(wordsOf(health(body))).toBe('Health of your team Open');
    expect(health(body)).toContain('method="post" action="/team#team-health"');
    expect(readTeamHealth).not.toHaveBeenCalled();
    expect(madeFor('applications.read_medical')).toEqual([]);
    for (const word of [...NEEDS, 'allerg', 'Allerg', 'Diet', 'need nothing', 'Not answered'])
      expect(body).not.toContain(word);
  });

  test('a press opens it in the answer: who needs what, how many need nothing, who has not answered', async () => {
    const { body, status, led, headers } = await press();
    expect(status).toBe(200);
    // It is in the answer to the post, which nobody may keep, and at no address.
    expect(led).toBeUndefined();
    expect(headers.get('cache-control')).toBe('no-store');
    const opened = wordsOf(health(body));
    expect(opened).toContain('Miriam Sand Allergies Walnuts and hazelnuts');
    expect(opened).toContain('Sara Meadowe Medical needs An inhaler at night Diet No pork');
    expect(opened).toContain('The other 4 said they need nothing.');
    expect(opened).toContain('Not answered yet: Olga Stone');
    expect(opened).not.toContain('Iris');
    expect(health(body)).not.toContain('<form');
    // Read once, as the leader of this team and by nothing else they may hold.
    expect(vi.mocked(readTeamHealth).mock.calls.map(([, , of]) => of)).toEqual([PLACES.teamA]);
    expect(madeFor('applications.read_medical')).toMatchObject([
      { teams: [PLACES.teamA], conditions: ['season_in_preparation_or_mission'] },
    ]);
    // And it is in its place alone: not in the title, a link, a script or another part.
    const rest = body.replace(health(body), '');
    for (const need of NEEDS) expect(rest).not.toContain(need);
  });

  test('a team without a need reads the same row, and that nobody needs anything', async () => {
    const before = health((await see()).body);
    vi.mocked(readTeamHealth).mockResolvedValue(
      OWN.slice(1).map((entry) => ({ person: entry.person, answers: { hasNeeds: false } })),
    );
    expect(health((await see()).body)).toBe(before);
    expect(wordsOf(health((await press()).body))).toBe(
      'Health of your team 7 people said they need nothing.',
    );
  });

  test.each([
    ['a member', GOER, { function: 'teacher' as const }, 'in_mission'],
    ['an assistant leader', ASSISTANT, { function: 'assistant_leader' as const }, 'in_mission'],
    ['a leader whose team is still a secret', LEADER, { secret: true }, 'preparation'],
    ['a leader whose role waits for the second step', LEADER, { leaderWaits: true }, 'preparation'],
    ['the leader of another team', LEADER, { team: PLACES.teamB }, 'in_mission'],
    ['a leader while applications come', LEADER, {}, 'registration_open'],
    ['a leader once the camp is over', LEADER, {}, 'thanks'],
    ['a leader of an archived season', LEADER, {}, 'archived'],
  ])('%s has no row, and a press by hand opens nothing', async (_, who, over, state) => {
    world.page = pageOf(who, over, state);
    expect(health((await see({ who })).body)).toBe('');
    const { body, status } = await press({ team: 'team' in over ? over.team : PLACES.teamA }, who);
    expect(status).toBe(403);
    expect(readTeamHealth).not.toHaveBeenCalled();
    expect(madeFor('applications.read_medical')).toEqual([]);
    for (const need of NEEDS) expect(body).not.toContain(need);
  });

  test('a press that names another team opens nothing of either', async () => {
    const { status } = await press({ team: PLACES.teamB });
    expect(status).toBe(403);
    expect(readTeamHealth).not.toHaveBeenCalled();
  });

  test('another action is 400, and nothing is read', async () => {
    const { status, body } = await press({ action: 'health.export' });
    expect(status).toBe(400);
    expect(body).not.toContain('Trei');
    expect(readTeamHealth).not.toHaveBeenCalled();
  });

  test('without its keys, or when it cannot be read, the row says so and nothing more', async () => {
    world.keys = false;
    const closed = await press();
    expect(closed.status).toBe(500);
    expect(wordsOf(health(closed.body))).toMatch(/^Health of your team Open \S/);
    world.keys = true;
    vi.mocked(readTeamHealth).mockRejectedValue(new Error('Walnuts'));
    const failed = await press();
    expect(failed.status).toBe(500);
    expect(failed.body).not.toContain('Walnuts');
  });
});

test('the programme of a day is a way for whoever may write it', async () => {
  const { body } = await see();
  expect(linksOf(body)).toContain(`/calendar/programme?team=${PLACES.teamA}`);
  world.page = pageOf(GOER, { function: 'teacher' });
  expect(linksOf((await see({ who: GOER })).body).join(' ')).not.toContain('/calendar/programme');
});

test('all of it is said in Romanian and in Spanish', async () => {
  world.days = { open: '2027-08-04', notes: [] };
  for (const [locale, words] of [
    ['ro', ['Cum a fost azi?', 'Sănătatea echipei tale']],
    ['es', ['¿Qué tal hoy?', 'La salud de tu equipo']],
  ] as const) {
    const { body } = await see({ locale });
    for (const each of words) expect(wordsOf(body)).toContain(each);
    expect(wordsOf(body)).not.toMatch(/How was|Health of|One thing/);
  }
});
