/// <reference types="astro/client" />

import type { Locale } from '@platform/i18n';
import type { PublicPicture } from '@platform/season/pictures/public';
import type { PublicSeason } from '@platform/season/public';

import type { WebSettings } from './settings.ts';

declare global {
  namespace App {
    /** What the middleware gives every request (src/middleware.ts). */
    interface Locals {
      settings: WebSettings;
      /** The id of the request, as the logs carry it. */
      requestId: string;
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
