/**
 * The readers of a message (docs/slices/P1-22.md, 3.7): who gets it, who does not, and the one it is shown for. Data
 * alone, from the members the store reads and records.
 */
import type { AudienceMember } from '@platform/email/campaigns/campaigns';
import type { Locale } from '@platform/i18n';

/** Whether a message by email reaches somebody: they confirmed an address and did not stop these emails. */
export const getsIt = (member: Pick<AudienceMember, 'email' | 'optedOut'>): boolean =>
  member.email !== null && !member.optedOut;

export interface Readers {
  all: readonly AudienceMember[];
  /** Whoever gets it, and why the others do not. */
  get: readonly AudienceMember[];
  stopped: readonly AudienceMember[];
  unreached: readonly AudienceMember[];
}

export function readersOf(members: readonly AudienceMember[]): Readers {
  return {
    all: members,
    get: members.filter(getsIt),
    stopped: members.filter((member) => member.email !== null && member.optedOut),
    unreached: members.filter((member) => member.email === null),
  };
}

/** The reader of `language` a message is shown for, the one `at` after the first; none when nobody reads it. */
export function readerIn(
  members: readonly AudienceMember[],
  language: Locale,
  at: number,
): AudienceMember | undefined {
  const readers = members.filter((member) => getsIt(member) && member.locale === language);
  return readers[at % Math.max(readers.length, 1)];
}
