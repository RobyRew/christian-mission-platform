/// <reference types="astro/client" />

import type { Access } from './guard.ts';
import type { AppServices, Refused } from './middleware.ts';
import type { AppSettings } from './settings.ts';

declare global {
  namespace App {
    /** What the middleware gives every request (src/middleware.ts). */
    interface Locals {
      settings: AppSettings;
      /** The id of the request, as the logs carry it. */
      requestId: string;
      /** What the guard read for the route: set once the request has passed it. */
      access: Access;
      /** The services of the process, made at the first call: a route that needs none calls nothing. */
      services: () => AppServices;
      /** The refusal `/refused` draws, set by the middleware alone; absent when the page is opened itself. */
      refused?: Refused;
      /**
       * Where the browser goes after a post that changed something, a path of this service: the middleware
       * answers 303 there in place of the page (src/staff.ts, `seeOther`).
       */
      seeOther?: string;
    }
  }
}
