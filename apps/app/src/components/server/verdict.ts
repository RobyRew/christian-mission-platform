/**
 * How the server stands (docs/slices/P1-22.md, section 3.9; docs/slices/P1-23.md, section 5): what is wrong, the worst
 * first, and what was not measured. The headline of the page follows the first of what is wrong; "All is well" is said
 * only when nothing is wrong and nothing was left unmeasured. Pure.
 */
import {
  type BackupFigures,
  backupWarnings,
  type JobFigures,
  type MailFigures,
  type ProbeRow,
} from '@platform/db/reports/system';

import { isLate } from '../reports/late.ts';

import { type Disk, usedShare } from './disk.ts';
import type { FailedWork } from './failed.ts';

/** The parts of the page, in the order it draws them. */
export const PARTS = [
  'site',
  'certificates',
  'backup',
  'mail',
  'work',
  'disk',
  'files',
  'accounts',
  'chat',
  'versions',
] as const;
export type Part = (typeof PARTS)[number];

export function isPart(value: string | null): value is Part {
  return (PARTS as readonly (string | null)[]).includes(value);
}

/** The share of the disk from which it is nearly full. */
export const DISK_FULL = 0.9;
/** How long the oldest work that is due may wait before the background has stopped, in seconds: an hour. */
export const WORK_WAITS_S = 3600;

export interface ChatState {
  /** A roster the service did not take, with the reason; none when it took each. */
  failure: string | undefined;
  /** The requests to reset somebody's access that were given up. */
  givenUp: number;
}

export interface Figures {
  now: Date;
  uptime: readonly ProbeRow[];
  certificates: readonly ProbeRow[];
  backup: BackupFigures | undefined;
  /** The emails of the last week. */
  mail: Pick<MailFigures, 'total' | 'states'>;
  jobs: Pick<JobFigures, 'kinds'>;
  failed: readonly FailedWork[];
  disk: Disk | undefined;
  /** None when the reader does not keep the chat, or the platform has none. */
  chat: ChatState | undefined;
}

/** What is wrong, with what its sentences name. */
export type Fault =
  | { kind: 'site.down'; part: 'site'; targets: string[]; at: Date }
  | { kind: 'work.stopped'; part: 'work'; seconds: number }
  | { kind: 'site.unseen'; part: 'site'; at: Date }
  | { kind: 'backup.none'; part: 'backup' }
  | { kind: 'backup.failed'; part: 'backup'; at: Date; good: Date; again: boolean }
  | { kind: 'backup.late'; part: 'backup'; good: Date }
  | { kind: 'disk.full'; part: 'disk'; disk: Disk }
  | { kind: 'certificate.unread'; part: 'certificates'; target: string }
  | { kind: 'certificate.refused'; part: 'certificates'; target: string }
  | { kind: 'certificate.ends'; part: 'certificates'; target: string; days: number }
  | { kind: 'mail.lost'; part: 'mail'; failed: number; returned: number }
  | { kind: 'work.failed'; part: 'work' }
  | { kind: 'chat.untaken'; part: 'chat' }
  | { kind: 'chat.givenUp'; part: 'chat'; count: number };

export interface Verdict {
  /** The worst first. */
  faults: Fault[];
  /** The parts nothing was measured of. */
  unmeasured: Part[];
  /** The least share of the last day's checks a service answered that answers now; none when each answered all. */
  missed: { target: string; share: number } | undefined;
}

/** A certificate with fewer days left than this is reported by the check (apps/worker/src/reports/probe.ts). */
const CERTIFICATE_DAYS = 14;

function siteFaults({ uptime, now }: Figures): Fault[] {
  const [first] = uptime;
  if (first === undefined) return [];
  const latest = uptime.reduce((one, other) => (other.latestAt > one.latestAt ? other : one));
  // An old answer says nothing of now, whatever it was.
  if (isLate(latest, now.getTime())) {
    return [{ kind: 'site.unseen', part: 'site', at: latest.latestAt }];
  }
  const down = uptime.filter((probe) => !probe.latestOk);
  return down.length === 0
    ? []
    : [
        {
          kind: 'site.down',
          part: 'site',
          targets: down.map((probe) => probe.target),
          at: latest.latestAt,
        },
      ];
}

