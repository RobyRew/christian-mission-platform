/**
 * The composition of the home page (docs/slices/P1-22.md, 3.14, "Home"): one order for every season, the opening,
 * four facts, who looks after you, a day at camp, the season's dates, voices, pictures, questions, and the one
 * action again. Pure: the page reads, this module orders, the components draw. It never changes a stored block; the
 * place of a part is the page's, its words are the editor's, and what the season's state has no use for is left out.
 */
import type {
  Block,
  CallToActionBlock,
  FactsBlock,
  FedBlock,
  HeroBlock,
  NumbersBlock,
  PeopleBlock,
  RuleCardsBlock,
  StoryBlock,
} from '@platform/content/blocks';
import { dayIn } from '@platform/core/season/time';
import type { PublicSeason } from '@platform/season/public';

/** The featured season's state, or `none` when no season is featured. */
export type HomeState =
  'announced' | 'registration_open' | 'preparation' | 'in_mission' | 'thanks' | 'none';

/** The hero's main action (decision 4); its address or form comes from the page (decision 6). */
export type MainAction =
  | { kind: 'apply'; href: string }
  | { kind: 'sign_in'; href: string }
  /** The page's give band or the giving section, never the payment provider: both say what a gift pays for. */
  | { kind: 'donate'; href: string }
  /** The newsletter box (P1-S3). */
  | { kind: 'notify'; href: string }
  /** The pictures or the voices of the season that is over (docs/slices/P1-22.md, 3.14). */
  | { kind: 'look'; href: string };

export type HomeSection =
  | { kind: 'hero'; block: HeroBlock | null }
  /** `season`: the season's facts come first in the list (decision 9). */
  | { kind: 'facts'; block: FactsBlock | null; season: boolean }
  /** Who looks after you: what is promised to parents, and the people who promise it. */
  | { kind: 'care'; block: RuleCardsBlock; people: PeopleBlock | null }
  /** A day at camp. */
  | { kind: 'day'; block: StoryBlock }
  /** The dated line of the season. */
  | { kind: 'dates' }
  | { kind: 'voices'; block: FedBlock }
  | { kind: 'pictures'; block: FedBlock }
  | { kind: 'numbers'; block: NumbersBlock }
  /** The editor's own apply call, whose words then stand at the end of the page. */
  | { kind: 'final'; block: CallToActionBlock }
  /** Drawn by P1-04's component of its type. */
  | { kind: 'block'; block: Block };

export interface ComposeInput {
  blocks: readonly Block[];
  state: HomeState;
  /** Whether the page has an apply address (the featured season takes applications). */
  hasApply: boolean;
  /** Whether the site has a donate action (a hosted button id). */
  hasDonate: boolean;
  /** Whether the season has a day for its dated line. */
  hasDates: boolean;
}

/** The states that draw the season's facts (decision 4, row "Season facts"). */
const SEASON_FACT_STATES: ReadonlySet<HomeState> = new Set([
  'announced',
  'registration_open',
  'preparation',
  'in_mission',
]);

/**
 * The states that draw the steps, here and on the Mission page: their first is to apply, which nobody can once
 * the team is chosen.
 */
export const STEPS_STATES: ReadonlySet<HomeState> = new Set([
  'announced',
  'registration_open',
  'none',
]);

/** What of a season says whether it takes applications. */
type Registration = Pick<
  PublicSeason,
  'state' | 'registrationOpensOn' | 'registrationClosesOn' | 'timeZone'
>;

/**
 * Where `now` stands to the days of registration of a season in `registration_open`, in its own time zone: before the
 * first of them, among them or after the last. The state is moved by the worker or by hand, so a season can stand in it
 * before its first day and a while after its last one.
 */
function registrationAt(season: Registration, now: Date): 'before' | 'open' | 'after' {
  const today = dayIn(now, season.timeZone);
  const { registrationOpensOn: opens, registrationClosesOn: closes } = season;
  // Days written YYYY-MM-DD compare as texts.
  if (today === null) return 'open';
  if (opens !== null && today < opens) return 'before';
  return closes !== null && today > closes ? 'after' : 'open';
}

