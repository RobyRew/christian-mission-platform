/**
 * The addresses of the part "Pictures to share" (docs/slices/P1-21.md, "The staff's part"): where it stands, what
 * its forms post to and what gives it its images. The links of the part and the redirect after a post both take
 * `partPath`, so a part drawn on another page changes that function and nothing else.
 */
import { seasonPath, WEBSITE_PATH } from '../season-editor/paths.ts';
import { withQuery } from '../staff/paths.ts';

/** The id of the part on its page, and the value of `?open=` that draws it open. */
export const PICTURES_PART = 'pictures';

/** The parameter that says how many of the newest candidates are passed over. */
export const OLDER_PARAMETER = 'older';

/** The page the part stands on, with the part open and in sight. */
export function partPath(
  season: string,
  url: URL,
  parameters: Readonly<Record<string, string>> = {},
): string {
  const page = withQuery(WEBSITE_PATH, url, { season, open: PICTURES_PART, ...parameters });
  return `${page}#${PICTURES_PART}`;
}

/** What adds and removes a photograph: `POST` alone. */
export function picturesPath(season: string): string {
  return `${seasonPath(season)}/pictures`;
}

/** A private copy of a photograph that is chosen or may be. */
export function photoPath(season: string, asset: string): string {
  return `${picturesPath(season)}/photo/${asset}`;
}

/** A drawn picture of the season, at its full size. */
export function pictureFilePath(season: string, name: string): string {
  return `${picturesPath(season)}/file/${name}`;
}
