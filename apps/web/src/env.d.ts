/// <reference types="astro/client" />

import type { Locale } from '@platform/i18n';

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
    }
  }
}
