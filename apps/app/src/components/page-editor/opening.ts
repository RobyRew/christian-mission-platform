/**
 * The opening of the home page, which belongs to a season: its words in each state, its picture and the picture's
 * description (docs/slices/P1-22.md, 3.8 and section 7, question 3). It is written in Website by whoever edits the pages,
 * an Editor among them, and nowhere else.
 *
 * An Editor changes nothing more of a season. That is asked here, and not by a menu that leaves the rest out:
 *
 * - three acts of the season's editor are let through (`OPENING_ACTS`), each of which writes the words of one state or
 *   the picture; a post that names another is none of this page's;
 * - the season is one the visitors see already, or the one the site shows; one that is still prepared is written by
 *   whoever may change seasons (`preparesSeason`).
 *
 * Nobody publishes these words in a step of their own: what is saved is on the site. So a village, a team or a leader that
 * is still a secret is asked about here, as the editor asks before it publishes a page (docs/slices/P1-24.md, rule 6).
 *
 * The picture itself is posted to the same address and answered by ../season-editor/hero.ts.
 */
import type { Actor } from '@platform/core/access/authorize';
import { PUBLIC_STATES } from '@platform/core/season/states';
import type { HomeState } from '@platform/home/compose';
import { getAsset, type MediaAsset, type MediaClient } from '@platform/media/assets';
import { SeasonError } from '@platform/season/errors';
import { getSeason, listWords, type Season, type SeasonWords } from '@platform/season/store';
import { findSecrets, type SecretName } from '@platform/season/teams/secret';
import type pg from 'pg';

import { sees } from '../../panel/nav.ts';
import {
  type ActionOutcome,
  parseAction,
  performAction,
  type SeasonAction,
} from '../season-editor/actions.ts';
import { answerOf, type Kept } from '../panel/question.ts';
import type { Refusal } from '../season-editor/refusal.ts';
import { UnknownAction, type Values } from '../staff/form.ts';
import { LANGUAGES } from '../staff/words.ts';

import { BASE, markOf } from './base.ts';
import { seasonInHand } from './canvas-read.ts';

/** What of a season is written in Website. */
export const OPENING_ACTS = ['words.set', 'hero.alt', 'hero.remove'] as const;
type OpeningAct = (typeof OPENING_ACTS)[number];

/** What the season's own address (src/pages/admin/seasons/[season]/index.astro) refuses: it asks about no secret name. */
export const isOpeningAct = (action: string): action is OpeningAct & SeasonAction =>
  (OPENING_ACTS as readonly string[]).includes(action);

/** Whether `actor` may prepare a season visitors have not been told of. */
export function preparesSeason(actor: Actor): (season: string) => boolean {
  return (season) => sees(actor, '/admin/seasons/[season]', { season });
}

/** What the fields of the opening are drawn from. */
export interface Opening {
  /** The season in hand; none between two seasons. */
  season: Season | undefined;
  words: readonly SeasonWords[];
  hero: MediaAsset | null;
  /** A picture this person gave to a season on the site, before it takes the place of the other (`?asset=`). */
  stored: MediaAsset | null;
}

export async function loadOpening(
  client: pg.PoolClient & MediaClient,
  asked: {
    season: string | undefined;
    prepares: (season: string) => boolean;
    person: string;
    asset: string | null;
  },
): Promise<Opening> {
  const season = await seasonInHand(client, asked.season, asked.prepares);
  if (season === undefined) return { season, words: [], hero: null, stored: null };
  const words = await listWords(client, season.id);
  const hero = season.hero === null ? null : await getAsset(client, season.hero.asset);
  const named =
    asked.asset === null
      ? null
      : await getAsset(client, asked.asset.toLowerCase()).catch(() => null);
  const stored =
    named !== null &&
    named.kind === 'image' &&
    named.uploadedBy === asked.person &&
    named.id !== season.hero?.asset
      ? named
      : null;
  return { season, words, hero, stored };
}

/** The mark of the words of one state, as their form carries it. */
export function wordsMark(words: SeasonWords | undefined): string {
  return markOf({ headline: words?.headline ?? null, sentence: words?.sentence ?? null });
}

