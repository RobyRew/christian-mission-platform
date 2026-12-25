// The season's state and main action, and the one order of the home page's sections (docs/slices/P1-22.md, 3.14,
// "Home"; docs/slices/P1-23.md, sections 4 and 10; docs/slices/P1-06.md, decisions 3, 4, 18 and 23).
import { describe, expect, test } from 'vitest';

import type {
  Block,
  CallToActionBlock,
  DonateBlock,
  FactsBlock,
  FedBlock,
  HeroBlock,
  NumbersBlock,
  PeopleBlock,
  QuestionsBlock,
  RichTextBlock,
  RuleCardsBlock,
  StepsBlock,
  StoryBlock,
} from '@platform/content/blocks';
import type { PublicSeason } from '@platform/season/public';

import {
  composeHome,
  homeState,
  mainAction,
  takesApplications,
  type HomeSection,
  type HomeState,
} from '../src/compose.ts';

let counter = 0;

/** A block key of the library's form: `b` and ten characters of `a-z0-9`. */
function key(): string {
  counter += 1;
  return `b${String(counter).padStart(10, '0')}`;
}

const text = (en: string) => ({ en });

function hero(): HeroBlock {
  return {
    key: key(),
    type: 'hero',
    headline: text('Come and serve'),
    sentence: text('A summer.'),
  };
}
function facts(): FactsBlock {
  return {
    key: key(),
    type: 'facts',
    items: [
      { label: text('Place'), value: text('Villages') },
      { label: text('Who'), value: text('Anyone over 18') },
    ],
  };
}
function story(): StoryBlock {
  return {
    key: key(),
    type: 'story',
    scenes: [{ words: text('One') }, { words: text('Two') }, { words: text('Three') }],
  };
}
function numbers(): NumbersBlock {
  return {
    key: key(),
    type: 'numbers',
    items: [
      { value: 12, label: text('Camps') },
      { value: 80, label: text('Volunteers') },
      { value: 900, label: text('Children') },
    ],
  };
}
function steps(): StepsBlock {
  return {
    key: key(),
    type: 'steps',
    items: [{ label: text('Apply') }, { label: text('Train') }, { label: text('Go') }],
  };
}
function donate(): DonateBlock {
  return { key: key(), type: 'donate', sentence: text('Give to the camps.') };
}
function questions(): QuestionsBlock {
  return {
    key: key(),
    type: 'questions',
    items: [{ question: text('Who can come?'), answer: text('Anyone over 18.') }],
  };
}
function richText(): RichTextBlock {
  return { key: key(), type: 'rich_text', body: text('Some words.') };
}
function people(): PeopleBlock {
  return { key: key(), type: 'people', people: [{ name: 'Sample Person', role: text('Lead') }] };
}
function applyCall(): CallToActionBlock {
  return { key: key(), type: 'call_to_action', line: text('Come.'), action: { kind: 'apply' } };
}
function linkCall(): CallToActionBlock {
  return {
    key: key(),
    type: 'call_to_action',
    line: text('Read more.'),
    action: { kind: 'link', label: text('About'), href: '/about' },
  };
}
function promises(): RuleCardsBlock {
  return {
    key: key(),
    type: 'rule_cards',
    cards: [
      {
        tone: 'do',
        title: text('Two leaders'),
        items: [{ key: key(), text: text('In every team.') }],
      },
    ],
  };
}
function fed(type: FedBlock['type']): FedBlock {
  return { key: key(), type, heading: text('Heading') };
}

/** A section by name: the block type of a section drawn by P1-04's component, else the section's kind. */
function nameOf(section: HomeSection): string {
  return section.kind === 'block' ? section.block.type : section.kind;
}

function names(sections: readonly HomeSection[]): string[] {
  return sections.map(nameOf);
}

function compose(
  blocks: readonly Block[],
  state: HomeState,
  options: { hasApply?: boolean; hasDonate?: boolean; hasDates?: boolean } = {},
): HomeSection[] {
  return composeHome({
    blocks,
    state,
    hasApply: options.hasApply ?? true,
    hasDonate: options.hasDonate ?? true,
    hasDates: options.hasDates ?? true,
  });
}

/** Every state of the home page. */
const STATES = [
  'announced',
  'registration_open',
  'preparation',
  'in_mission',
  'thanks',
  'none',
] as const;

