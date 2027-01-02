/**
 * What Get ready is sorted from (src/ready.ts; docs/slices/P1-22.md, 3.14), without a page: the season's line with
 * the editor's names and sentences on the season's own days, the sun at today where the season is, the days for a
 * calendar, the lists of the page `rules` by their part, the first materials, and which failure costs a part and
 * which the page. Seasons, people and texts are invented.
 */
import { describe, expect, test, vi } from 'vitest';

import type { Block, StepsBlock } from '@platform/content/blocks';
import type { PublishedPage } from '@platform/content/public';
import { cardParts, lowered, readyBlocks } from '@platform/home/pages/ready.ts';
import { type Locale, translator } from '@platform/i18n';
import type { PublicResource } from '@platform/resources/listing';
import type { PublicSeason } from '@platform/season/public';

import { calendarFile, daysFile } from '../src/calendar-file.ts';
import { ContentReadError } from '../src/content.ts';
import { EventReadError } from '../src/events.ts';
import {
  daysAhead,
  firstDates,
  firstMaterials,
  letterOf,
  loadReady,
  type ReadyReaders,
  readySpan,
  seasonLine,
  writtenDay,
} from '../src/ready.ts';
import { ResourceReadError } from '../src/resources.ts';
import { SeasonReadError } from '../src/season.ts';

const NOW = new Date('2027-03-01T09:00:00Z');

const SEASON: PublicSeason = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  slug: 'larkspur-2027',
  name: { en: 'Larkspur Season' },
  place: null,
  kind: 'mission',
  state: 'registration_open',
  featured: true,
  timeZone: 'Europe/Bucharest',
  registrationOpensOn: '2027-01-15',
  registrationClosesOn: '2027-05-31',
  trainingDay: '2027-07-10',
  startsOn: '2027-08-02',
  endsOn: '2027-08-13',
  evaluationDay: '2027-08-28',
  answersOn: null,
  contributionDueOn: null,
  travelDueOn: null,
  statedAge: null,
  startHour: null,
  startsAt: new Date('2027-08-02T06:00:00Z'),
  trainingVenue: 'Example Hall',
  trainingAddress: '1 Example Street',
  trainingHour: '10:00',
  hero: null,
  words: null,
  costs: [],
};

/** "How to take part" as an editor writes it: a day of the season by its variable, a day of the editor's own. */
const STEPS: StepsBlock = {
  key: 'bsteps000001',
  type: 'steps',
  items: [
    {
      label: { en: 'Apply', ro: 'Înscrie-te' },
      date: { en: 'Until {season.registration_closes}' },
      text: { en: 'One form, on one page.' },
    },
    {
      label: { en: 'Meet your team' },
      date: { en: '19 June 2027' },
      text: { en: 'A coordinator calls you.', ro: 'Te sună un coordonator.' },
    },
    {
      label: { en: 'The camps', ro: 'Taberele' },
      date: { en: '{season.start}' },
      text: { en: 'Your team travels together.' },
    },
  ],
};

function line(
  season: PublicSeason,
  options: { steps?: StepsBlock | null; now?: Date; locale?: Locale } = {},
): ReturnType<typeof seasonLine> {
  const { steps = STEPS, now = NOW, locale = 'en' } = options;
  return seasonLine(season, steps, {
    locale,
    values: new Map([
      ['season.registration_closes', '31 May 2027'],
      ['season.start', '2 August 2027'],
    ]),
    now,
    t: translator(locale),
  });
}

/** A range as Intl writes it has thin spaces around its dash. */
const plain = (text: string | undefined): string | undefined => text?.replace(/\s/gu, ' ');

