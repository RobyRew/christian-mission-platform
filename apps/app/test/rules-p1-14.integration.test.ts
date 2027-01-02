/**
 * The rules of the template editor of `app` that need the database (docs/hardening.md, P1-14 part 2c): the
 * audit entry of a save and of a reset, the refusals of a reset, a season that does not exist, the
 * level that applies in the list, the editor's form and version, and the page's draw of a refused save
 * whose version is no longer current. The database is this file's own, with invented people and seasons
 * written through the superuser; the actor is the system admin of the access harness, acting through
 * `asStaff` as the page does.
 */
import { createPool, withClient } from '@platform/db/client';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { EmailError } from '@platform/email/errors';
import type { TemplateSettings } from '@platform/email/templates/render';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { performPost } from '../src/components/email-templates/actions.ts';
import { loadEditor, loadList } from '../src/components/email-templates/load.ts';
import { emailPage } from '../src/components/email-templates/page.ts';
import {
  ORGANISATION_LEVEL,
  ORGANISATION_STAND,
  type Level,
} from '../src/components/email-templates/paths.ts';
import { NoAddress, TemplateNotFound } from '../src/components/email-templates/refusal.ts';
import { sendOne } from '../src/components/email-templates/send.ts';
import { asStaff, type StaffRequest } from '../src/staff.ts';

const LONG_TIMEOUT = 90_000;
const SEASON_ONE = '5eed0014-0000-4000-8000-000000000e01';
const SEASON_TWO = '5eed0014-0000-4000-8000-000000000e02';
const MISSING_SEASON = '5eed0014-0000-4000-8000-000000000eff';
const ALLOWED_ORIGINS = ['https://app.example.org', 'https://www.example.org'];

const SETTINGS: TemplateSettings = {
  orgName: 'Example Mission',
  allowedOrigins: ALLOWED_ORIGINS,
  appOrigin: 'https://app.example.org',
};

const admin = (() => {
  const persona = PERSONAS.find((each) => each.name === 'system admin');
  const actor = persona === undefined ? undefined : actorOf(persona);
  if (actor === undefined) throw new Error('The harness has no system admin');
  return actor;
})();

const seasonLevel = (season: string): Level => ({ kind: 'season', season });

let database: MigratedDatabase;
let app: pg.Pool;

async function superuser(text: string, values: unknown[] = []): Promise<pg.QueryResult> {
  return withClient(database.urls.admin, (client) => client.query(text, values));
}

