/**
 * What `/apply/[season]` reads (docs/slices/P1-12.md, part 3; docs/slices/P1-19.md): a person's application, the
 * whole of it to draw a view or its row alone to take a post, which opens no sensitive answer and records no
 * reading; and the data of the one page (`OnePage` of `one.ts`), from the season, what is known of the person
 * and what was typed.
 *
 * Everything the page shows someone the server does not know is the season's and the organisation's: it is read
 * without a context, and no person is looked for.
 */
import {
  type ApplicationRow,
  type ConsentRefs,
  consentRefs,
  minorWith,
  questionsOf,
  readOwnApplication,
  readRow,
  seasonText,
  stepsOfRow,
  storedConsents,
} from '@platform/apply/application';
import type { ApplicantConsent } from '@platform/apply/consents';
import { checkStep, LIMITS } from '@platform/apply/core';
import { givenOf, type OneFacts } from '@platform/apply/one';
import { churchNames } from '@platform/apply/people/churches';
import { type Prefill, readPrefill } from '@platform/apply/prefill';
import type { StepKey } from '@platform/apply/steps';
import { TURNSTILE_SCRIPT_PATH } from '@platform/core/http/bot-check';
import { minorToAmount } from '@platform/core/season/variables';
import type { Definition } from '@platform/forms/definition';
import { currentPublished } from '@platform/forms/store';
import { inLanguage, type Locale } from '@platform/i18n';
import { getAsset } from '@platform/media/assets';
import type pg from 'pg';

import { asOwn } from '../../applicant.ts';
import type { AppSettings } from '../../settings.ts';
import { heldFile } from '../apply-file/store.ts';
import { fileAddress, seasonPath, statusAddress } from '../application/paths.ts';
import { withQuery } from '../staff/paths.ts';

import type { ApplyContext, OwnPage } from './contract.ts';
import {
  BIRTH_DAY,
  BIRTH_MONTH,
  BIRTH_YEAR,
  type OneFault,
  type OneNotice,
  type OnePage,
  type OneValues,
  type SeasonCard,
} from './one.ts';
import { answersOf, NO_VALUES, valueOf } from './posted.ts';
import { type ApplySeason, daysAhead } from './season.ts';
import { prefilledValues, storedAnswers, storedValues } from './stored.ts';
import { textsField, underTexts } from './texts.ts';
import { listsOf } from './words.ts';

/** The row of an application with the questions it answers and what it holds of them. */
export interface OwnRow {
  row: ApplicationRow;
  /** The id of the version of the questions, and the questions. */
  version: string;
  definition: Definition;
  steps: readonly StepKey[];
  given: OneFacts['given'];
}

async function rowIn(
  client: pg.PoolClient,
  person: string,
  season: string,
): Promise<OwnRow | undefined> {
  const row = await readRow(client, person, { season });
  if (row === undefined) return undefined;
  const { id, definition } = await questionsOf(client, row);
  return {
    row,
    version: id,
    definition,
    steps: stepsOfRow(row, definition),
    given: await givenOf(client, row),
  };
}

/** The person's application for the season to take a post for, or `undefined` when they have none. */
export async function loadRow(context: ApplyContext, person: string): Promise<OwnRow | undefined> {
  return asOwn(context.pool, person, (client) => rowIn(client, person, context.season.id));
}

/**
 * The person's application for the season to draw, or `undefined` when they have none. What was given sealed is opened
 * for the form alone, which draws it again to be changed: for a draft, and for a sent application while `edits`, as long
 * as it may be changed. The page of what was sent opens nothing.
 */
export async function loadOwn(
  context: ApplyContext,
  person: string,
  { edits }: { edits: boolean },
): Promise<OwnPage | undefined> {
  // The ring before the transaction takes its connection, so that a load never waits for the one held here.
  const ring = await context.services.ring.ring();
  return asOwn(context.pool, person, async (client) => {
    const found = await rowIn(client, person, context.season.id);
    if (found === undefined) return undefined;
    const { row, definition, steps } = found;
    const opened = row.status === 'draft' || (edits && row.status === 'submitted');
    const own = await readOwnApplication(client, opened ? ring : null, {
      person,
      application: row.id,
    });
    const { rows } = await client.query<{ several: boolean }>(
      `select exists (select from application where person_id = $1 and id <> $2) as several`,
      [person, row.id],
    );
    return { own, definition, steps, several: rows[0]?.several === true };
  });
}

/** The questions a new application answers: the season's current published version, or none. */
export async function loadQuestions(
  context: ApplyContext,
): Promise<{ id: string; definition: Definition } | undefined> {
  const current = await currentPublished(context.pool, context.season.id, 'application');
  return current === null ? undefined : { id: current.id, definition: current.definition };
}