/** Somebody else wrote the words of this state since the form was drawn: both are shown and one is chosen. */
export class OpeningClash extends Error {
  readonly theirs: SeasonWords | undefined;

  constructor(theirs: SeasonWords | undefined) {
    super('The words changed since they were drawn');
    this.name = 'OpeningClash';
    this.theirs = theirs;
  }
}

/** The fields of the opening that hold words visitors read: the headline, the sentence, what the picture shows. */
const SAID = /^(?:headline|sentence|hero_alt)\./;

/**
 * The names in the words of a post that are still a secret, for a post that carries no answer yet; what the words of this
 * state, or the picture's, said already was asked about when they were written. Read under `content.manage`: the database
 * gives the names for that purpose, and to no context made to change a season (`secret_names` of 0090).
 */
export async function secretsSaid(
  client: pg.PoolClient,
  form: URLSearchParams,
  season: Season,
): Promise<readonly SecretName[]> {
  if (answerOf(form) !== 'ask') return [];
  const said = [...form].flatMap(([name, value]) => (SAID.test(name) ? [value] : []));
  const names = said.length === 0 ? [] : await findSecrets(client, null, said);
  if (names.length === 0) return [];
  const words = (await listWords(client, season.id)).find(
    (each) => each.state === form.get('state'),
  );
  const before = [words?.headline, words?.sentence, season.hero?.alt];
  const known = await findSecrets(
    client,
    null,
    before.flatMap((text) => LANGUAGES.map((language) => text?.[language])),
  );
  return names.filter(
    (found) => !known.some((each) => each.kind === found.kind && each.name === found.name),
  );
}

/** The season a post of the opening is for, read again: what the address names, held to what this person may write. */
export async function openingSeason(
  client: pg.PoolClient,
  asked: { season: string | undefined; prepares: (season: string) => boolean },
): Promise<Season> {
  const season = await seasonInHand(client, asked.season, asked.prepares);
  // The address names the season the fields were drawn for: another than that is never written in its place.
  if (
    season === undefined ||
    (asked.season !== undefined && season.id !== asked.season && season.slug !== asked.season)
  ) {
    throw new SeasonError('not_found');
  }
  return season;
}

/** Saves one act of the opening, inside the caller's transaction. */
export async function saveOpening(
  client: pg.PoolClient,
  input: {
    form: URLSearchParams;
    season: string | undefined;
    prepares: (season: string) => boolean;
  },
): Promise<ActionOutcome> {
  const { form } = input;
  if (!isOpeningAct(form.get('action') ?? '')) throw new UnknownAction();
  const given = form.get('base') ?? '';
  const post = new URLSearchParams(form);
  post.delete('base');
  // The answer to a question of this page (./OpeningPanel.astro, ./EditorScreen.astro) is no field of a season.
  post.delete('confirm');
  const parsed = parseAction(post);
  const season = await openingSeason(client, input);
  // A season has one version for all of it. Words that nobody else changed are saved over whatever else was. The season
  // is held from here on: two people who save two states at one moment would read one version, and the second be refused.
  if (parsed.action === 'words.set' && BASE.test(given)) {
    const held = await getSeason(client, season.id, { lock: true });
    const words = await listWords(client, season.id);
    const theirs = words.find((each) => each.state === parsed.state);
    if (wordsMark(theirs) !== given) throw new OpeningClash(theirs);
    return performAction(client, season.id, {
      ...parsed,
      expected: held?.version ?? season.version,
    });
  }
  return performAction(client, season.id, parsed);
}

/** What a refused post of the opening left to draw: what was typed, and what somebody else saved there meanwhile. */
export interface OpeningAnswer {
  refusal?: Refusal;
  posted?: { action: string; state: string; values: Values; theirs?: SeasonWords | null };
  /** The secret names in what was typed, which are asked about before it is saved, and the post that saves it. */
  secrets?: { names: readonly SecretName[]; fields: readonly Kept[] };
}

/** The state visitors see the season in now; none for a season that is not on the site. */
export function stateNow(season: Season | undefined): HomeState {
  return season !== undefined && season.featured && PUBLIC_STATES.includes(season.state)
    ? (season.state as HomeState)
    : 'none';
}
