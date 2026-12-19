/**
 * The hardening review H4 (docs/hardening.md, "Hardening review H4"), findings P2-09.1 to P2-09.5, P3-05.1
 * and P3-05.3, each as a test of 0070_consent_tasks_retention.sql and of packages/showcase. The seed gives the
 * featured season, Dan (the Director, who may record a guardian's consent), the tasks of the team North
 * (Nadia assigned to the printing, of which she ticked the first item, and to the hall, which is done) and
 * rows of the remembered keys, the contact replies, the location proposals and the survey responses.
 *
 * A question runs on one connection: the superuser first writes what it needs outside any context (and
 * archives the season, past `season_guard`, when the question asks), then becomes `app_rw` (or `migrator`,
 * the owner, standing for the owner's functions) with a context written by hand as `withContext` writes it;
 * everything is rolled back. The questions of the showcase's functions that open their own transactions
 * write their rows first, as the superuser, and commit. Names are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import type { MediaStores } from '../../media/src/store.ts';
import { isShowcaseError } from '../../showcase/src/errors.ts';
import { galleryAsset } from '../../showcase/src/gallery.ts';
import { readOwn, sendOwn } from '../../showcase/src/own.ts';
import { setOwnPhoto, withdrawOwn } from '../../showcase/src/pictures.ts';
import { testimonialPhoto } from '../../showcase/src/testimonials.ts';
import { withClient } from '../src/client.ts';
import type { Context } from '../src/context.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 90_000;

const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const DAN = '5eed0001-0000-4000-8000-000000000003';
const SAM = '5eed0001-0000-4000-8000-000000000004';
const NADIA = '5eed0203-0001-4000-8000-000000000001';
const TOMAS = '5eed0203-0001-4000-8000-000000000003';
const PRINT = '5eed0305-0001-4000-8000-000000000001';
const HALL = '5eed0305-0001-4000-8000-000000000004';
const LESSON_ONE = '5eed0305-0003-4000-8000-000000000001';

let database: MigratedDatabase;

interface Hand {
  person?: string;
  system?: string;
  purpose?: string;
  permissions?: string[];
  seasons?: string[];
}

interface Refusal {
  code: string | undefined;
  constraint: string | undefined;
}

async function writeContext(client: pg.Client, hand: Hand): Promise<void> {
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

/** Archives the featured season as the superuser, past `season_guard`, inside the open transaction. */
async function archive(client: pg.Client): Promise<void> {
  await writeContext(client, {
    person: SAM,
    purpose: 'seasons.manage',
    permissions: ['seasons.manage'],
  });
  await client.query('alter table season disable trigger season_guard');
  await client.query(`update season set state = 'archived', featured = false where id = $1`, [
    SUMMER_CAMPS,
  ]);
  await client.query('alter table season enable always trigger season_guard');
}

/**
 * Runs `setup` as the superuser outside every context, then `work` as `role` in the context `hand`, in one
 * transaction that is rolled back.
 */
async function inContext<T>(
  hand: Hand,
  work: (client: pg.Client) => Promise<T>,
  options: { role?: string; setup?: (client: pg.Client) => Promise<void> } = {},
): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    try {
      await options.setup?.(client);
      await client.query(`set local role ${options.role ?? 'app_rw'}`);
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

async function changed(client: pg.Client, text: string, values: unknown[] = []): Promise<number> {
  return (await client.query(text, values)).rowCount ?? 0;
}

/** Adds an invented person born `years` years ago, outside every context, and gives their id. */
async function addPerson(client: pg.Client, name: string, years: number): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `insert into person (given_name, family_name, birth_date, source)
     values ($1, 'Example', (current_date - make_interval(years => $2))::date, 'staff')
     returning id::text as id`,
    [name, years],
  );
  return rows[0]?.id ?? '';
}

/**
 * Adds a testimonial of `author` for the featured season outside every context, with the consent `consent`
 * (giver, means, recorder) recorded at `at`, and gives its id.
 */
