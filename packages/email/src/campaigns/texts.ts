/**
 * The words of a campaign (docs/slices/P2-08.md; COM-02, COM-11): its texts per language, the variables they
 * may name, the two starter templates, the values of the variables for one reader, and the message they make.
 *
 * A text is plain: the base template escapes it (P-148), a line break inside a paragraph stays a line break
 * of the text part, and a blank line starts a new paragraph. The season's variables are those of
 * `@platform/core/season/variables`, read with the regional contacts; a campaign adds `{name}` and the links
 * of `CAMPAIGN_LINKS`.
 */
import {
  isKnownVariable,
  resolveText,
  type SeasonFacts,
  seasonValues,
  variablesIn,
  VARIABLE,
} from '@platform/core/season/variables';
import type { Queryable } from '@platform/db/context';
import { charCount, normaliseText } from '@platform/forms/text';
import { LOCALES, type Locale, type MessageKey, translate } from '@platform/i18n';

import { renderLayout } from '../layout.ts';
import type { TemplateSettings } from '../settings.ts';
import { CampaignError } from './errors.ts';

/** A campaign's texts by language: any of the three, the fallback among them once it is scheduled. */
export type CampaignTexts = Partial<Record<Locale, string>>;

/** The most characters of a subject and of a body, as the table holds them. */
export const SUBJECT_LONGEST = 200;
export const BODY_LONGEST = 8000;
/** The most paragraphs of a body. */
export const BODY_PARAGRAPHS = 40;

/** The two starter templates (COM-11). */
export const STARTERS = ['welcome', 'logistics'] as const;
export type Starter = (typeof STARTERS)[number];

export function isStarter(value: unknown): value is Starter {
  return typeof value === 'string' && (STARTERS as readonly string[]).includes(value);
}

/** The links a campaign's text may name, each a page of the portal or of the public site. */
export const CAMPAIGN_LINKS = [
  'link.portal',
  'link.lessons',
  'link.songs',
  'link.planning',
  'link.rules',
  'link.mission',
] as const;

/** The variable of the reader's given name. */
export const NAME_VARIABLE = 'name';

/** Whether a campaign of a season with the region keys `regions` can fill `name`. */
export function isCampaignVariable(name: string, regions: readonly string[]): boolean {
  return (
    name === NAME_VARIABLE ||
    (CAMPAIGN_LINKS as readonly string[]).includes(name) ||
    isKnownVariable(name, regions)
  );
}

/** The variables of `texts` that a campaign of a season with `regions` cannot fill, each once. */
export function unknownVariables(texts: CampaignTexts, regions: readonly string[]): string[] {
  const unknown = new Set<string>();
  for (const text of Object.values(texts)) {
    for (const name of variablesIn(text)) {
      if (!isCampaignVariable(name, regions)) unknown.add(name);
    }
  }
  return [...unknown];
}

/** A paragraph break: a line with nothing but spaces between two line breaks. */
const BLANK_LINE = /\n[^\S\n]*\n/;

/** The paragraphs of a body: its parts between blank lines, trimmed, the empty ones left out. */
export function paragraphsOf(body: string): string[] {
  return body
    .split(BLANK_LINE)
    .map((part) => part.trim())
    .filter((part) => part !== '');
}

/**
 * The texts of a form, one per language, normalised; a language left empty is absent. `invalid` names the
 * field (`subject.ro`, `body.en`) of a text with a control character or markup, or one too long.
 */
export function readTexts(
  given: Readonly<Partial<Record<Locale, unknown>>>,
  field: 'subject' | 'body',
): CampaignTexts {
  const texts: CampaignTexts = {};
  const faults: string[] = [];
  const longest = field === 'subject' ? SUBJECT_LONGEST : BODY_LONGEST;
  for (const locale of LOCALES) {
    const value = given[locale];
    if (value === undefined || value === null || value === '') continue;
    if (typeof value !== 'string') {
      faults.push(`${field}.${locale}`);
      continue;
    }
    const normal = normaliseText(value, field === 'body');
    if (!('text' in normal)) {
      faults.push(`${field}.${locale}`);
      continue;
    }
    if (normal.text === '') continue;
    if (
      charCount(normal.text) > longest ||
      (field === 'body' && paragraphsOf(normal.text).length > BODY_PARAGRAPHS)
    ) {
      faults.push(`${field}.${locale}`);
      continue;
    }
    texts[locale] = normal.text;
  }
  if (faults.length > 0) throw new CampaignError('invalid', faults);
  return texts;
}

/** The text a reader of `locale` gets: theirs, else the fallback's; with the language it is in. */
export function textFor(
  texts: CampaignTexts,
  locale: Locale,
  fallback: Locale,
): { text: string; locale: Locale } | undefined {
  const own = texts[locale];
  if (own !== undefined) return { text: own, locale };
  const other = texts[fallback];
  return other === undefined ? undefined : { text: other, locale: fallback };
}

