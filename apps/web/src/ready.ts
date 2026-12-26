/**
 * Get ready (docs/slices/P1-22.md, 3.14), at the address `/rules` had: what the page reads and how it sorts what it
 * read into its five parts: How it goes, What to bring, The rules, the letter for supporters and the materials.
 *
 * What an editor wrote stays where it was written: the lists and the texts are the blocks of the page `rules`, and
 * the sentences of "How to take part" are the block of steps of the page `rules` or, without one, of `mission`. The
 * days are the season's own and are never typed twice: a step whose date is a variable of the season becomes the
 * step of that day.
 *
 * The functions are pure apart from `loadReady`, whose readers a test replaces.
 */
import type {
  Block,
  RichTextBlock,
  RuleCard,
  RuleTone,
  StepItem,
  StepsBlock,
} from '@platform/content/blocks';
import { ruleCardId } from '@platform/content/components/rule-card.ts';
import { dayOf } from '@platform/content/dates';
import type { PublishedPage } from '@platform/content/public';
import { fallbackLang, resolvedText, type Values } from '@platform/content/values';
import { dayIn } from '@platform/core/season/time';
import { variablesIn } from '@platform/core/season/variables';
import { homeState } from '@platform/home/compose';
import type { Locale, MessageKey, Translate } from '@platform/i18n';
import type { PublicResource } from '@platform/resources/listing';
import { monthSpan } from '@platform/season/events/calendar';
import type { PublicEvent } from '@platform/season/events/public';
import type { PublicSeason } from '@platform/season/public';
import { placeToday, type StepState } from '@platform/ui/dated-line';

import {
  type AgendaItem,
  agendaItems,
  calendarSeasons,
  type CalendarView,
  dateId,
  daysInWords,
  mapHref,
} from './calendar.ts';
import {
  type ContentPageReaders,
  type ContentPageResult,
  loadContentPage,
  readersFor,
} from './content-page.ts';
import { ContentReadError } from './content.ts';
import { EventReadError, type EventSpan, publicEvents } from './events.ts';
import { SEASON_DAYS } from './mission.ts';
import { publicResources, ResourceReadError, supportLetter } from './resources.ts';
import { publicSeasons, SeasonReadError } from './season.ts';

/** The address of the page. */
export const READY_PATH = '/rules';

/** The parts of the page, in its order; each is the anchor of its part. */
export const READY_PARTS = ['dates', 'bring', 'rules', 'letter', 'materials'] as const;
export type ReadyPart = (typeof READY_PARTS)[number];

// ---------------------------------------------------------------------------------------------------------
// What the page reads
// ---------------------------------------------------------------------------------------------------------

/** What a part of its own is drawn from, or `null` when its reading failed: the rest of the page stands. */
export interface ReadyData {
  /** The page as its frame draws it: published, being written, or failed as a whole. */
  result: ContentPageResult;
  /** Every public season and the public events of the view. */
  dates: { seasons: PublicSeason[]; events: PublicEvent[] } | null;
  /** The published resources that have something to open. */
  resources: PublicResource[] | null;
  /** The steps of "How to take part", from `rules` or else from `mission`. */
  steps: StepsBlock | null;
}

export interface ReadyReaders extends ContentPageReaders {
  publicSeasons(): Promise<PublicSeason[]>;
  publicEvents(span: EventSpan): Promise<PublicEvent[]>;
  publicResources(): Promise<PublicResource[]>;
}

/** The readers of this process for one request; the featured season is read once for the page and its frame. */
export function readyReadersFor(locals: Pick<App.Locals, 'featured'>): ReadyReaders {
  return { ...readersFor(locals), publicSeasons, publicEvents, publicResources };
}

const DAY_MS = 86_400_000;
/** How far back the events are read that the list folds under "Past": a year. */
const PAST_MS = 365 * DAY_MS;

/** The instants the events are read from: the past year, or the first day of the month asked for if it is sooner. */
export function readySpan(view: CalendarView, now: Date): EventSpan {
  const year = new Date(now.getTime() - PAST_MS);
  const from = view.view === 'month' ? monthSpan(view.month).from : year;
  return { from: from < year ? from : year, to: null };
}

/** `reading`, or null when it failed as one of `failures`, which its reader has logged. */
async function orNull<T>(
  reading: Promise<T>,
  failures: readonly (new (...args: never[]) => Error)[],
): Promise<T | null> {
  try {
    return await reading;
  } catch (failure) {
    if (failures.some((known) => failure instanceof known)) return null;
    throw failure;
  }
}

