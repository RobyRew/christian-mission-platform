// Hardening review H2, P1-18.2 (docs/panel.md, `place`): the screens of the applications drawn again where
// a post of one of their actions was refused stand in the panel where the page they belong to stands. Those
// addresses (`/admin/applications/<id>/notes`, `/consent`, `/reason`, `/status`, `/documents` and
// `/admin/applications/status`) are no page of the manifest: the detail was drawn at the overview there,
// with no trail and no link back, and the table as if it were an application named "status".
//
// The screens are drawn with the container API, as after a read that failed, so nothing is read. Every name
// is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { viewOf } from '@platform/apply/staff/view';

import Detail from '../src/components/applications/Detail.astro';
import TableScreen from '../src/components/applications/TableScreen.astro';
import type { Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import { loadSettings } from '../src/settings.ts';

const APP_ORIGIN = 'https://app.example.org';
const APPLICATION = '5eed0118-0000-4000-8000-000000000001';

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

const SESSION: Session = {
  sub: 'user-example',
  signedInAt: 1_800_000_000_000,
  handle: 'example_reader',
  verifiedEmail: undefined,
};

function persona(name: string): Actor {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no actor named ${name}`);
  return actor;
}

const COORDINATOR = persona('coordinator of the organisation');

function localsOf(): App.Locals {
  return {
    settings: loadSettings(FULL),
    requestId: 'example-request-id',
    access: {
      session: SESSION,
      person: COORDINATOR.person,
      actor: COORDINATOR,
      decision: undefined,
    },
    services: () => ({ pool: undefined }) as unknown as AppServices,
  };
}

/** The trail of a drawn page: each step's words, with its address when it links. */
function trailOf(markup: string): string[] {
  const nav = /<nav class="pn-trail"[^>]*>([\s\S]*?)<\/nav>/.exec(markup)?.[1] ?? '';
  return [...nav.matchAll(/<(a|span)\b([^>]*)>([^<]*)<\/\1>/g)].map((found) => {
    const href = /href="([^"]*)"/.exec(found[2] ?? '')?.[1];
    return href === undefined ? (found[3] ?? '') : `${found[3] ?? ''} → ${href}`;
  });
}

/** The address of the link back on a phone. */
function backOf(markup: string): string | undefined {
  return /<a class="pn-back" href="([^"]*)"/.exec(markup)?.[1];
}

/** The items of the side bar marked as holding the page drawn, by their address. */
function markedOf(markup: string): string[] {
  return [...markup.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*aria-current="page"/g)].map(
    (found) => found[1] ?? '',
  );
}

describe('a refused post of an application’s action', () => {
  for (const action of ['notes', 'consent', 'reason', 'status', 'documents']) {
    test(`at /${action} is drawn at the application’s place`, async () => {
      const url = new URL(`/admin/applications/${APPLICATION}/${action}`, APP_ORIGIN);
      const container = await AstroContainer.create();
      const body = await container.renderToString(Detail, {
        request: new Request(url, { method: 'POST' }),
        locals: localsOf(),
        params: { application: APPLICATION },
        props: {
          page: undefined,
          rights: undefined,
          groups: {},
          view: viewOf(new URLSearchParams()),
          url,
          locale: 'en',
        },
      });
      expect(trailOf(body)).toEqual(['People → /admin/applications', 'Application']);
      expect(markedOf(body)).toContain('/admin/applications');
      expect(backOf(body)).toMatch(/^\/admin\/applications\b/);
    });
  }
});

describe('a refused selection drawn again at /admin/applications/status', () => {
  test('stands at the table, not at an application named "status"', async () => {
    const url = new URL('/admin/applications/status', APP_ORIGIN);
    const container = await AstroContainer.create();
    const body = await container.renderToString(TableScreen, {
      request: new Request(url, { method: 'POST' }),
      locals: localsOf(),
      props: {
        page: undefined,
        rights: { decide: true, export: true, reasons: true },
        url,
        locale: 'en',
      },
    });
    // The table is the first tab of People: no trail over it, and the place and its tab marked.
    expect(trailOf(body)).toEqual([]);
    expect(markedOf(body)).toContain('/admin/applications');
    expect(backOf(body)).toBeUndefined();
  });
});
