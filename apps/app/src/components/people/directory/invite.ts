/**
 * The posts of the ticked rows of All people (docs/slices/P1-23.md, section 7): what they read of a form, and the two
 * that write to people.
 *
 * An invitation is sent to each on their own, in a transaction of its own under `campaigns.send`, by the store
 * (packages/apply/src/people/invite.ts), which holds one a person and a season. The email in place of somebody under 18
 * goes out in a second transaction under `guardian-consent`, where the server alone opens the parent's address; when it
 * does not leave, the invitation is given back.
 *
 * "Write" sends nothing: it begins a message to the ticked people (components/campaigns), where its words are written
 * and its own question is asked.
 */
import { EXPORT_IDS } from '@platform/apply/staff/export';
import {
  type AskedInvitation,
  askInvitations,
  askMessage,
  type Entry,
  inviteGuardian,
  type InviteLeft,
  type ParentClaim,
  sendInvitation,
} from '@platform/apply/people/invite';
import type { Actor } from '@platform/core/access/authorize';
import { normalId } from '@platform/core/access/scopes';
import { createLogger } from '@platform/core/log';
import { withContext } from '@platform/db/context';
import { createCampaign, EMPTY_AUDIENCE, saveCampaign } from '@platform/email/campaigns/campaigns';
import { EmailError } from '@platform/email/errors';
import type pg from 'pg';

import { failureFields } from '../../../database.ts';
import { appKeyRing } from '../../../keys.ts';
import { templateSettings } from '../../../mail.ts';
import type { AppSettings } from '../../../settings.ts';
import { asStaff } from '../../../staff.ts';
import { FieldFaults } from '../../staff/form.ts';
import type { Kept } from '../../panel/question.ts';
import { entryOf, ITEM, itemOf } from './paths.ts';

const log = createLogger({ service: 'app' });

function fault(code: string): FieldFaults {
  return new FieldFaults(new Map([['items', code]]));
}

/** The ticked rows of a post: 1 to 50, each once and in form. */
export function postedRows(form: URLSearchParams): Entry[] {
  const given = form.getAll(ITEM);
  if (given.length === 0) throw fault('required');
  if (given.length > EXPORT_IDS) throw fault('too_many');
  const rows = new Map<string, Entry>();
  for (const value of given) {
    const entry = entryOf(value);
    if (entry === undefined) throw fault('invalid');
    if (rows.has(entry.id)) throw fault('twice');
    rows.set(entry.id, entry);
  }
  return [...rows.values()];
}

/** The field a question posts whoever it leaves out in, so that its way back ticks them again. */
const LEFT_ITEM = 'left';

/** The rows of a post for its question: those it goes on with, and apart from them those it leaves out. */
export function keptRows(entries: readonly Entry[], goes: (entry: Entry) => boolean): Kept[] {
  return entries.map((entry): Kept => [goes(entry) ? ITEM : LEFT_ITEM, itemOf(entry)]);
}

/** Every row the first press had, out of the answer that goes back. */
export function firstRows(form: URLSearchParams): Entry[] {
  return [...form.getAll(ITEM), ...form.getAll(LEFT_ITEM)]
    .slice(0, EXPORT_IDS)
    .flatMap((item) => entryOf(item) ?? []);
}

/** The field of the season an invitation was asked for. */
export const TO_FIELD = 'to';

/** The season an answer sends to: the one its question named. */
export function invitedTo(form: URLSearchParams): string {
  const season = normalId(form.get(TO_FIELD) ?? '');
  if (season === undefined) throw new FieldFaults(new Map([[TO_FIELD, 'invalid']]));
  return season;
}

// ---------------------------------------------------------------------------------------------------------
// The invitation
// ---------------------------------------------------------------------------------------------------------

export function askInvite(
  pool: pg.Pool,
  actor: Actor,
  a: { season: string; entries: readonly Entry[] },
): Promise<AskedInvitation[]> {
  return asStaff(pool, actor, 'campaigns.send', (client) => askInvitations(client, a));
}

