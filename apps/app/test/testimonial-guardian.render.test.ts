// docs/hardening.md, review H4, P2-09.2: since 0070 a minor's own testimonial is no consent, and it is shown
// only once the team records a guardian's (`readOwn` gives `guardianConsent`). The portal's page of a
// testimonial said nothing of it. It now tells an author under 18, before they send and while it waits, that a
// guardian's consent recorded by the team is needed, in the reader's language.
//
// The page is drawn with the container API and a stand-in of its loader. Every name and id is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { type Locale, translator } from '@platform/i18n';
import type { OwnPage } from '@platform/showcase/own';
import type { Testimonial } from '@platform/showcase/testimonials';

import { loadOwn, ownRequest } from '../src/components/showcase/load.ts';
import type { Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import OwnPageView from '../src/pages/portal/testimonials/[season].astro';
import { loadSettings } from '../src/settings.ts';

vi.mock('../src/components/showcase/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadOwn: vi.fn(), ownRequest: vi.fn() };
});

const APP_ORIGIN = 'https://app.example.org';

/** Every setting of `app` with invented values. */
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
};

const SEASON = '5eed0309-0000-4000-8000-000000000001';

function missionary(): Actor {
  const who = PERSONAS.find((each) => each.name === 'missionary of season A');
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error('The harness has no missionary');
  return actor;
}

const SESSION: Session = {
  sub: 'user-example',
  signedInAt: Date.now() - 60_000,
  handle: 'example_author',
  verifiedEmail: undefined,
};

/** A testimonial of the author in `status`, with the consent `consent`. */
function testimonialOf(
  status: Testimonial['status'],
  consent: Testimonial['consent'] = null,
): Testimonial {
  return {
    id: '5eed0309-0000-4000-8000-0000000000a1',
    fromAuthor: true,
    season: null,
    name: 'Ilinca',
    quote: { en: 'We painted a school.' },
    originalLocale: 'en',
    place: null,
    photo: null,
    status,
    consent,
    namesPlace: false,
    publishedAt: null,
    version: 1,
    createdAt: new Date('2026-07-01T10:00:00Z'),
    updatedAt: new Date('2026-07-01T10:00:00Z'),
  };
}

function pageOf(guardianConsent: boolean, testimonial: Testimonial | null): OwnPage {
  return {
    season: { id: SEASON, name: { en: 'Summer Example' }, state: 'thanks' },
    testimonial,
    guardianConsent,
  };
}

async function draw(locale: Locale): Promise<string> {
  const actor = missionary();
  vi.mocked(ownRequest).mockResolvedValue({
    session: SESSION,
    person: actor.person,
    email: undefined,
    locale,
    t: translator(locale),
    actor,
  });
  const locals: App.Locals = {
    settings: loadSettings(FULL),
    requestId: 'example-request-id',
    access: { session: SESSION, person: actor.person, actor, decision: undefined },
    services: () => ({ pool: {} }) as unknown as AppServices,
  };
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(OwnPageView, {
    request: new Request(new URL(`/portal/testimonials/${SEASON}`, APP_ORIGIN), {
      headers: new Headers({ 'accept-language': locale }),
    }),
    params: { season: SEASON },
    locals,
    partial: false,
  });
  return response.text();
}

/** The words of the guardian's notice, or nothing when the page draws none. */
function notice(markup: string): string | undefined {
  const found = /<p\b[^>]*id="own-guardian"[^>]*>([^]*?)<\/p>/.exec(markup);
  return found?.[1]?.replace(/\s+/g, ' ').trim();
}

/** The sentence as the page writes it: its apostrophes escaped. */
function escaped(text: string): string {
  return text.replaceAll("'", '&#39;');
}

beforeEach(() => {
  vi.mocked(loadOwn).mockReset();
});

describe("the page of a minor's testimonial says a guardian's consent is needed (P2-09.2)", () => {
  test.each(['en', 'ro', 'es'] as const)(
    'an author under 18 who has not sent one reads the notice in %s',
    async (locale) => {
      vi.mocked(loadOwn).mockResolvedValue(pageOf(true, null));

      const words = notice(await draw(locale));

      expect(words).toBe(escaped(translator(locale)('showcase.own.guardian')));
    },
  );

  test('an author under 18 whose testimonial waits reads the notice', async () => {
    vi.mocked(loadOwn).mockResolvedValue(pageOf(true, testimonialOf('pending')));

    expect(notice(await draw('en'))).toBeDefined();
  });

  test('an author of 18 or more, and a minor whose guardian consent the team recorded, read none (the controls)', async () => {
    vi.mocked(loadOwn).mockResolvedValue(pageOf(false, null));
    expect(notice(await draw('en'))).toBeUndefined();

    vi.mocked(loadOwn).mockResolvedValue(
      pageOf(
        true,
        testimonialOf('pending', {
          givenBy: 'guardian',
          means: 'paper',
          recordedAt: new Date('2026-07-02T10:00:00Z'),
        }),
      ),
    );
    expect(notice(await draw('en'))).toBeUndefined();
  });
});