function backupFaults({ backup, now }: Figures): Fault[] {
  if (backup === undefined) return [];
  if (backup.good === undefined) return [{ kind: 'backup.none', part: 'backup' }];
  const { failed, late } = backupWarnings(backup, now);
  if (failed) {
    return [
      {
        kind: 'backup.failed',
        part: 'backup',
        at: backup.latest.at,
        good: backup.good.at,
        again: late,
      },
    ];
  }
  return late ? [{ kind: 'backup.late', part: 'backup', good: backup.good.at }] : [];
}

/** The certificate that is worst off: one that could not be read, one a browser refuses, the one that ends first. */
function certificateFaults({ certificates }: Figures): Fault[] {
  const bad = certificates.filter((probe) => !probe.latestOk);
  const unread = bad.find((probe) => probe.latestValue === null);
  const [soonest] = bad
    .filter((probe) => probe.latestValue !== null)
    .sort((one, other) => (one.latestValue ?? 0) - (other.latestValue ?? 0));
  const part = 'certificates';
  if (soonest?.latestValue !== undefined && soonest.latestValue !== null) {
    const { target, latestValue: days } = soonest;
    return [
      days < CERTIFICATE_DAYS
        ? { kind: 'certificate.ends', part, target, days }
        : { kind: 'certificate.refused', part, target },
    ];
  }
  return unread === undefined ? [] : [{ kind: 'certificate.unread', part, target: unread.target }];
}

function mailFaults({ mail: { states } }: Figures): Fault[] {
  const returned = states.bounced + states.complained;
  return states.failed + returned === 0
    ? []
    : [{ kind: 'mail.lost', part: 'mail', failed: states.failed, returned }];
}

function chatFaults({ chat }: Figures): Fault[] {
  if (chat === undefined) return [];
  if (chat.failure !== undefined) return [{ kind: 'chat.untaken', part: 'chat' }];
  return chat.givenUp === 0 ? [] : [{ kind: 'chat.givenUp', part: 'chat', count: chat.givenUp }];
}

/**
 * What is wrong and what is not measured. The order is by what is lost while nobody looks: people cannot come in, or
 * nothing is done for them; the copies, without which a fault of the disk is the end; the disk; the certificate; then
 * what reached some people late or not at all.
 */
export function verdictOf(figures: Figures): Verdict {
  const { uptime, certificates, backup, jobs, failed, disk, now } = figures;
  const waits = Math.max(0, ...jobs.kinds.map((kind) => kind.lateSeconds ?? 0));
  const stopped = waits >= WORK_WAITS_S;
  const site = siteFaults(figures);
  const faults: Fault[] = [
    ...site.filter((fault) => fault.kind === 'site.down'),
    ...(stopped ? [{ kind: 'work.stopped', part: 'work', seconds: waits } as const] : []),
    // The checks are work of the background too: when that has stopped, one line says it.
    ...(stopped ? [] : site.filter((fault) => fault.kind === 'site.unseen')),
    ...backupFaults(figures),
    ...(disk !== undefined && usedShare(disk) >= DISK_FULL
      ? [{ kind: 'disk.full', part: 'disk', disk } as const]
      : []),
    ...certificateFaults(figures),
    ...mailFaults(figures),
    ...(failed.length > 0 ? [{ kind: 'work.failed', part: 'work' } as const] : []),
    ...chatFaults(figures),
  ];
  const unseen = site.some((fault) => fault.kind === 'site.unseen');
  const unmeasured: Part[] = [
    ...(uptime.length === 0 || (unseen && stopped) ? (['site'] as const) : []),
    ...(certificates.length === 0 ? (['certificates'] as const) : []),
    ...(backup === undefined ? (['backup'] as const) : []),
    ...(disk === undefined ? (['disk'] as const) : []),
  ];
  const [worst] = uptime
    .filter((probe) => probe.latestOk && !isLate(probe, now.getTime()) && probe.ok < probe.probes)
    .map((probe) => ({ target: probe.target, share: probe.ok / probe.probes }))
    .sort((one, other) => one.share - other.share);
  return { faults, unmeasured, missed: worst };
}