/** The first block of steps with a step in it. */
function stepsOf(page: PublishedPage | null): StepsBlock | null {
  const steps = page?.blocks.find(
    (block): block is StepsBlock => block.type === 'steps' && block.items.length > 0,
  );
  return steps ?? null;
}

/**
 * The page's readings, all at once. The page's own text or the featured season failing is the error page. The
 * dates or the resources failing is a part that says so. The sentences of the page `mission` failing leaves the
 * line with its days.
 */
export async function loadReady(options: {
  locale: Locale;
  organisation: string;
  now: Date;
  view: CalendarView;
  readers: ReadyReaders;
}): Promise<ReadyData> {
  const { locale, organisation, now, view, readers } = options;
  const page = readers.pageContent('rules');
  // Awaited later, by the frame's loader: a failure until then is not one nobody handles.
  void page.catch(() => undefined);
  const [mission, seasons, events, resources] = await Promise.all([
    orNull(readers.pageContent('mission'), [ContentReadError]),
    orNull(readers.publicSeasons(), [SeasonReadError]),
    orNull(readers.publicEvents(readySpan(view, now)), [EventReadError]),
    orNull(readers.publicResources(), [ResourceReadError]),
  ]);
  const dates = seasons === null || events === null ? null : { seasons, events };
  // A resource with nothing to open is not listed (docs/slices/P1-08.md, after the review, ruling 12).
  const open = resources?.filter((resource) => resource.items.length > 0) ?? null;
  // A part that failed is drawn, since it says so: the page is then not one "being written".
  const ownContent =
    dates === null ||
    dates.seasons.length + dates.events.length > 0 ||
    open === null ||
    open.length > 0;
  const result = await loadContentPage({
    key: 'rules',
    name: 'ready.title',
    locale,
    organisation,
    ownContent,
    readers: { ...readers, pageContent: () => page },
  });
  const own = result.state === 'published' ? stepsOf(await page) : null;
  return { result, dates, resources: open, steps: own ?? stepsOf(mission) };
}

// ---------------------------------------------------------------------------------------------------------
// How it goes: the line of the season
// ---------------------------------------------------------------------------------------------------------

/** A step of the season's line, in words. */
export interface ReadyStep {
  name: string;
  /** `en` where the name is the English one on a page in another language. */
  nameLang?: 'en' | undefined;
  /** "Until 31 May", "10 July, 10:00", "2–13 August"; nothing for a step nobody gave a day. */
  when?: string;
  /** Where it is, the venue and then its address, with where a map finds it. */
  place?: { parts: string[]; map: string | null };
  /** One sentence of the editor, `lang` where it is the English one on a page in another language. */
  note?: string;
  noteLang?: 'en' | undefined;
  state: StepState;
  /** The share of the way to the next step that is behind us, on the one step the sun stands after. */
  today?: number;
}

/** The days of a season that make a step, by the name their step has in this module. */
type StepKey = 'apply' | 'answers' | 'contribution' | 'training' | 'travel' | 'mission' | 'back';

/** The step a variable of the season belongs to. */
const STEP_OF: Readonly<Record<string, StepKey>> = {
  'season.registration_opens': 'apply',
  'season.registration_closes': 'apply',
  'season.answers_by': 'answers',
  'season.contribution_due': 'contribution',
  'season.training_day': 'training',
  'season.travel_due': 'travel',
  'season.start': 'mission',
  'season.end': 'mission',
  'season.evaluation_day': 'back',
};

/**
 * The day an editor wrote out in English, "19 June 2027", with or without hours after it ("19 June 2027, 18:00"), or
 * null: what gives such a step its place on the line.
 */
export function writtenDay(text: string | undefined): string | null {
  const match = /^\s*(\d{1,2}) ([A-Za-z]+) (\d{4})(?:,?\s[^\d]*\d{1,2}:\d{2}.*)?\s*$/.exec(
    text ?? '',
  );
  if (match === null) return null;
  const at = new Date(`${match[1] ?? ''} ${match[2] ?? ''} ${match[3] ?? ''} UTC`);
  return Number.isNaN(at.getTime()) ? null : at.toISOString().slice(0, 10);
}

/** The hours a text names, from the first to the last: "17:00", "10:00 to 13:00". */
const HOURS = /\b\d{1,2}:\d{2}(?:.*\b\d{1,2}:\d{2})?\b/u;

