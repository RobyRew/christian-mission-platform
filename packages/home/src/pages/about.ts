/**
 * The parts of About us (docs/slices/P1-22.md, 3.14), made of what the Editor published under `about` and, since
 * the page also answers for the contact page, under `contact`: who we are, the people, then the words beside the
 * form. "Write to us" itself is the site's (apps/web/src/pages/about.astro).
 *
 * - A part starts at a `## ` heading of a text (parts.ts), at a block of people, and at any other block, which
 *   is drawn as on every page. The heading the Editor wrote is the name of the part; the first text and the first
 *   people take the site's own name where there is none, or none in the page's language.
 * - The people of the contact page stand with those of About us, each once: About us says who a person is, and the
 *   contact page fills in what that left out (the subject to write about, the region, the portrait).
 * - The opening hero of either page is its head, not a part.
 *
 * Pure: the page gives it what it read.
 */
import type { Block, HeroBlock, PeopleBlock, RichTextBlock } from '@platform/content/blocks';
import { givenName } from '@platform/content/components/given-name.ts';
import type { PublicImage } from '@platform/content/public';
import { fallbackLang, resolvedText, type Values } from '@platform/content/values';
import type { Locale } from '@platform/i18n';

import { textParts, type TextPart } from './parts.ts';

/** The first name of each part in an address: the links at the top, and `/about#write`, which the site writes. */
export const PART_IDS = { who: 'who', people: 'people', write: 'write' } as const;

/** A person as the page draws one. */
export interface Person {
  name: string;
  /** The first name alone, as one person writes to another; a title before it ("Dr.") is left out. */
  given: string;
  role: string;
  roleLang: 'en' | undefined;
  region: string;
  regionLang: 'en' | undefined;
  image: PublicImage | undefined;
  alt: string;
  /** The subject a message to this person has: one the form offers. */
  route: string | undefined;
}

/** What every part has: its address, a second one where a block had it before, and its name. */
interface Named {
  id: string;
  anchor: string | undefined;
  name: string | undefined;
  lang: 'en' | undefined;
}

export type AboutPart =
  | (Named & { kind: 'text'; words: TextPart })
  | (Named & { kind: 'people'; people: Person[] })
  | { kind: 'block'; block: Block };

export interface AboutSources {
  /** The blocks published under `about` and under `contact`, each page's opening hero included. */
  about: readonly Block[];
  contact: readonly Block[];
  images: ReadonlyMap<string, PublicImage>;
  values: Values | undefined;
  locale: Locale;
  /** The keys of the subjects the form offers. */
  routes: readonly string[];
  /** The site's own names of the first text and of the people. */
  names: { who: string; people: string };
}

/** The hero a page opens with, and the rest of its blocks. */
export function openingOf(blocks: readonly Block[]): {
  hero: HeroBlock | undefined;
  rest: Block[];
} {
  const [first, ...rest] = blocks;
  return first?.type === 'hero' ? { hero: first, rest } : { hero: undefined, rest: [...blocks] };
}

/** The longest paragraph a part opens with in large, in characters: past it the words are read, not taken in. */
export const LEAD_MAX = 240;

/** The words of a part: the paragraph it opens with, what follows, and a column for each `### ` heading. */
export interface PartWords {
  lead: RichTextBlock | undefined;
  text: RichTextBlock | undefined;
  columns: RichTextBlock[];
}

