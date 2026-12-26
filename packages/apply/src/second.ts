/**
 * The short second part of an application (docs/slices/P1-22.md, 3.10; docs/slices/P1-23.md, section 7): what somebody
 * is asked once they are accepted, each on a card of its own. Their T-shirt and the ones of the children who travel with
 * them, whom to call in an emergency, their health, and how they travel. Pure: it is told from one read of the
 * application and from the travel details, and says of each card whether it was given, when, and what may be done with
 * it. Nothing sealed is needed for it, so none is opened.
 */
import type { OwnView } from './application.ts';
import { sizesOfAge } from './options.ts';

/** The cards, in the order they are drawn: the shortest first, the one with a day by which it is due last. */
export const SECOND_CARDS = ['tshirt', 'emergency', 'health', 'travel'] as const;
export type SecondCard = (typeof SECOND_CARDS)[number];

/**
 * The cards an accepted application takes an answer to. `travel_details` is a table of its own, open to the accepted
 * person until the season is in mission. The other three are held in the application itself (its answers, its children,
 * the health answers), which `application_guard()` and `application_editable()` close when a review starts: they are
 * asked in the form until a migration opens them to an accepted person. The form asks all three, so they are given by
 * then, and the page says when.
 */
export const TAKEN_ONCE_ACCEPTED: ReadonlySet<SecondCard> = new Set(['travel']);

/** What is known of one card. */
export interface CardState {
  card: SecondCard;
  /** When it was given, as an ISO 8601 moment; null while it is missing. */
  givenAt: string | null;
  /** Whether an answer can be given or changed on the card now. */
  takes: boolean;
  /** Whether a change of what was given asks for a code of the email again (`needsFreshCode`). */
  freshCode: boolean;
}

/**
 * The cards whose answer is changed only with a new code, or a sign-in just made, once one was given.
 *
 * The code of an email opens an application for a day on the device it was typed on, which may be one that is shared. An
 * answer about health is never shown again, so nobody would see that it was replaced; whom to call is read when
 * something has happened, and by then it is too late to learn that the number is another's. Giving either for the first
 * time overwrites nothing and asks for no second code. A T-shirt and a journey stand on the page for the person to read,
 * and do no harm for a day.
 */
const CAREFUL: ReadonlySet<SecondCard> = new Set(['emergency', 'health']);

/** Whether changing the card asks for a new code: it was given, and a wrong one in its place would be found too late. */
export function needsFreshCode(card: SecondCard, givenAt: string | null): boolean {
  return givenAt !== null && CAREFUL.has(card);
}

function said(value: unknown): boolean {
  return typeof value === 'string' && value.trim() !== '';
}

/** When the T-shirts were given: with the form, once the person's own and each child's that is one's own size are. */
function tshirtAt(own: OwnView): string | null {
  const { core, dependents, submittedAt } = own;
  const whole = said(core.tshirtSize) && said(core.tshirtFit);
  // A child too young for a T-shirt has no size to choose from, and none is missing.
  const children = dependents.every(
    ({ age, tshirtSize }) => sizesOfAge(age).length === 0 || said(tshirtSize),
  );
  return whole && children ? submittedAt : null;
}

function emergencyAt(own: OwnView): string | null {
  const { emergency } = own.core;
  return emergency !== undefined && said(emergency.name) && said(emergency.phone)
    ? own.submittedAt
    : null;
}

/**
 * The cards of an accepted application, or none of any other: the second part is asked of nobody who has no place.
 * `travel` is what `readOwnTrip` gives for the same season; `takes` the cards that take an answer (`TAKEN_ONCE_ACCEPTED`
 * unless given).
 */
export function secondPart(
  own: OwnView,
  travel: { savedAt: Date | null; open: boolean },
  taken: ReadonlySet<SecondCard> = TAKEN_ONCE_ACCEPTED,
): CardState[] {
  if (own.status !== 'accepted') return [];
  const given: Readonly<Record<SecondCard, string | null>> = {
    tshirt: tshirtAt(own),
    emergency: emergencyAt(own),
    health: own.parts.medical?.complete === true ? own.parts.medical.at : null,
    travel: travel.savedAt === null ? null : travel.savedAt.toISOString(),
  };
  return SECOND_CARDS.map((card) => ({
    card,
    givenAt: given[card],
    // The season's days bound all four: what is asked before the mission is asked no more once it has begun.
    takes: travel.open && taken.has(card),
    freshCode: needsFreshCode(card, given[card]),
  }));
}

/** How many cards wait for an answer that can be given now. */
export function missingOf(cards: readonly CardState[]): number {
  return cards.filter(({ givenAt, takes }) => takes && givenAt === null).length;
}