/** `when` with the hours an editor wrote beside the day in `text`, unless it has its hours already. */
function withHours(when: string, text: string | undefined): string {
  const [hours] = HOURS.exec(text ?? '') ?? [];
  return hours === undefined || HOURS.test(when) ? when : `${when}, ${hours}`;
}

interface Entry extends Omit<ReadyStep, 'state' | 'today'> {
  key: StepKey | null;
  /** The day the step begins, and the last one it holds; nothing for a step nobody gave a day. */
  from?: string | undefined;
  to?: string | undefined;
}

/** The steps the season itself has a day for, in the order of their days; `ahead` while it takes no applications yet. */
function seasonEntries(
  season: PublicSeason,
  t: Translate,
  locale: Locale,
  { today, ahead: early }: { today: string; ahead: boolean },
): Entry[] {
  const day = (value: string): string => daysInWords(value, null, locale, { today });
  const entries: Entry[] = [];
  const add = (key: StepKey, name: MessageKey, on: string | null, more: Partial<Entry> = {}) => {
    if (on !== null) entries.push({ key, name: t(name), when: day(on), from: on, to: on, ...more });
  };

  const { registrationOpensOn: opens, registrationClosesOn: closes } = season;
  if (opens !== null || closes !== null) {
    const ahead = opens !== null && (early || closes === null);
    entries.push({
      key: 'apply',
      name: t('shell.apply'),
      when: ahead
        ? t('ready.apply.from', { day: day(opens) })
        : t('ready.apply.until', { day: day(closes ?? '') }),
      from: opens ?? undefined,
      to: closes ?? undefined,
    });
  }
  add('answers', 'mission.date.answersBy', season.answersOn);
  add('contribution', 'mission.date.contributionDue', season.contributionDueOn);
  const { trainingDay, trainingHour } = season;
  if (trainingDay !== null) {
    const parts = [season.trainingVenue ?? '', season.trainingAddress ?? ''].filter(
      (part) => part !== '',
    );
    add('training', 'mission.date.trainingDay', trainingDay, {
      when: trainingHour === null ? day(trainingDay) : `${day(trainingDay)}, ${trainingHour}`,
      ...(parts.length === 0 ? {} : { place: { parts, map: mapHref(parts.join(', ')) } }),
    });
  }
  add('travel', 'mission.date.travelDue', season.travelDueOn);
  if (season.startsOn !== null) {
    add('mission', 'portal.trip.mission', season.startsOn, {
      when: daysInWords(season.startsOn, season.endsOn, locale, { today }),
      to: season.endsOn ?? season.startsOn,
    });
  }
  add('back', 'ready.lookingBack', season.evaluationDay);

  // Days written YYYY-MM-DD compare as texts; the sort is stable, so days that fall together keep the order above.
  const begins = (entry: Entry): string => entry.from ?? entry.to ?? '';
  return entries.sort((one, other) =>
    begins(one) === begins(other) ? 0 : begins(one) < begins(other) ? -1 : 1,
  );
}

/** The text of a step in the page's language, or its English one with its `lang`; nothing for one that is missing. */
function said(
  text: StepItem['text'],
  locale: Locale,
  values: Values,
): { text: string; lang: 'en' | undefined } | null {
  if (text === undefined) return null;
  const words = resolvedText(text, locale, values);
  return words === null || words === '' ? null : { text: words, lang: fallbackLang(text, locale) };
}

/** The step of an editor's in which people are told their team, by the name the platform's first page has for it. */
const MEET_TEAM = 'meet your team';

/**
 * The step "Meet your team" while the teams of `season` are a secret until they are opened (docs/slices/P1-24.md): it
 * says so in the site's own words, since an editor's may promise that somebody is told before the others, and stands at
 * the day they open where the office shows it. The step of any other name, and of a season without a secret, is as the
 * editor wrote it.
 */
function teamStep(
  item: StepItem,
  { teams }: PublicSeason,
  { locale, t, today }: { locale: Locale; t: Translate; today: string },
): Partial<Entry> {
  if (teams?.secret !== true) return {};
  if (item.label.en.trim().toLowerCase() !== MEET_TEAM) return {};
  const { opensOn } = teams;
  return {
    note: t('ready.team.note'),
    noteLang: undefined,
    ...(opensOn === null
      ? {}
      : { when: daysInWords(opensOn, null, locale, { today }), from: opensOn, to: opensOn }),
  };
}

