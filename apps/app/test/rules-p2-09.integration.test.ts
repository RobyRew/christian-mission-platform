/**
 * Rules of P2-09 (docs/hardening.md, "P2-09 — testimonials and the gallery") that live in `app`: the guards
 * of the routes in src/routes.ts, and the upload of a participant's portrait
 * (src/pages/portal/testimonials/[season]/photo.ts over src/components/showcase/pictures.ts), driven by
 * calling the route's `POST` with the request and the services a request carries. The seed gives the
 * featured season and Nadia, a team leader who holds `testimonials.submit` there. Images are invented.
 */
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { APIContext } from 'astro';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { ORGANISATION } from '@platform/core/access/scopes';
import type { Actor } from '@platform/core/access/authorize';
import { loadActor } from '@platform/db/actor';
import { createPool, withClient } from '@platform/db/client';

import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { plainPng } from '../../../packages/media/test/support/images.ts';
import { POST as postPhoto } from '../src/pages/portal/testimonials/[season]/photo.ts';
import { type Guard, routeOf } from '../src/routes.ts';
import { leaveRoom, readUploadForm } from '../src/upload.ts';

const LONG_TIMEOUT = 120_000;
const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const NADIA = '5eed0203-0001-4000-8000-000000000001';
const SEASON = '5ca1e000-0000-4000-8000-00000000000a';

function guardOf(pattern: string, method: string): Extract<Guard, { kind: 'permission' }> {
  const methods = routeOf(pattern)?.methods as Record<string, Guard | undefined> | undefined;
  const taken = methods?.[method];
  if (taken?.kind !== 'permission')
    throw new Error(`${pattern} ${method} holds no permission guard`);
  return taken;
}

describe('P2-09 guards (apps/app/src/routes.ts)', () => {
  test('the moderation of testimonials holds testimonials.moderate in any place', () => {
    const patterns: [string, string[]][] = [
      ['/website/testimonials', ['GET']],
      ['/website/testimonials/[testimonial]', ['GET']],
      ['/admin/testimonials', ['GET']],
      ['/admin/testimonials/new', ['GET', 'POST']],
      ['/admin/testimonials/[testimonial]', ['GET', 'POST']],
      ['/admin/testimonials/[testimonial]/photo', ['GET', 'POST']],
    ];
    for (const [pattern, methods] of patterns) {
      for (const method of methods) {
        const taken = guardOf(pattern, method);
        expect([pattern, method, taken.permission, taken.anywhere === true]).toEqual([
          pattern,
          method,
          'testimonials.moderate',
          true,
        ]);
      }
    }
  });

  test('the gallery holds content.manage for the organisation, whatever the address names', () => {
    const patterns: [string, string[]][] = [
      ['/website/pictures', ['GET']],
      ['/website/pictures/[item]', ['GET']],
      ['/admin/gallery', ['GET', 'POST']],
      ['/admin/gallery/upload', ['POST']],
      ['/admin/gallery/[item]', ['GET', 'POST']],
      ['/admin/gallery/[item]/image', ['GET']],
    ];
    for (const [pattern, methods] of patterns) {
      for (const method of methods) {
        const taken = guardOf(pattern, method);
        expect([pattern, method, taken.permission, taken.anywhere === true]).toEqual([
          pattern,
          method,
          'content.manage',
          false,
        ]);
        expect(taken.target({ season: SEASON, item: 'x' })).toEqual(ORGANISATION);
      }
    }
  });

  test("the participant's list holds testimonials.submit in any place; a season's page and portrait for that season", () => {
    const list = guardOf('/portal/testimonials', 'GET');
    expect([list.permission, list.anywhere === true]).toEqual(['testimonials.submit', true]);
    for (const pattern of [
      '/portal/testimonials/[season]',
      '/portal/testimonials/[season]/photo',
    ]) {
      for (const method of ['GET', 'POST']) {
        const taken = guardOf(pattern, method);
        expect([pattern, method, taken.permission, taken.anywhere === true]).toEqual([
          pattern,
          method,
          'testimonials.submit',
          false,
        ]);
        expect(taken.target({ season: SEASON })).toEqual({ season: SEASON });
        // A text that is no id names no season.
        expect(taken.target({ season: 'not-an-id' })).toBeUndefined();
      }
    }
  });
});