describe('seasonLine', () => {
  test('is the days of the season in their order, with the names and sentences of the editor between them', () => {
    expect(line(SEASON).map(({ name, when, note }) => [name, plain(when), note])).toEqual([
      ['Apply', 'Until 31 May', 'One form, on one page.'],
      ['Meet your team', '19 June', 'A coordinator calls you.'],
      ['Training day', '10 July, 10:00', undefined],
      ['The camps', '2 – 13 August', 'Your team travels together.'],
      ['Looking back', '28 August', undefined],
    ]);
  });

  // docs/slices/P1-24.md: who goes with whom is a secret until it is opened, and a day of its own.
  describe('the step "Meet your team"', () => {
    const meet = (
      teams: NonNullable<PublicSeason['teams']>,
      options: Parameters<typeof line>[1] = {},
    ) => {
      const step = line({ ...SEASON, teams }, options).find((each) => each.name.startsWith('Meet'));
      return [step?.name, plain(step?.when), step?.note, step?.noteLang];
    };
    const t = translator('en');

    test('says while the teams are a secret that everybody finds out on that day', () => {
      expect(meet({ secret: true, opensOn: null })).toEqual([
        'Meet your team',
        '19 June',
        t('ready.team.note'),
        undefined,
      ]);
    });

    test('stands at the day of the opening where the office shows it, in the order of the days', () => {
      const teams = { secret: true, opensOn: '2027-07-18' };
      expect(meet(teams)).toEqual(['Meet your team', '18 July', t('ready.team.note'), undefined]);
      expect(line({ ...SEASON, teams }).map(({ name }) => name)).toEqual([
        'Apply',
        'Training day',
        'Meet your team',
        'The camps',
        'Looking back',
      ]);
    });

    test('is the editor’s own once a season tells people as they are placed', () => {
      expect(meet({ secret: false, opensOn: null }).slice(0, 3)).toEqual([
        'Meet your team',
        '19 June',
        'A coordinator calls you.',
      ]);
    });

    test('is said in the reader’s language, whatever language the editor wrote it in', () => {
      expect(meet({ secret: true, opensOn: null }, { locale: 'es' }).slice(2)).toEqual([
        translator('es')('ready.team.note'),
        undefined,
      ]);
    });
  });

  test('says where the training day is, with the way to a map, and nothing where the season names no place', () => {
    const place = line(SEASON)[2]?.place;
    expect(place?.parts).toEqual(['Example Hall', '1 Example Street']);
    expect(place?.map).toMatch(/^https:\/\/.+query=Example\+Hall%2C\+1\+Example\+Street$/);
    const bare = { ...SEASON, trainingVenue: null, trainingAddress: null };
    expect(line(bare)[2]?.place).toBeUndefined();
  });

  test('draws a day the season promises when it has one, and says nothing of the ones it does not', () => {
    const said = (season: PublicSeason): string[] =>
      line(season, { steps: null }).map((s) => s.name);
    expect(said(SEASON)).toEqual(['Apply', 'Training day', 'The mission', 'Looking back']);
    const promised = {
      ...SEASON,
      answersOn: '2027-06-10',
      contributionDueOn: '2027-06-30',
      travelDueOn: '2027-07-20',
    };
    const t = translator('en');
    expect(said(promised)).toEqual([
      'Apply',
      t('mission.date.answersBy'),
      t('mission.date.contributionDue'),
      'Training day',
      t('mission.date.travelDue'),
      'The mission',
      'Looking back',
    ]);
  });

  test('leaves out a step whose day the season does not have, and draws no line of a season without a day', () => {
    const none = {
      ...SEASON,
      registrationOpensOn: null,
      registrationClosesOn: null,
      trainingDay: null,
      startsOn: null,
      endsOn: null,
      evaluationDay: null,
    };
    expect(line(none, { steps: null })).toEqual([]);
    expect(
      line({ ...SEASON, startsOn: null, endsOn: null }).map((step) => step.name),
    ).not.toContain('The camps');
  });

  test.each([
    ['2027-03-01', ['now', 'next', 'next', 'next', 'next'], 0],
    ['2027-06-20', ['now', 'done', 'next', 'next', 'next'], 1],
  ])(
    'while applications are open applying is now, and the sun stands at %s',
    (day, states, sun) => {
      // Without a last day the form is open until the season is moved on.
      const open = { ...SEASON, registrationClosesOn: null };
      const steps = line(open, { now: new Date(`${day}T09:00:00Z`) });
      expect(steps.map((step) => step.state)).toEqual(states);
      expect(steps.findIndex((step) => step.today !== undefined)).toBe(sun);
    },
  );

  test('once the season prepares, a step is done after its last day and now on its days', () => {
    const at = (day: string): string[] =>
      line({ ...SEASON, state: 'preparation' }, { now: new Date(`${day}T09:00:00Z`) }).map(
        (step) => step.state,
      );
    expect(at('2027-06-01')).toEqual(['done', 'next', 'next', 'next', 'next']);
    expect(at('2027-07-10')).toEqual(['done', 'done', 'now', 'next', 'next']);
    expect(at('2027-08-13')).toEqual(['done', 'done', 'done', 'now', 'next']);
    expect(at('2027-08-14')).toEqual(['done', 'done', 'done', 'done', 'next']);
  });

  test('today is a day of where the season is, not of the server', () => {
    // 22:30 in UTC is already the next day in Bucharest.
    const steps = line(
      { ...SEASON, state: 'preparation' },
      { now: new Date('2027-07-09T22:30:00Z') },
    );
    expect(steps[2]?.state).toBe('now');
  });

  test('goes by the days of registration, whatever state somebody has put the season in', () => {
    const apply = (day: string) =>
      line(SEASON, { steps: null, now: new Date(`${day}T09:00:00Z`) })[0];
    const note = translator('en')('ready.apply.note');
    expect(apply('2027-01-14')).toMatchObject({ when: 'From 15 January', note, state: 'next' });
    expect(apply('2027-01-15')).toMatchObject({ when: 'Until 31 May', note, state: 'now' });
    expect(apply('2027-05-31')).toMatchObject({ when: 'Until 31 May', note, state: 'now' });
    // The form is closed, moved on or not: the line no longer says how to fill it in.
    expect(apply('2027-06-01')?.state).toBe('done');
    expect(apply('2027-06-01')?.note).toBeUndefined();
  });

  test('before applications open it says from when, and that the form needs no account', () => {
    const [apply] = line({ ...SEASON, state: 'announced' }, { steps: null });
    expect(apply).toMatchObject({
      when: 'From 15 January',
      note: translator('en')('ready.apply.note'),
      state: 'next',
    });
    const [closed] = line({ ...SEASON, state: 'preparation' }, { steps: null });
    expect(closed?.note).toBeUndefined();
  });

  test('in another language the site has its own word for a day an editor named in English only', () => {
    const steps = line(SEASON, { locale: 'ro' });
    expect(steps.map((step) => step.name)).toEqual([
      'Înscrie-te',
      'Meet your team',
      translator('ro')('mission.date.trainingDay'),
      'Taberele',
      translator('ro')('ready.lookingBack'),
    ]);
    // The English sentence says that it is English; the form's own sentence is the site's.
    expect(steps[3]).toMatchObject({ note: 'Your team travels together.', noteLang: 'en' });
    expect(steps[0]?.note).toBe(translator('ro')('ready.apply.note'));
    expect(steps[1]?.noteLang).toBeUndefined();
  });

  test('says that a name nobody translated is English, so that it is read as such', () => {
    expect(line(SEASON, { locale: 'ro' }).map((step) => step.nameLang)).toEqual([
      undefined,
      'en',
      undefined,
      undefined,
      undefined,
    ]);
    expect(line(SEASON)[1]).not.toHaveProperty('nameLang');
  });

  test('keeps the hours an editor wrote beside a day, and says those of the season once', () => {
    const at = (label: string, date: string): StepsBlock['items'][number] => ({
      label: { en: label },
      date: { en: date },
    });
    const steps: StepsBlock = {
      ...STEPS,
      items: [
        at('Meet your team', '19 June 2027, 18:00'),
        at('Training day', '{season.training_day}, {season.training_hour}'),
        at('Looking back', '{season.evaluation_day}, 17:00 to 18:00'),
      ],
    };
    const values = new Map([
      ['season.training_day', '10 July 2027'],
      ['season.training_hour', '10:00'],
      ['season.evaluation_day', '28 August 2027'],
    ]);
    const said = seasonLine(SEASON, steps, { locale: 'en', values, now: NOW, t: translator('en') });
    expect(said.map((step) => [step.name, plain(step.when)])).toEqual([
      ['Apply', 'Until 31 May'],
      ['Meet your team', '19 June, 18:00'],
      ['Training day', '10 July, 10:00'],
      ['The mission', '2 – 13 August'],
      ['Looking back', '28 August, 17:00 to 18:00'],
    ]);
  });

  test('draws both of two steps written about one entry of the season, the second at its own day', () => {
    const steps: StepsBlock = {
      ...STEPS,
      items: [
        {
          label: { en: 'We leave' },
          date: { en: '{season.start}' },
          text: { en: 'At eight, from the church.' },
        },
        {
          label: { en: 'We come home' },
          date: { en: '{season.end}' },
          text: { en: 'In the evening.' },
        },
        { label: { en: 'Nobody has said when' }, date: { en: '{season.travel_due}' } },
      ],
    };
    const said = line(SEASON, { steps });
    expect(said.slice(2).map(({ name, when, note }) => [name, plain(when), note])).toEqual([
      ['We leave', '2 – 13 August', 'At eight, from the church.'],
      ['We come home', '13 August', 'In the evening.'],
      ['Looking back', '28 August', undefined],
    ]);
  });

  test('has its sun where nobody has said since when applications are open', () => {
    const open = { ...SEASON, registrationOpensOn: null };
    const sun = (season: PublicSeason, now = NOW): number =>
      line(season, { now }).findIndex((step) => step.today !== undefined);
    expect(sun(open)).toBe(line(open).findIndex((step) => step.state === 'now'));
    expect(sun({ ...open, state: 'preparation' }, new Date('2027-06-05T09:00:00Z'))).toBe(0);
    expect(sun({ ...open, state: 'announced' })).toBe(-1);
  });

  test('writes the year of a day that is a long way off', () => {
    const steps = line(SEASON, { now: new Date('2026-08-20T09:00:00Z') });
    expect(steps.map((step) => plain(step.when))).toEqual([
      'From 15 January',
      '19 June',
      '10 July, 10:00',
      '2 – 13 August 2027',
      '28 August 2027',
    ]);
  });
});

