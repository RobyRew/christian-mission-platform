/// <reference types="astro/client" />

import type { Access } from './guard.ts';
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
    }
  }
}