/** Why somebody got none: what the store says, or that their email could not be made or queued. */
export type LeftReason = InviteLeft | 'failed';

export interface InviteOutcome {
  sent: number;
  left: { entry: Entry; reason: LeftReason }[];
}

/** Writes to the parent, and gives the invitation back when the attempt fails altogether. */
async function toParent(
  pool: pg.Pool,
  settings: AppSettings,
  claim: ParentClaim,
): Promise<LeftReason | undefined> {
  try {
    const ring = appKeyRing(settings);
    const addressSecret = settings.applySecrets?.address;
    if (ring === undefined || addressSecret === undefined) {
      throw new Error('The keys that open an address are not there');
    }
    // Before the transaction takes its connection, so that a load never waits for one this post holds.
    const keys = await ring.ring();
    const became = await withContext(pool, { system: 'guardian-consent' }, (client) =>
      inviteGuardian(client, keys, {
        claim,
        settings: { ...templateSettings(settings), addressSecret },
      }),
    );
    return became === 'sent' ? undefined : 'parent';
  } catch (error) {
    log.error('app.invitation_failed', { ...failureFields(error) });
    await withContext(pool, { system: 'guardian-consent' }, (client) =>
      client.query('select invitation_give_back($1)', [claim.invitation]),
    );
    return 'failed';
  }
}

/**
 * Invites each on their own, in the order of the page. Whoever gets none is told of with why. An email that cannot be
 * made or queued takes the invitation back with it and leaves the others theirs; any other failure ends the run, the
 * emails before it kept, and pressing again writes to nobody twice.
 */
export async function inviteAll(
  pool: pg.Pool,
  actor: Actor,
  settings: AppSettings,
  a: { season: string; entries: readonly Entry[] },
): Promise<InviteOutcome> {
  const outcome: InviteOutcome = { sent: 0, left: [] };
  for (const entry of a.entries) {
    let reason: LeftReason | undefined;
    try {
      const taken = await asStaff(pool, actor, 'campaigns.send', (client) =>
        sendInvitation(client, { season: a.season, entry, settings: templateSettings(settings) }),
      );
      if (taken.left !== null) reason = taken.left;
      else if (taken.parent !== null) reason = await toParent(pool, settings, taken.parent);
    } catch (error) {
      if (!(error instanceof EmailError)) throw error;
      log.error('app.invitation_failed', { ...failureFields(error) });
      reason = 'failed';
    }
    if (reason === undefined) outcome.sent += 1;
    else outcome.left.push({ entry, reason });
  }
  return outcome;
}

// ---------------------------------------------------------------------------------------------------------
// The message
// ---------------------------------------------------------------------------------------------------------

/** Of the ticked people: who a message reaches, and who it does not. */
export function askWrite(
  pool: pg.Pool,
  actor: Actor,
  people: readonly string[],
): Promise<Awaited<ReturnType<typeof askMessage>>> {
  return asStaff(pool, actor, 'campaigns.send', (client) => askMessage(client, people));
}

/** The version a draft has when it is made (`campaign.version`). */
const FIRST_VERSION = 1;

/**
 * Begins a message to `people`: a draft without words. Its id. It is of no season: a message of one names and reaches
 * those who applied for it (`campaign_seasons`), and these are people of every year.
 */
export function beginMessage(
  pool: pg.Pool,
  actor: Actor,
  a: {
    people: readonly string[];
    /** What the list of the sent messages shows until it has a subject. */
    name: string;
  },
): Promise<string> {
  return asStaff(pool, actor, 'campaigns.send', async (client) => {
    const { name } = a;
    const id = await createCampaign(client, { name, season: null, region: null, starter: null });
    await saveCampaign(client, {
      id,
      expected: FIRST_VERSION,
      values: {
        name,
        season: null,
        region: null,
        audience: { ...EMPTY_AUDIENCE, people: [...a.people] },
        subject: {},
        body: {},
        fallback: 'en',
      },
    });
    return id;
  });
}
