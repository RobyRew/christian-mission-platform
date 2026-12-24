/**
 * From what age the last measurement of a check says nothing of now (docs/slices/P2-13.md): the checks come every
 * five minutes, so one is late past 3 hours. The backups have their own rule (`backupWarnings`,
 * packages/db/src/reports/system.ts). Pure.
 */
import type { ProbeRow } from '@platform/db/reports/system';

export const CHECK_AGE_MS = 3 * 60 * 60 * 1000;

/** Whether the check's last measurement is older, at `now`, than one that still counts. */
export function isLate(probe: Pick<ProbeRow, 'latestAt'>, now: number): boolean {
  return now - probe.latestAt.getTime() > CHECK_AGE_MS;
}
