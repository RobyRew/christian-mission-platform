/// <reference types="astro/client" />

import type { Locale } from '@platform/i18n';
import type { PublicPicture } from '@platform/season/pictures/public';
import type { PublicSeason } from '@platform/season/public';
import type { Appearance } from '@platform/ui/appearance';

import type { WebSettings } from './settings.ts';
import type { SignedIn } from './signed-in.ts';

declare global {
  namespace App {
    /** What the middleware gives every request (src/middleware.ts). */
    interface Locals {
      settings: WebSettings;
      /** The id of the request, as the logs carry it. */
      requestId: string;
      /**
       * Light or dark, as this device chose (docs/slices/P1-23.md, section 6); absent where nobody chose, and the
       * device decides. The root element of every page carries it as `data-theme`.
       */
      appearance?: Appearance | undefined;
      /**
       * What the app told the site of this browser (docs/slices/P1-23.md, section 2): `yes` where somebody is signed
       * in, `edit` where they may edit the pages too; absent otherwise. It changes two links of the frame and opens
       * nothing (src/signed-in.ts).
       */
      signedIn?: SignedIn | undefined;
      /** The path of the route that answers, as the site writes it: `/about` for `/about/` too. */
      path: string;
      /** The language the page is answered in. Not set for addresses that are not pages. */
      locale: Locale;
      /** The language the request named with `?lang=`, when it named one. */
      requestedLocale: Locale | undefined;
      /**
       * The reading of the featured season for this request, made at the first `featuredFor` (src/home.ts)
       * and shared by the page and the frame, so a request reads it once.
       */
      featured?: Promise<PublicSeason | null>;
      /**
       * The reading of the drawn pictures for this request, made at the first `picturesFor` (src/pictures.ts) and
       * shared by the head and the Share popup.
       */
      pictures?: Promise<PublicPicture[]>;
    }
  }
}
