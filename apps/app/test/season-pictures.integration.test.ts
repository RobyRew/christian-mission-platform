/**
 * "Pictures to share" of a season's page (docs/slices/P1-21.md, "The staff's part") over HTTP against the built
 * service, on a database of the file's own: who reaches the part, its post and its two image routes; one record of
 * each change; the records of what was read. The build must be current: run `npm run build -w @platform/app` before
 * this file. Two presses at one moment, and what the part reads for a season, call the source itself: the first holds
 * the position in a transaction of its own, the second is the loader's answer. The store's own rules are in packages/season/test/photos.integration.test.ts, how the part is drawn in
 * season-pictures.render.test.ts. Every person and address is invented; the pictures are plain colours.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { join } from 'node:path';

import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { asAdmin } from '../../../packages/apply/test/support.ts';
import { loadActor } from '../../../packages/db/src/actor.ts';
import { withClient } from '../../../packages/db/src/client.ts';
import { withContext } from '../../../packages/db/src/context.ts';
import { translator } from '../../../packages/i18n/src/index.ts';
import { processAsset } from '../../../packages/media/src/process.ts';
import { publishAsset } from '../../../packages/media/src/publish.ts';
import { directoryStore, type MediaStores } from '../../../packages/media/src/store.ts';
import { acceptUpload } from '../../../packages/media/src/upload.ts';
import { plainPng } from '../../../packages/media/test/support/images.ts';
import { seasonBySlug } from '../src/components/apply/season.ts';
import { loadSeasonPictures } from '../src/components/season-pictures/load.ts';
import { POST } from '../src/pages/admin/seasons/[season]/pictures/index.ts';
import { asStaff } from '../src/staff.ts';
import { mainOf, textOf } from './support/application-page.ts';
import {
  type Answer,
  type AppWorld,
  headerOf,
  LONG_TIMEOUT,
  member,
  type Member,
  season,
  startWorld,
  type TestSeason,
} from './support/application-world.ts';

const t = translator('en');

let world: AppWorld;
let stores: MediaStores;
/** The Director; the Coordinator of `ours`; the Coordinator of `theirs`; an Editor. */
let director: Member;
let coordinator: Member;
let neighbour: Member;
let editor: Member;
/** `ours` is on the home page. */
let ours: TestSeason;
let theirs: TestSeason;

async function rows<R extends object>(text: string, values: unknown[] = []): Promise<R[]> {
  return asAdmin(world, async (client) => (await client.query(text, values)).rows as R[]);
}

/** A person of the staff, with a second factor. */
async function staff(givenName: string, role: string, seasonId?: string): Promise<Member> {
  const made = await member(world, { givenName });
  world.factors.set(made.sub, 'totp');
  await rows(
    `insert into role_assignment (person_id, role, scope_type, season_id, granted_by, reason, active)
     values ($1, $2, case when $3::uuid is null then 'org' else 'season' end, $3::uuid, $4,
             'A role of the test', true)`,
    [made.person, role, seasonId ?? null, world.staff],
  );
  return made;
}

let width = 400;

/** An uploaded image with its copies made, on the public site when `published`; published in the gallery too. */
async function photograph(published = true): Promise<string> {
  // A size of its own for each, so that no two share a public copy.
  width += 40;
  const body = await plainPng(width, 300);
  const { urls } = world.database;
  const { id } = await withClient(urls.app, (client) =>
    acceptUpload({ client, store: stores.private, body, kinds: ['image'] }),
  );
  const made = await withClient(urls.worker, (client) =>
    processAsset({ client, store: stores.private, id }),
  );
  if (made?.state !== 'ready') throw new Error('The image was not made ready');
  if (!published) return id;
  await withClient(urls.app, (client) => publishAsset({ client, stores, id }));
  await rows(
    `insert into gallery_item (asset_id, alt, consent_recorded_at, consent_recorded_by, published_at)
     values ($1, '{"en":"A field"}'::jsonb, now(), $2, now())`,
    [id, world.staff],
  );
  return id;
}

