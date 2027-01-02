/**
 * Draws a page of the place Website for a person of the harness with the container API, for the render tests of the
 * testimonials and of the pictures: a read, or a post of a form as the browser sends it. The pool is an empty one; what
 * the store gives is the stand-ins of the test that calls this.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';

import { actorOf, PERSONAS } from '@platform/core/access/harness';
import type { Locale } from '@platform/i18n';

import type { AppServices } from '../../src/middleware.ts';
import { loadSettings } from '../../src/settings.ts';

const APP_ORIGIN = 'https://app.example.org';
const SETTINGS = loadSettings({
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
});

export interface Drawn {
  status: number;
  /** The markup inside `<main>`. */
  main: string;
  /** Its words alone. */
  text: string;
  /** Where the page leads instead of being drawn. */
  to: string | undefined;
}

export interface Asked {
  /** The name of a person of the harness; the Director without one. */
  who?: string;
  locale?: Locale;
  /** The fields of a post, in their order; a read without them. */
  fields?: Readonly<Record<string, string>> | readonly (readonly [string, string])[];
}

type Component = Parameters<AstroContainer['renderToResponse']>[0];

export async function drawWebsite(
  page: Component,
  path: string,
  { who = 'director', locale = 'en', fields }: Asked = {},
): Promise<Drawn> {
  const found = PERSONAS.find((each) => each.name === who);
  const actor = found === undefined ? undefined : actorOf(found);
  if (actor === undefined) throw new Error(`The harness has no actor named ${who}`);
  const url = new URL(path, APP_ORIGIN);
  const headers = new Headers({ 'accept-language': locale });
  const body =
    fields === undefined
      ? undefined
      : new URLSearchParams(
          Array.isArray(fields)
            ? (fields as [string, string][])
            : (fields as Record<string, string>),
        ).toString();
  if (body !== undefined) {
    headers.set('content-type', 'application/x-www-form-urlencoded');
    headers.set('content-length', String(Buffer.byteLength(body)));
    headers.set('origin', APP_ORIGIN);
  }
  const locals: App.Locals = {
    settings: SETTINGS,
    requestId: 'example-request-id',
    access: {
      session: {
        sub: 'user-example',
        signedInAt: 1_800_000_000_000,
        handle: 'example_reader',
        verifiedEmail: undefined,
      },
      person: actor.person,
      actor: { ...actor, secondFactor: true },
      decision: undefined,
    },
    services: () => ({ pool: {} }) as unknown as AppServices,
  };
  const id = url.pathname.split('/')[3];
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(page, {
    request: new Request(url, body === undefined ? { headers } : { method: 'POST', headers, body }),
    params: { testimonial: id, item: id },
    locals,
    partial: false,
  });
  const markup = await response.text();
  const main = /<main\b[^>]*>([\s\S]*)<\/main>/i.exec(markup)?.[1] ?? '';
  return {
    status: response.status,
    main,
    text: main
      .replace(/<(script|style)\b[\s\S]*?<\/\1>/g, ' ')
      .replace(/<[^>]*>/g, ' ')
      .replaceAll('&#39;', "'")
      .replaceAll('&quot;', '"')
      .replace(/\s+/g, ' ')
      .trim(),
    to: locals.seeOther,
  };
}

/** What each button and each hidden field of some markup does. */
export const actsIn = (markup: string): string[] =>
  [...markup.matchAll(/name="action" value="([^"]+)"/g)].map((found) => found[1] ?? '');

/** The strip at the foot of a record. */
export function stripOf({ main }: Drawn): string {
  const at = main.indexOf('class="pk-strip');
  return at < 0 ? '' : main.slice(at);
}