async function addTestimonial(
  client: pg.Client,
  author: string | null,
  options: {
    status?: string;
    consent?: { givenBy: string; means: string; by: string | null; at?: string };
    english?: boolean;
    photo?: string | null;
  } = {},
): Promise<string> {
  const consent = options.consent;
  const { rows } = await client.query<{ id: string }>(
    `insert into testimonial (author_id, season_id, name, quote, original_locale, status, published_at,
                              consent_given_by, consent_means, consent_recorded_by, consent_recorded_at,
                              photo_asset_id)
     values ($1, $2, 'Ivo', $3::jsonb, 'en', $4, case when $4 = 'published' then now() end,
             $5, $6, $7, $8::timestamptz, $9)
     returning id::text as id`,
    [
      author,
      SUMMER_CAMPS,
      JSON.stringify(options.english === false ? { ro: 'Mulțumesc' } : { en: 'Thank you' }),
      options.status ?? 'pending',
      consent?.givenBy ?? null,
      consent?.means ?? null,
      consent?.by ?? null,
      consent === undefined ? null : (consent.at ?? '2026-12-01T10:00:00Z'),
      options.photo ?? null,
    ],
  );
  return rows[0]?.id ?? '';
}

/** Reads a testimonial's consent as the superuser. */
async function consentOf(
  client: pg.Client,
  id: string,
): Promise<{ by: string | null; means: string | null; recorder: string | null; at: Date | null }> {
  const { rows } = await client.query<{
    by: string | null;
    means: string | null;
    recorder: string | null;
    at: Date | null;
  }>(
    `select consent_given_by as by, consent_means as means, consent_recorded_by::text as recorder,
            consent_recorded_at as at
       from testimonial where id = $1`,
    [id],
  );
  const row = rows[0];
  if (row === undefined) throw new Error('No such testimonial');
  return row;
}

/** A moderator of the organisation who holds no role, and so may not record a guardian's consent. */
function moderator(person: string): Hand {
  return {
    person,
    purpose: 'testimonials.moderate',
    permissions: ['testimonials.moderate'],
  };
}

function author(person: string): Hand {
  return {
    person,
    purpose: 'testimonials.submit',
    permissions: [],
    seasons: [SUMMER_CAMPS],
  };
}

const DIRECTOR = moderator(DAN);

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
});

describe('P2-09.1: every change of the consent meets its checks', () => {
  test(
    'a moderator who may not record a guardian consent does not turn a consent into one, time kept',
    async () => {
      const refused = await withClient(database.urls.admin, async (client) => {
        await client.query('begin');
        try {
          const wren = await addPerson(client, 'Wren', 40);
          const ivo = await addPerson(client, 'Ivo', 30);
          const id = await addTestimonial(client, ivo, {
            consent: { givenBy: 'self', means: 'online', by: ivo },
          });
          await client.query('set local role app_rw');
          await writeContext(client, moderator(wren));
          return await refusalOf(
            client.query(
              `update testimonial set consent_given_by = 'guardian', consent_means = 'spoken'
                where id = $1`,
              [id],
            ),
          );
        } finally {
          await client.query('rollback');
        }
      });
      expect(refused).toEqual({ code: '42501', constraint: 'testimonial_guardian_consent' });
    },
    LONG_TIMEOUT,
  );

  test(
    'an author does not turn their own consent into a guardian consent, time kept',
    async () => {
      let id = '';
      let ivo = '';
      const refused = await withClient(database.urls.admin, async (client) => {
        await client.query('begin');
        try {
          ivo = await addPerson(client, 'Ivo', 30);
          id = await addTestimonial(client, ivo, {
            consent: { givenBy: 'self', means: 'online', by: ivo },
          });
          await client.query('set local role app_rw');
          await writeContext(client, author(ivo));
          return await refusalOf(
            client.query(
              `update testimonial set consent_given_by = 'guardian', consent_means = 'in_writing'
                where id = $1`,
              [id],
            ),
          );
        } finally {
          await client.query('rollback');
        }
      });
      expect(refused?.code).toBe('42501');
      expect(['testimonial_guardian_consent', 'testimonial_author']).toContain(refused?.constraint);
    },
    LONG_TIMEOUT,
  );

  test(
    'staff who may record a guardian consent change the giver, and are named as its recorder',
    async () => {
      let id = '';
      const after = await withClient(database.urls.admin, async (client) => {
        await client.query('begin');
        try {
          const ivo = await addPerson(client, 'Ivo', 30);
          id = await addTestimonial(client, ivo, {
            consent: { givenBy: 'self', means: 'online', by: ivo },
          });
          await client.query('set local role app_rw');
          await writeContext(client, DIRECTOR);
          await client.query(
            `update testimonial set consent_given_by = 'guardian', consent_means = 'spoken'
              where id = $1`,
            [id],
          );
          await client.query('reset role');
          return await consentOf(client, id);
        } finally {
          await client.query('rollback');
        }
      });
      expect(after.by).toBe('guardian');
      expect(after.recorder).toBe(DAN);
      expect(after.at?.toISOString()).not.toBe('2026-12-01T10:00:00.000Z');
    },
    LONG_TIMEOUT,
  );
});