beforeAll(async () => {
  database = await migratedDatabase();
  app = createPool(database.urls.app, 4);
  await superuser(
    `insert into person (id, given_name, family_name, source) values ($1, 'Admin', 'Example', 'staff')`,
    [admin.person],
  );
  await superuser(
    `insert into season (id, slug, name, time_zone) values
       ($1, 'example-season-one', '{"en": "Example Season One"}', 'Europe/Bucharest'),
       ($2, 'example-season-two', '{"en": "Example Season Two"}', 'Europe/Madrid')`,
    [SEASON_ONE, SEASON_TWO],
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await database.drop();
}, LONG_TIMEOUT);

beforeEach(async () => {
  await superuser('delete from email_template');
});

const WORDS = {
  'heading.en': 'Heading in English',
  'paragraphs.0.en': 'First paragraph of the words',
  'action.en': 'Label in English',
};

function post(
  level: Level,
  key: 'application.accepted' | 'application.declined' | 'application.in_review',
  fields: Record<string, string>,
) {
  return asStaff(app, admin, 'seasons.manage', (client) =>
    performPost(client, {
      level,
      key,
      form: new URLSearchParams(fields),
      personId: admin.person,
      allowedOrigins: ALLOWED_ORIGINS,
    }),
  );
}

const save = (
  level: Level,
  key: 'application.accepted' | 'application.declined' | 'application.in_review',
  extra: Record<string, string> = {},
) => post(level, key, { action: 'save', ...WORDS, ...extra });

async function stored(level: Level, key: string): Promise<{ updated: string } | undefined> {
  const season = level.kind === 'season' ? level.season : null;
  const result = await superuser(
    `select to_char(date_trunc('milliseconds', updated_at) at time zone 'UTC',
                    'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as updated
       from email_template where key = $1 and season_id is not distinct from $2::uuid`,
    [key, season],
  );
  return (result.rows as { updated: string }[])[0];
}

interface Audit {
  action: string;
  entity: string;
  entity_id: string | null;
  fields: string[];
  everything: string;
}

/** The audit entries of the template editor that `work` writes. */
async function auditOf(work: () => Promise<unknown>): Promise<Audit[]> {
  const before = await superuser('select coalesce(max(id), 0)::int as id from audit_event');
  const last = (before.rows as { id: number }[])[0]?.id ?? 0;
  await work();
  const rows = await superuser(
    `select a.action, a.entity, a.entity_id, a.fields, to_jsonb(a)::text as everything
       from audit_event a where a.id > $1 and a.entity like 'email_template.%' order by a.id`,
    [last],
  );
  return rows.rows as Audit[];
}

describe('one audit entry per save and per reset, naming the key and the season and holding no text', () => {
  test('a save at the organisation writes one entry: entityId none, fields the parts, no text', async () => {
    const entries = await auditOf(() => save(ORGANISATION_LEVEL, 'application.accepted'));
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      action: 'email_template.save',
      entity: 'email_template.application.accepted',
      entity_id: null,
      fields: ['heading', 'paragraphs', 'action'],
    });
    for (const text of Object.values(WORDS)) expect(entries[0]?.everything).not.toContain(text);
  });

  test("a save at a season's level has the season's id as the entity's id", async () => {
    const entries = await auditOf(() =>
      save(seasonLevel(SEASON_ONE), 'application.declined', { 'action.en': 'Open the page' }),
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      action: 'email_template.save',
      entity: 'email_template.application.declined',
      entity_id: SEASON_ONE,
    });
  });

  test('a confirmed reset writes one entry with the season as the entity id; a question and a refusal write none', async () => {
    await save(seasonLevel(SEASON_ONE), 'application.accepted');
    const version = (await stored(seasonLevel(SEASON_ONE), 'application.accepted'))?.updated ?? '';
    expect(version).not.toBe('');

    const asked = await auditOf(async () => {
      const outcome = await post(seasonLevel(SEASON_ONE), 'application.accepted', {
        action: 'reset',
        expected: version,
      });
      expect(outcome).toEqual({ confirm: 'reset', expected: version });
    });
    expect(asked).toEqual([]);
    expect(await stored(seasonLevel(SEASON_ONE), 'application.accepted')).toBeDefined();

    const done = await auditOf(() =>
      post(seasonLevel(SEASON_ONE), 'application.accepted', {
        action: 'reset',
        expected: version,
        confirm: 'yes',
      }),
    );
    expect(done).toHaveLength(1);
    expect(done[0]).toMatchObject({
      action: 'email_template.reset',
      entity: 'email_template.application.accepted',
      entity_id: SEASON_ONE,
    });
    expect(await stored(seasonLevel(SEASON_ONE), 'application.accepted')).toBeUndefined();
  });
});

describe('a reset without expected is refused as stale; without confirm=yes it only asks', () => {
  test('without expected the words stay and the refusal is EmailError invalid stale, even with confirm=yes', async () => {
    await save(ORGANISATION_LEVEL, 'application.accepted');
    const attempt = post(ORGANISATION_LEVEL, 'application.accepted', {
      action: 'reset',
      confirm: 'yes',
    });
    await expect(attempt).rejects.toBeInstanceOf(EmailError);
    await expect(attempt).rejects.toMatchObject({ code: 'invalid', field: 'stale' });
    expect(await stored(ORGANISATION_LEVEL, 'application.accepted')).toBeDefined();
  });

  test('with the stored version and no confirm it asks and removes nothing; the confirmed one removes (the control)', async () => {
    await save(ORGANISATION_LEVEL, 'application.accepted');
    const version = (await stored(ORGANISATION_LEVEL, 'application.accepted'))?.updated ?? '';

    for (const confirm of [{}, { confirm: 'no' }, { confirm: 'YES' }]) {
      const outcome = await post(ORGANISATION_LEVEL, 'application.accepted', {
        action: 'reset',
        expected: version,
        ...confirm,
      });
      expect(outcome).toEqual({ confirm: 'reset', expected: version });
    }
    expect(await stored(ORGANISATION_LEVEL, 'application.accepted')).toBeDefined();

    const done = await post(ORGANISATION_LEVEL, 'application.accepted', {
      action: 'reset',
      expected: version,
      confirm: 'yes',
    });
    expect(done).toEqual({ done: 'reset' });
    expect(await stored(ORGANISATION_LEVEL, 'application.accepted')).toBeUndefined();
  });
});