test('writtenDay reads a day written out, with hours after it or without, and nothing else', () => {
  for (const text of ['19 June 2027', '19 June 2027, 18:00', '19 June 2027 at 18:00 to 19:30']) {
    expect(writtenDay(text)).toBe('2027-06-19');
  }
  for (const other of [
    undefined,
    '',
    'In June',
    '{season.start}',
    '31 Smarch 2027',
    '19 June 2027 or later',
  ]) {
    expect(writtenDay(other)).toBeNull();
  }
});

describe('firstDates', () => {
  test('keeps the soonest six open, and folds nothing for the sake of one or two', () => {
    const dates = (count: number): number[] => Array.from({ length: count }, (_, index) => index);
    expect(firstDates(dates(9))).toEqual([0, 1, 2, 3, 4, 5]);
    expect(firstDates(dates(8))).toEqual(dates(8));
    expect(firstDates([])).toEqual([]);
  });
});

describe('daysAhead', () => {
  const ahead = (now: string): ReturnType<typeof daysAhead> =>
    daysAhead(SEASON, { locale: 'en', now: new Date(now), t: translator('en') });

  test('is the days still to come, with the mission as one entry over all its days', () => {
    expect(ahead('2027-06-15T09:00:00Z').map(({ title, days }) => [title, days])).toEqual([
      ['Training day', ['2027-07-10']],
      ['The mission', ['2027-08-02', '2027-08-13']],
      ['Looking back', ['2027-08-28']],
    ]);
  });

  test('keeps the mission until its last day has passed, and is empty after the last day', () => {
    expect(ahead('2027-08-10T09:00:00Z')[0]?.title).toBe('The mission');
    expect(ahead('2027-08-20T09:00:00Z').map((item) => item.title)).toEqual(['Looking back']);
    expect(ahead('2027-09-20T09:00:00Z')).toEqual([]);
  });

  test('makes one file with an entry for each day, under the id its own file gives it', () => {
    const options = { host: 'app.example.org', now: NOW };
    const items = ahead('2027-06-15T09:00:00Z');
    const file = daysFile(items, options);
    expect(file.match(/BEGIN:VCALENDAR/g)).toHaveLength(1);
    expect(file.match(/BEGIN:VEVENT/g)).toHaveLength(items.length);
    expect(file).toContain('DTSTART;VALUE=DATE:20270802\r\nDTEND;VALUE=DATE:20270814');
    for (const item of items) {
      const [uid] = /UID:\S+/.exec(calendarFile(item, { ...options, end: null })) ?? [];
      expect(uid).toBe(`UID:${item.id}@app.example.org`);
      expect(file).toContain(uid);
    }
  });
});