/** A drawn picture of `of`, with its file in the public store. */
async function drawn(of: string, bytes = 'a drawn picture'): Promise<string> {
  const name = `${randomBytes(16).toString('hex')}.jpg`;
  await stores.public.put(name, new TextEncoder().encode(bytes), 'image/jpeg');
  await rows(
    `insert into season_picture (season_id, style, language, format, name, width, height, bytes, recipe)
     values ($1, 'waves', 'en', 'story', $2, 1080, 1920, $3, $4)`,
    [of, name, bytes.length, randomBytes(32).toString('hex')],
  );
  return name;
}

/** The season's own address, which takes the posts and gives the images. */
const page = (of: TestSeason): string => `/admin/seasons/${of.id}`;
/** The page the part stands on (docs/slices/P1-23.md, section 5): the season's name and its website. */
const website = (of: TestSeason, query = ''): string => `/season/website?season=${of.id}${query}`;
const OPEN = '&open=pictures';

const post = (
  by: Member,
  of: TestSeason,
  fields: Record<string, string>,
  query = '',
): Promise<Answer> =>
  by.post(`${page(of)}/pictures${query}`, new URLSearchParams(fields), {
    origin: world.app.origin,
  });

async function chosen(of: TestSeason): Promise<string[]> {
  const found = await rows<{ asset: string }>(
    'select asset_id::text as asset from season_photo where season_id = $1 order by position',
    [of.id],
  );
  return found.map((row) => row.asset);
}

/** What `work` adds to the audit trail and to the record of reads, of photographs alone. */
async function recorded(work: () => Promise<unknown>) {
  const [last] = await rows<{ change: string; read: string }>(
    `select (select coalesce(max(id), 0) from audit_event)::text as change,
            (select coalesce(max(id), 0) from data_access_event)::text as read`,
  );
  await work();
  return {
    changes: await rows<{ action: string; entity_id: string; actor_person: string }>(
      `select action, entity_id, actor_person::text as actor_person from audit_event
        where id > $1::bigint and action like 'season.photo%' order by id`,
      [last?.change],
    ),
    reads: await rows<{ subject: string; filter: unknown; row_count: number }>(
      `select subject, filter, row_count::int as row_count from data_access_event
        where id > $1::bigint and subject like 'season_photo%' order by id`,
      [last?.read],
    ),
  };
}

beforeAll(async () => {
  world = await startWorld();
  stores = {
    private: directoryStore(join(world.files, 'private')),
    public: directoryStore(join(world.files, 'public')),
  };
  ours = await season(world);
  theirs = await season(world);
  await asAdmin(world, (client) =>
    withContext(
      client,
      {
        actor: {
          person: world.staff,
          purpose: 'seasons.manage',
          permissions: ['seasons.manage'],
          regions: [],
          seasons: [],
          teams: [],
        },
      },
      (inner) =>
        inner.query(
          `update season set featured = true, place = '{"en":"Example Valley"}'::jsonb,
                             version = version + 1 where id = $1`,
          [ours.id],
        ),
    ),
  );
  director = await staff('Dora', 'director');
  coordinator = await staff('Cora', 'coordinator', ours.id);
  neighbour = await staff('Nils', 'coordinator', theirs.id);
  editor = await staff('Edda', 'editor');
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.close();
}, LONG_TIMEOUT);

beforeEach(async () => {
  await rows('delete from season_photo');
  await rows('delete from season_picture');
  await rows('update gallery_item set published_at = null where published_at is not null');
  await rows('delete from gallery_item');
});

