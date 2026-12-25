// Acceptance tests 1 and 2 of docs/slices/P1-06.md: the season's state and main action, and the order of the
// home page's sections (decisions 3, 4, 17, 18 and 23).
import { describe, expect, test } from 'vitest';

import type {
  Block,
  CallToActionBlock,
  DonateBlock,
  FactsBlock,
  HeroBlock,
  NumbersBlock,
  PeopleBlock,
  QuestionsBlock,
  RichTextBlock,
  StepsBlock,
  StoryBlock,
} from '@platform/content/blocks';
import type { PublicSeason } from '@platform/season/public';

import {
  composeHome,
  homeState,
  mainAction,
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
/** A block type the composition has no row for (decision 23), as a later slice would add it. */
function gallery(): Block {
  return { key: key(), type: 'gallery', items: [] } as unknown as Block;
}

/**
 * A section by name: the block type of a section drawn by P1-04's component, `call_to_action` for a final
 * call that is the editor's block, `final` for the default apply call, else the section's kind.
 */
function nameOf(section: HomeSection): string {
  if (section.kind === 'block') return section.block.type;
  if (section.kind === 'final') return section.block === null ? 'final' : 'call_to_action';
  return section.kind;
}

function names(sections: readonly HomeSection[]): string[] {
  return sections.map(nameOf);
}

function compose(
  blocks: readonly Block[],
  state: HomeState,
  options: { hasApply?: boolean; hasDonate?: boolean; prepareCards?: number } = {},
): HomeSection[] {
  return composeHome({
    blocks,
    state,
    hasApply: options.hasApply ?? true,
    hasDonate: options.hasDonate ?? true,
    prepareCards: options.prepareCards ?? 0,
  });
}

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
};

describe('acceptance 1: homeState', () => {
  test('gives each public state of the featured season', () => {
    const states = [
      'announced',
      'registration_open',
      'preparation',
      'in_mission',
      'thanks',
    ] as const;
    for (const state of states) {
      expect(homeState(seasonIn(state)), state).toBe(state);
    }
  });

  test('gives none without a featured season', () => {
    expect(homeState(null)).toBe('none');
  });
});

describe('acceptance 1: mainAction', () => {
  test('is apply in registration_open, only with an address', () => {
    expect(mainAction('registration_open', LINKS)).toEqual({ kind: 'apply', href: LINKS.apply });
    expect(mainAction('registration_open', { signIn: LINKS.signIn })).toBeNull();
  });

  test('is sign in in preparation', () => {
    expect(mainAction('preparation', LINKS)).toEqual({ kind: 'sign_in', href: LINKS.signIn });
    expect(mainAction('preparation', { signIn: LINKS.signIn })).toEqual({
      kind: 'sign_in',
      href: LINKS.signIn,
    });
  });

  test('is donate in in_mission, only with the address of the giving section', () => {
    expect(mainAction('in_mission', LINKS)).toEqual({ kind: 'donate', href: LINKS.give });
    expect(mainAction('in_mission', { signIn: LINKS.signIn, apply: LINKS.apply })).toBeNull();
  });

  test('is notify in announced, thanks and none, only with an address', () => {
    for (const state of ['announced', 'thanks', 'none'] as const) {
      expect(mainAction(state, LINKS), state).toEqual({ kind: 'notify', href: LINKS.notify });
      expect(
        mainAction(state, {
          signIn: LINKS.signIn,
          apply: LINKS.apply,
          give: LINKS.give,
        }),
        state,
      ).toBeNull();
    }
  });

  test('never offers apply outside registration_open', () => {
    for (const state of ['announced', 'preparation', 'in_mission', 'thanks', 'none'] as const) {
      expect(mainAction(state, LINKS)?.kind, state).not.toBe('apply');
    }
  });
});

describe('acceptance 2: composeHome puts the hero first', () => {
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
    compose(blocks, 'in_mission', { prepareCards: 3 });
    compose(blocks, 'thanks', { prepareCards: 3 });
    compose(blocks, 'registration_open', { prepareCards: 3 });
    expect(blocks).toEqual(before);
  });
});