/**
 * Whether `season` takes applications at `now`: it is in `registration_open`, and today is one of its days of
 * registration (docs/slices/P1-23.md, section 10), as the database asks before it takes one
 * (`season_accepts_applications`). By the state alone the button promised a form that was closed.
 */
export function takesApplications(season: Registration, now: Date = new Date()): boolean {
  return season.state === 'registration_open' && registrationAt(season, now) === 'open';
}

/**
 * The season's state as the site reads it; a season outside the public states counts as none. One in
 * `registration_open` counts as announced before its first day of registration and as preparing after the last, though
 * its state says otherwise.
 */
export function homeState(season: PublicSeason | null, now: Date = new Date()): HomeState {
  if (season === null) return 'none';
  switch (season.state) {
    case 'registration_open': {
      const at = registrationAt(season, now);
      return at === 'before' ? 'announced' : at === 'after' ? 'preparation' : season.state;
    }
    case 'announced':
    case 'preparation':
    case 'in_mission':
    case 'thanks':
      return season.state;
    default:
      return 'none';
  }
}

/** A given, non-blank value, or nothing. */
function given(value: string | undefined): string | undefined {
  return value === undefined || value === '' ? undefined : value;
}

/**
 * The one action of the season's state (docs/slices/P1-22.md, 3.14), or null when its address is missing: apply while
 * the season takes applications; "Get notified" before that, after its last day of registration and without a season;
 * donate during the mission; and once it is over the pictures or the voices of it (`look`), or "Get notified" on a
 * page that has neither. Sign in, which stands in the head of every page, takes the place of "Get notified" after the
 * last day only on a deployment without the newsletter's settings.
 */
export function mainAction(
  state: HomeState,
  links: {
    apply?: string | undefined;
    signIn: string;
    notify?: string | undefined;
    give?: string | undefined;
    look?: string | undefined;
  },
): MainAction | null {
  const notify = given(links.notify);
  const notified: MainAction | null =
    notify === undefined ? null : { kind: 'notify', href: notify };
  switch (state) {
    case 'registration_open': {
      const href = given(links.apply);
      return href === undefined ? null : { kind: 'apply', href };
    }
    case 'preparation':
      return notified ?? { kind: 'sign_in', href: links.signIn };
    case 'in_mission': {
      const href = given(links.give);
      return href === undefined ? null : { kind: 'donate', href };
    }
    case 'thanks': {
      const href = given(links.look);
      return href === undefined ? notified : { kind: 'look', href };
    }
    case 'announced':
    case 'none':
      return notified;
  }
}

/** Whether a call to action's action leads somewhere on this page (decision 18). */
function callLeads(block: CallToActionBlock, input: ComposeInput): boolean {
  switch (block.action.kind) {
    case 'apply':
      return input.hasApply;
    case 'donate':
      return input.hasDonate;
    case 'link':
      // The component checks the label and the address of a link, and leaves the block out without them.
      return true;
  }
}

/** The first block of `type` among `blocks`. */
function firstOf<T extends Block['type']>(
  blocks: readonly Block[],
  type: T,
): Extract<Block, { type: T }> | null {
  return blocks.find((block): block is Extract<Block, { type: T }> => block.type === type) ?? null;
}

/**
 * The first cards of `blocks` that can be read as promises. The part draws a card without its tone, so what a card
 * forbids or asks people to bring would stand there as something the organisation promises.
 */
function promisesOf(blocks: readonly Block[]): RuleCardsBlock | null {
  return (
    blocks.find(
      (block): block is RuleCardsBlock =>
        block.type === 'rule_cards' &&
        block.cards.every(({ tone }) => tone !== 'dont' && tone !== 'bring'),
    ) ?? null
  );
}

/** The first block of `blocks` the site itself fills with `type`. */
function firstFed(blocks: readonly Block[], type: FedBlock['type']): FedBlock | null {
  return blocks.find((block): block is FedBlock => block.type === type) ?? null;
}

