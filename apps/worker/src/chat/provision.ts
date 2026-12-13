/**
 * The `chat-provisioning` job (docs/slices/P2-14.md): every 60 seconds, under the system context
 * `chat-service`, the rosters of the seasons the chat serves are built from the assignments, and each that
 * changed (or that the service took a day ago) is sent whole; the reset requests waiting are sent; the unread
 * totals are fetched and kept for the portal's badge; and tickets an hour past their end are removed.
 *
 * What is read and what is written are two transactions; the network is asked between them, in none.
 */
import { withContext } from '@platform/db/context';
import { CHAT_PROVISIONING_JOB, defineSchedule, type Schedule } from '@platform/db/queue';
import {
  buildRoster,
  type Roster,
  type RosterCounts,
  rosterCounts,
  rosterDigest,
} from '@platform/season/chat/roster';
import type { ChatService } from '@platform/season/chat/settings';
import {
  chatSeasons,
  needsSending,
  recordReset,
  recordSync,
  replaceUnread,
  rosterRows,
  sentStates,
  sweepTickets,
  waitingResets,
  type WaitingReset,
} from '@platform/season/chat/store';
import {
  fetchUnread,
  sendReset,
  sendRoster,
  type WireFailure,
  type WireOptions,
} from '@platform/season/chat/wire';

import type { JobHandler } from '../queue/kinds.ts';

export const CHAT_PROVISIONING_SCHEDULE: Schedule<Record<string, never>> = defineSchedule({
  name: 'chat-provisioning',
  kind: CHAT_PROVISIONING_JOB,
  everySeconds: 60,
});

const CONTEXT = { system: 'chat-service' } as const;

interface Built {
  roster: Roster;
  digest: string;
  counts: RosterCounts;
  send: boolean;
}

/**
 * Builds, sends and records one round, and logs one `chat round` line with what was sent and what failed
 * when the round sent anything: a quiet round writes no line.
 */
export function chatProvisioningHandler(
  service: ChatService,
  options: WireOptions = {},
): JobHandler<Record<string, never>> {
  return {
    kind: CHAT_PROVISIONING_JOB,
    async handle(_job, { client, log }) {
      const now = new Date();
      const read = await withContext(client, CONTEXT, async (inner) => {
        const seasons = await chatSeasons(inner);
        const states = await sentStates(inner);
        const built: Built[] = [];
        for (const season of seasons) {
          const roster = buildRoster(season, await rosterRows(inner, season.season));
          const digest = rosterDigest(roster);
          built.push({
            roster,
            digest,
            counts: rosterCounts(roster),
            send: needsSending(states.get(season.season), digest, now),
          });
        }
        const resets = await waitingResets(inner);
        const swept = await sweepTickets(inner);
        return { built, resets, swept };
      });

      const rosters: { built: Built; outcome: true | WireFailure }[] = [];
      for (const built of read.built) {
        if (!built.send) continue;
        const sent = await sendRoster(service, built.roster, built.digest, options);
        rosters.push({ built, outcome: sent.kind === 'done' ? true : sent.failure });
      }
      const resets: { reset: WaitingReset; outcome: Date | WireFailure }[] = [];
      for (const reset of read.resets) {
        const sent = await sendReset(service, { ...reset, request: reset.id }, options);
        resets.push({ reset, outcome: sent.kind === 'done' ? sent.value : sent.failure });
      }
      const unread = await fetchUnread(service, options);
      // A total is kept only for a person of a roster of this round: the service names nobody else.
      const known = new Set(
        read.built.flatMap((built) => built.roster.people.map((person) => person.person)),
      );

      await withContext(client, CONTEXT, async (inner) => {
        for (const { built, outcome } of rosters) {
          await recordSync(
            inner,
            built.roster.season,
            built.counts,
            outcome === true
              ? { kind: 'sent', digest: built.digest }
              : { kind: 'failed', failure: outcome },
          );
        }
        for (const { reset, outcome } of resets) {
          await recordReset(
            inner,
            reset.id,
            outcome instanceof Date
              ? { kind: 'sent', effectiveAt: outcome }
              : { kind: 'failed', failure: outcome },
          );
        }
        if (unread.kind === 'done') {
          await replaceUnread(
            inner,
            unread.value.filter((total) => known.has(total.person)),
          );
        }
      });

      const failed =
        rosters.filter((entry) => entry.outcome !== true).length +
        resets.filter((entry) => !(entry.outcome instanceof Date)).length +
        (unread.kind === 'failed' ? 1 : 0);
      if (rosters.length + resets.length > 0 || failed > 0) {
        log.info('chat round', {
          rosters: rosters.length,
          resets: resets.length,
          failed,
          swept: read.swept,
        });
      }
    },
  };
}