/** What a returning person's form starts from (APL-20): their profile and last application. */
async function loadPrefill(context: ApplyContext, person: string): Promise<Prefill> {
  return asOwn(context.pool, person, (client) => readPrefill(client, person));
}

/** Whether the person has an account, asked in their own context. */
export async function hasAccount(pool: pg.Pool, person: string): Promise<boolean> {
  return asOwn(pool, person, async (client) => {
    const { rows } = await client.query<{ has: boolean }>(
      `select account_sub is not null as has from person where id = $1`,
      [person],
    );
    return rows[0]?.has === true;
  });
}

// ---------------------------------------------------------------------------------------------------------
// The season's card
// ---------------------------------------------------------------------------------------------------------

interface CardRow {
  training_venue: string | null;
  hero_asset_id: string | null;
  hero_alt: Record<string, string> | null;
}

interface CostRow {
  region: Record<string, string>;
  amount: string | null;
  currency: string | null;
  note: Record<string, string> | null;
}

function amountText(row: CostRow, locale: Locale): string | null {
  if (row.amount === null || row.currency === null) return null;
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: row.currency,
    trailingZeroDisplay: 'stripIfInteger',
  }).format(minorToAmount(Number(row.amount), row.currency));
}

/** The widest variant of the picture the card draws: a phone's width at twice its density. */
export const PHOTO_WIDTH = 960;

/** The path the season's picture is served under (`pages/apply/[season]/photo.ts`). */
export function photoPath(slug: string): string {
  return `${seasonPath(slug)}/photo`;
}

/**
 * The picture of a season out of draft that the card draws: its widest variant up to `PHOTO_WIDTH`, or none
 * while the worker has made none. A published season's picture is what the public site shows.
 */
export async function photoOf(
  pool: pg.Pool,
  asset: string,
): Promise<{ id: string; width: number; height: number } | undefined> {
  const found = await getAsset(pool, asset);
  if (found?.kind !== 'image' || found.state !== 'ready') return undefined;
  const [widest] = found.variants
    .filter(({ format, width }) => format === 'webp' && width <= PHOTO_WIDTH)
    .sort((a, b) => b.width - a.width);
  return widest === undefined
    ? undefined
    : { id: found.id, width: widest.width, height: widest.height };
}

/**
 * What a season's card shows, in the language of the page: its dates, the place of its training, the cost of each
 * region, and its picture when `pictured`. All of it is what the public site says, read without a context.
 */
export async function cardOf(
  pool: pg.Pool,
  season: ApplySeason,
  locale: Locale,
  pictured = true,
): Promise<SeasonCard> {
  const [row] = (
    await pool.query<CardRow>(
      `select training_venue, hero_asset_id::text as hero_asset_id, hero_alt from season where id = $1`,
      [season.id],
    )
  ).rows;
  const costs = (
    await pool.query<CostRow>(
      `select r.name as region, c.amount_minor::text as amount, c.currency, c.note
         from season_cost c join region r on r.id = c.region_id
        where c.season_id = $1
        order by r.position, r.key`,
      [season.id],
    )
  ).rows;
  const asset = pictured ? (row?.hero_asset_id ?? null) : null;
  const photo = asset === null ? undefined : await photoOf(pool, asset);
  return {
    slug: season.slug,
    name: seasonText(season.name, locale),
    startsOn: season.startsOn,
    endsOn: season.endsOn,
    trainingDay: season.trainingDay,
    evaluationDay: season.evaluationDay,
    closesOn: season.registrationClosesOn,
    statedAge: season.statedAge,
    ...daysAhead(season),
    place: row?.training_venue ?? null,
    costs: costs.map((cost) => ({
      region: seasonText(cost.region, locale),
      amount: amountText(cost, locale),
      note: cost.note === null ? null : seasonText(cost.note, locale),
    })),
    photo:
      photo === undefined
        ? null
        : {
            src: photoPath(season.slug),
            width: photo.width,
            height: photo.height,
            alt: row?.hero_alt === null ? '' : seasonText(row?.hero_alt, locale),
          },
  };
}

// ---------------------------------------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------------------------------------

/** The bot check's widget as a page draws it, when the deployment has its keys. */
export function widgetOf(settings: Pick<AppSettings, 'botCheck'>): OnePage['botCheck'] {
  const { botCheck } = settings;
  return botCheck === undefined
    ? undefined
    : {
        siteKey: botCheck.siteKey,
        script: new URL(TURNSTILE_SCRIPT_PATH, botCheck.origin).href,
      };
}

/** What a refused post, or one that asked for a code, is drawn again with. */
export interface Again {
  /** What was typed. */
  values: OneValues;
  email: string;
  /** The references of the consents' texts it was typed under. */
  texts: ConsentRefs | undefined;
  /** The version the refused edit carried (P1-12, ruling 69). */
  expected: number | undefined;
}

