/**
 * A line of the search (docs/slices/P1-22.md, 3.2; drawings frame/search): the name, one line under it that says which
 * one it is, and where it leads. A person's line can be called and written to when it came from their application or
 * from the directory, whose readers may see the number; a contribution's never has either.
 */
import type { FoundInDirectory } from '@platform/apply/people/find';
import type { FoundPerson } from '@platform/apply/staff/find';
import type { FoundContribution } from '@platform/apply/trip/find';
import type { FoundMessage } from '@platform/contact/find';
import type { FoundCampaign } from '@platform/email/campaigns/find';
import { type Locale, plural, type Translate } from '@platform/i18n';
import type { FoundExpense, FoundMoneyTeam } from '@platform/season/finance/find';
import type { FoundLocation, FoundTeam, TeamOfPerson } from '@platform/season/teams/find';

import { initialsOf } from '../../portal/person.ts';

import { applicationPath } from '../applications/paths.ts';
import { countText, nameIn, shortDayText, statusName } from '../applications/words.ts';
import { draftPath, sentPath } from '../campaigns/paths.ts';
import { stateText as campaignState } from '../campaigns/words.ts';
import { CONTRIBUTIONS_PATH, OPEN, rowAnchor } from '../finance/contributions/paths.ts';
import { expensePath, moneyTeamPath } from '../finance/paths.ts';
import { moneyText, stateText as expenseState } from '../finance/words.ts';
import { messagePath } from '../inbox/paths.ts';
import { personPath } from '../people/paths.ts';
import type { NavContext } from '../../panel/nav.ts';
import type { FaceIcon, TeamColour } from '../panel/faces.ts';
import { withQuery } from '../staff/paths.ts';
import { LOCATIONS_PATH, teamAt } from '../teams/paths.ts';
import { stateText as contributionState } from '../trip/words.ts';
import type { FoundCommand } from './commands.ts';
import type { FoundPage } from './pages.ts';
import { callTo, letterTo } from '../staff/reach.ts';

export interface Hit {
  /** Tells it from every other line: a kind and an id, or an address. */
  key: string;
  name: string;
  /** What stands before it: the letters of a person or the drawing of a thing, in the colour of the team. */
  face?: { initials?: string; icon?: FaceIcon; team?: TeamColour | undefined } | undefined;
  detail?: string | undefined;
  href: string;
  /** `tel:` and `mailto:` addresses. */
  call?: string | undefined;
  write?: string | undefined;
}

/** What the words of a line are written with. */
export interface Writing {
  t: Translate;
  locale: Locale;
  /** The page's address, whose language every link keeps, and the season of its frame. */
  context: Pick<NavContext, 'url' | 'season'>;
  /** The season in the frame; a line of another says which it is of. */
  season: { id: string } | undefined;
}

/** The facts of a line one after another, with a capital at its start. */
export function detailOf(
  locale: Locale,
  facts: readonly (string | undefined)[],
): string | undefined {
  const text = facts.filter((fact) => fact !== undefined && fact !== '').join(', ');
  return text === '' ? undefined : `${text.slice(0, 1).toLocaleUpperCase(locale)}${text.slice(1)}`;
}

/** A word of the panel inside a line: "Waiting list" as "waiting list". */
function small(locale: Locale, word: string): string {
  return `${word.slice(0, 1).toLocaleLowerCase(locale)}${word.slice(1)}`;
}

/** The first sentence of a text, without its full stop, or as many whole words of it as there are. */
export function beginningOf(text: string, cut: boolean): string {
  const [sentence] = /^.{12,}?[.!?](?=\s)/s.exec(text) ?? [];
  if (sentence !== undefined) return sentence.replace(/\.$/, '');
  return cut ? `${text.replace(/[\s,.;:]+\S*$/, '')}\u2026` : text.replace(/[.\s]+$/, '');
}

/** The team of a person, with the colour it has; neither of them while it is a secret. */
export type PlacedPerson = TeamOfPerson & { colour?: TeamColour | undefined };