const STARTER_KEYS: Readonly<Record<Starter, { subject: MessageKey; body: MessageKey }>> = {
  welcome: { subject: 'campaign.starter.welcome.subject', body: 'campaign.starter.welcome.body' },
  logistics: {
    subject: 'campaign.starter.logistics.subject',
    body: 'campaign.starter.logistics.body',
  },
};

/** The words of a starter template in the three languages, its variables as written. */
export function starterTexts(starter: Starter): { subject: CampaignTexts; body: CampaignTexts } {
  const keys = STARTER_KEYS[starter];
  const subject: CampaignTexts = {};
  const body: CampaignTexts = {};
  for (const locale of LOCALES) {
    subject[locale] = translate(locale, keys.subject);
    body[locale] = translate(locale, keys.body);
  }
  return { subject, body };
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

function textsOf(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

/** The facts a campaign's variables are read from, and the season's slug and its region keys. */
export interface CampaignSeason {
  slug: string;
  name: Record<string, string>;
  regions: string[];
  facts: SeasonFacts;
}

/**
 * The season's facts with its costs and its regional contacts (`campaign_contacts`, which answers to a context
 * made for campaigns.send and to the job), or null for no such season.
 */
export async function readCampaignSeason(
  client: Queryable,
  season: string,
): Promise<CampaignSeason | null> {
  const [row] = rowsOf<{
    slug: string;
    name: unknown;
    registration_opens_on: string | null;
    registration_closes_on: string | null;
    training_day: string | null;
    starts_on: string | null;
    ends_on: string | null;
    evaluation_day: string | null;
    answers_on: string | null;
    contribution_due_on: string | null;
    travel_due_on: string | null;
    stated_age: number | null;
    start_hour: string | null;
    training_hour: string | null;
    training_venue: string | null;
    training_address: string | null;
  }>(
    await client.query(
      `select slug, name, registration_opens_on::text, registration_closes_on::text, training_day::text,
              starts_on::text, ends_on::text, evaluation_day::text, answers_on::text,
              contribution_due_on::text, travel_due_on::text, stated_age, start_hour::text,
              training_hour::text, training_venue, training_address
         from season where id = $1`,
      [season],
    ),
  );
  if (row === undefined) return null;
  const costs = rowsOf<{
    region: string;
    amount_minor: string | null;
    currency: string | null;
    note: unknown;
  }>(
    await client.query(
      `select r.key as region, c.amount_minor::text as amount_minor, c.currency, c.note
         from season_cost c join region r on r.id = c.region_id
        where c.season_id = $1 order by r.key`,
      [season],
    ),
  );
  const contacts = rowsOf<{ region_key: string; name: string }>(
    await client.query(`select region_key, name from campaign_contacts($1)`, [season]),
  );
  const regions = rowsOf<{ key: string }>(
    await client.query(`select key from region order by position, key`),
  ).map((region) => region.key);
  return {
    slug: row.slug,
    name: textsOf(row.name),
    regions,
    facts: {
      name: textsOf(row.name),
      registrationOpensOn: row.registration_opens_on,
      registrationClosesOn: row.registration_closes_on,
      trainingDay: row.training_day,
      startsOn: row.starts_on,
      endsOn: row.ends_on,
      evaluationDay: row.evaluation_day,
      answersOn: row.answers_on ?? null,
      contributionDueOn: row.contribution_due_on ?? null,
      travelDueOn: row.travel_due_on ?? null,
      statedAge: row.stated_age ?? null,
      startHour: row.start_hour,
      trainingHour: row.training_hour,
      trainingVenue: row.training_venue,
      trainingAddress: row.training_address,
      costs: costs.map((cost) => ({
        region: cost.region,
        amountMinor: cost.amount_minor === null ? null : Number(cost.amount_minor),
        currency: cost.currency,
        note: cost.note === null ? null : textsOf(cost.note),
      })),
      contacts: contacts.map((contact) => ({ region: contact.region_key, name: contact.name })),
    },
  };
}

/** The region keys of the organisation: what `{cost.<region>}` may name without a season. */
export async function regionKeys(client: Queryable): Promise<string[]> {
  return rowsOf<{ key: string }>(
    await client.query(`select key from region order by position, key`),
  ).map((region) => region.key);
}

/** The origins the links lead to: the portal's (`APP_ORIGIN`) and the public site's (`WEB_ORIGIN`). */
export interface LinkOrigins {
  app: string;
  web: string;
}

/** The public site's origin among the settings' allowed origins: the one that is not the portal's. */
export function linkOrigins(settings: TemplateSettings): LinkOrigins {
  const web = settings.allowedOrigins.find((origin) => origin !== settings.appOrigin);
  return { app: settings.appOrigin, web: web ?? settings.appOrigin };
}

/** The address of each link, for a campaign of the season `slug` (the materials of Get ready filtered by it) or of none. */
export function linkValues(origins: LinkOrigins, slug: string | null): Map<string, string> {
  const resources = (kind: string): string => {
    const url = new URL('/rules#materials', origins.web);
    if (slug !== null) url.searchParams.set('season', slug);
    url.searchParams.set('kind', kind);
    return url.href;
  };
  return new Map([
    // The app starts at its door, `/` (docs/slices/P1-23.md, section 2).
    ['link.portal', new URL('/', origins.app).href],
    ['link.lessons', resources('lesson')],
    ['link.songs', resources('song')],
    ['link.planning', resources('planning')],
    ['link.rules', new URL('/rules', origins.web).href],
    ['link.mission', new URL('/#mission', origins.web).href],
  ]);
}

/** The values of every variable for one reader: the season's in their language and region, name and links. */
export function readerValues(options: {
  season: CampaignSeason | null;
  locale: Locale;
  region: string | null;
  name: string | null;
  origins: LinkOrigins;
}): Map<string, string> {
  const values = new Map<string, string>(
    options.season === null
      ? []
      : seasonValues(
          options.season.facts,
          options.locale,
          options.region === null ? {} : { region: options.region },
        ),
  );
  for (const [name, value] of linkValues(options.origins, options.season?.slug ?? null)) {
    values.set(name, value);
  }
  if (options.name !== null && options.name !== '') values.set(NAME_VARIABLE, options.name);
  return values;
}

/** `text` with each variable that has a value replaced, the others left as written, in one pass. */
export function fillKnown(text: string, values: ReadonlyMap<string, string>): string {
  return text.replace(VARIABLE, (whole: string, name: string) => values.get(name) ?? whole);
}

/** The first `most` code points of `text`, as the table counts them. */
function firstCodePoints(text: string, most: number): string {
  let kept = '';
  let count = 0;
  for (const point of text) {
    if (count === most) break;
    kept += point;
    count += 1;
  }
  return kept;
}

/** A campaign's words resolved for one reader. */
export interface ResolvedCampaign {
  locale: Locale;
  subject: string;
  paragraphs: string[];
  /** The variables that had no value; filled as written when `lenient`. */
  unresolved: string[];
}

/**
 * The subject and the paragraphs of a campaign for a reader of `locale`, in that language or the fallback.
 * Without `lenient`, a variable without a value gives null (choice 4); with it, it stays as written and is
 * named in `unresolved` (the preview and the test, choice 5). Undefined when the campaign has no text a reader
 * can get.
 */
export function resolveCampaign(options: {
  subject: CampaignTexts;
  body: CampaignTexts;
  fallback: Locale;
  locale: Locale;
  values: ReadonlyMap<string, string>;
  lenient: boolean;
}): ResolvedCampaign | null | undefined {
  const subject = textFor(options.subject, options.locale, options.fallback);
  const body = textFor(options.body, options.locale, options.fallback);
  if (subject === undefined || body === undefined) return undefined;
  const unresolved = [
    ...new Set(
      [...variablesIn(subject.text), ...variablesIn(body.text)].filter(
        (name) => !options.values.has(name),
      ),
    ),
  ];
  if (unresolved.length > 0 && !options.lenient) return null;
  const fill = (text: string): string =>
    options.lenient ? fillKnown(text, options.values) : (resolveText(text, options.values) ?? text);
  return {
    locale: body.locale,
    // A subject is one line; a value filled into it is cut to what the outbox holds.
    subject: firstCodePoints(fill(subject.text).replace(/\s+/g, ' '), SUBJECT_LONGEST),
    paragraphs: paragraphsOf(fill(body.text)),
    unresolved,
  };
}

/**
 * The message of a resolved campaign: the base template with the subject as its heading, the paragraphs, and
 * the unsubscribe link in the footer when there is one.
 */
export function campaignLayout(options: {
  resolved: ResolvedCampaign;
  settings: TemplateSettings;
  unsubscribe?: string | undefined;
}): { html: string; text: string } {
  const { resolved, settings } = options;
  return renderLayout({
    locale: resolved.locale,
    orgName: settings.orgName,
    heading: resolved.subject,
    paragraphs: resolved.paragraphs,
    allowedOrigins: settings.allowedOrigins,
    ...(options.unsubscribe === undefined
      ? {}
      : {
          footerLink: {
            label: translate(resolved.locale, 'campaign.mail.unsubscribe'),
            href: options.unsubscribe,
          },
        }),
  });
}