describe('the part on the page of the season', () => {
  test('closed, it says the counts, lists no photograph and records no read', async () => {
    const asset = await photograph();
    await post(director, ours, { action: 'add', asset });
    await drawn(ours.id);
    let answer: Answer | undefined;
    const { reads } = await recorded(async () => {
      answer = await coordinator.get(website(ours));
    });
    expect(answer?.status).toBe(200);
    const markup = answer?.body ?? '';
    expect(textOf(mainOf(markup))).toContain('1 photograph, 1 of 39 drawn');
    expect(markup).not.toContain('/pictures/photo/');
    expect(reads).toEqual([]);
  });

  test('open, it lists the chosen and the others, shows what is drawn, and records one read of both', async () => {
    const [first, second] = [await photograph(), await photograph()];
    await post(director, ours, { action: 'add', asset: first });
    const name = await drawn(ours.id);
    let answer: Answer | undefined;
    const { reads } = await recorded(async () => {
      answer = await coordinator.get(website(ours, OPEN));
    });
    const markup = answer?.body ?? '';
    expect(answer?.status).toBe(200);
    for (const asset of [first, second]) {
      expect(markup).toContain(`${page(ours)}/pictures/photo/${asset}`);
    }
    expect(markup).toContain(`${page(ours)}/pictures/file/${name}`);
    expect(markup).toContain('Example Valley');
    // A Coordinator may not open the gallery: no link leads there.
    expect(markup).not.toContain('href="/website/pictures');
    expect(reads).toEqual([{ subject: 'season_photo', filter: { season: ours.id }, row_count: 2 }]);
  });
});

describe('what the part reads for a season', () => {
  const load = async (of: TestSeason, state: 'registration_open' | 'draft' | 'archived') => {
    const actor = await loadActor(world.pool, director.person, { secondFactor: true });
    if (actor === undefined) throw new Error('The Director has no actor');
    return asStaff(world.pool, actor, 'seasons.manage', (client) =>
      loadSeasonPictures(client, {
        season: { id: of.id, state },
        url: new URL(website(of, OPEN), world.app.origin),
        locale: 'en',
      }),
    );
  };

  // An archived season is on no home page again, and the part said that its pictures are drawn when it is.
  test('an archived season has no part, and nothing of it is read', async () => {
    await photograph();
    const { reads } = await recorded(async () => {
      expect(await load(theirs, 'archived')).toBeNull();
    });
    expect(reads).toEqual([]);
    expect((await load(theirs, 'draft'))?.open?.candidates).toHaveLength(1);
  });

  // The part lists no others then; the record counted them among the photographs read.
  test('with three chosen reads and records those three', async () => {
    const three = [await photograph(), await photograph(), await photograph()];
    await photograph();
    for (const asset of three) await post(director, ours, { action: 'add', asset });
    const { reads } = await recorded(async () => {
      const pictures = await load(ours, 'registration_open');
      expect(pictures?.open?.chosen.map((photo) => photo.asset)).toEqual(three);
      expect(pictures?.open?.candidates).toEqual([]);
    });
    expect(reads).toEqual([{ subject: 'season_photo', filter: { season: ours.id }, row_count: 3 }]);
  });
});