describe('the lists of the page `rules`', () => {
  const card = (tone: string, title: string, items = ['An item']): unknown => ({
    tone,
    title: { en: title },
    items: items.map((text, index) => ({
      key: `i${title.replace(/\W/g, '')}${index}`,
      text: { en: text },
    })),
  });
  const cards = (list: unknown[], heading?: string): Block =>
    ({
      key: 'bcards000001',
      type: 'rule_cards',
      ...(heading === undefined ? {} : { heading: { en: heading } }),
      cards: list,
    }) as never;
  const sorted = (
    blocks: Block[],
    taken: StepsBlock | null = null,
  ): ReturnType<typeof readyBlocks> =>
    readyBlocks(blocks, {
      locale: 'en',
      values: new Map(),
      names: { bring: ['What to bring'], rules: ['Regulile', 'The rules'] },
      taken,
    });

  test('a note goes with the card before it, and the first ones with the first card that is no note', () => {
    const tones = (...list: ('do' | 'dont' | 'bring' | 'note')[]) =>
      cardParts(list.map((tone) => ({ tone })));
    expect(tones('do', 'dont', 'bring', 'note')).toEqual(['rules', 'rules', 'bring', 'bring']);
    expect(tones('note', 'bring', 'do', 'note')).toEqual(['bring', 'bring', 'rules', 'rules']);
    expect(tones('note')).toEqual(['rules']);
  });

  test('puts what to pack and the dress in one part, what we do and do not in the other, and drops nothing', () => {
    const { bring, rules } = sorted([
      cards(
        [
          card('do', 'We do'),
          card('dont', 'We do not'),
          card('bring', 'To carry'),
          card('note', 'Dress'),
        ],
        'The rules',
      ),
    ]);
    expect(bring[0]?.lists.map((list) => list.title)).toEqual(['To carry', 'Dress']);
    expect(rules[0]?.lists.map((list) => list.title)).toEqual(['We do', 'We do not']);
    // The heading that repeats the part's name is not said twice; the block's address goes with the rules.
    expect(rules[0]).toMatchObject({ heading: null, key: 'bcards000001' });
    expect(bring[0]?.key).toBeUndefined();
  });

  test('keeps a heading that says more than the part, and a card without a title or an item is not drawn', () => {
    const { rules, bring } = sorted([
      cards([card('do', 'We do'), card('do', ''), card('bring', 'Empty', [])], 'On the road'),
    ]);
    expect(rules).toMatchObject([{ heading: 'On the road', lists: [{ title: 'We do' }] }]);
    expect(bring).toEqual([]);
  });

  test('draws the steps on the line once, and any other block after the parts', () => {
    const call = { key: 'bcall0000001', type: 'call_to_action' } as never;
    expect(sorted([STEPS, call], STEPS).others).toEqual([call]);
    expect(sorted([STEPS, call]).others).toEqual([STEPS, call]);
  });

  test('sets the headings of a text one level lower, under the name of its part', () => {
    const body = { en: '## Before you come\n\nWords ## as they are' };
    expect(lowered({ key: 'btext0000001', type: 'rich_text', body } as never).body.en).toBe(
      '### Before you come\n\nWords ## as they are',
    );
  });
});

