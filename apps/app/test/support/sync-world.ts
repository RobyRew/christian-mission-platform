/**
 * /portal/sync as a person meets it: the page drawn by the app for a leader, then answered by the service worker with
 * what a device holds written into it (src/portal/worker.ts), whose script runs in a context of its own with stand-ins
 * of what a browser gives a worker. A test file puts `loadSyncPage`, `portalActor` and `portalPerson` out of the way of
 * the database. Every name, shop and id is invented.
 */
import { runInNewContext } from 'node:vm';

import { PLACES } from '@platform/core/access/harness';
import type { SyncWrite } from '@platform/season/sync/writes';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';

import type { SyncPage } from '../../src/components/sync/load.ts';
import { serviceWorkerScript } from '../../src/portal/worker.ts';
import { actorNamed, LEADER, shellLocals } from './shell-world.ts';

const ORIGIN = 'https://app.example.org';
export const ME = actorNamed(LEADER.persona).person;
export const TASK = '5eed0305-0001-4000-8000-000000000003';

/** A write the server remembers. */
export function remembered(last: number, over: Partial<SyncWrite> = {}): SyncWrite {
  const at = new Date(Date.UTC(2026, 11, 20 + last, 14, 5));
  return {
    key: `dddddddd-dddd-4ddd-8ddd-${String(last).padStart(12, '0')}`,
    kind: 'task',
    label: 'Plan the games of the first day',
    madeAt: at,
    sentAt: at,
    outcome: 'done',
    reason: null,
    link: `/portal/team/tasks/${TASK}`,
    ...over,
  };
}

/** What the page reads for a leader: nothing sent and nothing refused, and three pages kept to write in. */
export function syncPageOf(over: Partial<SyncPage> = {}): SyncPage {
  return {
    actor: actorNamed(LEADER.persona),
    writes: [],
    toFix: [],
    history: [],
    seasons: [
      {
        id: PLACES.seasonA,
        name: {
          en: 'Example Camps 2027',
          ro: 'Tabere exemplu 2027',
          es: 'Campamentos ejemplo 2027',
        },
      },
    ],
    teams: [{ id: PLACES.teamA, name: 'Example Village' }],
    tasks: true,
    materials: true,
    ...over,
  };
}

/** A write the device holds, as the worker keeps it. */
export interface Held {
  id: string;
  owner?: string;
  state?: 'waiting' | 'held';
  reason?: 'forbidden' | 'missing' | 'form';
  label: string;
  path: string;
  at?: number;
}

type Page = Parameters<AstroContainer['renderToResponse']>[0];

/** The page as the server draws it, at `address`. */
export async function drawSync(
  page: Page,
  {
    address = '/portal/sync',
    locale = 'en',
    appearance,
    form,
  }: {
    address?: string;
    locale?: string;
    appearance?: 'light' | 'dark';
    /** The fields of a form that is posted to it. */
    form?: Record<string, string>;
  } = {},
): Promise<{ status: number; text: string; seeOther: string | undefined }> {
  const url = new URL(address, ORIGIN);
  if (locale !== 'en') url.searchParams.set('lang', locale);
  const locals = { ...shellLocals(LEADER), appearance } as App.Locals;
  const container = await AstroContainer.create();
  const body = new URLSearchParams(form).toString();
  const post = {
    method: 'POST',
    body,
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'content-length': String(body.length),
    },
  };
  // `routePattern` is read by the container and missing from its type.
  const answer = await container.renderToResponse(page, {
    request: new Request(url, form === undefined ? {} : post),
    routePattern: '/portal/sync',
    partial: false,
    locals,
  } as never);
  return { status: answer.status, text: await answer.text(), seeOther: locals.seeOther };
}

/** The page once the worker has answered it: from the server's answer, or with no connection from the kept copy. */
export async function answered(
  drawn: string,
  writes: readonly Held[],
  { offline }: { offline: boolean },
): Promise<string> {
  const held = writes.map((each, index) => ({
    owner: ME,
    state: 'waiting',
    reason: '',
    type: 'application/x-www-form-urlencoded',
    fields: [],
    at: Date.UTC(2026, 11, 25, 12, 9 + index),
    ...each,
  }));
  const kept = new Map<string, Response>([['/portal/sync', new Response(drawn)]]);
  // Read a moment ago: the worker asks for no list again.
  for (const list of ['/portal/sync', '/portal/resources/offline']) {
    kept.set(`${list}/read-at`, new Response(String(Date.now())));
  }
  for (const [, path] of drawn.matchAll(/data-kept-row="([^"]+)"/g)) {
    if (path !== undefined) kept.set(path, new Response('kept'));
  }
  const store = {
    match: (asked: string) => Promise.resolve(kept.get(new URL(asked, ORIGIN).pathname)?.clone()),
    keys: () => Promise.resolve([]),
  };
  const later = (work: (() => void) | undefined): unknown => setTimeout(() => work?.(), 0);
  const transaction = () => {
    const tx: { objectStore: () => object; oncomplete?: () => void } = {
      objectStore: () => ({ getAll: () => ({ result: held }), delete: () => undefined }),
    };
    later(() => tx.oncomplete?.());
    return tx;
  };
  let handler: ((event: unknown) => void) | undefined;
  runInNewContext(serviceWorkerScript(), {
    self: {
      location: { origin: ORIGIN, host: new URL(ORIGIN).host },
      addEventListener: (type: string, given: (event: unknown) => void) => {
        if (type === 'fetch') handler = given;
      },
      registration: {},
    },
    caches: { open: () => Promise.resolve(store), match: store.match },
    indexedDB: {
      open: () => {
        const opening: { result: unknown; onsuccess?: () => void } = {
          result: { transaction, close: () => undefined },
        };
        later(() => opening.onsuccess?.());
        return opening;
      },
    },
    // The writes that wait stay: the server does not take them now.
    fetch: (_asked: string | Request, options?: { method?: string }) => {
      if (offline) return Promise.reject(new TypeError('Failed to fetch'));
      const post = options?.method === 'POST';
      const html = { 'content-type': 'text/html; charset=utf-8' };
      return Promise.resolve(new Response(drawn, { status: post ? 503 : 200, headers: html }));
    },
    Response,
    Request,
    Headers,
    URL,
    URLSearchParams,
    FormData,
    Intl,
    setTimeout,
  });
  const request = new Request(new URL('/portal/sync', ORIGIN));
  Object.defineProperty(request, 'mode', { value: 'navigate' });
  let answer: Promise<Response> | undefined;
  handler?.({
    request,
    waitUntil: () => undefined,
    respondWith: (given: Promise<Response>) => {
      answer = given;
    },
  });
  if (answer === undefined) throw new Error('The worker did not answer the page');
  return (await answer).text();
}
