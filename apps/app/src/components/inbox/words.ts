/**
 * The words the inbox draws for what its store names by code or by id (docs/slices/P1-09.md, rulings 26, 29
 * and 33), from the messages `inbox.*`: a person, an addressee, a route, a country, and the sentence of each
 * refusal. A role is named by `roles.role.*`, a site by `proposal.site.*`.
 */
import type { InboxRow, Proposal } from '@platform/contact/inbox';
import type { Route } from '@platform/contact/routes';
import { countryNames, type Locale, type MessageKey, type Translate } from '@platform/i18n';

import { initialsOf } from '../../portal/person.ts';
import { roleName } from '../roles/words.ts';
import { isMessageKey, textIn } from '../staff/words.ts';

import type { ConflictReason } from './refusal.ts';

/** The names of the inbox's people, by id. */
export type Names = ReadonlyMap<string, string>;

/** Whether these pages read a name for the person. A sentence about one without a name has its own words. */
export function isNamed(names: Names, person: string): boolean {
  return (names.get(person) ?? '') !== '';
}

/**
 * A person the inbox names by id: their name, or "former member of staff" for one who no longer holds the
 * inbox, whose name these pages do not read. The id is never drawn.
 */
export function personText(t: Translate, names: Names, person: string): string {
  return isNamed(names, person) ? (names.get(person) ?? '') : t('inbox.person.former');
}

/** Whom a message or a route is addressed to: a person, or a role by its name. */
export function addresseeText(
  t: Translate,
  names: Names,
  addressed: { addressedPerson: string | null; addressedRole: string | null },
): string {
  if (addressed.addressedPerson !== null) return personText(t, names, addressed.addressedPerson);
  return roleName(t, addressed.addressedRole ?? '');
}

/**
 * A route as the contact form names it, in the page's language: its label, or the site's own words for a
 * built-in route without one (`contact.route.<key>`), and its key where there are neither.
 */
export function routeText(
  t: Translate,
  locale: Locale,
  key: string,
  label: Route['label'] | undefined,
): string {
  if (label !== null && label !== undefined) return textIn(label, locale);
  const words = `contact.route.${key}`;
  return isMessageKey(words) ? t(words) : key;
}

/** A country by its name in the page's language; a code with no name is drawn as it is. */
export function countryText(locale: Locale, code: string): string {
  return countryNames(locale).find((country) => country.code === code)?.name ?? code;
}

const CONFLICTS: Readonly<Record<ConflictReason, MessageKey>> = {
  transition: 'inbox.refused.transition',
  spam: 'inbox.refused.spam',
  closed: 'inbox.refused.closed',
  stale: 'inbox.refused.stale',
  replyStale: 'inbox.refused.replyStale',
  routeStale: 'inbox.refused.routeStale',
  routeInUse: 'inbox.refused.routeInUse',
  routeBuiltIn: 'inbox.refused.routeBuiltIn',
};

/** The initials of a name written as one text: of its first word and of its last. */
export function initialsIn(name: string): string {
  const [given = '', ...rest] = name.trim().split(/\s+/);
  return initialsOf({ given, family: rest.at(-1) ?? '' });
}

/** What a row says of a message: the place somebody offers, or the first words of the text. */
export function rowText(t: Translate, row: Pick<InboxRow, 'kind' | 'excerpt'>): string {
  return row.kind === 'location'
    ? t('inbox.offers', { place: row.excerpt })
    : row.excerpt.replace(/\s+/g, ' ').trim();
}

/** Who answered a message, or who has it while it waits; nothing for one that waits for anybody. */
export function byText(
  t: Translate,
  shorts: Names,
  me: string,
  row: Pick<InboxRow, 'toAnswer' | 'answeredBy' | 'assignee'>,
): string | undefined {
  if (row.answeredBy !== null) {
    if (row.answeredBy === me) return t('inbox.row.youAnswered');
    return isNamed(shorts, row.answeredBy)
      ? t('inbox.row.answeredBy', { name: personText(t, shorts, row.answeredBy) })
      : t('inbox.row.answered');
  }
  if (!row.toAnswer || row.assignee === null) return undefined;
  if (row.assignee === me) return t('inbox.row.mine');
  return isNamed(shorts, row.assignee)
    ? t('inbox.row.has', { name: personText(t, shorts, row.assignee) })
    : undefined;
}

/** The place somebody offers, as a name: "School in Valle Claro". */
export function placeName(t: Translate, { site, place }: Pick<Proposal, 'site' | 'place'>): string {
  return site === 'other'
    ? t('inbox.offer.other', { place })
    : t('inbox.offer.in', { site: t(`proposal.site.${site}`), place });
}

/** Where that place is: its region and its country. */
export function whereabouts(
  locale: Locale,
  { region, country }: Pick<Proposal, 'region' | 'country'>,
): string {
  return [...(region === null ? [] : [region]), countryText(locale, country)].join(', ');
}

/** Whether the stored addressee of a route holds the inbox no more: neither one of its people nor of its roles. */
export function isLapsed(
  names: Names,
  roles: readonly string[],
  addressed: { addressedPerson: string | null; addressedRole: string | null },
): boolean {
  return addressed.addressedPerson !== null
    ? !names.has(addressed.addressedPerson)
    : !roles.includes(addressed.addressedRole ?? '');
}

/** That the addressee of a route receives messages no longer, as a sentence. */
export function lapsedText(
  t: Translate,
  names: Names,
  addressed: { addressedPerson: string | null; addressedRole: string | null },
): string {
  const { addressedPerson } = addressed;
  return addressedPerson !== null && !isNamed(names, addressedPerson)
    ? t('inbox.routes.lapsedFormer')
    : t('inbox.routes.lapsed', { name: addresseeText(t, names, addressed) });
}

/** The sentence of a refusal of the rules. */
export function conflictText(t: Translate, reason: ConflictReason): string {
  return t(CONFLICTS[reason]);
}