/** The season's step an editor's step is written about, by the variables of its date, and that day of `season`. */
function stepOf(item: StepItem, season: PublicSeason): { key: StepKey; day: string | null } | null {
  for (const name of variablesIn(item.date?.en ?? '')) {
    const variable = name.replace(/\.weekday$/, '');
    const key = STEP_OF[variable];
    if (key === undefined) continue;
    const field = SEASON_DAYS.find((one) => one.variable === variable)?.field;
    return { key, day: field === undefined ? null : season[field] };
  }
  return null;
}

/**
 * The line of `season`: its days in the order of the calendar, with the names and the sentences an editor wrote for
 * them in `steps`, and between them the steps of the editor that are no day of the season ("Meet your team"): at
 * their own day when it is written out, else after the step before them. Two steps written about one entry of the
 * season, the day the mission begins and the day it ends, are both drawn: the first names the entry, the second
 * stands at its own day. Hours written beside a day are said after it, "28 August, 17:00".
 *
 * - Applying is "now" for as long as the season takes applications, by its days of registration and not by its state
 *   alone (`homeState`). Any other step is done once its last day has
 *   passed and "now" on its days; one step at most is "now", the first of them.
 * - The sun stands after the last step that has begun (`placeToday`), at today where the season is.
 * - What nobody wrote is not said. The one sentence of the site's own is the form's, "One form. No account needed.",
 *   where the editor has none in the page's language, and until applications close.
 */
export function seasonLine(
  season: PublicSeason,
  steps: StepsBlock | null,
  options: { locale: Locale; values: Values; now: Date; t: Translate },
): ReadyStep[] {
  const { locale, values, now, t } = options;
  const today = dayIn(now, season.timeZone) ?? now.toISOString().slice(0, 10);
  const at = homeState(season, now);
  const line = seasonEntries(season, t, locale, { today, ahead: at === 'announced' });

  /** The place after which the next step of the editor's own goes. */
  let after = -1;
  const spoken = new Set<Entry>();
  for (const item of steps?.items ?? []) {
    const about = stepOf(item, season);
    const key = about?.key ?? null;
    const label = said(item.label, locale, values);
    const text = said(item.text, locale, values);
    const date = item.date === undefined ? null : said(item.date, locale, values);
    const known = key === null ? undefined : line.find((entry) => entry.key === key);
    if (known !== undefined && !spoken.has(known)) {
      spoken.add(known);
      known.when = withHours(known.when ?? '', date?.text);
      // A name in English on a page in another language gives way to the site's own word for the day.
      if (label !== null && label.lang === undefined) known.name = label.text;
      if (text !== null && !(key === 'apply' && text.lang === 'en')) {
        known.note = text.text;
        known.noteLang = text.lang;
      }
      after = line.indexOf(known);
      continue;
    }
    // A step of a day the season does not have is left out with its date, as a text with a variable without a value is.
    if ((about !== null && about.day === null) || label === null) continue;
    const own = about === null ? teamStep(item, season, { locale, t, today }) : {};
    const day = own.from ?? about?.day ?? writtenDay(item.date?.en);
    const entry: Entry = {
      key: null,
      name: label.text,
      nameLang: label.lang,
      ...(day === null
        ? date === null
          ? {}
          : { when: date.text }
        : {
            when: withHours(daysInWords(day, null, locale, { today }), date?.text),
            from: day,
            to: day,
          }),
      ...(text === null ? {} : { note: text.text, noteLang: text.lang }),
      ...own,
    };
    const later =
      day === null
        ? -1
        : line.findIndex((other) => {
            const begins = other.from ?? other.to;
            return begins !== undefined && begins > day;
          });
    after = day === null ? after + 1 : later === -1 ? line.length : later;
    line.splice(after, 0, entry);
  }

  const states = line.map((entry): StepState | null => {
    if (entry.key === 'apply') {
      return at === 'announced' ? 'next' : at === 'registration_open' ? 'now' : 'done';
    }
    const { from, to } = entry;
    if (from === undefined) return null;
    if (today < from) return 'next';
    return today > (to ?? from) ? 'done' : 'now';
  });
  const firstNow = states.indexOf('now');
  /** The day a step began; applying has begun although nobody has said since when, by today at the latest. */
  const begun = ({ key, from, to }: Entry, index: number): string | undefined => {
    if (from !== undefined || key !== 'apply' || states[index] === 'next') return from;
    return states[index] === 'done' && to !== undefined && to < today ? to : today;
  };
  const sun = placeToday(
    line.map((entry, index) => dayOf(begun(entry, index) ?? '')?.getTime()),
    dayOf(today)?.getTime() ?? now.getTime(),
  );
  return line.map(({ key, name, nameLang, when, place, note, noteLang }, index) => {
    // A step without a day is done once a later one is; only one step is "now".
    const state =
      states[index] ?? (states.slice(index).some((later) => later === 'done') ? 'done' : 'next');
    const sentence = note ?? (key === 'apply' && state !== 'done' ? t('ready.apply.note') : null);
    return {
      name,
      ...(nameLang === undefined ? {} : { nameLang }),
      ...(when === undefined ? {} : { when }),
      ...(place === undefined ? {} : { place }),
      ...(sentence === null ? {} : { note: sentence, noteLang }),
      state: state === 'now' && index !== firstNow ? 'next' : state,
      ...(sun?.step === index ? { today: sun.share } : {}),
    };
  });
}

