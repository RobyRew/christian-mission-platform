/**
 * Who does what next with the money of a team (docs/slices/P1-23.md, picture 32; docs/slices/P1-22.md, 3.6): one line,
 * the first of the things that wait. What the reader has to do comes before what somebody else has to; a team is closed
 * only after the season's last day, so nobody is asked to confirm a sum before it. Pure.
 */
import type { TeamPart } from './season.ts';

/** A person as a line of money names them. */
export interface PersonNamed {
  id: string;
  givenName: string;
  familyName: string;
}

export type NextStep =
  /** Expenses to decide on. */
  | { step: 'review'; mine: boolean; count: number }
  /** A question about an expense waits for whoever wrote it. */
  | { step: 'answer'; mine: boolean; person: string }
  /** The leader has not said that the cash reached them. */
  | { step: 'cash'; person: string | null }
  /** An expense was begun and not sent. */
  | { step: 'send'; mine: boolean; person: string; count: number }
  /** The leader says that the sum of the team is right; `again` after it was sent back. */
  | { step: 'sum'; person: string | null; again: boolean }
  | { step: 'read'; mine: boolean }
  | { step: 'close'; mine: boolean }
  | { step: 'closed'; on: Date | null }
  | { step: 'leader' }
  | { step: 'opening' }
  /** The leader has no cash yet. */
  | { step: 'hand'; mine: boolean; person: string }
  /** Nothing waits, and the leader has the cash. */
  | { step: 'has'; person: string }
  | { step: 'none' };

/** What the reader is to the money: their id, and what they may do with it. */
export interface NextReader {
  person: string;
  review: boolean;
  close: boolean;
  cash: boolean;
}

export function nextOf(part: TeamPart, reader: NextReader, over: boolean): NextStep {
  const held = part.ledger?.reconciliation ?? null;
  const mine = held !== null && held.confirmedBy !== reader.person;
  const leader = part.leaders[0]?.id ?? null;
  if (held?.state === 'closed') return { step: 'closed', on: held.closedAt };
  if (held?.state === 'reviewed') return { step: 'close', mine: mine && reader.close };
  if (held?.state === 'confirmed') return { step: 'read', mine: mine && reader.review };

  if (part.queue.length > 0) return { step: 'review', mine: true, count: part.queue.length };
  const submitted = part.figures.spending
    .filter((each) => each.state === 'submitted')
    .reduce((sum, each) => sum + each.count, 0);
  if (submitted > 0) return { step: 'review', mine: false, count: submitted };
  const asked = part.authors.find((each) => each.state === 'queried');
  if (asked !== undefined) {
    return { step: 'answer', mine: asked.author === reader.person, person: asked.author };
  }
  if (part.figures.unconfirmed > 0) return { step: 'cash', person: leader };
  const draft = part.authors.find((each) => each.state === 'draft');
  if (draft !== undefined) {
    return {
      step: 'send',
      mine: draft.author === reader.person,
      person: draft.author,
      count: draft.count,
    };
  }
  if (part.team === null) return { step: 'none' };
  if (held?.state === 'returned') return { step: 'sum', person: held.confirmedBy, again: true };
  if (over && (part.ledger?.live.length ?? 0) > 0) {
    return { step: 'sum', person: leader, again: false };
  }
  if (over) return { step: 'none' };
  if (part.leaderless) return { step: 'leader' };
  if (part.secret) return { step: 'opening' };
  if (leader === null) return { step: 'none' };
  return part.figures.advances.length === 0
    ? { step: 'hand', mine: reader.cash, person: leader }
    : { step: 'has', person: leader };
}

/** The four steps that close a team, in their order. */
export const CLOSING_STEPS = ['decided', 'confirmed', 'read', 'closed'] as const;
export type ClosingStep = (typeof CLOSING_STEPS)[number];

/** Where a team stands among them: how many are behind it, four for one that is closed. */
export function closingAt(part: Pick<TeamPart, 'ledger'>): number {
  switch (part.ledger?.reconciliation?.state) {
    case 'closed':
      return 4;
    case 'reviewed':
      return 3;
    case 'confirmed':
      return 2;
    default:
      return (part.ledger?.pending ?? 0) > 0 ? 0 : 1;
  }
}
