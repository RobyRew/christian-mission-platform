/**
 * What the checklists' pages read (docs/slices/P2-06.md), each in one transaction under the context of the
 * permission its route was guarded by: `checklists.use` for the person's pages, where the actor holds it
 * plainly (`asStaff` of src/staff.ts makes that context for any permission of the catalogue), and
 * `applications.read` for the staff view of a season. The rules are `@platform/season/checklists/*`; this
 * module joins them to what a page draws and decides no access.
 */
import type { Actor } from '@platform/core/access/authorize';
import type { Values } from '@platform/content/values';
import type { Locale } from '@platform/i18n';
import {
  listOwnChecklists,
  type OwnChecklist,
  type OwnRules,
  type OwnSeasonSummary,
  readOwnChecklist,
  readOwnRules,
} from '@platform/season/checklists/own';
import { featuredValuesOf, type RulesPart, rulesParts } from '@platform/season/checklists/rules';
import { readSeasonProgress, type SeasonProgress } from '@platform/season/checklists/staff';
import type { AstroGlobal } from 'astro';
import type pg from 'pg';

import { type ApplicantRequest, applicantRequest } from '../../applicant.ts';
import { asStaff } from '../../staff.ts';

/** What a person's page of the checklists knows of its request: the applicant's request and the actor. */
export interface ChecklistsRequest extends ApplicantRequest {
  actor: Actor;
}

/**
 * The request of a page guarded by `checklists.use`, which the guard passed with an actor; a page reached
 * without one is a fault of the manifest, and is thrown as one.
 */
export async function checklistsRequest(
  astro: Pick<AstroGlobal, 'locals' | 'url' | 'cookies' | 'request' | 'response'>,
): Promise<ChecklistsRequest> {
  const request = await applicantRequest(astro);
  const { actor } = astro.locals.access;
  if (actor === undefined) throw new Error('A page of the checklists was reached without an actor');
  return { ...request, actor };
}

/** Rules and checklists: the person's standing with the rules and the seasons they may use. */
export interface ChecklistsPage {
  own: OwnRules;
  seasons: OwnSeasonSummary[];
}

export function loadChecklists(pool: pg.Pool, actor: Actor): Promise<ChecklistsPage> {
  return asStaff(pool, actor, 'checklists.use', (client) =>
    listOwnChecklists(client, actor.person),
  );
}

/** The rules as the portal draws them, the values their texts resolve with, and the person's standing. */
export interface RulesPage {
  own: OwnRules;
  parts: RulesPart[];
  values: Values | undefined;
}

export function loadRules(pool: pg.Pool, actor: Actor, locale: Locale): Promise<RulesPage> {
  return asStaff(pool, actor, 'checklists.use', async (client) => {
    const own = await readOwnRules(client, actor.person);
    const values = await featuredValuesOf(client, locale);
    const parts = own.rules === null ? [] : rulesParts(own.rules.blocks, locale, values);
    return { own, parts, values };
  });
}

/** The checklists of a season for the person; a `ChecklistError` for a season they may not use. */
export function loadSeasonChecklist(
  pool: pg.Pool,
  actor: Actor,
  season: string,
  locale: Locale,
): Promise<OwnChecklist> {
  return asStaff(pool, actor, 'checklists.use', (client) =>
    readOwnChecklist(client, actor.person, season, locale),
  );
}

/** Where the people of a season stand, under `applications.read`. */
export function loadSeasonProgress(
  pool: pg.Pool,
  actor: Actor,
  season: string,
): Promise<SeasonProgress> {
  return asStaff(pool, actor, 'applications.read', (client) => readSeasonProgress(client, season));
}
