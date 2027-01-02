/**
 * Who may know the teams of a season, and when (docs/slices/P1-24.md, section 2.1; docs/slices/P1-23.md, section 5): two
 * choices, one for the participants and one for whoever leads or helps, read and set for whoever may arrange the teams
 * or change the season. The hour itself is set where the teams are opened (../teams/OpenTeams.astro).
 *
 * As soon as the participants are told without a press, whoever is placed is told at that moment, so that choice is
 * asked about before it is saved. It is a secret again only while nobody has been told: the store refuses it then
 * (`known`), and the choice is drawn closed.
 */
import type { Actor } from '@platform/core/access/authorize';
import type { PermissionKey } from '@platform/core/access/catalogue';
import { getSeason, type Season } from '@platform/season/store';
import { TeamError } from '@platform/season/teams/errors';
import { readVersion } from '@platform/season/teams/input';
import {
  chooseWhoKnows,
  type LeadersKnow,
  type ParticipantsKnow,
  readOpening,
  type TeamOpening,
} from '@platform/season/teams/opening';
import type { AstroGlobal } from 'astro';

import { asStaff } from '../../staff.ts';
import { answerOf } from '../panel/question.ts';
import { isPlanned, leadersKnow } from '../teams/opening-plan.ts';
import { type Refusal, refusalOf } from '../teams/refusal.ts';

import { holdsFor, readHead, type SectionHead } from './office.ts';
import type { PanelFrame } from '../../panel/season.ts';

export const PARTICIPANTS: readonly ParticipantsKnow[] = ['secret', 'placed'];
export const LEADERS: readonly LeadersKnow[] = ['with_all', 'before', 'placed'];

/** The two choices as a form holds them. */
export interface Knows {
  participants: ParticipantsKnow;
  leaders: LeadersKnow;
}

export interface KnowsPage {
  season: Season;
  opening: TeamOpening;
}

export interface KnowsRead extends SectionHead {
  page: KnowsPage | undefined;
  /** `not_allowed` for whoever may choose for no season: the guard of the address lets the staff in. */
  refusal: Refusal | { kind: 'not_allowed'; status: 403 } | undefined;
  status: number;
}

const PAGE = 'season.teams';

/** The right the choice is read under: whoever arranges the teams, or reads them. */
const readsUnder = (actor: Actor, season: string): PermissionKey =>
  holdsFor(actor, 'teams.manage', season) ? 'teams.manage' : 'teams.read';

/** The right it is made under: either of the two will do. */
const choosesUnder = (actor: Actor, season: string): PermissionKey =>
  holdsFor(actor, 'teams.manage', season) ? 'teams.manage' : 'seasons.manage';

/** The choices that are closed because somebody knows their team by them already. */
export function closedChoices({ opening }: Pick<KnowsPage, 'opening'>): {
  participants: boolean;
  leaders: boolean;
} {
  const told = opening.told > 0;
  return {
    participants: opening.participants === 'placed' && told,
    leaders:
      opening.participants === 'secret' &&
      (opening.leaders === 'placed' ? told : leadersKnow(opening) && isPlanned(opening)),
  };
}

const oneOf = <T extends string>(values: readonly T[], given: string | null): T => {
  const found = values.find((value) => value === given);
  if (found === undefined) throw new TeamError('invalid');
  return found;
};

/** What a post of the section left: saved, the question before it, or its refusal; nothing after "Not now". */
export interface KnowsPost {
  saved?: true;
  ask?: Knows;
  refusal?: Refusal;
  /** What was chosen in a post that was refused. */
  chosen?: Knows;
}

export async function postKnows(
  { locals }: Pick<AstroGlobal, 'locals'>,
  actor: Actor,
  season: string,
  form: URLSearchParams,
): Promise<KnowsPost> {
  const { pool } = locals.services();
  let chosen: Knows | undefined;
  try {
    chosen = {
      participants: oneOf(PARTICIPANTS, form.get('participants')),
      leaders: oneOf(LEADERS, form.get('leaders')),
    };
    const version = readVersion(form.get('version'));
    const answer = answerOf(form);
    if (answer === 'no') return {};
    if (chosen.participants === 'placed' && answer === 'ask') {
      const before = await asStaff(pool, actor, readsUnder(actor, season), (client) =>
        readOpening(client, season),
      );
      // Nothing is asked of a choice that stands, and a page drawn before another change is refused by the store.
      if (before.participants === 'secret' && before.version === version) return { ask: chosen };
    }
    const choice = { season, ...chosen, version };
    await asStaff(pool, actor, choosesUnder(actor, season), (client) =>
      chooseWhoKnows(client, choice),
    );
    return { saved: true };
  } catch (error) {
    const refusal = refusalOf(error, { requestId: locals.requestId, page: PAGE });
    return { refusal, ...(chosen === undefined ? {} : { chosen }) };
  }
}

/** Reads the section, after a post that was `refused` or none. */
export async function readKnows(
  page: Pick<AstroGlobal, 'locals'>,
  actor: Actor,
  { season, frame }: { season: string; frame: PanelFrame },
  refused?: Refusal,
): Promise<KnowsRead> {
  const read: KnowsRead = {
    ...(await readHead(page, actor, { season, frame, page: PAGE })),
    page: undefined,
    refusal: refused,
    status: refused?.status ?? 200,
  };
  if (refused?.kind === 'failed') return read;
  const { locals } = page;
  try {
    const found = await asStaff(
      locals.services().pool,
      actor,
      readsUnder(actor, season),
      async (client): Promise<KnowsPage | null> => {
        const its = await getSeason(client, season);
        return its === null ? null : { season: its, opening: await readOpening(client, season) };
      },
    );
    return found === null ? { ...read, status: 404 } : { ...read, page: found };
  } catch (error) {
    const refusal = refusalOf(error, { requestId: locals.requestId, page: PAGE });
    return refusal.kind === 'refused' && refusal.code === 'not_found'
      ? { ...read, status: 404 }
      : { ...read, refusal, status: refusal.status };
  }
}
