// docs/hardening.md, "P2-05 — resources by level, songs, offline reading": the offline copies and the offline
// list show no handle or name. The two pages are drawn with the container API over stand-ins of what they
// read, for a session whose account has a handle, and the markup is read for that handle, for the language
// switch of the frame and for what the page is there to show. Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import type { PortalResource } from '@platform/resources/portal';
import type { Song } from '@platform/resources/song';

import type { Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import OfflineList from '../src/pages/portal/resources/offline.astro';
import OfflineCopy from '../src/pages/portal/resources/[resource]/offline.astro';
import { loadSettings } from '../src/settings.ts';

const RESOURCE = '66666666-6666-4666-8666-666666666666';
const AUDIO = '77777777-7777-4777-8777-777777777777';
const FILE = '88888888-8888-4888-8888-888888888888';
const HANDLE = 'example_reader_handle';

const SONG: Song = {
  audio: { asset: AUDIO, contentType: 'audio/mpeg', byteSize: 10, state: 'ready' },
  video: 'https://video.example.org/watch',
  lyrics: [{ locale: 'en', lyrics: 'First line of the example song', chords: null }],
};

const RESOURCE_ROW: PortalResource = {
  id: RESOURCE,
  kind: 'song',
  title: { en: 'Example offline song' },
  description: { en: 'A description of the example song.' },
  position: 1,
  access: 'missionaries',
  offline: true,
  version: 4,
  items: [{ locale: 'en', type: 'pdf', asset: FILE, bytes: 100 }],
  song: { lyrics: ['en'], audio: AUDIO },
};

vi.mock('../src/components/portal-resources/load.ts', () => ({
  loadOffline: () => Promise.resolve([RESOURCE_ROW]),
  loadOfflineSetlist: () => Promise.resolve([]),
  loadResource: () => Promise.resolve({ resource: RESOURCE_ROW, song: SONG }),
}));

const FULL: Readonly<Record<string, string>> = {
  APP_ORIGIN: 'https://app.example.org',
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
  handle: HANDLE,
  verifiedEmail: undefined,
};

function persona(name: string): Actor {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no actor named ${name}`);
  return { ...actor, secondFactor: true };
}

async function draw(
  page: typeof OfflineList,
  path: string,
  params: Record<string, string> = {},
): Promise<{ status: number; body: string }> {
  const actor = persona('missionary of season A');
  const locals: App.Locals = {
    settings: loadSettings(FULL),
    requestId: 'example-request-id',
    access: { session: SESSION, person: undefined, actor, decision: undefined },
    services: () => ({ pool: {} }) as unknown as AppServices,
  };
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(page, {
    request: new Request(`https://app.example.org${path}`, {
      headers: { 'accept-language': 'en' },
    }),
    params,
    locals,
    partial: false,
  });
  return { status: response.status, body: await response.text() };
}

describe('P2-05: the offline list shows no handle or name', () => {
  test('draws the resource, its copy and its files for the keeping, and neither the handle nor the language switch', async () => {
    const drawn = await draw(OfflineList, '/portal/resources/offline');
    expect(drawn.status).toBe(200);
    expect(drawn.body).toContain('Example offline song');
    expect(drawn.body).toContain(`data-keep="/portal/resources/${RESOURCE}/offline?v=4"`);
    expect(drawn.body).toContain(`data-keep="/portal/resources/${RESOURCE}/audio?v=${AUDIO}"`);
    expect(drawn.body).not.toContain(HANDLE);
    expect(drawn.body).not.toContain('app-handle');
    expect(drawn.body).not.toContain('app-language-menu');
    expect(drawn.body).not.toContain('app-sign-out');
  });
});

describe('P2-05: an offline copy shows no handle or name', () => {
  test('draws the song with its recording and lyrics, and neither the handle nor the language switch', async () => {
    const drawn = await draw(OfflineCopy, `/portal/resources/${RESOURCE}/offline?v=4`, {
      resource: RESOURCE,
    });
    expect(drawn.status).toBe(200);
    expect(drawn.body).toContain('Example offline song');
    expect(drawn.body).toContain('First line of the example song');
    expect(drawn.body).toContain(`/portal/resources/${RESOURCE}/audio`);
    expect(drawn.body).not.toContain(HANDLE);
    expect(drawn.body).not.toContain('app-handle');
    expect(drawn.body).not.toContain('app-language-menu');
    expect(drawn.body).not.toContain('app-sign-out');
  });
});