function seasonIn(state: PublicSeason['state']): PublicSeason {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    slug: 'summer-camps-2027',
    name: { en: 'Summer camps', ro: 'Tabere de vară', es: 'Campamentos de verano' },
    place: null,
    kind: 'mission',
    state,
    featured: true,
    timeZone: 'Europe/Bucharest',
    registrationOpensOn: '2027-01-15',
    registrationClosesOn: '2027-05-31',
    trainingDay: '2027-06-20',
    startsOn: '2027-07-05',
    endsOn: '2027-07-18',
    evaluationDay: '2027-08-01',
    answersOn: null,
    contributionDueOn: null,
    travelDueOn: null,
    statedAge: null,
    startHour: null,
    startsAt: new Date('2027-07-05T07:00:00Z'),
    trainingVenue: null,
    trainingAddress: null,
    trainingHour: null,
    hero: null,
    words: null,
    costs: [],
  };
}

const LINKS = {
  apply: 'https://app.example.org/apply/summer-camps-2027',
  signIn: 'https://app.example.org/auth/sign-in',
  notify: 'https://example.org/notify',
  give: '/get-involved#give',
  look: '/gallery',
};

/** Midday of `day` in the season's zone. */
const at = (day: string): Date => new Date(`${day}T10:00:00Z`);
/** A day of the registration of `seasonIn`. */
const DURING = at('2027-03-01');

describe('homeState', () => {
  test('gives each public state of the featured season', () => {
    for (const state of STATES) {
      if (state === 'none') continue;
      expect(homeState(seasonIn(state), DURING), state).toBe(state);
    }
  });

  test('gives none without a featured season', () => {
    expect(homeState(null, DURING)).toBe('none');
  });

  test('is preparation once the last day of registration is over, though the season was not moved on', () => {
    const season = seasonIn('registration_open');
    // The last day is a day in the season's zone, to its end: 31 May in Bucharest ends at 21:00 UTC.
    expect(homeState(season, new Date('2027-05-31T20:59:00Z'))).toBe('registration_open');
    expect(homeState(season, new Date('2027-05-31T21:01:00Z'))).toBe('preparation');
  });

  test('is announced until the first day of registration, though the season was opened by hand', () => {
    const season = seasonIn('registration_open');
    // 15 January in Bucharest begins at 22:00 UTC of the day before.
    expect(homeState(season, new Date('2027-01-14T21:59:00Z'))).toBe('announced');
    expect(homeState(season, new Date('2027-01-14T22:01:00Z'))).toBe('registration_open');
  });
});

describe('takesApplications', () => {
  test('is true to the end of the last day, and without one until the season moves on', () => {
    const season = seasonIn('registration_open');
    expect(takesApplications(season, at('2027-05-31'))).toBe(true);
    expect(takesApplications(season, at('2027-06-01'))).toBe(false);
    expect(takesApplications({ ...season, registrationClosesOn: null }, at('2027-06-01'))).toBe(
      true,
    );
  });

  test('is false until the first day, and true without one from the moment the season is opened', () => {
    const season = seasonIn('registration_open');
    expect(takesApplications(season, at('2027-01-14'))).toBe(false);
    expect(takesApplications(season, at('2027-01-15'))).toBe(true);
    expect(takesApplications({ ...season, registrationOpensOn: null }, at('2027-01-14'))).toBe(
      true,
    );
  });

  test('is false in every other state, inside the days of registration too', () => {
    for (const state of ['announced', 'preparation', 'in_mission', 'thanks'] as const) {
      expect(takesApplications(seasonIn(state), DURING), state).toBe(false);
    }
  });
});

