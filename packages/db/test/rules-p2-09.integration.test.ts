/**
 * The rules of P2-09 (docs/hardening.md, "P2-09 — testimonials and the gallery") that live in the database
 * (0040_showcase.sql and what 0055, 0062 and 0070 made of its trigger and functions), written from their
 * sentences. The seed gives the featured season (registration open) and the archived summer before it; a
 * season in draft is added here. Each question runs on one connection: the superuser writes what the
 * question needs outside any context, then becomes `app_rw`, `worker_rw` or `web_ro` with a context written
 * by hand as `withContext` writes it; everything is rolled back after. Names are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { showcaseRefusalOf } from '../../showcase/src/errors.ts';
import { withClient } from '../src/client.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 90_000;
const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const SUMMER_CAMPS_2025 = '5eed0002-0000-4000-8000-000000000002';
const DAN = '5eed0001-0000-4000-8000-000000000003';

let database: MigratedDatabase;

interface Hand {
  person?: string;
  system?: string;
  purpose?: string;
  permissions?: readonly string[];
  seasons?: readonly string[];
}

interface Refusal {
  code: string | undefined;
  constraint: string | undefined;
}

/** The context last written on the connection, which `becomeApp` writes again. */
let lastHand: Hand = {};

async function writeContext(client: pg.Client, hand: Hand): Promise<void> {
  lastHand = hand;
  await client.query(
    `select set_config('platform.at', now()::text, true),
            set_config('platform.person', $1, true), set_config('platform.system', $2, true),
            set_config('platform.purpose', $3, true), set_config('platform.permissions', $4, true),
            set_config('platform.regions', '', true), set_config('platform.seasons', $5, true),
            set_config('platform.teams', '', true), set_config('platform.reason', '', true),
            set_config('platform.conditions', '', true)`,
    [
      hand.person ?? '',
      hand.system ?? '',
      hand.purpose ?? '',
      (hand.permissions ?? []).join(','),
      (hand.seasons ?? []).join(','),
    ],
  );
}

/** Back to the superuser with no live context, so that its writes meet no context's checks. */
async function becomeAdmin(client: pg.Client): Promise<void> {
  await client.query('reset role');
  await client.query(`select set_config('platform.at', '', true)`);
}

/** Back to `role` with the context last written. */
async function becomeApp(client: pg.Client, role = 'app_rw'): Promise<void> {
  await client.query(`set local role ${role}`);
  await writeContext(client, lastHand);
}

/** `work` on a savepoint: its refusal, or null when it went through (its effect is kept). */
async function guarded(client: pg.Client, work: () => Promise<unknown>): Promise<Refusal | null> {
  await client.query('savepoint guarded');
  const refusal = await refusalOf(work());
  await client.query(
    refusal === null ? 'release savepoint guarded' : 'rollback to savepoint guarded',
  );
  return refusal;
}

/**
 * Runs `setup` as the superuser outside every context, then `work` as `role` in the context `hand`, in one
 * transaction that is rolled back.
 */
async function inContext<T>(
  hand: Hand,
  setup: (client: pg.Client) => Promise<void>,
  work: (client: pg.Client) => Promise<T>,
  role = 'app_rw',
): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    try {
      await setup(client);
      await client.query(`set local role ${role}`);
      await writeContext(client, hand);
      return await work(client);
    } finally {
      await client.query('rollback');
    }
  });
}

async function refusalOf(work: Promise<unknown>): Promise<Refusal | null> {
  try {
    await work;
    return null;
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return { code, constraint };
  }
}

/** The error `work` ends in, for the mapping of the refusals; null when it went through. */
async function errorOf(work: Promise<unknown>): Promise<unknown> {
  try {
    await work;
    return null;
  } catch (error) {
    return error;
  }
}

async function rowsIn<T>(client: pg.Client, text: string, values: unknown[] = []): Promise<T[]> {
  return (await client.query(text, values)).rows as T[];
}

/** Reads as the superuser inside the open transaction, and comes back to `role`. */
async function peek<T>(
  client: pg.Client,
  role: string,
  text: string,
  values: unknown[] = [],
): Promise<T[]> {
  await becomeAdmin(client);
  try {
    return await rowsIn<T>(client, text, values);
  } finally {
    await becomeApp(client, role);
  }
}

const nothing = (): Promise<void> => Promise.resolve();