describe('the post', () => {
  test('adds and removes a photograph, each with one record, and comes back to the open part', async () => {
    const asset = await photograph();
    const answers: Answer[] = [];
    const { changes } = await recorded(async () => {
      answers.push(await post(coordinator, ours, { action: 'add', asset }, '?lang=es'));
      expect(await chosen(ours)).toEqual([asset]);
      answers.push(await post(coordinator, ours, { action: 'remove', asset }));
      expect(await chosen(ours)).toEqual([]);
    });
    expect(answers.map((answer) => [answer.status, headerOf(answer, 'location')])).toEqual([
      [303, website(ours, `${OPEN}&done=pictures.add&lang=es#pictures`)],
      [303, website(ours, `${OPEN}&done=pictures.remove#pictures`)],
    ]);
    expect(changes).toEqual(
      ['season.photo_add', 'season.photo_remove'].map((action) => ({
        action,
        entity_id: ours.id,
        actor_person: coordinator.person,
      })),
    );
    const after = await director.get(website(ours, `${OPEN}&done=pictures.remove`));
    expect(textOf(mainOf(after.body))).toContain(t('season.pictures.done.remove'));
  });

  test('each refusal comes back with its code and changes nothing', async () => {
    const hidden = await photograph(false);
    const refused = async (asset: string): Promise<string> => {
      const answer = await post(director, ours, { action: 'add', asset });
      expect(answer.status).toBe(303);
      return headerOf(answer, 'location');
    };
    const { changes } = await recorded(async () => {
      for (const asset of [hidden, randomUUID(), 'no id', '']) {
        expect(await refused(asset), asset).toBe(
          website(ours, `${OPEN}&error=pictures.asset#pictures`),
        );
      }
    });
    expect(changes).toEqual([]);
    const three = [await photograph(), await photograph(), await photograph()];
    for (const asset of three) await post(director, ours, { action: 'add', asset });
    expect(await refused(await photograph())).toBe(
      website(ours, `${OPEN}&error=pictures.position#pictures`),
    );
    expect(await chosen(ours)).toEqual(three);
    const answer = await director.get(website(ours, `${OPEN}&error=pictures.asset`));
    expect(textOf(mainOf(answer.body))).toContain(t('season.pictures.refused.asset'));
  });

  test('two presses at one moment, and one beside another person, each take a place and none is refused', async () => {
    const [mine, theirsNow] = [await photograph(), await photograph()];
    const actor = await loadActor(world.pool, coordinator.person, { secondFactor: true });
    /** One press of "Use", as the route takes it. */
    const press = async (): Promise<string> => {
      const url = new URL(`${page(ours)}/pictures`, world.app.origin);
      const body = new URLSearchParams({ action: 'add', asset: mine }).toString();
      const answer = await POST({
        params: { season: ours.id },
        url,
        request: new Request(url, {
          method: 'POST',
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            'content-length': String(body.length),
          },
          body,
        }),
        locals: { access: { actor }, services: () => ({ pool: world.pool }), requestId: 'example' },
      } as unknown as Parameters<typeof POST>[0]);
      return new URL(answer.headers.get('location') ?? '', world.app.origin).search;
    };
    // Another person's choice is written and not committed while both presses look for a position.
    const { changes } = await recorded(() =>
      withClient(world.database.urls.admin, async (other) => {
        await other.query('begin');
        await other.query(
          'insert into season_photo (season_id, asset_id, position) values ($1, $2, 1)',
          [ours.id, theirsNow],
        );
        const pressed = Promise.all([press(), press()]);
        await expect
          .poll(
            async () => {
              const [row] = await rows<{ waits: number }>(
                `select count(*)::int as waits from pg_stat_activity
                  where datname = current_database() and wait_event_type = 'Lock'`,
              );
              return row?.waits;
            },
            { timeout: 10_000 },
          )
          .toBe(2);
        await other.query('commit');
        expect(await pressed).toEqual([
          `?season=${ours.id}&open=pictures&done=pictures.add`,
          `?season=${ours.id}&open=pictures&done=pictures.add`,
        ]);
      }),
    );
    expect(await chosen(ours)).toEqual([theirsNow, mine]);
    expect(changes).toHaveLength(1);
  });

  test('takes a form with one of its two actions, and has no page', async () => {
    const asset = await photograph();
    for (const fields of [{ asset }, { action: 'use', asset }, { action: 'toString', asset }]) {
      expect((await post(director, ours, fields)).status).toBe(400);
    }
    const json = await director.post(`${page(ours)}/pictures`, new URLSearchParams({ asset }), {
      origin: world.app.origin,
      'content-type': 'application/json',
    });
    expect(json.status).toBe(415);
    expect([404, 405]).toContain((await director.get(`${page(ours)}/pictures`)).status);
    expect(await chosen(ours)).toEqual([]);
  });
});