describe('mainAction', () => {
  test('is apply in registration_open, only with an address', () => {
    expect(mainAction('registration_open', LINKS)).toEqual({ kind: 'apply', href: LINKS.apply });
    expect(mainAction('registration_open', { signIn: LINKS.signIn })).toBeNull();
  });

  test('is donate in in_mission, only with the address of the giving section', () => {
    expect(mainAction('in_mission', LINKS)).toEqual({ kind: 'donate', href: LINKS.give });
    expect(mainAction('in_mission', { signIn: LINKS.signIn, apply: LINKS.apply })).toBeNull();
  });

  test('is notify before registration, after it and without a season', () => {
    for (const state of ['announced', 'preparation', 'none'] as const) {
      expect(mainAction(state, LINKS), state).toEqual({ kind: 'notify', href: LINKS.notify });
    }
  });

  test('is the look back when the season is over, and notify when there is nothing to look at', () => {
    expect(mainAction('thanks', LINKS)).toEqual({ kind: 'look', href: LINKS.look });
    expect(mainAction('thanks', { ...LINKS, look: undefined })).toEqual({
      kind: 'notify',
      href: LINKS.notify,
    });
  });

  test('without an address to be told at, is the sign-in while the team prepares and nothing in the others', () => {
    const bare = { signIn: LINKS.signIn, apply: LINKS.apply, give: LINKS.give };
    expect(mainAction('preparation', bare)).toEqual({ kind: 'sign_in', href: LINKS.signIn });
    for (const state of ['announced', 'thanks', 'none'] as const) {
      expect(mainAction(state, bare), state).toBeNull();
    }
  });

  test('never offers apply outside registration_open', () => {
    for (const state of STATES) {
      if (state === 'registration_open') continue;
      expect(mainAction(state, LINKS)?.kind, state).not.toBe('apply');
    }
  });
});

describe('composeHome draws one order, whatever order the blocks were written in', () => {
  const ORDER = [
    'hero',
    'facts',
    'care',
    'day',
    'numbers',
    'donate',
    'rich_text',
    'call_to_action',
    'dates',
    'voices',
    'pictures',
    'questions',
  ];
  const page = (): Block[] => [
    hero(),
    facts(),
    promises(),
    people(),
    story(),
    numbers(),
    donate(),
    richText(),
    linkCall(),
    fed('testimonials'),
    fed('gallery'),
    questions(),
    applyCall(),
  ];

  test('while the season takes applications, with the editor’s own apply call at the end', () => {
    expect(names(compose(page(), 'registration_open'))).toEqual([...ORDER, 'final']);
    // The parts of the editor between the day and the dates keep their order among themselves.
    const turned = [...page().slice(0, 1), ...page().slice(1).reverse()];
    const own = ['numbers', 'donate', 'rich_text', 'call_to_action'];
    expect(names(compose(turned, 'registration_open'))).toEqual([
      ...ORDER.slice(0, 4),
      ...[...own].reverse(),
      ...ORDER.slice(8),
      'final',
    ]);
  });

  test('before registration and after it, without that call', () => {
    for (const state of ['announced', 'preparation'] as const) {
      expect(names(compose(page(), state)), state).toEqual(ORDER);
    }
  });

  test('without a season, and so without its dates', () => {
    expect(names(compose(page(), 'none'))).toEqual(ORDER.filter((name) => name !== 'dates'));
  });

  test('with the pictures first while the mission is on', () => {
    expect(names(compose(page(), 'in_mission'))).toEqual([
      'hero',
      'pictures',
      ...ORDER.slice(1).filter((name) => name !== 'pictures'),
    ]);
  });

  test('as the thanks when it is over: what it left, and nothing to be decided', () => {
    expect(names(compose(page(), 'thanks'))).toEqual([
      'hero',
      'pictures',
      'voices',
      'numbers',
      'call_to_action',
    ]);
  });
});

describe('composeHome and who looks after you', () => {
  test('takes the promises and the people who keep them into one part', () => {
    const cards = promises();
    const team = people();
    expect(compose([hero(), team, cards], 'none')[1]).toEqual({
      kind: 'care',
      block: cards,
      people: team,
    });
    expect(compose([hero(), cards], 'none')[1]).toEqual({
      kind: 'care',
      block: cards,
      people: null,
    });
  });

  test('makes no promise of what a card forbids or asks people to bring', () => {
    const cards = promises();
    for (const tone of ['dont', 'bring'] as const) {
      const rules: RuleCardsBlock = {
        ...promises(),
        cards: [...cards.cards, { tone, title: text('Phones at night'), items: [] }],
      };
      expect(compose([hero(), rules], 'none').slice(1), tone).toEqual([
        { kind: 'block', block: rules },
      ]);
      // The next cards are still the promises.
      expect(names(compose([hero(), rules, cards], 'none')), tone).toEqual([
        'hero',
        'care',
        'rule_cards',
      ]);
    }
  });

  test('is not there without its promises: people alone stay a part of the editor', () => {
    const team = people();
    expect(compose([hero(), team], 'none')).toEqual([
      expect.objectContaining({ kind: 'hero' }),
      { kind: 'block', block: team },
    ]);
  });
});

