// docs/slices/P1-12.md, part 3 (rulings 41, 43 and 50): `/apply` and `/applications` drawn with the container
// API over a database that does not answer. The guard has read the session and the person by then, so this is
// the database lost between two readings, which the tests over the built service cannot make.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import { translator } from '@platform/i18n';

import type { AppServices } from '../src/middleware.ts';
import ApplicationsPage from '../src/pages/applications.astro';
import ApplyPage from '../src/pages/apply/index.astro';
import { loadSettings } from '../src/settings.ts';

const APP_ORIGIN = 'https://app.example.org';

const secret = (byte: number): string => Buffer.alloc(32, byte).toString('base64');

/** Every setting of `app` and of applying, with invented values. */
const FULL: Readonly<Record<string, string>> = {
  APP_ORIGIN,
  APP_SESSION_SECRET: 'session-secret-of-an-example-0001',
  IDP_ENDPOINT: 'https://id.example.org',
  IDP_APP_ID: 'example-app-id',
  IDP_APP_SECRET: 'example-app-secret-0001',
  IDP_WEBHOOK_SIGNING_KEY: 'example-signing-key-0001',
  IDP_READER_APP_ID: 'example-reader-id',
  IDP_READER_APP_SECRET: 'example-reader-secret-0001',
  WEB_ORIGIN: 'https://example.org',
  DATABASE_APP_URL: 'postgresql://app_rw:database-password-0001@db.example.org:5432/platform',
  ORG_NAME: 'Example Mission',
  APP_FORM_SECRET: secret(1),
  RATE_COUNTER_SECRET: secret(2),
  MAIL_ADDRESS_SECRET: secret(3),
  C3_MASTER_KEY: secret(4),
  C3_MASTER_KEY_ID: 'example-1',
};

/** A pool of a database that refuses every connection. */
function silentPool(): { pool: unknown; asked: () => number } {
  let asked = 0;
  const refuse = (): Promise<never> => {
    asked += 1;
    return Promise.reject(Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }));
  };
  return { pool: { connect: refuse, query: refuse }, asked: () => asked };
}

describe('rulings 43 and 53: a database that does not answer', () => {
  test.each([
    // `/applications` is drawn in the portal, whose bell reads the count of unread notifications too
    // (docs/slices/P2-12.md); `/apply` keeps its own frame.
    { path: '/apply', page: ApplyPage, reads: 2 },
    { path: '/applications', page: ApplicationsPage, reads: 3 },
  ])(
    "$path with a person whose language cannot be read: 503 with the sentence, in the browser's language",
    async ({ path, page, reads }) => {
      const { pool, asked } = silentPool();
      const container = await AstroContainer.create();
      const response = await container.renderToResponse(page, {
        request: new Request(new URL(path, APP_ORIGIN), { headers: { 'accept-language': 'ro' } }),
        locals: {
          settings: loadSettings(FULL),
          requestId: 'example-request-id',
          access: {
            session: {
              sub: 'example-account-id',
              signedInAt: 0,
              handle: 'ana.example',
              verifiedEmail: 'ana@example.org',
            },
            person: '3c9e1f7a-52b4-4d0e-8f61-7a2b9c4d5e61',
            actor: undefined,
            decision: undefined,
          },
          services: () => ({ pool }) as unknown as AppServices,
        },
        partial: false,
      });
      const body = await response.text();
      expect(response.status).toBe(503);
      expect(body).toContain(translator('ro')('guardian.unavailable.text'));
      expect(body).toMatch(/<html[^>]*\blang="ro"/);
      // The person's language first, then what the page is for, then, in the portal, the bell's count.
      expect(asked()).toBe(reads);
    },
  );
});