// The guard of every page of a season (src/guard.ts) answers 403 to someone without the permission for it, the same for a
// season that is there and for an id of none: the answer does not say which.
describe('who reaches it', () => {
  test('a Coordinator of another season is refused at each address, and changes and records nothing', async () => {
    const asset = await photograph();
    const name = await drawn(ours.id);
    const { changes, reads } = await recorded(async () => {
      const nowhere = `/admin/seasons/${randomUUID()}`;
      for (const path of ['', '/state', '/pictures/photo/' + asset, '/pictures/file/' + name]) {
        expect((await neighbour.get(`${page(ours)}${path}`)).status, path).toBe(403);
        expect((await neighbour.get(`${nowhere}${path}`)).status, `no season ${path}`).toBe(403);
        expect((await director.get(`${nowhere}${path}`)).status, `no season ${path}`).toBe(404);
      }
      expect((await post(neighbour, ours, { action: 'add', asset })).status).toBe(403);
      expect((await post(neighbour, theirs, { action: 'add', asset })).status).toBe(303);
    });
    expect(await chosen(ours)).toEqual([]);
    expect(await chosen(theirs)).toEqual([asset]);
    expect(changes.map((change) => change.entity_id)).toEqual([theirs.id]);
    expect(reads).toEqual([]);
  });

  test('an Editor, who has the gallery and not the seasons, is refused at each address', async () => {
    const asset = await photograph();
    const name = await drawn(ours.id);
    expect((await editor.get('/website/pictures')).status).toBe(200);
    const { reads } = await recorded(async () => {
      for (const path of ['', '/pictures/photo/' + asset, '/pictures/file/' + name]) {
        expect((await editor.get(`${page(ours)}${path}`)).status, path).toBe(403);
      }
      expect((await post(editor, ours, { action: 'add', asset })).status).toBe(403);
    });
    expect(reads).toEqual([]);
    expect(await chosen(ours)).toEqual([]);
  });

  test('a person of another site cannot post for them', async () => {
    const asset = await photograph();
    const answer = await director.post(
      `${page(ours)}/pictures`,
      new URLSearchParams({ action: 'add', asset }),
      { origin: 'https://other.example.org' },
    );
    expect(answer.status).toBe(403);
    expect(await chosen(ours)).toEqual([]);
  });
});

describe('the season the pages of /apply read', () => {
  test('has the place, or none', async () => {
    const place = async (slug: string): Promise<unknown> =>
      (await seasonBySlug(world.pool, slug))?.place;
    expect(await place(ours.slug)).toEqual({ en: 'Example Valley' });
    expect(await place(theirs.slug)).toBeNull();
  });
});

describe('the two image routes', () => {
  test('give a photograph as a private WebP copy with one record of the read', async () => {
    const asset = await photograph();
    let answer: Answer | undefined;
    const { reads } = await recorded(async () => {
      answer = await coordinator.get(`${page(ours)}/pictures/photo/${asset}`);
    });
    if (answer === undefined) throw new Error('no answer');
    expect(answer.status).toBe(200);
    expect(headerOf(answer, 'content-type')).toBe('image/webp');
    expect(headerOf(answer, 'cache-control')).toContain('private');
    expect(reads).toEqual([
      { subject: 'season_photo_image', filter: { season: ours.id, asset }, row_count: 1 },
    ]);
  });

  test('give nothing, and record nothing, for an asset that is no photograph of the site', async () => {
    const hidden = await photograph(false);
    const { reads } = await recorded(async () => {
      for (const asset of [hidden, randomUUID(), 'no-id']) {
        const answer = await director.get(`${page(ours)}/pictures/photo/${asset}`);
        expect([answer.status, answer.body], asset).toEqual([404, '']);
      }
    });
    expect(reads).toEqual([]);
  });

  test('give a drawn picture of the season alone, kept by no one', async () => {
    const name = await drawn(ours.id, 'the bytes of the picture');
    const other = await drawn(theirs.id);
    const answer = await coordinator.get(`${page(ours)}/pictures/file/${name}`);
    expect([answer.status, answer.body]).toEqual([200, 'the bytes of the picture']);
    expect(headerOf(answer, 'content-type')).toBe('image/jpeg');
    expect(headerOf(answer, 'cache-control')).toBe('private, no-store');
    expect(headerOf(answer, 'x-content-type-options')).toBe('nosniff');
    const missing = `${'0'.repeat(32)}.jpg`;
    // The second is of a season that is not on the home page, which no visitor sees.
    for (const [of, file] of [
      [theirs, name],
      [theirs, other],
      [ours, other],
      [ours, missing],
      [ours, name.replace('.jpg', '.webp')],
    ] as const) {
      const refused = await director.get(`${page(of)}/pictures/file/${file}`);
      expect(refused.status, file).toBe(404);
    }
    await rows('update season_picture set retired_at = now() where name = $1', [name]);
    expect((await director.get(`${page(ours)}/pictures/file/${name}`)).status).toBe(404);
  });
});