describe('the materials', () => {
  const resource = (id: string, kind: PublicResource['kind']): PublicResource => ({
    id,
    kind,
    title: { en: `Invented ${id}` },
    description: null,
    position: 1,
    seasons: [{ slug: SEASON.slug, name: SEASON.name, startsOn: SEASON.startsOn, archived: false }],
    items: [{ locale: 'en', type: 'link', href: 'https://example.org/x' }],
  });
  const ids = (list: PublicResource[]): string[] => list.map((one) => one.id);

  test('shows the first of each kind, in the order of the list, and the next ones up to four', () => {
    const songs = Array.from({ length: 9 }, (_, index) => resource(`song-${index}`, 'song'));
    const list = [resource('lesson', 'lesson'), ...songs, resource('game', 'game')];
    expect(ids(firstMaterials(list))).toEqual(['lesson', 'song-0', 'song-1', 'game']);
  });

  test('folds nothing for the sake of one or two', () => {
    const six = Array.from({ length: 6 }, (_, index) => resource(`song-${index}`, 'song'));
    expect(firstMaterials(six)).toEqual(six);
    expect(firstMaterials([...six, resource('game', 'game')])).toHaveLength(4);
  });

  test('has a letter for the season it was tagged with, until the season gives thanks', () => {
    const letter = resource('letter', 'support_letter');
    expect(letterOf([letter], SEASON)).toBe(letter);
    expect(letterOf([letter], { ...SEASON, slug: 'another-2027' })).toBeNull();
    expect(letterOf([letter], { ...SEASON, state: 'thanks' })).toBeNull();
    expect(letterOf([letter], null)).toBeNull();
    expect(letterOf(null, SEASON)).toBeNull();
  });
});

