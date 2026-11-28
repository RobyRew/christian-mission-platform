/// <reference types="astro/client" />

import type { Access } from './guard.ts';

declare global {
  namespace App {
    /** What the middleware gives every request that passed its guard (src/middleware.ts). */
    interface Locals {
      access: Access;
    }
  }
}