/** `block`, the words of one part (`TextPart.block`), as the page sets them in `locale`. */
export function wordsOf(block: RichTextBlock, locale: Locale): PartWords {
  const own = block.body[locale];
  const piece = (source: string): RichTextBlock => ({
    key: block.key,
    type: 'rich_text',
    body: own === undefined ? { en: source } : { en: source, [locale]: source },
  });
  const sections = (own ?? block.body.en).split(/^(?=### )/m);
  const opening = sections[0]?.startsWith('### ') === true ? '' : (sections.shift() ?? '');
  const [first = '', ...others] = opening.trim().split(/\n\s*\n/);
  const leads = first !== '' && first.length <= LEAD_MAX && !/^(?:- |\d+\. )/.test(first);
  const text = (leads ? others : [first, ...others]).join('\n\n').trim();
  return {
    lead: leads ? piece(first) : undefined,
    text: text === '' ? undefined : piece(text),
    columns: sections.map(piece),
  };
}

type Reading = Pick<AboutSources, 'images' | 'values' | 'locale' | 'routes'>;

/** The people of `block`; one without a name or a role is left out, as a text without its value is no text. */
function peopleOf(block: PeopleBlock, { images, values, locale, routes }: Reading): Person[] {
  return block.people
    .map(({ name, role, region, picture, contact }): Person => {
      const alt =
        picture === undefined || picture.decorative === true
          ? ''
          : resolvedText(picture.alt, locale, values);
      return {
        name,
        given: givenName(name),
        role: resolvedText(role, locale, values) ?? '',
        roleLang: fallbackLang(role, locale),
        region: region === undefined ? '' : (resolvedText(region, locale, values) ?? ''),
        regionLang: fallbackLang(region, locale),
        // A portrait whose alternative text does not resolve gives way to the letters of the name.
        image: picture === undefined || alt === null ? undefined : images.get(picture.asset),
        alt: alt ?? '',
        route: contact !== undefined && routes.includes(contact) ? contact : undefined,
      };
    })
    .filter(({ name, role }) => name !== '' && role !== '');
}

/** The key two writings of a name are compared by. */
const nameKey = (person: Person): string => person.name.trim().toLowerCase();

/** `people` without the second mention of one: the same name with the same role. Two people of one name both stay. */
function eachOnce(people: readonly Person[]): Person[] {
  const mention = (person: Person) => `${nameKey(person)}\n${person.role}`;
  return people.filter(
    (person, index) => people.findIndex((other) => mention(other) === mention(person)) === index,
  );
}

/** `person` with what `other`, the same one on the other page, adds. */
function filledIn(person: Person, other: Person | undefined): Person {
  if (other === undefined) return person;
  return {
    ...person,
    ...(person.region === '' && { region: other.region, regionLang: other.regionLang }),
    ...(person.image === undefined && { image: other.image, alt: other.alt }),
    route: person.route ?? other.route,
  };
}

/** The parts of the page before the form, and the words of the contact page, which stand under the form. */
export function aboutParts(sources: AboutSources): { parts: AboutPart[]; answers: TextPart[] } {
  const { locale, values, names } = sources;
  const contact = openingOf(sources.contact).rest;
  const answering = eachOnce(
    contact.flatMap((block) => (block.type === 'people' ? peopleOf(block, sources) : [])),
  );

  const parts: AboutPart[] = [];
  const teams: Extract<AboutPart, { kind: 'people' }>[] = [];
  let texts = 0;
  for (const block of openingOf(sources.about).rest) {
    if (block.type === 'rich_text') {
      for (const words of textParts(block, locale, values)) {
        const first = texts === 0;
        texts += 1;
        // The first part has a name of the site's own, which a heading in another language gives way to.
        const own = first && (words.name === null || words.lang !== undefined);
        parts.push({
          kind: 'text',
          id: first ? PART_IDS.who : words.id,
          anchor: first ? words.id : undefined,
          name: own ? names.who : (words.name ?? undefined),
          lang: own || words.name === null ? undefined : words.lang,
          words,
        });
      }
    } else if (block.type === 'people') {
      const people = peopleOf(block, sources).map((person) =>
        filledIn(
          person,
          answering.find((other) => nameKey(other) === nameKey(person)),
        ),
      );
      if (people.length === 0) continue;
      const first = teams.length === 0;
      const heading =
        block.heading === undefined ? '' : (resolvedText(block.heading, locale, values) ?? '');
      const headingLang = heading === '' ? undefined : fallbackLang(block.heading, locale);
      const own = first && (heading === '' || headingLang !== undefined);
      const team = {
        kind: 'people' as const,
        id: first ? PART_IDS.people : block.key,
        anchor: first ? block.key : undefined,
        name: own ? names.people : heading === '' ? undefined : heading,
        lang: own ? undefined : headingLang,
        people,
      };
      teams.push(team);
      parts.push(team);
    } else parts.push({ kind: 'block', block });
  }

  // Whoever answers and is not named by About us stands after its people, or as the people of a page without any.
  const named = new Set(teams.flatMap((team) => team.people.map(nameKey)));
  const others = answering.filter((person) => !named.has(nameKey(person)));
  const [team] = teams;
  if (team !== undefined) team.people.push(...others);
  else if (others.length > 0) {
    parts.push({
      kind: 'people',
      id: PART_IDS.people,
      anchor: undefined,
      name: names.people,
      lang: undefined,
      people: others,
    });
  }

  const answers: TextPart[] = [];
  for (const block of contact) {
    if (block.type === 'rich_text') answers.push(...textParts(block, locale, values));
    else if (block.type !== 'people') parts.push({ kind: 'block', block });
  }
  return { parts, answers };
}