const MODERATE: Hand = {
  person: DAN,
  purpose: 'testimonials.moderate',
  permissions: ['testimonials.moderate'],
};

const MANAGE: Hand = {
  person: DAN,
  purpose: 'content.manage',
  permissions: ['content.manage'],
};

function submitting(person: string, seasons: string[]): Hand {
  return { person, purpose: 'testimonials.submit', permissions: [], seasons };
}

async function addPerson(client: pg.Client, name: string): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `insert into person (given_name, family_name, source) values ($1, 'Example', 'staff')
     returning id::text as id`,
    [name],
  );
  return rows[0]?.id ?? '';
}

/** A season in draft, as the superuser outside every context. */
async function addDraftSeason(client: pg.Client): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `insert into season (slug, name, time_zone)
     values ('draft-' || gen_random_uuid()::text, '{"en":"Draft Example"}', 'UTC')
     returning id::text as id`,
  );
  return rows[0]?.id ?? '';
}

/** An image asset of the given kind of readiness, as the superuser. */
async function addAsset(
  client: pg.Client,
  kind: 'pending' | 'ready' | 'public',
  uploader: string | null = null,
): Promise<string> {
  const ready = kind !== 'pending';
  const publicName = `${'ab'.repeat(16)}.webp`;
  const variants = ready
    ? JSON.stringify([
        {
          format: 'webp',
          width: 400,
          height: 300,
          bytes: 1000,
          ...(kind === 'public' ? { public_name: publicName } : {}),
        },
      ])
    : '[]';
  const { rows } = await client.query<{ id: string }>(
    `insert into media_asset (kind, content_type, hash, byte_size, width, height, state, variants,
                              visibility, processed_at, published_at, uploaded_by)
     values ('image', 'image/png', encode(sha256(gen_random_uuid()::text::bytea), 'hex'), 1000,
             $1::int, $2::int, $3, $4::jsonb, $5, case when $6 then now() end,
             case when $5 = 'public' then now() end, $7)
     returning id::text as id`,
    [
      ready ? 400 : null,
      ready ? 300 : null,
      ready ? 'ready' : 'pending',
      variants,
      kind === 'public' ? 'public' : 'private',
      ready,
      uploader,
    ],
  );
  return rows[0]?.id ?? '';
}

interface TestimonialOptions {
  author?: string | null;
  season?: string | null;
  status?: 'pending' | 'published' | 'declined' | 'withdrawn';
  consent?: boolean;
  english?: boolean;
  photo?: string | null;
  quote?: Record<string, string>;
  name?: string;
}

/** A testimonial written as the superuser outside every context; its consent, when given, is `self`/`online`. */
async function addTestimonial(
  client: pg.Client,
  options: TestimonialOptions = {},
): Promise<string> {
  const status = options.status ?? 'pending';
  const consent = options.consent ?? true;
  const quote =
    options.quote ?? (options.english === false ? { ro: 'Mulțumesc' } : { en: 'Thank you' });
  const { rows } = await client.query<{ id: string }>(
    `insert into testimonial (author_id, season_id, name, quote, original_locale, place, photo_asset_id,
                              status, published_at, consent_given_by, consent_means,
                              consent_recorded_by, consent_recorded_at)
     values ($1, $2, $3, $4::jsonb, $5, '{"en":"Example Village"}'::jsonb, $6, $7,
             case when $7 = 'published' then now() end,
             case when $8 then 'self' end, case when $8 then 'online' end,
             case when $8 then $9::uuid end, case when $8 then now() end)
     returning id::text as id`,
    [
      options.author ?? null,
      options.season === undefined ? SUMMER_CAMPS : options.season,
      options.name ?? 'Ivo',
      JSON.stringify(quote),
      Object.keys(quote)[0] ?? 'en',
      options.photo ?? null,
      status,
      consent,
      DAN,
    ],
  );
  return rows[0]?.id ?? '';
}

interface ConsentLine {
  given_by: string | null;
  means: string | null;
  recorded_by: string | null;
  recorded_at: Date | null;
}

async function consentOf(client: pg.Client, role: string, id: string): Promise<ConsentLine> {
  const [row] = await peek<ConsentLine>(
    client,
    role,
    `select consent_given_by as given_by, consent_means as means,
            consent_recorded_by::text as recorded_by, consent_recorded_at as recorded_at
       from testimonial where id = $1`,
    [id],
  );
  if (row === undefined) throw new Error('No such testimonial');
  return row;
}

