/**
 * What the pages of the data lifecycle read (docs/slices/P4-02.md), each in one transaction under the context
 * of its route's permission (`asStaff`): a request's page under `exports.people` for the organisation; the
 * erasure's page and the lifecycle's page under `seasons.delete_data` for the organisation; the person's own
 * exports in their own context. The rules are packages/db/src/lifecycle; this module joins them to what a
 * page draws.
 */
import type { RequestWork } from '@platform/apply/portal/errors';
import { listRequests, requestWork, type StaffRequest } from '@platform/apply/portal/requests';
import type { Actor } from '@platform/core/access/authorize';
import { ORGANISATION } from '@platform/core/access/scopes';
import { type ErasureRow, listErasures } from '@platform/db/lifecycle/erasure';
import {
  type ExportRow,
  exportWaits,
  listExports,
  liveExports,
  listOwnExports,
} from '@platform/db/lifecycle/export';
import {
  listPeriods,
  type Period,
  recentRuns,
  type RetentionRun,
} from '@platform/db/lifecycle/periods';
import { readRequest, type RequestDetail } from '@platform/db/lifecycle/requests';
import {
  type LifecycleSeason,
  listLifecycleSeasons,
  listSeasonExports,
  readLifecycleSeason,
  readSeasonHoldings,
  type SeasonExportRow,
} from '@platform/db/lifecycle/season';
import {
  groupHoldings,
  type HoldingSum,
  readHoldings,
  readSubject,
  type Subject,
} from '@platform/db/lifecycle/subject';
import type pg from 'pg';

import { asStaff } from '../../staff.ts';
import { type Authentication, isRecentSignIn } from '../../step-up.ts';
import { mayUse } from '../applications/load.ts';
import { DEFAULT_TIME_ZONE } from '../season-editor/values.ts';

/** A request's page: the request, and for someone else's, its person, what is held, the exports. */
export interface RequestPage {
  request: RequestDetail;
  /** Whether the request is the reader's own: then it is read and nothing is done to it here. */
  own: boolean;
  subject: Subject | undefined;
  holdings: HoldingSum[];
  exports: ExportRow[];
  /** Whether a copy made now leaves out a team that is still a secret (docs/slices/P1-24.md, section 2). */
  waits: boolean;
  /** What is still to do before the request can be marked done; null when nothing is. */
  work: RequestWork | null;
  /** Whether the reader may open the erasure (`seasons.delete_data` for the organisation). */
  mayErase: boolean;
}

export async function loadRequestPage(
  pool: pg.Pool,
  actor: Actor,
  id: string,
): Promise<RequestPage> {
  return asStaff(pool, actor, 'exports.people', async (client) => {
    const request = await readRequest(client, { id });
    const own = request.person === actor.person;
    const mayErase = mayUse(actor, 'seasons.delete_data', ORGANISATION);
    if (own) {
      return {
        request,
        own,
        subject: undefined,
        holdings: [],
        exports: [],
        waits: false,
        work: null,
        mayErase,
      };
    }
    const subject = await readSubject(client, actor.person, { person: request.person });
    const holdings = groupHoldings(await readHoldings(client, request.person));
    const exports = (await listExports(client, request.person)).filter(
      (each) => each.request === request.id,
    );
    const waits = request.kind === 'export' && (await exportWaits(client, request.person));
    const work = await requestWork(client, request.id);
    return { request, own, subject, holdings, exports, waits, work, mayErase };
  });
}

/** The place Personal data: the requests, and what is kept how long, each for whoever holds its permission. */
export interface DataPage {
  /** Under `exports.people` for the organisation; undefined for whoever does not hold it. */
  asked:
    | {
        /** The open ones by the day they are due, then the closed ones, the newest first. */
        requests: StaffRequest[];
        /** Until when the export of a request is kept, by the request. */
        ready: ReadonlyMap<string, string>;
        /** The open requests whose copy would now leave out a team that is still a secret. */
        waits: ReadonlySet<string>;
        /** The one request that is open in the list. */
        shown: RequestPage | undefined;
      }
    | undefined;
  /** Under `seasons.delete_data` for the organisation. */
  kept: LifecyclePage | undefined;
}