/**
 * The days of `season` still to come, for "Add the dates to my calendar": as the rows of the calendar have them, but
 * the first and the last day of the mission as one entry over all its days, under the id of the first.
 */
export function daysAhead(
  season: PublicSeason,
  options: { locale: Locale; now: Date; t: Translate },
): AgendaItem[] {
  const { locale, now, t } = options;
  const items = agendaItems(calendarSeasons([season], locale, now), [], options);
  const ends = items.find((item) => item.id === dateId(season.slug, 'mission.date.end'));
  return items.flatMap((item): AgendaItem[] => {
    if (item === ends && season.startsOn !== null) return [];
    if (item.id !== dateId(season.slug, 'mission.date.start')) return item.past ? [] : [item];
    if (ends === undefined ? item.past : ends.past) return [];
    const days = [item.day, ...(ends === undefined || ends.day <= item.day ? [] : [ends.day])];
    return [{ ...item, title: t('portal.trip.mission'), days, instant: null }];
  });
}

/** How many of the other dates stand open, and how many more there have to be for the rest to fold. */
export const DATES_AT_FIRST = 6;
const DATES_WORTH_FOLDING = 2;

/**
 * The dates to come that stand open, the soonest `DATES_AT_FIRST` of `coming`; all of them when only one or two more
 * would fold. Without it a calendar of many dates puts what to bring screens below them on a phone.
 */
export function firstDates<Item>(coming: readonly Item[]): Item[] {
  return coming.length <= DATES_AT_FIRST + DATES_WORTH_FOLDING
    ? [...coming]
    : coming.slice(0, DATES_AT_FIRST);
}

// ---------------------------------------------------------------------------------------------------------
// What to bring, and the rules
// ---------------------------------------------------------------------------------------------------------

/** A list of the page `rules` with something in it, in words. */
export interface ReadyList {
  /** The anchor its card always had, which a link of the site may name. */
  id: string;
  tone: RuleTone;
  title: string;
  titleLang: 'en' | undefined;
  items: { text: string; lang: 'en' | undefined }[];
}

/** The lists of one block that go to one part, under the block's own heading where it says more than the part. */
export interface ReadyLists {
  /** The block's key, where a link may lead; nothing where the block's other lists have it. */
  key: string | undefined;
  heading: string | null;
  headingLang: 'en' | undefined;
  lists: ReadyList[];
}

/** The blocks of the page `rules` by the part they are drawn in. */
export interface ReadyBlocks {
  /** A hero with a headline, first of the page: it carries the page's name. */
  hero: Block[];
  bring: ReadyLists[];
  rules: ReadyLists[];
  /** The texts, after the rules they speak about. */
  words: RichTextBlock[];
  /** Any other block an editor put there, after the parts. */
  others: Block[];
}

/** The part each card of a block belongs to: a note goes with the card before it, the first ones with the next. */
export function cardParts(cards: readonly Pick<RuleCard, 'tone'>[]): ('bring' | 'rules')[] {
  const own = (tone: RuleTone): 'bring' | 'rules' | null =>
    tone === 'bring' ? 'bring' : tone === 'note' ? null : 'rules';
  let last: 'bring' | 'rules' =
    cards.map((card) => own(card.tone)).find((part) => part !== null) ?? 'rules';
  return cards.map((card) => (last = own(card.tone) ?? last));
}