describe('loadReady', () => {
  const page = (blocks: unknown[]): PublishedPage =>
    ({ key: 'rules', publishedAt: NOW, blocks, skipped: [], images: new Map() }) as never;
  const readers = (over: Partial<ReadyReaders> = {}): ReadyReaders => ({
    pageContent: (key) => Promise.resolve(key === 'mission' ? page([STEPS]) : null),
    featuredSeason: () => Promise.resolve(SEASON),
    publicSeasons: () => Promise.resolve([SEASON]),
    publicEvents: () => Promise.resolve([]),
    publicResources: () => Promise.resolve([]),
    ...over,
  });
  const load = (over: Partial<ReadyReaders> = {}): ReturnType<typeof loadReady> =>
    loadReady({
      locale: 'en',
      organisation: 'Example Mission',
      now: NOW,
      view: { view: 'list' } as never,
      readers: readers(over),
    });

  test('has the sentences of the page `mission` until `rules` has steps of its own', async () => {
    expect((await load()).steps).toBe(STEPS);
    const own = { ...STEPS, key: 'bsteps000002' };
    const data = await load({
      pageContent: (key) => Promise.resolve(page(key === 'rules' ? [own] : [STEPS])),
    });
    expect(data.steps).toBe(own);
  });

  test('the page or the featured season failing fails the page', async () => {
    const failed = await load({
      pageContent: (key) =>
        key === 'rules'
          ? Promise.reject(new ContentReadError('rules', 'X'))
          : Promise.resolve(null),
    });
    expect(failed.result.state).toBe('failed');
    const season = await load({
      featuredSeason: () => Promise.reject(new SeasonReadError('featured_season', 'X')),
    });
    expect(season.result.state).toBe('failed');
  });

  test('the dates or the resources failing costs their part alone, and the sentences nothing but themselves', async () => {
    const dates = await load({
      publicEvents: () => Promise.reject(new EventReadError('X')),
    });
    expect(dates).toMatchObject({ dates: null, resources: [] });
    expect(dates.result.state).toBe('published');
    const resources = await load({
      publicResources: () => Promise.reject(new ResourceReadError('X')),
    });
    expect(resources.resources).toBeNull();
    expect(resources.dates?.seasons).toEqual([SEASON]);
    const mission = await load({
      pageContent: (key) =>
        key === 'mission'
          ? Promise.reject(new ContentReadError('rules', 'X'))
          : Promise.resolve(null),
    });
    expect(mission).toMatchObject({ steps: null });
    expect(mission.result.state).toBe('published');
  });

  test('a failure nobody expects is not hidden as a part that did not load', async () => {
    await expect(
      load({ publicResources: () => Promise.reject(new Error('a fault of the code')) }),
    ).rejects.toThrow('a fault of the code');
  });

  test('without a text, a date or a material the page is one being written', async () => {
    const data = await load({
      pageContent: () => Promise.resolve(null),
      featuredSeason: () => Promise.resolve(null),
      publicSeasons: () => Promise.resolve([]),
    });
    expect(data.result.state).toBe('empty');
  });

  test('reads the events of a year back, and from the first day of an older month that is asked for', async () => {
    const publicEvents = vi.fn(() => Promise.resolve([]));
    await load({ publicEvents });
    expect(publicEvents).toHaveBeenCalledWith({ from: new Date('2026-03-01T09:00:00Z'), to: null });
    const month = (year: number, number: number) =>
      readySpan({ view: 'month', month: { year, month: number } } as never, NOW).from;
    expect(month(2025, 2)?.getTime()).toBeLessThan(new Date('2025-02-02').getTime());
    expect(month(2027, 2)).toEqual(new Date('2026-03-01T09:00:00Z'));
  });
});