/** The writers of the lines, each for what one reader gives. */
export function lines(writing: Writing) {
  const { t, locale, season } = writing;
  const { url, season: frame } = writing.context;
  const at = (path: string, parameters: Readonly<Record<string, string>> = {}): string =>
    withQuery(path, url, parameters);
  /** A page that is of no season says the one in the frame, when it is not the one shown unasked (panel/nav.ts). */
  const keeping = (path: string): string =>
    at(path, frame?.carried === true ? { season: frame.id } : {});
  const named = (given: string, family: string): string => `${given} ${family}`.trim();
  const lettersOf = (given: string, family: string): string => initialsOf({ given, family });
  /** The season of a line, when it is not the one in the frame. */
  const seasonOf = (id: string, name: Readonly<Record<string, string>>): string | undefined =>
    id === season?.id ? undefined : nameIn(name, locale);

  return {
    /**
     * "23, in Orchard", "28, waiting list", "31, leads Riverside"; while the team is a secret "23, accepted, placed",
     * beside "24, accepted" for whoever has none.
     */
    applicant(found: FoundPerson, teams: readonly PlacedPerson[]): Hit {
      const team = teams.find(
        (each) => each.person === found.person && each.season === found.season,
      );
      return {
        key: `application ${found.application}`,
        name: named(found.givenName, found.familyName),
        face: { initials: lettersOf(found.givenName, found.familyName), team: team?.colour },
        detail: detailOf(locale, [
          found.age === null ? undefined : countText(locale, found.age),
          ...(team?.in === undefined
            ? [
                small(locale, statusName(t, found.status)),
                team === undefined ? undefined : t('search.placed'),
              ]
            : [
                t(team.in.function === 'leader' ? 'search.leads' : 'search.in', {
                  team: team.in.team,
                }),
              ]),
          seasonOf(found.season, found.seasonName),
        ]),
        href: at(applicationPath(found.application)),
        call: callTo(found.phone),
        write: letterTo(found.email),
      };
    },
    person(found: FoundInDirectory): Hit {
      return {
        key: `person ${found.person}`,
        name: named(found.givenName, found.familyName),
        face: { initials: lettersOf(found.givenName, found.familyName) },
        detail: t('search.noApplication'),
        href: keeping(personPath(found.person)),
        call: callTo(found.phone),
        write: letterTo(found.email),
      };
    },
    contribution(found: FoundContribution): Hit {
      // The sheet of the person opens for whoever may change it, over the chip their row stands under.
      const row = at(CONTRIBUTIONS_PATH, {
        season: found.season,
        ...(found.state === 'pending' ? {} : { state: found.state }),
        [OPEN]: found.application,
      });
      return {
        key: `contribution ${found.application}`,
        name: named(found.givenName, found.familyName),
        face: { initials: lettersOf(found.givenName, found.familyName) },
        detail: contributionState(t, found.state),
        href: `${row}#${rowAnchor(found.application)}`,
      };
    },
    /** "6 people, led by Iris Example", "4 people, no leader yet"; "6 people" while who is in it is a secret. */
    team(found: FoundTeam, colour?: TeamColour): Hit {
      return {
        key: `team ${found.id}`,
        name: found.name,
        face: { icon: 'flag', team: colour },
        detail: detailOf(locale, [
          t(plural(locale, 'search.people', found.people), {
            count: countText(locale, found.people),
          }),
          found.leaders === undefined
            ? undefined
            : found.leaders.length === 0
              ? t('search.noLeader')
              : t('search.ledBy', {
                  name: new Intl.ListFormat(locale, { type: 'conjunction' }).format(found.leaders),
                }),
          seasonOf(found.season, found.seasonName),
        ]),
        href: at(teamAt(found.id), { season: found.season }),
      };
    },
    teamMoney(found: FoundMoneyTeam): Hit {
      return {
        key: `team ${found.id}`,
        name: found.name,
        face: { icon: 'money' },
        detail: t('search.teamMoney'),
        href: at(moneyTeamPath(found.id)),
      };
    },
    /** The first words of what was written, and the day. */
    message(found: FoundMessage): Hit {
      const said = beginningOf(found.excerpt, found.cut);
      const day = shortDayText(locale, found.createdAt).replaceAll(' ', '\u00a0');
      return {
        key: `message ${found.id}`,
        name: found.name,
        face: { icon: 'message' },
        detail: detailOf(locale, /[?!]$/.test(said) ? [`${said} ${day}`] : [said, day]),
        href: keeping(messagePath(found.id)),
      };
    },
    campaign(found: FoundCampaign): Hit {
      return {
        key: `campaign ${found.id}`,
        name: found.name,
        face: { icon: 'message' },
        detail: detailOf(locale, [
          campaignState(t, found.state),
          found.sentAt === null ? undefined : shortDayText(locale, found.sentAt),
        ]),
        href: at(found.state === 'draft' ? draftPath(found.id) : sentPath(found.id)),
      };
    },
    /** "MDL 118.00, Lake, accepted". */
    expense(found: FoundExpense): Hit {
      return {
        key: `expense ${found.id}`,
        name: found.merchant ?? nameIn(found.category, locale),
        face: { icon: 'money' },
        detail: detailOf(locale, [
          moneyText(locale, found.money),
          found.team ?? undefined,
          small(locale, expenseState(t, found.state)),
        ]),
        href: at(expensePath(found.id)),
      };
    },
    page(found: FoundPage): Hit {
      return {
        key: found.href,
        name: found.name,
        face: { icon: found.icon },
        detail: found.detail,
        href: found.href,
      };
    },
    /** Something to do, which its page does: "New team". */
    command(found: FoundCommand): Hit {
      return {
        key: `do ${found.key}`,
        name: found.name,
        face: { icon: found.icon },
        detail: found.detail,
        href: found.href,
      };
    },
    /** A place where teams stay, in the list of them, beside the teams and told from them by its word. */
    location(found: FoundLocation): Hit {
      return {
        key: `location ${found.id}`,
        name: found.name,
        face: { icon: 'pin' },
        detail: detailOf(locale, [t('search.place'), found.place ?? undefined]),
        href: `${keeping(LOCATIONS_PATH)}#location-${encodeURIComponent(found.id)}`,
      };
    },
  };
}