describe('a post for a season that does not exist is 404 before any write', () => {
  test('save and reset at a missing season throw TemplateNotFound and leave no row and no entry', async () => {
    const entries = await auditOf(async () => {
      await expect(
        save(seasonLevel(MISSING_SEASON), 'application.accepted'),
      ).rejects.toBeInstanceOf(TemplateNotFound);
      await expect(
        post(seasonLevel(MISSING_SEASON), 'application.accepted', {
          action: 'reset',
          expected: '2026-01-02T03:04:05.678Z',
          confirm: 'yes',
        }),
      ).rejects.toBeInstanceOf(TemplateNotFound);
    });
    expect(entries).toEqual([]);
    const rows = await superuser('select count(*)::int as n from email_template');
    expect(rows.rows).toEqual([{ n: 0 }]);

    // The control: the same save at a season that exists is written.
    await save(seasonLevel(SEASON_ONE), 'application.accepted');
    expect(await stored(seasonLevel(SEASON_ONE), 'application.accepted')).toBeDefined();
  });
});

describe('loadList applies season over organisation over default per key', () => {
  const KEYS = [
    'application.received',
    'application.in_review',
    'application.accepted',
    'application.declined',
  ] as const;

  test('a season sees its own words, else the organisation, else the default', async () => {
    await save(ORGANISATION_LEVEL, 'application.in_review');
    await save(ORGANISATION_LEVEL, 'application.accepted');
    await save(seasonLevel(SEASON_ONE), 'application.accepted');
    await save(seasonLevel(SEASON_ONE), 'application.declined');

    const list = await asStaff(app, admin, 'seasons.manage', (client) =>
      loadList(client, seasonLevel(SEASON_ONE), KEYS),
    );
    expect(list.season?.id).toBe(SEASON_ONE);
    expect(list.rows.map((row) => [row.key, row.applies, row.seasons])).toEqual([
      ['application.received', 'default', []],
      ['application.in_review', 'organisation', []],
      ['application.accepted', 'season', []],
      ['application.declined', 'season', []],
    ]);

    const other = await asStaff(app, admin, 'seasons.manage', (client) =>
      loadList(client, seasonLevel(SEASON_TWO), KEYS),
    );
    expect(other.rows.map((row) => [row.key, row.applies])).toEqual([
      ['application.received', 'default'],
      ['application.in_review', 'organisation'],
      ['application.accepted', 'organisation'],
      ['application.declined', 'default'],
    ]);
  });

  test('at the organisation it names the seasons with their own words for each key', async () => {
    await save(ORGANISATION_LEVEL, 'application.accepted');
    await save(seasonLevel(SEASON_ONE), 'application.accepted');
    await save(seasonLevel(SEASON_TWO), 'application.accepted');
    await save(seasonLevel(SEASON_ONE), 'application.declined');

    const list = await asStaff(app, admin, 'seasons.manage', (client) =>
      loadList(client, ORGANISATION_LEVEL, KEYS),
    );
    expect(list.season).toBeUndefined();
    const names = list.rows.map((row) => [
      row.key,
      row.applies,
      row.seasons.map(({ en }) => en).sort(),
    ]);
    expect(names).toEqual([
      ['application.received', 'default', []],
      ['application.in_review', 'default', []],
      ['application.accepted', 'organisation', ['Example Season One', 'Example Season Two']],
      ['application.declined', 'default', ['Example Season One']],
    ]);
  });
});

describe('loadEditor draws the form from the level, else the level below; expected is the own version only', () => {
  const editor = (level: Level) =>
    asStaff(app, admin, 'seasons.manage', (client) =>
      loadEditor(client, level, 'application.accepted', SETTINGS),
    );

  test("a season with no words of its own is drawn from the organisation's, with no version to carry", async () => {
    await save(ORGANISATION_LEVEL, 'application.accepted', {
      'heading.en': 'Heading of the organisation',
    });

    const page = await editor(seasonLevel(SEASON_ONE));
    expect(page.own).toBeUndefined();
    expect(page.applies).toBe('organisation');
    expect(page.below).toBe('organisation');
    expect(page.values['heading.en']).toBe('Heading of the organisation');
    expect(page.expected).toBe('');
  });

  test("a season's own words are drawn, with their own version; the organisation's apply below them", async () => {
    await save(ORGANISATION_LEVEL, 'application.accepted', {
      'heading.en': 'Heading of the organisation',
    });
    await save(seasonLevel(SEASON_ONE), 'application.accepted', {
      'heading.en': 'Heading of the season',
    });

    const page = await editor(seasonLevel(SEASON_ONE));
    const own = await stored(seasonLevel(SEASON_ONE), 'application.accepted');
    const org = await stored(ORGANISATION_LEVEL, 'application.accepted');
    expect(page.applies).toBe('season');
    expect(page.below).toBe('organisation');
    expect(page.values['heading.en']).toBe('Heading of the season');
    expect(page.expected).toBe(own?.updated);
    expect(page.expected).not.toBe('');
    expect(org).toBeDefined();
  });

  test('with no words at any level the form is drawn from the defaults and carries no version', async () => {
    const page = await editor(ORGANISATION_LEVEL);
    expect(page.applies).toBe('default');
    expect(page.expected).toBe('');
    expect(page.values['heading.en']).not.toBe('');
    expect(page.values['heading.en']).not.toBe('Heading in English');
  });
});

