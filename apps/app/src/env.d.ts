/// <reference types="astro/client" />

import type { Actor } from '@platform/core/access/authorize';
import type { Locale } from '@platform/i18n';
import type { Appearance } from '@platform/ui/appearance';

import type { StepBack } from './door.ts';
import type { Access } from './guard.ts';
import type { HeldForm } from './held-form.ts';
import type { AppServices, Refused } from './middleware.ts';
import type { AppSettings } from './settings.ts';

declare global {
  namespace App {
    /** What the middleware gives every request (src/middleware.ts). */
    interface Locals {
      settings: AppSettings;
      /** The id of the request, as the logs carry it. */
      requestId: string;
      /**
       * Light or dark, as this device chose (docs/slices/P1-23.md, section 6); absent where nobody chose, and the
       * device decides. The root element of every page carries it as `data-theme`.
       */
      appearance?: Appearance | undefined;
      /** What the guard read for the route: set once the request has passed it. */
      access: Access;
      /** The services of the process, made at the first call: a route that needs none calls nothing. */
      services: () => AppServices;
      /**
       * Which card `/` draws (docs/slices/P1-23.md, section 2; src/door.ts): the sign-in, the question of the second
       * step, or the sign-in in answer to a post whose session had ended, which says that nothing was saved.
       */
      door?: 'card' | 'step' | 'ended';
      /** At `/`, what holds a role of staff of the person back, for the one line of their Today that says so. */
      stepBack?: StepBack;
      /** The refusal `/refused` draws, set by the middleware alone; absent when the page is opened itself. */
      refused?: Refused;
      /**
       * Where the browser goes after a post that changed something, a path of this service: the middleware
       * answers 303 there in place of the page (src/staff.ts, `seeOther`).
       */
      seeOther?: string;
      /**
       * What was typed in the post this page answers, refused for its old sign-in: the page draws its form with it
       * and asks for the second step (src/held-form.ts). Set by the middleware, or by a page that asks the sign-in
       * itself.
       */
      held?: HeldForm;
      /**
       * The language the person of a staff page, or of a refusal, saved, read by the middleware when the address
       * names none (src/staff.ts, `staffLocale`); absent when it could not be read.
       */
      savedLocale?: Locale;
      /**
       * The language of the page, left by its layout (layouts/Panel.astro, Portal.astro) for the components of
       * the kit drawn inside it (components/panel/locale.ts).
       */
      locale?: Locale;
      /**
       * The read of the person's actor, kept by the portal's layout so that one request makes it once
       * (portal/actor.ts).
       */
      portalActor?: Promise<Actor | undefined>;
    }
  }
}