/** `block` with its headings one level lower: they stand inside a part that has a name of its own. */
export function lowered(block: RichTextBlock): RichTextBlock {
  const lower = (text: string): string => text.replace(/^## /gm, '### ');
  const { en, ro, es } = block.body;
  const body: RichTextBlock['body'] = {
    en: lower(en),
    ...(ro === undefined ? {} : { ro: lower(ro) }),
    ...(es === undefined ? {} : { es: lower(es) }),
  };
  return { ...block, body };
}

/** The blocks of the page `rules` sorted into the parts of Get ready, each text resolved with `values`. */
export function readyBlocks(
  blocks: readonly Block[],
  options: {
    locale: Locale;
    values: Values;
    /** The names of the two parts, as `sameWords` takes them: a block's own heading may repeat one. */
    names: { bring: readonly string[]; rules: readonly string[] };
    /** The block of steps the line has taken, which is not drawn again. */
    taken?: StepsBlock | null | undefined;
  },
): ReadyBlocks {
  const { locale, values, names, taken } = options;
  const sorted: ReadyBlocks = { hero: [], bring: [], rules: [], words: [], others: [] };
  const words = (text: RuleCard['title']): string => resolvedText(text, locale, values) ?? '';

  blocks.forEach((block, index) => {
    if (block.type === 'hero' && index === 0 && words(block.headline) !== '') {
      sorted.hero.push(block);
    } else if (block.type === 'rich_text') {
      sorted.words.push(lowered(block));
    } else if (block.type === 'rule_cards') {
      const parts = cardParts(block.cards);
      const lists = block.cards.flatMap((card, place) => {
        const title = words(card.title);
        const items = card.items
          .map((item) => ({ text: words(item.text), lang: fallbackLang(item.text, locale) }))
          .filter((item) => item.text !== '');
        // A card without a title or without an item was never drawn (docs/slices/P1-04.md, decision 19).
        if (title === '' || items.length === 0) return [];
        const list: ReadyList = {
          id: ruleCardId(card),
          tone: card.tone,
          title,
          titleLang: fallbackLang(card.title, locale),
          items,
        };
        return [{ part: parts[place] ?? 'rules', list }];
      });
      const heading = block.heading === undefined ? '' : words(block.heading);
      // The block's heading and its address go with its rules, or with its packing where it has no rules.
      const lead = lists.some((list) => list.part === 'rules') ? 'rules' : 'bring';
      for (const part of ['bring', 'rules'] as const) {
        const own = lists.filter((list) => list.part === part).map((entry) => entry.list);
        if (own.length === 0) continue;
        const named = part === lead && heading !== '' && !sameWords(heading, names[part]);
        sorted[part].push({
          key: part === lead ? block.key : undefined,
          heading: named ? heading : null,
          headingLang: named ? fallbackLang(block.heading, locale) : undefined,
          lists: own,
        });
      }
    } else if (block !== taken) {
      sorted.others.push(block);
    }
  });
  return sorted;
}

/**
 * Whether `title` is one of the names of its part, whatever the capitals: a list is not headed by its part's name
 * twice. The names are the one in the page's language and the English one, which a title without a translation has.
 */
export function sameWords(title: string, names: readonly string[]): boolean {
  const plain = (text: string): string => text.trim().toLowerCase();
  return names.some((name) => plain(name) === plain(title));
}

// ---------------------------------------------------------------------------------------------------------
// The letter and the materials
// ---------------------------------------------------------------------------------------------------------

/** The letter for the supporters of `season`: nobody asks for support once the mission is over. */
export function letterOf(
  resources: readonly PublicResource[] | null,
  season: PublicSeason | null,
): PublicResource | null {
  if (resources === null || season === null || season.state === 'thanks') return null;
  return supportLetter(resources, season.slug);
}

/** How many materials the page shows before "All … materials", and how many more there have to be for that link. */
export const SHOWN_AT_FIRST = 4;
const WORTH_FOLDING = 2;

/**
 * The materials a first visit shows of `listed`: the first of each kind, then the next ones, `SHOWN_AT_FIRST` in the
 * order of the list; all of them when only one or two more would be left out.
 */
export function firstMaterials(listed: readonly PublicResource[]): PublicResource[] {
  if (listed.length <= SHOWN_AT_FIRST + WORTH_FOLDING) return [...listed];
  const kinds = new Set<string>();
  const firsts = listed.filter((resource) => {
    if (kinds.has(resource.kind)) return false;
    kinds.add(resource.kind);
    return true;
  });
  const rest = listed.filter((resource) => !firsts.includes(resource));
  const chosen = new Set([...firsts, ...rest].slice(0, SHOWN_AT_FIRST));
  return listed.filter((resource) => chosen.has(resource));
}