describe('a refused save whose posted version is not the current one is drawn as stale, what was typed beside it', () => {
  const KEY_PATH = 'https://app.example.org/admin/email-templates/application.accepted';

  async function submit(fields: Record<string, string>) {
    const body = new URLSearchParams(fields).toString();
    const request = new Request(KEY_PATH, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'content-length': String(Buffer.byteLength(body)),
      },
      body,
    });
    const astro = {
      locals: {
        requestId: 'example-request',
        services: () => ({ pool: app }),
        settings: {
          organisation: 'Example Mission',
          origin: 'https://app.example.org',
          webOrigin: 'https://www.example.org',
        },
        seeOther: undefined,
      },
      request,
      url: new URL(KEY_PATH),
      response: { status: 200 },
    };
    const staff = { actor: admin } as unknown as StaffRequest;
    const result = await emailPage(
      astro as unknown as Parameters<typeof emailPage>[0],
      staff,
      ORGANISATION_STAND,
      { named: 'application.accepted', page: 'templates.editor' },
    );
    return { result, status: astro.response.status };
  }

  test('an old version is 409 with the posted values dropped; the current version is 422 with them kept', async () => {
    await save(ORGANISATION_LEVEL, 'application.accepted');
    const current = (await stored(ORGANISATION_LEVEL, 'application.accepted'))?.updated ?? '';

    const old = await submit({
      action: 'save',
      'heading.en': '',
      'paragraphs.0.en': 'Words typed meanwhile',
      expected: '2020-01-01T00:00:00.000Z',
    });
    expect(old.status).toBe(409);
    expect(old.result).toMatchObject({
      kind: 'draw',
      refusal: { kind: 'stale', status: 409 },
      posted: undefined,
      typed: { 'paragraphs.0.en': 'Words typed meanwhile' },
    });

    const fresh = await submit({
      action: 'save',
      'heading.en': '',
      'paragraphs.0.en': 'Words typed meanwhile',
      expected: current,
    });
    expect(fresh.status).toBe(422);
    expect(fresh.result).toMatchObject({ kind: 'draw', refusal: { kind: 'invalid', status: 422 } });
    expect(
      fresh.result.kind === 'draw' ? fresh.result.posted?.['paragraphs.0.en'] : undefined,
    ).toBe('Words typed meanwhile');
  });
});

// docs/slices/P1-22.md, section 3.9: "Send me one", written by the role of the app under the guard of the page.
describe('an email sent to try goes to the confirmed address of whoever asks, and to nobody else', () => {
  const send = (fields: Record<string, string> = WORDS) =>
    asStaff(app, admin, 'seasons.manage', async (client) =>
      sendOne(client, {
        page: await loadEditor(client, ORGANISATION_LEVEL, 'application.accepted', SETTINGS),
        form: new URLSearchParams(fields),
        language: 'en',
        settings: SETTINGS,
        person: admin.person,
      }),
    );
  const queued = async () =>
    (
      await superuser(
        `select kind, recipient, body_text as text from email_outbox where kind = 'template.test'`,
      )
    ).rows as { kind: string; recipient: string; text: string }[];

  test('none is queued while the address is not confirmed; one is, and recorded without its words, once it is', async () => {
    await superuser('insert into person_contact (person_id, email) values ($1, $2)', [
      admin.person,
      'admin@example.org',
    ]);
    await expect(send()).rejects.toBeInstanceOf(NoAddress);
    expect(await queued()).toEqual([]);

    await superuser('update person_contact set verified_at = now() where person_id = $1', [
      admin.person,
    ]);
    const entries = await auditOf(async () => {
      await expect(send()).resolves.toBe('admin@example.org');
    });
    const [message, ...others] = await queued();
    expect(others).toEqual([]);
    expect(message).toMatchObject({ kind: 'template.test', recipient: 'admin@example.org' });
    expect(message?.text).toContain('First paragraph of the words');
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      action: 'email_template.test',
      entity: 'email_template.application.accepted',
      fields: [],
    });
    for (const text of [...Object.values(WORDS), 'admin@example.org']) {
      expect(entries[0]?.everything).not.toContain(text);
    }
    // What was sent was not saved.
    expect(await stored(ORGANISATION_LEVEL, 'application.accepted')).toBeUndefined();
  });
});