describe("acceptance 2: composeHome and the season's facts", () => {
  test('merges them into the first facts block, where the editor put it', () => {
    const factsBlock = facts();
    const sections = compose([hero(), story(), factsBlock, questions()], 'registration_open');
    expect(names(sections).slice(0, 4)).toEqual(['hero', 'story', 'facts', 'questions']);
    expect(sections[2]).toEqual({ kind: 'facts', block: factsBlock, season: true });
    expect(names(sections).filter((name) => name === 'facts')).toHaveLength(1);
  });

  test('adds them as a section after the hero without a facts block', () => {
    const sections = compose([hero(), story(), questions()], 'announced');
    expect(sections[1]).toEqual({ kind: 'facts', block: null, season: true });
    expect(names(sections).slice(0, 4)).toEqual(['hero', 'facts', 'story', 'questions']);
  });

  test('gives the season facts in announced, registration_open, preparation and in_mission', () => {
    for (const state of ['announced', 'registration_open', 'preparation', 'in_mission'] as const) {
      const factsBlock = facts();
      const sections = compose([hero(), factsBlock, story()], state);
      expect(
        sections.find((section) => section.kind === 'facts'),
        state,
      ).toEqual({ kind: 'facts', block: factsBlock, season: true });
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

  test('leaves out the facts, the season and the block, in thanks', () => {
    expect(names(compose([hero(), facts(), story()], 'thanks'))).not.toContain('facts');
    expect(names(compose([hero(), story()], 'thanks'))).not.toContain('facts');
  });
});

describe('acceptance 2: composeHome per state (decision 4)', () => {
  const page = (): Block[] => [
    hero(),
    facts(),
    story(),
    numbers(),
    steps(),
    donate(),
    questions(),
    richText(),
    people(),
    linkCall(),
  ];
  const ALL = [
    'hero',
    'facts',
    'story',
    'numbers',
    'steps',
    'donate',
    'questions',
    'rich_text',
    'people',
    'call_to_action',
  ];

  test('keeps every section in announced and none', () => {
    for (const state of ['announced', 'none'] as const) {
      expect(names(compose(page(), state)), state).toEqual(ALL);
    }
  });

  test('leaves out the steps alone in preparation, when nobody can apply any more', () => {
    expect(names(compose(page(), 'preparation'))).toEqual(ALL.filter((name) => name !== 'steps'));
  });

  test('keeps every section in registration_open and adds the default final call', () => {
    expect(names(compose(page(), 'registration_open'))).toEqual([...ALL, 'final']);
  });

  test('leaves out the steps and keeps each donate block in its place in in_mission', () => {
    const first = donate();
    const second = donate();
    const blocks = [hero(), story(), steps(), facts(), numbers(), first, questions(), second];
    const sections = compose(blocks, 'in_mission', { prepareCards: 3 });
    expect(names(sections)).not.toContain('steps');
    expect(names(sections)).not.toContain('prepare');
    expect(sections[4]).toEqual({ kind: 'block', block: first });
    expect(names(sections)).toEqual([
      'hero',
      'story',
      'facts',
      'numbers',
      'donate',
      'questions',
      'donate',
    ]);
    expect(sections[sections.length - 1]).toEqual({ kind: 'block', block: second });
  });

  test('keeps the hero, the numbers moved after it, and a final call that leads somewhere in thanks', () => {
    const blocks = [
      hero(),
      facts(),
      story(),
      steps(),
      numbers(),
      donate(),
      questions(),
      richText(),
      people(),
      linkCall(),
    ];
    expect(names(compose(blocks, 'thanks', { prepareCards: 3 }))).toEqual([
      'hero',
      'numbers',
      'call_to_action',
    ]);
  });

  test('moves the numbers ahead of a call the editor placed before them in thanks', () => {
    const call = linkCall();
    const numbersBlock = numbers();
    expect(compose([hero(), call, numbersBlock], 'thanks')).toEqual([
      expect.objectContaining({ kind: 'hero' }),
      { kind: 'numbers', block: numbersBlock },
      { kind: 'final', block: call },
    ]);
  });

  test('moves the numbers after the hero in thanks, also without a hero block', () => {
    const numbersBlock = numbers();
    const sections = compose([story(), questions(), numbersBlock], 'thanks');
    expect(sections).toEqual([
      { kind: 'hero', block: null },
      { kind: 'numbers', block: numbersBlock },
    ]);
  });
});

describe('acceptance 2: composeHome places Prepare', () => {
  test('after the questions, whatever follows them', () => {
    const sections = compose([hero(), story(), questions(), donate(), donate()], 'none', {
      prepareCards: 2,
    });
    expect(names(sections)).toEqual(['hero', 'story', 'questions', 'prepare', 'donate', 'donate']);
  });

  test('after the last of several questions blocks', () => {
    const sections = compose([hero(), story(), questions(), people(), questions()], 'none', {
      prepareCards: 1,
    });
    expect(names(sections)).toEqual([
      'hero',
      'story',
      'questions',
      'people',
      'questions',
      'prepare',
    ]);
  });

  test('else before the default final call', () => {
    const sections = compose([hero(), story(), people()], 'registration_open', { prepareCards: 3 });
    expect(names(sections)).toEqual(['hero', 'facts', 'story', 'people', 'prepare', 'final']);
  });

  test("else before the editor's final apply call", () => {
    const sections = compose([hero(), story(), applyCall()], 'registration_open', {
      prepareCards: 3,
    });
    expect(names(sections)).toEqual(['hero', 'facts', 'story', 'prepare', 'call_to_action']);
  });

  test('else last', () => {
    const sections = compose([hero(), story(), people()], 'none', { prepareCards: 3 });
    expect(names(sections)).toEqual(['hero', 'story', 'people', 'prepare']);
    expect(sections[3]).toEqual({ kind: 'prepare' });
  });

  test('not at all with no card', () => {
    expect(names(compose([hero(), story(), donate()], 'none', { prepareCards: 0 }))).not.toContain(
      'prepare',
    );
  });

  test('not at all in in_mission and thanks', () => {
    for (const state of ['in_mission', 'thanks'] as const) {
      expect(
        names(compose([hero(), story(), donate()], state, { prepareCards: 3 })),
        state,
      ).not.toContain('prepare');
    }
  });

  test('in announced and preparation as in none', () => {
    for (const state of ['announced', 'preparation'] as const) {
      const sections = compose([hero(), story(), questions()], state, { prepareCards: 2 });
      expect(names(sections), state).toEqual(['hero', 'facts', 'story', 'questions', 'prepare']);
    }
  });
});

describe('acceptance 2: composeHome and the default final call (decision 18)', () => {
  test('is not appended in registration_open when an apply call is the last block', () => {
    const call = applyCall();
    const sections = compose([hero(), story(), call], 'registration_open');
    expect(names(sections)).toEqual(['hero', 'facts', 'story', 'call_to_action']);
    expect(names(sections)).not.toContain('final');
  });

  test('is appended in registration_open when the apply call is not last', () => {
    const sections = compose([hero(), applyCall(), story()], 'registration_open');
    expect(names(sections)).toEqual(['hero', 'facts', 'call_to_action', 'story', 'final']);
    expect(sections[sections.length - 1]).toEqual({ kind: 'final', block: null });
  });

  test('is appended in registration_open when the last call is not an apply call', () => {
    const sections = compose([hero(), story(), linkCall()], 'registration_open');
    expect(sections[sections.length - 1]).toEqual({ kind: 'final', block: null });
  });

  test('is appended in registration_open when the page has no call at all', () => {
    const sections = compose([hero(), story()], 'registration_open');
    expect(names(sections)).toEqual(['hero', 'facts', 'story', 'final']);
  });

  test('is not appended in registration_open without an apply address', () => {
    expect(
      names(compose([hero(), story()], 'registration_open', { hasApply: false })),
    ).not.toContain('final');
  });

  test('is never appended in the other states', () => {
    for (const state of ['announced', 'preparation', 'in_mission', 'thanks', 'none'] as const) {
      expect(names(compose([hero(), story(), linkCall()], state)), state).not.toContain('final');
      expect(names(compose([hero(), story()], state)), state).not.toContain('final');
    }
  });
});

describe('acceptance 2: composeHome and a block type without a row (decision 23)', () => {
  test('draws it in place', () => {
    const later = gallery();
    const sections = compose([hero(), story(), later, questions()], 'announced');
    expect(names(sections)).toEqual(['hero', 'facts', 'story', 'gallery', 'questions']);
    expect(sections[3]).toEqual({ kind: 'block', block: later });
  });

  test('draws it in place with no featured season', () => {
    const later = gallery();
    const sections = compose([hero(), later, story()], 'none');
    expect(sections[1]).toEqual({ kind: 'block', block: later });
  });
});