describe("P2-09 upload of a participant's portrait", () => {
  let database: MigratedDatabase;
  let pool: pg.Pool;
  let nadia: Actor;
  let root: string;
  let counter = 0;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'app-portrait-'));
    await mkdir(join(root, 'private'));
    await mkdir(join(root, 'public'));
    process.env['FILES_PRIVATE_DIR'] = join(root, 'private');
    process.env['FILES_PUBLIC_DIR'] = join(root, 'public');
    database = await migratedDatabase({ environment: 'ci' });
    await seed({ adminUrl: database.urls.admin });
    pool = createPool(database.urls.app, 4);
    const loaded = await loadActor(pool, NADIA, { secondFactor: true });
    if (loaded === undefined) throw new Error('The seed holds no Nadia');
    nadia = loaded;
    // Every row ever added to media_asset is noted, so that an upload stored and deleted again leaves a trace.
    await admin(`create table stored_log (id uuid not null)`);
    await admin(`grant insert on stored_log to public`);
    await admin(
      `create function note_stored() returns trigger language plpgsql security definer as
       $$ begin insert into stored_log (id) values (new.id); return new; end $$`,
    );
    await admin(
      `create trigger note_stored after insert on media_asset for each row execute function note_stored()`,
    );
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await pool.end();
    await database.drop();
    await rm(root, { recursive: true, force: true });
  }, LONG_TIMEOUT);

  async function admin<T>(text: string, values: unknown[] = []): Promise<T[]> {
    return withClient(
      database.urls.admin,
      async (client) => (await client.query(text, values)).rows as T[],
    );
  }

  interface Row {
    id: string;
    version: number;
    status: string;
    photo: string | null;
    given_by: string | null;
    means: string | null;
  }

  /** Nadia's testimonial of the featured season as it is: written afresh, waiting or published. */
  async function resetTestimonial(status: 'pending' | 'published'): Promise<Row> {
    await admin(`update testimonial set status = 'pending' where author_id = $1`, [NADIA]);
    await admin(`delete from testimonial where author_id = $1`, [NADIA]);
    const [row] = await admin<Row>(
      `insert into testimonial (author_id, season_id, name, quote, original_locale, status, published_at,
                                consent_given_by, consent_means, consent_recorded_by, consent_recorded_at)
       values ($1, $2, 'Nadia', '{"en":"Thank you"}'::jsonb, 'en', $3, case when $3 = 'published' then now() end,
               case when $3 = 'published' then 'self' end, case when $3 = 'published' then 'online' end,
               case when $3 = 'published' then $1::uuid end, case when $3 = 'published' then now() end)
       returning id::text as id, version, status, photo_asset_id::text as photo,
                 consent_given_by as given_by, consent_means as means`,
      [NADIA, SUMMER_CAMPS, status],
    );
    if (row === undefined) throw new Error('The testimonial was not written');
    return row;
  }

  async function assetCount(): Promise<number> {
    const [row] = await admin<{ count: number }>(`select count(*)::int as count from media_asset`);
    return row?.count ?? -1;
  }

  /** How many files were ever stored, kept or not. */
  async function storedEver(): Promise<number> {
    const [row] = await admin<{ count: number }>(`select count(*)::int as count from stored_log`);
    return row?.count ?? -1;
  }

  /** The route's answer to a post of `fields` and a small PNG, as a request of Nadia's carries it. */
  async function post(
    fields: Record<string, string>,
    declared?: number,
  ): Promise<{ status: number; location: string | null; retryAfter: string | null }> {
    counter += 1;
    const form = new FormData();
    for (const [name, value] of Object.entries(fields)) form.set(name, value);
    form.set(
      'file',
      new File([new Uint8Array(await plainPng(200 + counter * 8, 120))], 'example.png', {
        type: 'image/png',
      }),
    );
    const packed = new Response(form);
    const body = new Uint8Array(await packed.arrayBuffer());
    const request = new Request(
      `https://app.example.org/portal/testimonials/${SUMMER_CAMPS}/photo`,
      {
        method: 'POST',
        headers: {
          'content-type': packed.headers.get('content-type') ?? '',
          'content-length': String(declared ?? body.length),
        },
        body,
      },
    );
    const locals = {
      access: { actor: nadia },
      requestId: 'request-example',
      seeOther: undefined as string | undefined,
      services: () => ({ pool }),
    };
    const context = {
      request,
      params: { season: SUMMER_CAMPS },
      url: new URL(request.url),
      locals,
    } as unknown as APIContext;
    try {
      const response = await postPhoto(context);
      return {
        status: response.status,
        location: response.headers.get('location'),
        retryAfter: response.headers.get('retry-after'),
      };
    } finally {
      // As the middleware does once the route has answered (src/middleware.ts).
      leaveRoom(request);
    }
  }

  test(
    'a participant sends a portrait with the consent box and the version read: stored, named, consent given again',
    async () => {
      const row = await resetTestimonial('pending');
      const before = await assetCount();
      const answer = await post({ expected: String(row.version), consent: 'yes' });
      expect(answer.status).toBe(303);
      expect(answer.location).toContain('done=photo.set');
      expect(await assetCount()).toBe(before + 1);
      const [after] = await admin<Row>(
        `select id::text as id, version, status, photo_asset_id::text as photo,
                consent_given_by as given_by, consent_means as means
           from testimonial where id = $1`,
        [row.id],
      );
      expect(after?.photo).not.toBeNull();
      expect([after?.given_by, after?.means]).toEqual(['self', 'online']);
    },
    LONG_TIMEOUT,
  );

  test(
    'while another person’s large upload is read, hers is 503 with Retry-After and nothing is stored; then it is taken',
    async () => {
      // docs/hardening.md, review H7, files: each upload held its whole body in memory whatever the others held.
      const LARGE = 20 * 1_048_576;
      let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
      const body = new ReadableStream<Uint8Array>({
        start(given) {
          controller = given;
        },
      });
      const other = {
        headers: new Headers({
          'content-type': 'multipart/form-data; boundary=example-boundary',
          'content-length': String(LARGE),
        }),
        body,
      } as unknown as Request;
      const reading = readUploadForm(other, 'person-example-other').catch(() => 'broke off');

      const row = await resetTestimonial('pending');
      const before = await storedEver();
      const fields = { expected: String(row.version), consent: 'yes' };
      const refused = await post(fields, LARGE);
      expect(refused.status).toBe(503);
      expect(Number(refused.retryAfter)).toBeGreaterThan(0);
      expect(await storedEver()).toBe(before);

      controller?.error(new Error('the connection broke'));
      expect(await reading).toBe('broke off');
      const taken = await post(fields, LARGE);
      expect(taken.status).toBe(303);
      expect(taken.location).toContain('done=photo.set');
    },
    LONG_TIMEOUT,
  );

  test(
    'a version that is not the testimonial’s is refused before anything is stored',
    async () => {
      const row = await resetTestimonial('pending');
      const before = await storedEver();
      const answer = await post({ expected: String(row.version + 5), consent: 'yes' });
      expect(answer.status).toBe(303);
      expect(answer.location).toContain('error=upload.stale');
      expect(await storedEver()).toBe(before);
    },
    LONG_TIMEOUT,
  );

  test(
    'a portrait without consent=yes is refused before anything is stored',
    async () => {
      const row = await resetTestimonial('pending');
      const before = await storedEver();
      for (const consent of [undefined, 'no', '']) {
        const answer = await post({
          expected: String(row.version),
          ...(consent === undefined ? {} : { consent }),
        });
        expect(answer.location).toContain('error=upload.consent');
      }
      expect(await storedEver()).toBe(before);
    },
    LONG_TIMEOUT,
  );

  test(
    'a stored asset is deleted when attaching it fails',
    async () => {
      // A published testimonial passes the version check and refuses the portrait when it is attached.
      const row = await resetTestimonial('published');
      const before = await assetCount();
      const storedBefore = await storedEver();
      const answer = await post({ expected: String(row.version), consent: 'yes' });
      expect(answer.location).toContain('error=upload.published');
      expect(answer.location).not.toContain('done=');
      // The file was stored, then deleted again: a row was added and none is left.
      expect(await storedEver()).toBe(storedBefore + 1);
      expect(await assetCount()).toBe(before);
      const [after] = await admin<Row>(
        `select photo_asset_id::text as photo, 0 as version, '' as id, '' as status, null as given_by,
                null as means from testimonial where id = $1`,
        [row.id],
      );
      expect(after?.photo).toBeNull();
    },
    LONG_TIMEOUT,
  );
});