async function statusOf(client: pg.Client, role: string, id: string): Promise<string> {
  const [row] = await peek<{ status: string }>(
    client,
    role,
    `select status from testimonial where id = $1`,
    [id],
  );
  return row?.status ?? '';
}

async function addGalleryItem(
  client: pg.Client,
  options: { season?: string | null; published?: boolean; asset?: string } = {},
): Promise<string> {
  const asset = options.asset ?? (await addAsset(client, 'ready'));
  const { rows } = await client.query<{ id: string }>(
    `insert into gallery_item (asset_id, alt, season_id, published_at, consent_recorded_at)
     values ($1, '{"en":"Children at a table"}'::jsonb, $2, case when $3 then now() end, now())
     returning id::text as id`,
    [asset, options.season ?? null, options.published ?? false],
  );
  return rows[0]?.id ?? '';
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
});

describe('P2-09: what a consent covers (testimonial_guard)', () => {
  test(
    'a change of the name, the portrait, the original language or its words clears the consent; the rest keeps it',
    async () => {
      const outcome = await inContext(MODERATE, nothing, async (client) => {
        const lines: Record<string, ConsentLine> = {};
        const edits: [string, string, unknown[]][] = [
          ['name', `name = 'Ivo Example'`, []],
          ['words', `quote = '{"en":"Thank you all"}'::jsonb`, []],
          [
            'locale',
            `quote = '{"en":"Thank you","ro":"Mulțumesc"}'::jsonb, original_locale = 'ro'`,
            [],
          ],
          ['place', `place = '{"en":"Example Town"}'::jsonb`, []],
          ['other words', `quote = '{"en":"Thank you","ro":"Mulțumesc"}'::jsonb`, []],
        ];
        for (const [label, set] of edits) {
          await becomeAdmin(client);
          const id = await addTestimonial(client, {});
          await becomeApp(client);
          await client.query(`update testimonial set ${set} where id = $1`, [id]);
          lines[label] = await consentOf(client, 'app_rw', id);
        }
        await becomeAdmin(client);
        const photo = await addAsset(client, 'ready');
        const id = await addTestimonial(client, {});
        await becomeApp(client);
        await client.query(`update testimonial set photo_asset_id = $2 where id = $1`, [id, photo]);
        lines['photo'] = await consentOf(client, 'app_rw', id);
        return lines;
      });
      for (const label of ['name', 'words', 'locale', 'photo']) {
        expect(outcome[label], label).toEqual({
          given_by: null,
          means: null,
          recorded_by: null,
          recorded_at: null,
        });
      }
      // The control: what the consent does not cover leaves it as it was.
      for (const label of ['place', 'other words']) {
        expect(outcome[label]?.given_by, label).toBe('self');
        expect(outcome[label]?.recorded_at, label).not.toBeNull();
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'the same changes of a published testimonial are refused as testimonial_shown, and the place is not',
    async () => {
      const result = await inContext(MODERATE, nothing, async (client) => {
        await becomeAdmin(client);
        const photo = await addAsset(client, 'ready');
        const id = await addTestimonial(client, { status: 'published' });
        await becomeApp(client);
        const refused: Record<string, Refusal | null> = {};
        const edits: [string, string][] = [
          ['name', `name = 'Ivo Example'`],
          ['words', `quote = '{"en":"Thank you all"}'::jsonb`],
          ['photo', `photo_asset_id = '${photo}'`],
          ['place', `place = '{"en":"Example Town"}'::jsonb`],
        ];
        for (const [label, set] of edits) {
          refused[label] = await guarded(client, () =>
            client.query(`update testimonial set ${set} where id = $1`, [id]),
          );
        }
        return refused;
      });
      for (const label of ['name', 'words', 'photo']) {
        expect(result[label], label).toEqual({ code: '23514', constraint: 'testimonial_shown' });
      }
      expect(result['place']).toBeNull();
    },
    LONG_TIMEOUT,
  );
});

describe('P2-09: an author sends, changes and withdraws (testimonial_guard, testimonial_own_*)', () => {
  test(
    'an author sends a pending row of their own and nothing else',
    async () => {
      const result = await inContext({}, nothing, async (client) => {
        await becomeAdmin(client);
        const ivo = await addPerson(client, 'Ivo');
        const other = await addPerson(client, 'Ona');
        await becomeApp(client);
        await writeContext(client, submitting(ivo, [SUMMER_CAMPS]));
        const send = (status: string, author: string): Promise<unknown> =>
          client.query(
            `insert into testimonial (author_id, season_id, name, quote, original_locale, status)
               values ($1, $2, 'Ivo', '{"en":"Thank you"}'::jsonb, 'en', $3)`,
            [author, SUMMER_CAMPS, status],
          );
        const published = await guarded(client, () => send('published', ivo));
        const theirs = await guarded(client, () => send('pending', other));
        const control = await guarded(client, () => send('pending', ivo));
        return { published, theirs, control };
      });
      expect(result.published?.code).toBe('42501');
      expect(result.theirs?.code).toBe('42501');
      expect(result.control).toBeNull();
    },
    LONG_TIMEOUT,
  );

  test(
    'an author changes a pending row, withdraws a pending or a published one, and publishes nothing',
    async () => {
      const result = await inContext(MODERATE, nothing, async (client) => {
        await becomeAdmin(client);
        const ivo = await addPerson(client, 'Ivo');
        const pending = await addTestimonial(client, { author: ivo, season: SUMMER_CAMPS });
        const shown = await addTestimonial(client, {
          author: ivo,
          season: SUMMER_CAMPS_2025,
          status: 'published',
        });
        await becomeApp(client);
        await writeContext(client, submitting(ivo, [SUMMER_CAMPS, SUMMER_CAMPS_2025]));
        const attempt = async (sql: string, id: string): Promise<Refusal | null> => {
          const refusal = await guarded(client, () => client.query(sql, [id]));
          return refusal;
        };
        const rename = await attempt(
          `update testimonial set place = '{"en":"Example Town"}'::jsonb where id = $1`,
          pending,
        );
        const publish = await attempt(
          `update testimonial set status = 'published' where id = $1`,
          pending,
        );
        const renameShown = await attempt(
          `update testimonial set place = '{"en":"Example Town"}'::jsonb where id = $1`,
          shown,
        );
        const moveSeason = await attempt(
          `update testimonial set season_id = '${SUMMER_CAMPS_2025}' where id = $1`,
          pending,
        );
        const withdrawPending = await attempt(
          `update testimonial set status = 'withdrawn' where id = $1`,
          pending,
        );
        const withdrawShown = await attempt(
          `update testimonial set status = 'withdrawn' where id = $1`,
          shown,
        );
        return { rename, publish, renameShown, moveSeason, withdrawPending, withdrawShown };
      });
      expect(result.rename).toBeNull();
      expect(result.withdrawPending).toBeNull();
      expect(result.withdrawShown).toBeNull();
      expect(result.publish?.code).toBe('42501');
      expect(result.renameShown?.code).toBe('42501');
      expect(result.moveSeason?.code).toBe('42501');
    },
    LONG_TIMEOUT,
  );

  test(
    'a withdrawn testimonial never returns: neither its author nor staff move it back',
    async () => {
      const result = await inContext(MODERATE, nothing, async (client) => {
        await becomeAdmin(client);
        const ivo = await addPerson(client, 'Ivo');
        const id = await addTestimonial(client, { author: ivo, status: 'withdrawn' });
        const declined = await addTestimonial(client, {
          author: await addPerson(client, 'Ona'),
          status: 'declined',
        });
        await becomeApp(client);
        // Staff: the trigger names the refusal.
        const staff = await guarded(client, () =>
          client.query(`update testimonial set status = 'pending' where id = $1`, [id]),
        );
        // The control: staff move a declined one to pending.
        const control = await guarded(client, () =>
          client.query(`update testimonial set status = 'pending' where id = $1`, [declined]),
        );
        await writeContext(client, submitting(ivo, [SUMMER_CAMPS]));
        const own = await client
          .query(`update testimonial set status = 'pending' where id = $1`, [id])
          .then(
            (done) => done.rowCount,
            (error: unknown) => error,
          );
        const after = await statusOf(client, 'app_rw', id);
        return { staff, control, own, after };
      });
      expect(result.staff).toEqual({ code: '23514', constraint: 'testimonial_withdrawn' });
      expect(result.control).toBeNull();
      // The author's own update either changes no row or is refused; the row stays withdrawn.
      expect(result.own === 0 || result.own instanceof Error).toBe(true);
      expect(result.after).toBe('withdrawn');
    },
    LONG_TIMEOUT,
  );

  test(
    'an author may only insert for a season in portal_reach(testimonials.submit)',
    async () => {
      const result = await inContext(MODERATE, nothing, async (client) => {
        await becomeAdmin(client);
        const ivo = await addPerson(client, 'Ivo');
        await becomeApp(client);
        await writeContext(client, submitting(ivo, [SUMMER_CAMPS]));
        const send = (season: string): Promise<unknown> =>
          client.query(
            `insert into testimonial (author_id, season_id, name, quote, original_locale)
               values ($1, $2, 'Ivo', '{"en":"Thank you"}'::jsonb, 'en')`,
            [ivo, season],
          );
        const outside = await guarded(client, () => send(SUMMER_CAMPS_2025));
        const inside = await guarded(client, () => send(SUMMER_CAMPS));
        return { outside, inside };
      });
      expect(result.outside?.code).toBe('42501');
      expect(result.inside).toBeNull();
    },
    LONG_TIMEOUT,
  );
});

describe('P2-09: a draft season shows nothing, and what is shown is not deleted', () => {
  test(
    'publishing a testimonial or a picture of a draft season is refused; the same of a season out of draft goes through',
    async () => {
      const result = await inContext(MODERATE, nothing, async (client) => {
        await becomeAdmin(client);
        const draft = await addDraftSeason(client);
        const inDraft = await addTestimonial(client, { season: draft });
        const live = await addTestimonial(client, { season: SUMMER_CAMPS });
        const pictureInDraft = await addGalleryItem(client, { season: draft });
        const pictureLive = await addGalleryItem(client, { season: SUMMER_CAMPS });
        await becomeApp(client);
        const publish = `update testimonial set status = 'published' where id = $1`;
        const testimonialRefused = await guarded(client, () => client.query(publish, [inDraft]));
        const testimonialControl = await guarded(client, () => client.query(publish, [live]));
        await writeContext(client, MANAGE);
        const show = `update gallery_item set published_at = now() where id = $1`;
        const pictureRefused = await guarded(client, () => client.query(show, [pictureInDraft]));
        const pictureControl = await guarded(client, () => client.query(show, [pictureLive]));
        return { testimonialRefused, testimonialControl, pictureRefused, pictureControl };
      });
      expect(result.testimonialRefused).toEqual({
        code: '23514',
        constraint: 'testimonial_visible',
      });
      expect(result.testimonialControl).toBeNull();
      expect(result.pictureRefused).toEqual({ code: '23514', constraint: 'gallery_item_visible' });
      expect(result.pictureControl).toBeNull();
    },
    LONG_TIMEOUT,
  );

  test(
    'a published testimonial or gallery item cannot be deleted; one that is not shown can',
    async () => {
      const result = await inContext(MODERATE, nothing, async (client) => {
        await becomeAdmin(client);
        const shown = await addTestimonial(client, { status: 'published' });
        const waiting = await addTestimonial(client, {});
        const picture = await addGalleryItem(client, { published: true });
        const unshown = await addGalleryItem(client, {});
        await becomeApp(client);
        const shownRefused = await guarded(client, () =>
          client.query(`delete from testimonial where id = $1`, [shown]),
        );
        const waitingDeleted = await client.query(`delete from testimonial where id = $1`, [
          waiting,
        ]);
        await writeContext(client, MANAGE);
        const pictureRefused = await guarded(client, () =>
          client.query(`delete from gallery_item where id = $1`, [picture]),
        );
        const unshownDeleted = await client.query(`delete from gallery_item where id = $1`, [
          unshown,
        ]);
        return {
          shownRefused,
          waiting: waitingDeleted.rowCount,
          pictureRefused,
          unshown: unshownDeleted.rowCount,
        };
      });
      expect(result.shownRefused).toEqual({ code: '23514', constraint: 'testimonial_deleted' });
      expect(result.waiting).toBe(1);
      expect(result.pictureRefused).toEqual({ code: '23514', constraint: 'gallery_item_deleted' });
      expect(result.unshown).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'a second testimonial of one author and season is refused, and maps to exists; another season is not',
    async () => {
      const result = await inContext(MODERATE, nothing, async (client) => {
        await becomeAdmin(client);
        const ivo = await addPerson(client, 'Ivo');
        await becomeApp(client);
        await writeContext(client, submitting(ivo, [SUMMER_CAMPS, SUMMER_CAMPS_2025]));
        const send = (season: string): Promise<unknown> =>
          client.query(
            `insert into testimonial (author_id, season_id, name, quote, original_locale)
               values ($1, $2, 'Ivo', '{"en":"Thank you"}'::jsonb, 'en')`,
            [ivo, season],
          );
        await send(SUMMER_CAMPS);
        await client.query('savepoint duplicate');
        const duplicate = await errorOf(send(SUMMER_CAMPS));
        await client.query('rollback to savepoint duplicate');
        const other = await guarded(client, () => send(SUMMER_CAMPS_2025));
        return { duplicate, other };
      });
      expect(result.duplicate).not.toBeNull();
      const refusal = showcaseRefusalOf(result.duplicate);
      expect(refusal?.code).toBe('exists');
      expect(result.other).toBeNull();
    },
    LONG_TIMEOUT,
  );
});

describe('P2-09: the reach of testimonials.moderate (testimonial_in_reach, testimonial_moderate_add)', () => {
  test(
    'a context held for one season reads that season only; the organisation reads all',
    async () => {
      const result = await inContext(MODERATE, nothing, async (client) => {
        await becomeAdmin(client);
        const here = await addTestimonial(client, { season: SUMMER_CAMPS });
        const there = await addTestimonial(client, { season: SUMMER_CAMPS_2025 });
        await becomeApp(client);
        const ids = async (hand: Hand): Promise<string[]> => {
          await writeContext(client, hand);
          return (
            await rowsIn<{ id: string }>(
              client,
              `select id::text as id from testimonial where id = any ($1::uuid[])`,
              [[here, there]],
            )
          ).map((row) => row.id);
        };
        const season = await ids({
          person: DAN,
          purpose: 'testimonials.moderate',
          seasons: [SUMMER_CAMPS],
        });
        const organisation = await ids(MODERATE);
        const unrelated = await ids({
          person: DAN,
          purpose: 'content.manage',
          permissions: ['content.manage'],
        });
        return { season, organisation: organisation.sort(), here, there, unrelated };
      });
      expect(result.season).toEqual([result.here]);
      expect(result.organisation).toEqual([result.here, result.there].sort());
      expect(result.unrelated).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'staff add a row of no author for a season in reach; a row with an author is refused',
    async () => {
      const result = await inContext(MODERATE, nothing, async (client) => {
        await becomeAdmin(client);
        const ivo = await addPerson(client, 'Ivo');
        await becomeApp(client);
        await writeContext(client, {
          person: DAN,
          purpose: 'testimonials.moderate',
          seasons: [SUMMER_CAMPS],
        });
        const add = (season: string, author: string | null): Promise<unknown> =>
          client.query(
            `insert into testimonial (author_id, season_id, name, quote, original_locale)
               values ($1, $2, 'Ivo', '{"en":"Thank you"}'::jsonb, 'en')`,
            [author, season],
          );
        const attempts: Record<string, Refusal | null> = {};
        for (const [label, season, author] of [
          ['own', SUMMER_CAMPS, null],
          ['withAuthor', SUMMER_CAMPS, ivo],
          ['elsewhere', SUMMER_CAMPS_2025, null],
        ] as const) {
          attempts[label] = await guarded(client, () => add(season, author));
        }
        return attempts;
      });
      expect(result['own']).toBeNull();
      expect(result['withAuthor']?.code).toBe('42501');
      expect(result['elsewhere']?.code).toBe('42501');
    },
    LONG_TIMEOUT,
  );
});

describe('P2-09: what the public site reads (testimonial_public, gallery_item_public)', () => {
  test(
    'the views hold published rows only, and no consent, author or version',
    async () => {
      const result = await inContext(
        {},
        nothing,
        async (client) => {
          await becomeAdmin(client);
          const ivo = await addPerson(client, 'Ivo');
          const shown = await addTestimonial(client, {
            status: 'published',
            author: ivo,
            name: 'Shown',
          });
          const waiting = await addTestimonial(client, { status: 'pending', name: 'Waiting' });
          const withdrawn = await addTestimonial(client, {
            status: 'withdrawn',
            name: 'Withdrawn',
          });
          const picture = await addGalleryItem(client, {
            published: true,
            asset: await addAsset(client, 'public'),
          });
          const hidden = await addGalleryItem(client, {
            published: false,
            asset: await addAsset(client, 'public'),
          });
          await becomeApp(client, 'web_ro');
          const testimonials = await rowsIn<{ id: string }>(
            client,
            `select id::text as id from testimonial_public where id = any ($1::uuid[])`,
            [[shown, waiting, withdrawn]],
          );
          const pictures = await rowsIn<{ id: string }>(
            client,
            `select id::text as id from gallery_item_public where id = any ($1::uuid[])`,
            [[picture, hidden]],
          );
          const testimonialColumns = (
            await client.query(`select * from testimonial_public limit 0`)
          ).fields.map((f) => f.name);
          const galleryColumns = (
            await client.query(`select * from gallery_item_public limit 0`)
          ).fields.map((f) => f.name);
          return { testimonials, pictures, shown, picture, testimonialColumns, galleryColumns };
        },
        'web_ro',
      );
      expect(result.testimonials.map((row) => row.id)).toEqual([result.shown]);
      expect(result.pictures.map((row) => row.id)).toEqual([result.picture]);
      for (const columns of [result.testimonialColumns, result.galleryColumns]) {
        expect(columns.length).toBeGreaterThan(3);
        // A village stands beside no person (P-300).
        for (const name of ['author_id', 'version', 'season_id', 'status', 'place']) {
          expect(columns).not.toContain(name);
        }
        expect(columns.some((name) => name.startsWith('consent'))).toBe(false);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'a portrait shows only while its asset is public and ready; a picture only while public and ready',
    async () => {
      const result = await inContext(
        {},
        nothing,
        async (client) => {
          await becomeAdmin(client);
          const publicPhoto = await addAsset(client, 'public');
          const privatePhoto = await addAsset(client, 'ready');
          const withPublic = await addTestimonial(client, {
            status: 'published',
            photo: publicPhoto,
          });
          const withPrivate = await addTestimonial(client, {
            status: 'published',
            photo: privatePhoto,
          });
          const privatePicture = await addGalleryItem(client, {
            published: true,
            asset: await addAsset(client, 'ready'),
          });
          const publicPicture = await addGalleryItem(client, {
            published: true,
            asset: await addAsset(client, 'public'),
          });
          await becomeApp(client, 'web_ro');
          const photos = await rowsIn<{ id: string; photo: string | null }>(
            client,
            `select id::text as id, photo_asset_id::text as photo from testimonial_public where id = any ($1::uuid[])`,
            [[withPublic, withPrivate]],
          );
          const pictures = await rowsIn<{ id: string }>(
            client,
            `select id::text as id from gallery_item_public where id = any ($1::uuid[])`,
            [[privatePicture, publicPicture]],
          );
          return { photos, pictures, withPublic, withPrivate, publicPhoto, publicPicture };
        },
        'web_ro',
      );
      const photoOf = (id: string): string | null | undefined =>
        result.photos.find((row) => row.id === id)?.photo;
      expect(photoOf(result.withPublic)).toBe(result.publicPhoto);
      // The testimonial stays listed; its portrait is left out.
      expect(photoOf(result.withPrivate)).toBeNull();
      expect(result.pictures.map((row) => row.id)).toEqual([result.publicPicture]);
    },
    LONG_TIMEOUT,
  );

  test(
    'asset_in_public_use is true for the portrait of a published testimonial and the picture of a published item, whatever context asks',
    async () => {
      const result = await inContext({}, nothing, async (client) => {
        await becomeAdmin(client);
        const portrait = await addAsset(client, 'public');
        const waitingPortrait = await addAsset(client, 'ready');
        const picture = await addAsset(client, 'public');
        const unshownPicture = await addAsset(client, 'ready');
        await addTestimonial(client, { status: 'published', photo: portrait });
        await addTestimonial(client, { status: 'pending', photo: waitingPortrait });
        await addGalleryItem(client, { published: true, asset: picture });
        await addGalleryItem(client, { published: false, asset: unshownPicture });
        await becomeApp(client);
        const asked: Record<string, boolean[]> = {};
        for (const [label, hand] of [
          ['nobody', {}],
          ['author', submitting(DAN, [SUMMER_CAMPS])],
          ['moderator', MODERATE],
        ] as const) {
          await writeContext(client, hand);
          const answers: boolean[] = [];
          for (const asset of [portrait, picture, waitingPortrait, unshownPicture]) {
            const [row] = await rowsIn<{ value: boolean }>(
              client,
              `select asset_in_public_use($1) as value`,
              [asset],
            );
            answers.push(row?.value ?? false);
          }
          asked[label] = answers;
        }
        return asked;
      });
      for (const label of ['nobody', 'author', 'moderator']) {
        expect(result[label], label).toEqual([true, true, false, false]);
      }
    },
    LONG_TIMEOUT,
  );
});

describe('P2-09: who writes the gallery (gallery_item_* policies)', () => {
  test(
    'worker_rw as social-sync adds an unpublished item of a network; an upload, another job and a publication are refused',
    async () => {
      const result = await inContext(
        { system: 'social-sync' },
        nothing,
        async (client) => {
          await becomeAdmin(client);
          const asset = await addAsset(client, 'ready');
          const uploadAsset = await addAsset(client, 'ready');
          const secondAsset = await addAsset(client, 'ready');
          await becomeApp(client, 'worker_rw');
          const post = await rowsIn<{ id: string }>(
            client,
            `insert into social_post (provider, external_id, posted_at)
             values ('instagram', 'post-1', now()), ('instagram', 'post-2', now()) returning id::text as id`,
          );
          const [first, second] = post;
          const attempt = async (sql: string, values: unknown[]): Promise<Refusal | null> => {
            const refusal = await guarded(client, () => client.query(sql, values));
            return refusal;
          };
          const add = `insert into gallery_item (source, social_post_id, asset_id) values ('instagram', $1, $2)`;
          const added = await attempt(add, [first?.id, asset]);
          const upload = await attempt(
            `insert into gallery_item (source, asset_id) values ('upload', $1)`,
            [uploadAsset],
          );
          const published = await attempt(
            `insert into gallery_item (source, social_post_id, asset_id, published_at) values ('instagram', $1, $2, now())`,
            [second?.id, secondAsset],
          );
          await writeContext(client, { system: 'some-other-job' });
          const otherJob = await attempt(add, [first?.id, asset]);
          return { added, upload, published, otherJob };
        },
        'worker_rw',
      );
      expect(result.added).toBeNull();
      expect(result.upload?.code).toBe('42501');
      expect(result.published?.code).toBe('42501');
      expect(result.otherJob?.code).toBe('42501');
    },
    LONG_TIMEOUT,
  );

  test(
    'a gallery item is written by content.manage for the organisation and by no other context of app_rw',
    async () => {
      const result = await inContext(MANAGE, nothing, async (client) => {
        await becomeAdmin(client);
        const first = await addAsset(client, 'ready');
        const second = await addAsset(client, 'ready');
        const existing = await addGalleryItem(client, {});
        await becomeApp(client);
        const add = (asset: string): Promise<unknown> =>
          client.query(`insert into gallery_item (asset_id) values ($1)`, [asset]);
        const holders: Record<string, Refusal | null> = {};
        holders['manage'] = await guarded(client, () => add(first));
        for (const [label, hand] of [
          ['moderator', MODERATE],
          ['seasonOnly', { person: DAN, purpose: 'content.manage', seasons: [SUMMER_CAMPS] }],
        ] as const) {
          await writeContext(client, hand);
          holders[label] = await guarded(client, () => add(second));
        }
        const seen = async (hand: Hand): Promise<number> => {
          await writeContext(client, hand);
          const [row] = await rowsIn<{ count: number }>(
            client,
            `select count(*)::int as count from gallery_item where id = $1`,
            [existing],
          );
          return row?.count ?? -1;
        };
        return { holders, managerSees: await seen(MANAGE), moderatorSees: await seen(MODERATE) };
      });
      expect(result.holders['manage']).toBeNull();
      expect(result.holders['moderator']?.code).toBe('42501');
      expect(result.holders['seasonOnly']?.code).toBe('42501');
      expect(result.managerSees).toBe(1);
      expect(result.moderatorSees).toBe(0);
    },
    LONG_TIMEOUT,
  );
});
