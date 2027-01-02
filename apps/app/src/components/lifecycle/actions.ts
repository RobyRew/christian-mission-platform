/**
 * What the pages of the data lifecycle do (docs/slices/P4-02.md), each in one transaction under the context
 * of its route's permission: for a request, make the export (`action=export`), which closes the request with it, or mark
 * the request done (`action=close`), under `exports.people` for the organisation; on the erasure's page, decide the
 * erasure, under `seasons.delete_data` for the organisation, then drop the account's sessions; on the
 * lifecycle's page, set the periods. The refusals are the rules' (`LifecycleError`, `PortalError`).
 */
import { closeRequest } from '@platform/apply/portal/requests';
import type { Actor } from '@platform/core/access/authorize';
import { decideErasure, type ErasureRow } from '@platform/db/lifecycle/erasure';
import { LifecycleError } from '@platform/db/lifecycle/errors';
import {
  type ExportFile,
  makeExport,
  type ReadFile,
  readExportFile,
} from '@platform/db/lifecycle/export';
import { listPeriods, type Period, setPeriod } from '@platform/db/lifecycle/periods';
import { readRequest } from '@platform/db/lifecycle/requests';
import {
  decideSeasonErasure,
  makeSeasonExport,
  readSeasonExportFile,
  type SeasonExportFile,
} from '@platform/db/lifecycle/season';
import { originalKey } from '@platform/media/assets';
import type pg from 'pg';

import { asOwn } from '../../applicant.ts';
import { asStaff } from '../../staff.ts';
import { appStores } from '../../stores.ts';
import { UnknownAction } from '../staff/form.ts';
import { readmeText, seasonReadmeText } from './words.ts';

/** The original of an asset from the private store; `null` when there is no store or no such file. */
export const readPrivateFile: ReadFile = async (asset) => {
  let store;
  try {
    store = appStores().private;
  } catch {
    // No private directory in this deployment: the export names the file as missing.
    return null;
  }
  const file = await store.get(originalKey(asset));
  if (file === null) return null;
  return new Uint8Array(await new Response(file.body).arrayBuffer());
};

export type RequestDone = 'exported' | 'closed';

/**
 * Makes the export that answers the request `id` and marks the request done in the same transaction, or marks it done, as
 * the form says. An export made again for a request that is closed already leaves it as it is.
 */
export async function actOnRequest(
  pool: pg.Pool,
  actor: Actor,
  input: { id: string; form: URLSearchParams; organisation: string; readFile?: ReadFile },
): Promise<RequestDone> {
  const action = input.form.get('action');
  if (action === 'export') {
    await asStaff(pool, actor, 'exports.people', async (client) => {
      const request = await readRequest(client, { id: input.id });
      await makeExport(
        client,
        actor.person,
        { person: request.person, request: request.id },
        {
          readFile: input.readFile ?? readPrivateFile,
          readme: (locale) => readmeText(locale, input.organisation),
        },
      );
      if (request.state === 'open') await closeRequest(client, actor.person, { id: input.id });
    });
    return 'exported';
  }
  if (action === 'close') {
    await asStaff(pool, actor, 'exports.people', (client) =>
      closeRequest(client, actor.person, { id: input.id }),
    );
    return 'closed';
  }
  throw new UnknownAction();
}

/**
 * Decides the erasure of `person`, answering the request the form names, once the form's box `confirm` says
 * `yes`; then drops the sessions of the account that signed in as the person (`revoke`). Refused:
 * `unconfirmed` without the box, and the refusals of `decideErasure`.
 */
export async function performErasure(
  pool: pg.Pool,
  actor: Actor,
  input: { person: string; form: URLSearchParams; revoke: (account: string) => Promise<void> },
): Promise<ErasureRow> {
  if (input.form.get('confirm') !== 'yes') throw new LifecycleError('unconfirmed');
  const request = input.form.get('request') ?? undefined;
  const decided = await asStaff(pool, actor, 'seasons.delete_data', (client) =>
    decideErasure(client, actor.person, { person: input.person, request }),
  );
  if (decided.account !== null) await input.revoke(decided.account);
  return decided.erasure;
}

/**
 * Sets each period whose field (`days-<rule>`) the form gives with another value than the one held, all in
 * one transaction: a refusal of one changes none. Gives the periods changed.
 */
export function savePeriods(pool: pg.Pool, actor: Actor, form: URLSearchParams): Promise<Period[]> {
  return asStaff(pool, actor, 'seasons.delete_data', async (client) => {
    const changed: Period[] = [];
    for (const period of await listPeriods(client)) {
      const given = form.get(`days-${period.rule}`);
      if (given === null || given.trim() === String(period.days)) continue;
      changed.push(await setPeriod(client, { rule: period.rule, days: given }));
    }
    return changed;
  });
}

/** The newest live export that answers the request `id`, under `exports.people`. */
export async function requestExportFile(
  pool: pg.Pool,
  actor: Actor,
  id: string,
): Promise<ExportFile> {
  return asStaff(pool, actor, 'exports.people', async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `select id::text as id from data_export
        where request_id = $1 and expires_at > now()
        order by created_at desc, id limit 1`,
      [id],
    );
    const [newest] = rows;
    if (newest === undefined) throw new LifecycleError('not_found');
    return readExportFile(client, { id: newest.id });
  });
}

/** The person's own export `id`, in their own context. */
export function ownExportFile(pool: pg.Pool, person: string, id: string): Promise<ExportFile> {
  return asOwn(pool, person, (client) => readExportFile(client, { id }));
}

export type SeasonDone = 'exported' | 'decided';

/**
 * On a season's deletion page (docs/slices/P4-06.md, part 1), under `seasons.delete_data` for the
 * organisation: prepare the season's export (`action=export`), or decide its deletion (`action=decide`) once
 * the form's box `confirm` says `yes`. Refused: `unconfirmed` without the box, and the refusals of the rules.
 */
export async function actOnSeason(
  pool: pg.Pool,
  actor: Actor,
  input: {
    season: string;
    form: URLSearchParams;
    organisation: string;
    locale: string;
    readFile?: ReadFile;
  },
): Promise<SeasonDone> {
  const action = input.form.get('action');
  if (action === 'export') {
    await asStaff(pool, actor, 'seasons.delete_data', (client) =>
      makeSeasonExport(
        client,
        { season: input.season },
        {
          readFile: input.readFile ?? readPrivateFile,
          readme: seasonReadmeText(input.locale, input.organisation),
        },
      ),
    );
    return 'exported';
  }
  if (action === 'decide') {
    if (input.form.get('confirm') !== 'yes') throw new LifecycleError('unconfirmed');
    await asStaff(pool, actor, 'seasons.delete_data', (client) =>
      decideSeasonErasure(client, { season: input.season }),
    );
    return 'decided';
  }
  throw new UnknownAction();
}

/** The newest export of a season still kept, under `seasons.delete_data`. */
export function seasonExportFile(
  pool: pg.Pool,
  actor: Actor,
  season: string,
): Promise<SeasonExportFile> {
  return asStaff(pool, actor, 'seasons.delete_data', (client) =>
    readSeasonExportFile(client, { season }),
  );
}
