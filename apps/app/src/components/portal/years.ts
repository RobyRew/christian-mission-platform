/**
 * The years of a person, and the season that comes next, for Today between two seasons (docs/slices/P1-23.md, section 7
 * and the picture of who is between seasons). Pure: the seasons and their colours are the frame's (src/panel/season.ts),
 * the teams and the thank-you are read by the page.
 */
import type { SeasonLook } from '../application/look.ts';
import type { FrameSeason, OwnFrame } from '../../panel/season.ts';
import type { TeamColour } from '../panel/faces.ts';
import { courseOf } from '../../shell/course.ts';

/** What the sea of `season` is drawn from: its own waves, the colour of its year, and the sun where it has come to. */
export function lookOf(season: FrameSeason): SeasonLook {
  return { seed: season.slug, colour: season.colour ?? 'orange', at: courseOf(season) };
}

/** The sea of the person's season `of`, as the frame draws it; a sea of its own waves when the frame does not know it. */
export function seasonLook(
  frame: Pick<OwnFrame, 'seasons' | 'years'> | undefined,
  of: { id: string; slug: string },
): SeasonLook {
  const season = [...(frame?.seasons ?? []), ...(frame?.years ?? [])].find(
    ({ id }) => id === of.id,
  );
  return season === undefined ? { seed: of.slug, colour: 'orange', at: 0.5 } : lookOf(season);
}

/** A team of a person, as their years name it. */
export interface YearTeam {
  id: string;
  season: string;
  place: string;
  leads: boolean;
  /** Who led it, by their first name, for whoever was their assistant. */
  helped?: string | undefined;
  albumUrl: string | null;
  /** The colour of the team among those of its season. */
  colour?: TeamColour | undefined;
}

/** One year of the person's. */
export interface OwnYear {
  id: string;
  slug: string;
  name: Readonly<Record<string, string>>;
  /** The year; none where two seasons share one, or the season has no day: its name then says which it is. */
  year: string | undefined;
  look: SeasonLook;
  team: YearTeam | undefined;
}

/** The person's `seasons`, the latest first, each with their team of it. */
export function yearsOf(seasons: readonly FrameSeason[], teams: readonly YearTeam[]): OwnYear[] {
  const yearIn = (season: FrameSeason): string | undefined => season.days.starts_on?.slice(0, 4);
  const count = (year: string): number => seasons.filter((each) => yearIn(each) === year).length;
  return seasons.map((season) => {
    const year = yearIn(season);
    return {
      id: season.id,
      slug: season.slug,
      name: season.name,
      year: year !== undefined && count(year) === 1 ? year : undefined,
      look: lookOf(season),
      team: teams.find((team) => team.season === season.id),
    };
  });
}

/** What the next season says: it takes applications, or the day it opens; nothing while none is known. */
export type NextSeason =
  | { state: 'open'; season: FrameSeason; until: string | undefined }
  | { state: 'announced'; season: FrameSeason; opens: string };

export function nextSeasonOf(next: FrameSeason | undefined): NextSeason | undefined {
  if (next === undefined) return undefined;
  const { registration_opens_on: opens, registration_closes_on: closes } = next.days;
  if (next.state === 'registration_open') {
    return { state: 'open', season: next, until: closes ?? undefined };
  }
  return opens === null ? undefined : { state: 'announced', season: next, opens };
}
