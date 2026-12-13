/**
 * What `/apply/[season]` reads of a person's application (docs/slices/P1-12.md, part 3): the whole of it to
 * draw a view, or its row alone to save a step, which opens no sensitive answer and records no reading.
 *
 * A draft is read with the questions the next save moves it to (decision 12): the season's current published
 * version when it is later than the one the draft answers. Drawn with the earlier one, the step would post
 * questions the save then refuses as unknown.
 */
import {
  type ApplicationRow,
  type ConsentRefs,
  consentRefs,
  questionsOf,
  readOwnApplication,
  readRow,
  stepsOfRow,
} from '@platform/apply/application';
import { churchNames } from '@platform/apply/people/churches';
import { type Prefill, readPrefill } from '@platform/apply/prefill';
import { type StepKey, stepsFor } from '@platform/apply/steps';
import { incompleteSteps } from '@platform/apply/submit';
import type { Definition } from '@platform/forms/definition';
import { currentPublished } from '@platform/forms/store';
import type pg from 'pg';

import { asOwn } from '../../applicant.ts';

import type { ApplyContext, OwnPage } from './contract.ts';

/** The row of an application with the questions and the steps its next save has. */
export interface OwnRow {
  row: ApplicationRow;
  definition: Definition;
  steps: readonly StepKey[];
  /** Whether the questions are of a later version than the one the draft answers. */
  changed: boolean;
}

async function rowIn(
  client: pg.PoolClient,
  person: string,
  season: string,
): Promise<OwnRow | undefined> {
  const row = await readRow(client, person, { season });
  if (row === undefined) return undefined;
  const { definition, moved } = await questionsOf(client, row);
  return { row, definition, steps: stepsOfRow(row, definition), changed: moved };
}

/** The person's application for the season to save a step of, or `undefined` when they have none. */
export async function loadRow(context: ApplyContext, person: string): Promise<OwnRow | undefined> {
  return asOwn(context.pool, person, (client) => rowIn(client, person, context.season.id));
}

/**
 * The person's application for the season to draw, or `undefined` when they have none. What a draft still
 * lacks is read here with its answers (ruling 76), so that one page never says two things of them.
 */
export async function loadOwn(
  context: ApplyContext,
  person: string,
): Promise<{ page: OwnPage; changed: boolean } | undefined> {
  // The ring before the transaction takes its connection, so that a load never waits for the one held here.
  const ring = await context.services.ring.ring();
  return asOwn(context.pool, person, async (client) => {
    const found = await rowIn(client, person, context.season.id);
    if (found === undefined) return undefined;
    const { row, definition, steps, changed } = found;
    const own = await readOwnApplication(client, ring, { person, application: row.id });
    const missing = row.status === 'draft' ? await incompleteSteps(client, row, definition) : [];
    return { page: { own, definition, steps, missing }, changed };
  });
}

/**
 * The steps of an application nobody has started: those of an adult, with the season's questions when its
 * current version asks any. The birth date may add the guardian's. The questions are the season's and no
 * person's, so they are read without a context.
 */
export async function firstSteps(context: ApplyContext): Promise<StepKey[]> {
  const current = await currentPublished(context.pool, context.season.id, 'application');
  return stepsFor({
    minor: false,
    hasDependents: undefined,
    questions: current?.definition.questions.length ?? 0,
  });
}

/** The names of the known churches, which the step `church` suggests (APL-06, APL-22). */
export async function loadChurches(context: ApplyContext, person: string): Promise<string[]> {
  return asOwn(context.pool, person, (client) => churchNames(client));
}

/** What a returning person's first step starts from (APL-20): their profile and last application. */
export async function loadPrefill(context: ApplyContext, person: string): Promise<Prefill> {
  return asOwn(context.pool, person, (client) => readPrefill(client, person));
}

/**
 * The references of the texts the applicant's consents are given to, as they stand now, in the language of the
 * page: the texts are drawn in it and the save is told it, so that what is stored names the words shown
 * (decision 18, ruling 59). A page not published has none (ruling 67).
 */
export async function loadTexts(context: ApplyContext, person: string): Promise<ConsentRefs> {
  return asOwn(context.pool, person, (client) => consentRefs(client, context.request.locale));
}