/** The birth date the values say, as `YYYY-MM-DD` when it is one. */
function minorOf(values: OneValues, startsOn: string): boolean {
  const born = checkStep(
    'about',
    {
      birthDate: {
        day: valueOf(values, BIRTH_DAY),
        month: valueOf(values, BIRTH_MONTH),
        year: valueOf(values, BIRTH_YEAR),
      },
    },
    'draft',
    { startsOn, given: { pastor: false, guardian: false } },
  );
  return born.ok && minorWith(born.values.core, startsOn);
}

/** The values as they are drawn: a birth date posted whole is put in its three fields. */
function drawnValues(values: OneValues): OneValues {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(valueOf(values, 'birthDate').trim());
  if (parts === null) return values;
  const [, year = '', month = '', day = ''] = parts;
  return new Map([
    ...[...values].filter(([name]) => name !== 'birthDate'),
    [BIRTH_DAY, [String(Number(day))]],
    [BIRTH_MONTH, [String(Number(month))]],
    [BIRTH_YEAR, [year]],
  ]);
}

/** What `loadOnePage` draws the page with beside the request. */
export interface OneDrawing {
  /** The value of the hidden field `token`. */
  token: string;
  settings: Pick<AppSettings, 'webOrigin' | 'botCheck'>;
  /** The application the page is of: a sent one to edit, or a draft of the earlier form. */
  own?: OwnPage | undefined;
  again?: Again | undefined;
  errors?: readonly OneFault[];
  notice?: OneNotice | undefined;
  code?: OnePage['code'];
}

/** The data of the one page. */
export async function loadOnePage(context: ApplyContext, drawing: OneDrawing): Promise<OnePage> {
  const { pool, request, season, url } = context;
  const { locale, person, pass, session } = request;
  const { own, again, settings } = drawing;
  const editing = own !== undefined && own.own.status !== 'draft';

  const definition = own?.definition ?? (await loadQuestions(context))?.definition;
  const refs = await consentRefs(pool, locale);
  const saved =
    own !== undefined
      ? storedValues(own.own)
      : person !== undefined
        ? prefilledValues(await loadPrefill(context, person))
        : NO_VALUES;
  const kept = own === undefined ? {} : storedConsents(own.own.core.consents);
  const { values, renewed } = underTexts(
    again === undefined ? saved : drawnValues(again.values),
    (again === undefined ? kept.refs : again.texts) ?? {},
    refs,
  );

  const answers = own === undefined ? {} : storedAnswers(own.own);
  const files: Record<string, { name: string; href: string }> = {};
  if (own !== undefined && person !== undefined && definition !== undefined) {
    const asked = definition.questions.filter(
      ({ type, class: kind }) => type === 'file' && kind !== 'C3',
    );
    if (asked.length > 0) {
      await asOwn(pool, person, async (client) => {
        for (const { key } of asked) {
          const held = await heldFile(client, {
            application: own.own.id,
            question: key,
            answer: own.own.extra[key],
          });
          if (held === null) continue;
          files[key] = { name: held.name ?? '', href: fileAddress(season.slug, url, held.asset) };
        }
      });
    }
  }

  const web = (path: string): string => inLanguage(new URL(path, settings.webOrigin), locale);
  return {
    locale,
    season: await cardOf(pool, season, locale),
    lists: { ...listsOf(locale, request.t), churches: await churchNames(pool) },
    limits: LIMITS,
    who:
      person !== undefined && person === pass ? 'pass' : session === undefined ? 'new' : 'session',
    email: {
      value: request.email ?? again?.email ?? '',
      fixed: request.email !== undefined,
    },
    asksCode: request.email === undefined,
    editing: editing
      ? {
          version: again?.expected ?? own.own.toldVersion,
          path: statusAddress(season.slug, url),
        }
      : undefined,
    values,
    given: {
      pastor: own?.own.parts.pastor?.complete === true,
      guardian: own?.own.parts.guardian?.complete === true,
    },
    minor: minorOf(values, season.startsOn ?? ''),
    questions:
      definition === undefined || definition.questions.length === 0
        ? undefined
        : {
            definition,
            answers:
              again === undefined
                ? answers
                : { ...answers, ...answersOf(definition, again.values) },
            files,
          },
    consents: {
      privacy: web('/privacy'),
      rules: web('/rules'),
      texts: textsField(refs),
      refs,
      renewed: [...renewed] as ApplicantConsent[],
    },
    token: drawing.token,
    botCheck: widgetOf(settings),
    code: drawing.code,
    errors: drawing.errors ?? [],
    notice: drawing.notice,
  };
}

/** The address of the form over what was sent. */
export function editAddress(slug: string, url: URL): string {
  return withQuery(seasonPath(slug), url, { edit: '1' });
}