describe('P2-09.3: the moment of a consent is the database’s', () => {
  test(
    'an author’s edit with a consent time years back is recorded now',
    async () => {
      const after = await withClient(database.urls.admin, async (client) => {
        await client.query('begin');
        try {
          const ivo = await addPerson(client, 'Ivo', 30);
          const id = await addTestimonial(client, ivo, {
            consent: { givenBy: 'self', means: 'online', by: ivo },
          });
          await client.query('set local role app_rw');
          await writeContext(client, author(ivo));
          await client.query(
            `update testimonial set name = 'Bea', consent_recorded_at = '2019-12-31T23:00:00Z'
              where id = $1`,
            [id],
          );
          await client.query('reset role');
          const consent = await consentOf(client, id);
          const { rows } = await client.query<{ today: Date }>('select now() as today');
          return { consent, today: rows[0]?.today ?? new Date(0) };
        } finally {
          await client.query('rollback');
        }
      });
      expect(after.consent.at).not.toBeNull();
      expect(after.consent.at?.getTime()).toBeGreaterThanOrEqual(after.today.getTime());
    },
    LONG_TIMEOUT,
  );
});

describe('P2-09.2: a minor’s testimonial is shown with a guardian’s consent recorded by staff', () => {
  test(
    'a participant under 18 does not record their own consent, and sends without one',
    async () => {
      const outcome = await withClient(database.urls.admin, async (client) => {
        await client.query('begin');
        try {
          const pia = await addPerson(client, 'Pia', 15);
          await client.query('set local role app_rw');
          await writeContext(client, author(pia));
          await client.query('savepoint own');
          const own = await refusalOf(
            client.query(
              `insert into testimonial (author_id, season_id, name, quote, original_locale,
                                        consent_given_by, consent_means, consent_recorded_at)
               values ($1, $2, 'Pia', '{"en": "Thank you"}', 'en', 'self', 'online', now())`,
              [pia, SUMMER_CAMPS],
            ),
          );
          await client.query('rollback to savepoint own');
          const sent = await refusalOf(
            sendOwn(client, {
              person: pia,
              season: SUMMER_CAMPS,
              expected: null,
              values: { name: 'Pia', text: 'Thank you', locale: 'en', place: null },
            }),
          );
          const page = await readOwn(client, SUMMER_CAMPS);
          return { own, sent, guardian: page.guardianConsent, consent: page.testimonial?.consent };
        } finally {
          await client.query('rollback');
        }
      });
      expect(outcome.own).toEqual({ code: '23514', constraint: 'testimonial_minor_consent' });
      expect(outcome.sent).toBeNull();
      expect(outcome.guardian).toBe(true);
      expect(outcome.consent).toBeNull();
    },
    LONG_TIMEOUT,
  );

  test(
    'a minor’s testimonial with their own consent is not published; with a guardian’s it is',
    async () => {
      const publish = `update testimonial set status = 'published' where id = $1`;
      const own = await withClient(database.urls.admin, async (client) => {
        await client.query('begin');
        try {
          const pia = await addPerson(client, 'Pia', 15);
          const id = await addTestimonial(client, pia, {
            consent: { givenBy: 'self', means: 'online', by: pia, at: new Date().toISOString() },
          });
          await client.query('set local role app_rw');
          await writeContext(client, DIRECTOR);
          return await refusalOf(client.query(publish, [id]));
        } finally {
          await client.query('rollback');
        }
      });
      expect(own).toEqual({ code: '23514', constraint: 'testimonial_publishable' });

      const guardian = await withClient(database.urls.admin, async (client) => {
        await client.query('begin');
        try {
          const pia = await addPerson(client, 'Pia', 15);
          const id = await addTestimonial(client, pia);
          await client.query('set local role app_rw');
          await writeContext(client, DIRECTOR);
          await client.query(
            `update testimonial set consent_given_by = 'guardian', consent_means = 'in_writing',
                                    consent_recorded_at = now()
              where id = $1`,
            [id],
          );
          return await changed(client, publish, [id]);
        } finally {
          await client.query('rollback');
        }
      });
      expect(guardian).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'a minor’s portrait change keeps the guardian consent staff recorded',
    async () => {
      const pia = await withClient(database.urls.admin, async (client) => {
        const person = await addPerson(client, 'Pia', 16);
        await addTestimonial(client, person, {
          consent: {
            givenBy: 'guardian',
            means: 'in_writing',
            by: DAN,
            at: new Date().toISOString(),
          },
        });
        return person;
      });
      const context: Context = {
        actor: {
          person: pia,
          purpose: 'testimonials.submit',
          permissions: [],
          regions: [],
          seasons: [SUMMER_CAMPS],
          teams: [],
        },
      };
      const refusal = await withClient(database.urls.app, async (client) =>
        refusalOf(
          setOwnPhoto({
            client,
            stores: {} as MediaStores,
            context,
            season: SUMMER_CAMPS,
            expected: 1,
            asset: null,
          }),
        ),
      );
      expect(refusal).toBeNull();
      const after = await withClient(database.urls.admin, async (client) => {
        const { rows } = await client.query<{ id: string }>(
          `select id::text as id from testimonial where author_id = $1`,
          [pia],
        );
        return consentOf(client, rows[0]?.id ?? '');
      });
      expect(after.by).toBe('guardian');
      expect(after.recorder).toBe(DAN);
    },
    LONG_TIMEOUT,
  );
});

describe('P2-09.4: a declined testimonial is not withdrawn', () => {
  test(
    'its author’s withdrawal is refused by name, and no withdrawal is recorded',
    async () => {
      const { ivo, id } = await withClient(database.urls.admin, async (client) => {
        const person = await addPerson(client, 'Ivo', 30);
        const testimonial = await addTestimonial(client, person, { status: 'declined' });
        return { ivo: person, id: testimonial };
      });
      const context: Context = {
        actor: {
          person: ivo,
          purpose: 'testimonials.submit',
          permissions: [],
          regions: [],
          seasons: [SUMMER_CAMPS],
          teams: [],
        },
      };
      let error: unknown = null;
      try {
        await withClient(database.urls.app, (client) =>
          withdrawOwn({
            client,
            stores: {} as MediaStores,
            context,
            season: SUMMER_CAMPS,
            expected: 1,
          }),
        );
      } catch (caught) {
        error = caught;
      }
      expect(isShowcaseError(error, 'forbidden')).toBe(true);
      const recorded = await withClient(database.urls.admin, async (client) => {
        const { rows } = await client.query<{ count: number }>(
          `select count(*)::int as count from audit_event
            where action = 'testimonial.withdraw' and entity_id = $1`,
          [id],
        );
        return rows[0]?.count ?? -1;
      });
      expect(recorded).toBe(0);
    },
    LONG_TIMEOUT,
  );
});

describe('P2-09.5: a private portrait or picture read in the panel is recorded', () => {
  async function addAsset(client: pg.Client): Promise<string> {
    const { rows } = await client.query<{ id: string }>(
      `insert into media_asset (kind, content_type, hash, byte_size)
       values ('image', 'image/webp', repeat('a', 64), 10)
       returning id::text as id`,
    );
    return rows[0]?.id ?? '';
  }

  test(
    'the portrait of a testimonial',
    async () => {
      let id = '';
      const count = await inContext(
        DIRECTOR,
        async (client) => {
          const photo = await testimonialPhoto(client, id);
          await client.query('reset role');
          const { rows } = await client.query<{ count: number }>(
            `select count(*)::int as count from data_access_event
              where subject = 'testimonial_photo' and filter ->> 'id' = $1`,
            [id],
          );
          return { photo, count: rows[0]?.count ?? -1 };
        },
        {
          setup: async (client) => {
            const asset = await addAsset(client);
            id = await addTestimonial(client, null, { photo: asset });
          },
        },
      );
      expect(count.photo).not.toBeNull();
      expect(count.count).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'the picture of the gallery',
    async () => {
      let id = '';
      const count = await inContext(
        { person: DAN, purpose: 'content.manage', permissions: ['content.manage'] },
        async (client) => {
          const asset = await galleryAsset(client, id);
          await client.query('reset role');
          const { rows } = await client.query<{ count: number }>(
            `select count(*)::int as count from data_access_event
              where subject = 'gallery_item_image' and filter ->> 'id' = $1`,
            [id],
          );
          return { asset, count: rows[0]?.count ?? -1 };
        },
        {
          setup: async (client) => {
            const asset = await addAsset(client);
            const { rows } = await client.query<{ id: string }>(
              `insert into gallery_item (asset_id) values ($1) returning id::text as id`,
              [asset],
            );
            id = rows[0]?.id ?? '';
          },
        },
      );
      expect(count.asset).not.toBeNull();
      expect(count.count).toBe(1);
    },
    LONG_TIMEOUT,
  );
});

describe('P3-05.1: who ticked an item and when a task was done are set once', () => {
  const OWN: Hand = { person: NADIA };
  const MANAGER: Hand = {
    person: SAM,
    purpose: 'tasks.manage',
    permissions: ['tasks.manage'],
    seasons: [SUMMER_CAMPS],
  };

  test(
    'an assignee and a manager do not rename or move back the tick of a done item',
    async () => {
      for (const hand of [OWN, MANAGER]) {
        const renamed = await inContext(hand, (client) =>
          refusalOf(
            client.query(`update task_check_item set done_by = $2 where id = $1`, [
              LESSON_ONE,
              TOMAS,
            ]),
          ),
        );
        expect(renamed).toEqual({ code: '23514', constraint: 'task_check_item_ticked' });
        const moved = await inContext(hand, (client) =>
          refusalOf(
            client.query(
              `update task_check_item set done_at = '2001-01-01T00:00:00Z' where id = $1`,
              [LESSON_ONE],
            ),
          ),
        );
        expect(moved).toEqual({ code: '23514', constraint: 'task_check_item_ticked' });
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'an assignee does not move back when their done task was done; unticking and ticking again pass',
    async () => {
      const moved = await inContext(OWN, (client) =>
        refusalOf(
          client.query(`update task set done_at = '2001-01-01T00:00:00Z' where id = $1`, [HALL]),
        ),
      );
      expect(moved).toEqual({ code: '23514', constraint: 'task_done_moment' });

      const again = await inContext(OWN, async (client) => {
        await client.query(`update task set state = 'doing' where id = $1`, [HALL]);
        await client.query(`update task set state = 'done' where id = $1`, [HALL]);
        await client.query(`update task_check_item set done = false where id = $1`, [LESSON_ONE]);
        await client.query(`update task_check_item set done = true where id = $1`, [LESSON_ONE]);
        const { rows } = await client.query<{ by: string }>(
          `select done_by::text as by from task_check_item where id = $1`,
          [LESSON_ONE],
        );
        return rows[0]?.by;
      });
      expect(again).toBe(NADIA);
    },
    LONG_TIMEOUT,
  );
});

describe('P3-05.3: the retention exemptions hold for the worker, the owner and a superuser alone', () => {
  const RETENTION_MANAGER: Hand = {
    person: SAM,
    system: 'retention',
    purpose: 'tasks.manage',
    permissions: ['tasks.manage'],
    seasons: [SUMMER_CAMPS],
  };
  const JOB: Hand = { system: 'retention' };

  test(
    'a manager who sets the system value does not remove an assignee of an archived season',
    async () => {
      const remove = `delete from task_assignee where task_id = $1 and person_id = $2`;
      const refused = await inContext(
        RETENTION_MANAGER,
        (client) => refusalOf(client.query(remove, [PRINT, NADIA])),
        { setup: archive },
      );
      expect(refused).toEqual({ code: '23514', constraint: 'task_archived' });
      // The control: the owner's statement under `retention` removes it.
      const owner = await inContext(JOB, (client) => changed(client, remove, [PRINT, NADIA]), {
        setup: archive,
        role: 'migrator',
      });
      expect(owner).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'an assignee who sets the system value does not clear who ticked an item of an archived season',
    async () => {
      const clear = `update task_check_item set done_by = null where id = $1`;
      const refused = await inContext(
        { person: NADIA, system: 'retention' },
        (client) => refusalOf(client.query(clear, [LESSON_ONE])),
        { setup: archive },
      );
      expect(refused).toEqual({ code: '23514', constraint: 'task_archived' });
      const owner = await inContext(JOB, (client) => changed(client, clear, [LESSON_ONE]), {
        setup: archive,
        role: 'migrator',
      });
      expect(owner).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'a manager of the teams who sets the system value does not remove a team of an archived season',
    async () => {
      let team = '';
      const refused = await inContext(
        {
          person: SAM,
          system: 'retention',
          purpose: 'teams.manage',
          permissions: ['teams.manage'],
          seasons: [SUMMER_CAMPS],
        },
        (client) => refusalOf(client.query(`delete from team where id = $1`, [team])),
        {
          setup: async (client) => {
            const { rows } = await client.query<{ id: string }>(
              `with place as (
                 insert into location (name) values ('Example Ridge Four') returning id
               )
               insert into team (season_id, location_id, name)
               select $1, place.id, 'Example Ridge Four' from place
               returning id::text as id`,
              [SUMMER_CAMPS],
            );
            team = rows[0]?.id ?? '';
            await archive(client);
          },
        },
      );
      expect(refused).toEqual({ code: '23514', constraint: 'team_archived' });
    },
    LONG_TIMEOUT,
  );

  test(
    'a moderator who sets the system value does not remove a published testimonial',
    async () => {
      let id = '';
      const refused = await inContext(
        { ...DIRECTOR, system: 'retention' },
        (client) => refusalOf(client.query(`delete from testimonial where id = $1`, [id])),
        {
          setup: async (client) => {
            id = await addTestimonial(client, null, {
              status: 'published',
              consent: { givenBy: 'self', means: 'in_writing', by: DAN },
            });
          },
        },
      );
      expect(refused).toEqual({ code: '23514', constraint: 'testimonial_deleted' });
      const owner = await inContext(
        JOB,
        (client) => changed(client, `delete from testimonial where id = $1`, [id]),
        {
          setup: async (client) => {
            id = await addTestimonial(client, null, {
              status: 'published',
              consent: { givenBy: 'self', means: 'in_writing', by: DAN },
            });
          },
          role: 'migrator',
        },
      );
      expect(owner).toBe(1);
    },
    LONG_TIMEOUT,
  );

  // No service holds the right to remove these rows. Each question gives the role the right and a policy that
  // opens every row, inside the rolled-back transaction, so that the guard alone answers. Under the rule of
  // 0071 (`retention_runs`) the exemption holds for the worker's role, the owner and a superuser, so a session
  // of `app_rw` (here a superuser that set the role) stands for a role that is not let through, and the
  // worker's session is the control. The superuser itself, which this test used before, is let through.
  async function removeOne(table: string, role: string): Promise<Refusal | number> {
    return withClient(database.urls.admin, async (client) => {
      await client.query('begin');
      try {
        const { rows } = await client.query<{ count: number }>(
          `select count(*)::int as count from ${table}`,
        );
        expect(rows[0]?.count ?? 0).toBeGreaterThan(0);
        await client.query(`grant select, delete on ${table} to ${role}`);
        await client.query(`create policy h4_open on ${table} for all to ${role} using (true)`);
        await client.query(`set local role ${role}`);
        await writeContext(client, JOB);
        // Each row in turn, until one has nothing else holding it (a reference from another table).
        const { rows: keys } = await client.query<{ key: string }>(
          `select ctid::text as key from ${table}`,
        );
        let last: Refusal | null = null;
        for (const { key } of keys) {
          await client.query('savepoint one');
          try {
            const removed = await changed(client, `delete from ${table} where ctid = $1::tid`, [
              key,
            ]);
            await client.query('release savepoint one');
            return removed;
          } catch (error) {
            await client.query('rollback to savepoint one');
            const { code, constraint } = error as { code?: string; constraint?: string };
            last = { code, constraint };
            if (code === '23514') return last;
          }
        }
        return last ?? 0;
      } finally {
        await client.query('rollback');
      }
    });
  }

  test.each(['sync_write', 'contact_reply', 'location_proposal', 'survey_response'])(
    'app_rw does not remove a row of %s under retention, and the worker’s session does',
    async (table) => {
      const refused = await removeOne(table, 'app_rw');
      expect(typeof refused === 'object' ? refused.code : refused).toBe('23514');
      // The control: the worker's session, given the same right, removes one.
      expect(await removeOne(table, 'worker_rw')).toBe(1);
    },
    LONG_TIMEOUT,
  );
});