describe('composeHome and what stands on Get ready', () => {
  test('draws neither the steps nor the resources nor the coming events, in any state', () => {
    for (const state of STATES) {
      const blocks = [hero(), steps(), fed('resources_teaser'), fed('events_teaser')];
      const rest = names(compose(blocks, state, { hasDates: false }));
      expect(
        rest.filter((name) => name !== 'hero' && name !== 'facts'),
        state,
      ).toEqual([]);
    }
  });
});

describe('composeHome and a second block of a part', () => {
  test('keeps the editor’s second text of a kind as a part of its own', () => {
    const [one, two] = [story(), story()];
    expect(compose([hero(), one, two], 'none').slice(1)).toEqual([
      { kind: 'day', block: one },
      { kind: 'block', block: two },
    ]);
  });

  test('draws the voices and the pictures once, since a second block would show the same ones', () => {
    const blocks = [hero(), hero(), fed('gallery'), fed('gallery'), fed('testimonials')];
    expect(names(compose([...blocks, fed('testimonials')], 'none'))).toEqual([
      'hero',
      'voices',
      'pictures',
    ]);
  });
});

describe('composeHome puts the hero first', () => {
  test('with a hero block, which it draws once', () => {
    const heroBlock = hero();
    const sections = compose([heroBlock, story(), questions()], 'none');
    expect(sections[0]).toEqual({ kind: 'hero', block: heroBlock });
    expect(names(sections).filter((name) => name === 'hero')).toHaveLength(1);
  });

  test('without a hero block', () => {
    const sections = compose([story(), questions()], 'announced');
    expect(sections[0]).toEqual({ kind: 'hero', block: null });
    expect(names(sections).filter((name) => name === 'hero')).toHaveLength(1);
  });

  test('with no block at all', () => {
    expect(compose([], 'none')).toEqual([{ kind: 'hero', block: null }]);
  });

  test('without changing a stored block', () => {
    const blocks = [hero(), facts(), story(), numbers(), donate(), questions(), linkCall()];
    const before = structuredClone(blocks);
    for (const state of STATES) compose(blocks, state);
    expect(blocks).toEqual(before);
  });
});

describe("composeHome and the season's facts and dates", () => {
  test('gives the season to the facts of the editor, and draws them without one', () => {
    for (const state of ['announced', 'registration_open', 'preparation', 'in_mission'] as const) {
      const factsBlock = facts();
      expect(
        compose([hero(), story(), factsBlock], state).find(({ kind }) => kind === 'facts'),
        state,
      ).toEqual({ kind: 'facts', block: factsBlock, season: true });
      expect(compose([hero(), story()], state)[1], state).toEqual({
        kind: 'facts',
        block: null,
        season: true,
      });
    }
  });

  test('keeps only the block items with no featured season', () => {
    const factsBlock = facts();
    expect(compose([hero(), factsBlock], 'none')[1]).toEqual({
      kind: 'facts',
      block: factsBlock,
      season: false,
    });
    expect(names(compose([hero(), story()], 'none'))).not.toContain('facts');
  });

  test('draws no facts and no dates once the season is over', () => {
    expect(names(compose([hero(), facts(), story()], 'thanks'))).toEqual(['hero']);
  });

  test('draws no dates when the season has none to draw', () => {
    expect(names(compose([hero()], 'announced', { hasDates: false }))).toEqual(['hero', 'facts']);
  });
});

describe('composeHome and the end of the page (decision 18)', () => {
  test('is an editor’s apply call only while the season takes applications and there is a way to apply', () => {
    const call = applyCall();
    const last = compose([call, hero(), story()], 'registration_open').at(-1);
    expect(last).toEqual({ kind: 'final', block: call });
    for (const state of STATES) {
      if (state === 'registration_open') continue;
      expect(names(compose([hero(), call], state)), state).not.toContain('final');
    }
    expect(names(compose([hero(), call], 'registration_open', { hasApply: false }))).not.toContain(
      'final',
    );
  });

  test('is left to the site without one, the page having no end of its own to add', () => {
    expect(names(compose([hero(), linkCall()], 'registration_open'))).toEqual([
      'hero',
      'facts',
      'call_to_action',
      'dates',
    ]);
  });
});
