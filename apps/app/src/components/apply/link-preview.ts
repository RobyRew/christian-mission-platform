/**
 * What a chat shows of the two addresses of `app` that are open to anyone, `/apply` and `/apply/<season>`
 * (docs/slices/P1-21.md, "Link previews"). Every other page of the service gives none: the link of a guardian, of an
 * invitation or of an applicant never says whom it is for.
 *
 * The pictures are the public site's, on its host: the season's own while it is the featured one, else the
 * organisation's card. They are read through the view alone, and a reading that fails leaves the picture out: the
 * words need none.
 */
import type { Queryable } from '@platform/db/context';
import type { Logger } from '@platform/core/log';
import { inLanguage, LANGUAGE_PARAMETER, type Locale, pageAddress } from '@platform/i18n';
import { linkPicture, readPublicPictures } from '@platform/season/pictures/public';
import { pictureAlt } from '@platform/season/pictures/words';

import { failureFields } from '../../database.ts';
import type { AppSettings } from '../../settings.ts';
import type { ApplySeason } from './season.ts';

/** The preview as `App` writes it into the head. */
export interface LinkPreview {
  title: string;
  description: string;
  /** The page's own address, without what else its reader's address held. */
  address: string;
  picture: { address: string; width: number; height: number; alt: string } | undefined;
}

export interface PreviewOf {
  /** The title before the organisation's name. */
  title: string;
  description: string;
  /** The address asked for: its path is the page's, and its language is kept when it names one. */
  url: URL;
  locale: Locale;
  /** The season the page is for; null for the list of them. */
  season: ApplySeason | null;
  settings: Pick<AppSettings, 'origin' | 'webOrigin' | 'organisation'>;
  /** Gives what the pictures are read with; it may throw where the deployment has no database. */
  client: () => Queryable;
  log: Logger;
}

async function pictureOf(of: PreviewOf): Promise<LinkPreview['picture']> {
  const { locale, season, settings } = of;
  try {
    const pictures = await readPublicPictures(of.client());
    const picture = linkPicture(pictures, { season: season?.id ?? null, language: locale });
    if (picture === null) return undefined;
    return {
      address: new URL(`/files/${picture.name}`, settings.webOrigin).href,
      width: picture.width,
      height: picture.height,
      alt: pictureAlt(picture.season === null ? null : season, {
        format: 'link',
        language: locale,
        organisation: settings.organisation,
        host: new URL(settings.webOrigin).host,
      }),
    };
  } catch (error) {
    of.log.error('preview picture failed', failureFields(error));
    return undefined;
  }
}

export async function linkPreview(of: PreviewOf): Promise<LinkPreview> {
  const page = new URL(of.url.pathname, of.settings.origin);
  // As the public site does: a network that follows the address gets the language that was shared, and one shared
  // without a language opens in its reader's.
  const named = of.url.searchParams.get(LANGUAGE_PARAMETER) === of.locale;
  return {
    title: `${of.title} · ${of.settings.organisation}`,
    description: of.description,
    address: named ? inLanguage(page, of.locale) : pageAddress(page),
    picture: await pictureOf(of),
  };
}
