/**
 * What the page of the server reads (docs/slices/P1-23.md, section 5; docs/slices/P2-13.md): the figures of the system
 * under `system.manage`, with the emails of the last week and the work that failed; the space on the disk; and the part
 * of the chat under `chat.reset_access`, for whoever holds it too (docs/slices/P2-14.md). The storage by person is
 * recorded as a read, as it was, and so are the people a search of the chat found.
 */
import type { Actor } from '@platform/core/access/authorize';
import { type MailFigures, readMail } from '@platform/db/reports/system';
import type pg from 'pg';

import { sees } from '../../panel/nav.ts';
import { asStaff } from '../../staff.ts';
import { CHAT_PANEL_PATH, type ChatPanel, loadChatPanel } from '../chat/load.ts';
import { loadSystem, type SystemPage } from '../reports/load.ts';

import { type Disk, readDisk } from './disk.ts';
import { FAILED_WORK_MS, type FailedWork, readFailedWork } from './failed.ts';
import { type Verdict, verdictOf } from './verdict.ts';

const WEEK_MS = 7 * 86_400_000;

export interface ServerPage extends SystemPage {
  /** The emails of the last week, which the headline goes by; the others are of 30 days. */
  week: MailFigures;
  failed: FailedWork[];
  disk: Disk | undefined;
  /** The part of the chat; none for whoever may not restore access to it. */
  chat: ChatPanel | undefined;
  verdict: Verdict;
}

/**
 * The whole page at `now`. `search` is the text of a posted search of the chat, and `chats` whether this deployment
 * speaks to a chat service: without one its part says so, and nothing of it is wrong.
 */
export async function loadServer(
  pool: pg.Pool,
  actor: Actor,
  now: Date,
  { search = null, chats }: { search?: string | null; chats: boolean },
): Promise<ServerPage> {
  const system = await loadSystem(pool, actor, now);
  const { week, failed } = await asStaff(pool, actor, 'system.manage', async (client) => ({
    week: await readMail(client, new Date(now.getTime() - WEEK_MS)),
    failed: await readFailedWork(client, now),
  }));
  const chat = sees(actor, CHAT_PANEL_PATH, {})
    ? await loadChatPanel(pool, actor, search)
    : undefined;
  const disk = await readDisk();
  const verdict = verdictOf({
    now,
    uptime: system.probes.filter((probe) => probe.kind === 'uptime'),
    certificates: system.probes.filter((probe) => probe.kind === 'certificate'),
    backup: system.backup,
    mail: week,
    jobs: system.jobs,
    failed,
    disk,
    chat:
      chat === undefined || !chats
        ? undefined
        : {
            failure: chat.rosters.find((roster) => roster.failure !== null)?.failure ?? undefined,
            // As long as failed work is named, and unless the person asked again since.
            givenUp: chat.resets.filter(
              (reset) =>
                reset.state === 'given_up' &&
                now.getTime() - reset.requestedAt.getTime() <= FAILED_WORK_MS &&
                !chat.resets.some(
                  (later) => later.person === reset.person && later.requestedAt > reset.requestedAt,
                ),
            ).length,
          },
  });
  return { ...system, week, failed, disk, chat, verdict };
}