/**
 * The ordered sections of the home page. The order is the page's own, whatever order the blocks were written in:
 *
 * 1. the opening, with the page's first `hero` or none;
 * 2. the facts of the season and the first `facts`;
 * 3. who looks after you: the first `rule_cards` that forbids nothing and asks for nothing (`promisesOf`), whose cards
 *    are the promises, with the first `people`. Without the cards there is no such part, since nobody has written it,
 *    and the people are a part of the editor's own;
 * 4. a day at camp: the first `story`;
 * 5. the parts of the editor's own, in the order they were written: numbers, texts, a give band, people without
 *    promises, rules, a call that is not for applying;
 * 6. the dated line of the season;
 * 7. the voices, the pictures and the questions.
 *
 * The page ends with the action of the season's state, which the site draws; an editor's own apply call takes its
 * place while the season takes applications.
 *
 * During the mission the pictures come first after the opening (docs/slices/P2-15.md, choice 9). After it the page is
 * the thanks, the pictures, the voices and the numbers: what was to be decided before is over. The steps, the
 * resources and the coming events are not drawn here: they are parts of Get ready (docs/slices/P1-22.md, 3.14).
 */
export function composeHome(input: ComposeInput): HomeSection[] {
  const { blocks, state } = input;
  const over = state === 'thanks';
  const seasonFacts = SEASON_FACT_STATES.has(state);

  const facts = firstOf(blocks, 'facts');
  const promises = promisesOf(blocks);
  const people = promises === null ? null : firstOf(blocks, 'people');
  const day = firstOf(blocks, 'story');
  const voices = firstFed(blocks, 'testimonials');
  const pictures = firstFed(blocks, 'gallery');
  const taken = new Set<Block | null>([facts, promises, people, day, voices, pictures]);

  const own: HomeSection[] = [];
  const questions: HomeSection[] = [];
  const calls: CallToActionBlock[] = [];
  for (const block of blocks) {
    if (taken.has(block)) continue;
    switch (block.type) {
      case 'hero':
      case 'testimonials':
      case 'gallery':
        // A second hero would be a second `h1`; a second block of voices or of pictures would draw the same ones.
        break;
      case 'steps':
      case 'resources_teaser':
      case 'events_teaser':
        break;
      case 'numbers':
        own.push({ kind: 'numbers', block });
        break;
      case 'questions':
        if (!over) questions.push({ kind: 'block', block });
        break;
      case 'call_to_action':
        if (!callLeads(block, input)) break;
        if (block.action.kind === 'apply') calls.push(block);
        else own.push({ kind: 'block', block });
        break;
      case 'facts':
      case 'story':
      case 'people':
      case 'rich_text':
      case 'donate':
      case 'rule_cards':
        if (!over) own.push({ kind: 'block', block });
        break;
      default: {
        // Every type of the library has its place above: a type added without one does not type-check here.
        const unhandled: never = block;
        own.push({ kind: 'block', block: unhandled });
      }
    }
  }

  const sections: HomeSection[] = [{ kind: 'hero', block: firstOf(blocks, 'hero') }];
  const seen: HomeSection[] = pictures === null ? [] : [{ kind: 'pictures', block: pictures }];
  const heard: HomeSection[] = voices === null ? [] : [{ kind: 'voices', block: voices }];
  if (over) return [...sections, ...seen, ...heard, ...own];

  if (state === 'in_mission') sections.push(...seen);
  if (seasonFacts || facts !== null) {
    sections.push({ kind: 'facts', block: facts, season: seasonFacts });
  }
  if (promises !== null) sections.push({ kind: 'care', block: promises, people });
  if (day !== null) sections.push({ kind: 'day', block: day });
  sections.push(...own);
  if (seasonFacts && input.hasDates) sections.push({ kind: 'dates' });
  sections.push(...heard);
  if (state !== 'in_mission') sections.push(...seen);
  sections.push(...questions);
  const [call] = calls;
  if (call !== undefined && state === 'registration_open') {
    sections.push({ kind: 'final', block: call });
  }
  return sections;
}