/** What the place shows `actor`, with the request `shown` open. Refused as `loadRequestPage` refuses it. */
export async function loadDataPage(
  pool: pg.Pool,
  actor: Actor,
  shown: string | undefined,
): Promise<DataPage> {
  const asked = mayUse(actor, 'exports.people', ORGANISATION)
    ? await asStaff(pool, actor, 'exports.people', async (client) => {
        const requests = await listRequests(client, DEFAULT_TIME_ZONE);
        const copies = requests.filter(({ kind }) => kind === 'export');
        const ready = await liveExports(
          client,
          copies.map(({ id }) => id),
        );
        const waits = new Set<string>();
        for (const { id, person, work } of copies) {
          if (work === 'copy' && person !== actor.person && (await exportWaits(client, person))) {
            waits.add(id);
          }
        }
        return { requests, ready, waits };
      })
    : undefined;
  return {
    asked:
      asked === undefined
        ? undefined
        : {
            ...asked,
            shown: shown === undefined ? undefined : await loadRequestPage(pool, actor, shown),
          },
    kept: mayUse(actor, 'seasons.delete_data', ORGANISATION)
      ? await loadLifecyclePage(pool, actor)
      : undefined,
  };
}

/** Whether `actor` may open the erasure of `person`: `seasons.delete_data` for the organisation, not oneself. */
export function mayErase(actor: Actor, person: string): boolean {
  return actor.person !== person && mayUse(actor, 'seasons.delete_data', ORGANISATION);
}

/** The erasure's page: the person, what goes and what stays, the request it answers, the sign-in's age. */
export interface ErasePage {
  subject: Subject;
  holdings: HoldingSum[];
  request: RequestDetail | undefined;
  /** Whether the session signed in recently with a second factor, as the route's post asks. */
  recent: boolean;
}

export async function loadErasePage(
  pool: pg.Pool,
  actor: Actor,
  input: { person: string; request: string | undefined; session: Authentication; now: number },
): Promise<ErasePage> {
  return asStaff(pool, actor, 'seasons.delete_data', async (client) => {
    const subject = await readSubject(client, actor.person, { person: input.person });
    const holdings = groupHoldings(await readHoldings(client, input.person));
    const request =
      input.request === undefined ? undefined : await readRequest(client, { id: input.request });
    return { subject, holdings, request, recent: isRecentSignIn(input.session, input.now) };
  });
}

/** The lifecycle's page: the periods, the latest runs, the erasures, the seasons and their deletion. */
export interface LifecyclePage {
  periods: Period[];
  runs: RetentionRun[];
  erasures: ErasureRow[];
  seasons: LifecycleSeason[];
}

export async function loadLifecyclePage(pool: pg.Pool, actor: Actor): Promise<LifecyclePage> {
  return asStaff(pool, actor, 'seasons.delete_data', async (client) => ({
    periods: await listPeriods(client),
    runs: await recentRuns(client),
    erasures: await listErasures(client),
    seasons: await listLifecycleSeasons(client),
  }));
}

/**
 * The page of one season's deletion (docs/slices/P4-06.md, part 1): the season with its day, what it holds
 * of people by group, its exports still kept, and the sign-in's age.
 */
export interface SeasonErasePage {
  season: LifecycleSeason;
  holdings: HoldingSum[];
  exports: SeasonExportRow[];
  /** Whether the session signed in recently with a second factor, as the route's post asks. */
  recent: boolean;
}

export async function loadSeasonErasePage(
  pool: pg.Pool,
  actor: Actor,
  input: { season: string; session: Authentication; now: number },
): Promise<SeasonErasePage> {
  return asStaff(pool, actor, 'seasons.delete_data', async (client) => {
    const season = await readLifecycleSeason(client, { season: input.season });
    return {
      season,
      holdings:
        season.erasure?.state === 'done'
          ? []
          : groupHoldings(await readSeasonHoldings(client, season.id)),
      exports: await listSeasonExports(client, season.id),
      recent: isRecentSignIn(input.session, input.now),
    };
  });
}

/** The person's own exports, those that answer their requests, in their own context. */
export function loadOwnExports(client: pg.PoolClient, person: string): Promise<ExportRow[]> {
  return listOwnExports(client, person);
}
