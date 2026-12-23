/**
 * The rules of P3-02 that live in the app (docs/hardening.md, "The rules their builders named", P3-02): the
 * post of a new expense that names a capture (apps/app/src/components/finance/actions.ts), the portal's
 * loader of that capture (load.ts), and the endpoints of receipts (receipts.ts), asked of the seeded
 * database as `app_rw` for the actors of the access harness moved onto the seed's season and teams, with the
 * private store on a directory of its own. Names are invented.
 */
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { APIContext } from 'astro';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import type { Actor } from '@platform/core/access/authorize';
import { originalKey, variantKey } from '@platform/media/assets';
import { directoryStore } from '@platform/media/store';
import { recordCapture } from '@platform/season/finance/receipts';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { createPool, withClient } from '../../../packages/db/src/client.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { performNewExpense } from '../src/components/finance/actions.ts';
import { loadTeamNewExpense } from '../src/components/finance/load.ts';
import {
  receiveCapture,
  receiveReceiptPhoto,
  RECEIPT_UPLOAD_MAX_BYTES,
  serveReceipt,
} from '../src/components/finance/receipts.ts';
import { asStaff } from '../src/staff.ts';
import { UPLOAD_BUCKET } from '../src/upload.ts';

const LONG_TIMEOUT = 60_000;

let database: MigratedDatabase;
let pool: pg.Pool;
let root: string;
let privateRoot: string;

let season: string;
let north: string;
let riverside: string;
let leader: string;
let northExpenseByOther: string;

async function rows<T>(text: string, values: unknown[] = []): Promise<T[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query(text, values)).rows as T[],
  );
}

async function value(text: string, values: unknown[] = []): Promise<string> {
  const [row] = await rows<{ value: string }>(text, values);
  if (row === undefined) throw new Error('The statement the test relies on returned no row');
  return row.value;
}

/** The harness's actor of a persona, held in the seed's place instead of the harness's invented one. */
function actorAs(
  name: string,
  person: string,
  scope: Actor['assignments'][number]['scope'],
): Actor {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no actor ${name}`);
  return { ...actor, person, assignments: actor.assignments.map((each) => ({ ...each, scope })) };
}

const leaderActor = (): Actor =>
  actorAs('team leader of team A', leader, { type: 'team', id: north, season });

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  root = await mkdtemp(join(tmpdir(), 'app-rules-p3-02-'));
  privateRoot = join(root, 'private');
  await mkdir(privateRoot);
  await mkdir(join(root, 'public'));
  // The stores of `app` (src/stores.ts) are read from these settings at their first use.
  process.env['FILES_PRIVATE_DIR'] = privateRoot;
  process.env['FILES_PUBLIC_DIR'] = join(root, 'public');
  pool = createPool(database.urls.app, 4);
  season = await value(`select id::text as value from season where slug = 'summer-camps-2027'`);
  const team = (name: string): Promise<string> =>
    value(`select id::text as value from team where season_id = $1 and name = $2`, [season, name]);
  north = await team('Example Village North');
  riverside = await team('Example Riverside');
  leader = await value(
    `select person_id::text as value from team_member where team_id = $1 and function = 'leader'`,
    [north],
  );
  const other = await value(
    `select person_id::text as value from team_member where team_id = $1 and function = 'leader'`,
    [riverside],
  );
  northExpenseByOther = await value(
    `insert into expense (season_id, team_id, author_id, state) values ($1, $2, $3, 'draft')
     returning id::text as value`,
    [season, north, other],
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await pool.end();
  await database.drop();
  await rm(root, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------------------------------------
// Captures and the new expense
// ---------------------------------------------------------------------------------------------------------

/** A capture of `team` by `leader`, a code alone, written as the endpoint writes one. */
function capture(): Promise<string> {
  return asStaff(pool, leaderActor(), 'expenses.enter', (client) =>
    recordCapture(client, {
      season,
      team: north,
      asset: null,
      code: 'EXAMPLE-CODE',
      answer: { reader: 'none', raw: null, proposal: {} },
    }),
  );
}

const expenseForm = (extra: Record<string, string>): URLSearchParams =>
  new URLSearchParams({
    action: 'expense.draft',
    amount: '20',
    currency: 'MDL',
    spentOn: '2026-07-01',
    category: 'ca7e0000-0000-4000-8000-000000000001',
    merchant: 'Example Shop',
    document: 'invoice',
    paidFrom: 'own',
    note: '',
    ...extra,
  });

const enter = (form: URLSearchParams): Promise<{ done: string; id: string }> =>
  asStaff(pool, leaderActor(), 'expenses.enter', (client) =>
    performNewExpense(client, { season: null, team: north }, form),
  );

const joinedTo = (id: string): Promise<string> =>
  value(
    `select coalesce(expense_id::text, 'none') as value from receipt_extraction where id = $1`,
    [id],
  );

describe('a capture on the new-expense post joins that expense, never with a correcting entry', () => {
  test('a new expense that names a capture joins it', async () => {
    const id = await capture();
    const entered = await enter(expenseForm({ capture: id }));
    expect(entered.done).toBe('expense.draft');
    expect(await joinedTo(id)).toBe(entered.id);
  });

  test('a correcting entry that names a capture leaves it unjoined', async () => {
    const original = await value(
      `select id::text as value from expense
        where team_id = $1 and state = 'accepted' and corrects is null limit 1`,
      [north],
    );
    const id = await capture();
    const entered = await enter(expenseForm({ capture: id, corrects: original, amount: '-5' }));
    expect(entered.done).toBe('expense.correct');
    expect(await joinedTo(id)).toBe('none');
  });
});

describe('the portal reads only captures of the team in the address', () => {
  test('a capture of the team is read; one of the same person for another team is not_found', async () => {
    const own = await capture();
    const page = await loadTeamNewExpense(pool, leaderActor(), north, null, own);
    expect(page.capture?.id).toBe(own);

    const elsewhere = await value(
      `insert into receipt_extraction (season_id, team_id, captured_by, code_text)
       values ($1, $2, $3, 'EXAMPLE-CODE') returning id::text as value`,
      [season, riverside, leader],
    );
    await expect(
      loadTeamNewExpense(pool, leaderActor(), north, null, elsewhere),
    ).rejects.toMatchObject({ code: 'not_found' });
  });
});

// ---------------------------------------------------------------------------------------------------------
// Serving a photograph
// ---------------------------------------------------------------------------------------------------------

/** A context that holds what the receipt endpoints read of one. */
function contextOf(request: Request): APIContext {
  return {
    request,
    url: new URL(request.url),
    locals: { services: () => ({ pool }), requestId: 'example-request', seeOther: undefined },
  } as unknown as APIContext;
}

const WEBP_BYTES = new TextEncoder().encode('Example WebP copy');
const PDF_BYTES = new TextEncoder().encode('%PDF-1.4\nExample receipt\n');

type PhotoKind = 'pending-image' | 'ready-image' | 'pdf';

/** A photograph of an expense of `team`, its file in the store and its row written outside every context. */
async function addPhoto(kind: PhotoKind, team: string = north): Promise<string> {
  const store = directoryStore(privateRoot);
  const expense = await value(
    `insert into expense (season_id, team_id, author_id, state) values ($1, $2, $3, 'draft')
     returning id::text as value`,
    [season, team, leader],
  );
  const hash = `encode(sha256(gen_random_uuid()::text::bytea), 'hex')`;
  const asset = await value(
    kind === 'pdf'
      ? `insert into media_asset (kind, content_type, hash, byte_size, state, uploaded_by)
         values ('pdf', 'application/pdf', ${hash}, 1, 'ready', $1) returning id::text as value`
      : kind === 'ready-image'
        ? `insert into media_asset (kind, content_type, hash, byte_size, state, uploaded_by, width, height, variants)
           values ('image', 'image/png', ${hash}, 1, 'ready', $1, 800, 600,
                   '[{"format":"webp","width":800,"height":600,"bytes":17}]'::jsonb)
           returning id::text as value`
        : `insert into media_asset (kind, content_type, hash, byte_size, state, uploaded_by)
           values ('image', 'image/png', ${hash}, 1, 'pending', $1) returning id::text as value`,
    [leader],
  );
  // The original is stored for each; the copy of an image only when it is made.
  await store.put(
    originalKey(asset),
    kind === 'pdf' ? PDF_BYTES : new TextEncoder().encode('original'),
    kind === 'pdf' ? 'application/pdf' : 'image/png',
  );
  if (kind === 'ready-image') {
    await store.put(variantKey(asset, 800, 'webp'), WEBP_BYTES, 'image/webp');
  }
  return value(
    `insert into receipt_file (season_id, team_id, expense_id, asset_id, added_by)
     values ($1, $2, $3, $4, $5) returning id::text as value`,
    [season, team, expense, asset, leader],
  );
}

const serve = (receipt: string, team?: string): Promise<Response> =>
  serveReceipt(contextOf(new Request('http://localhost/receipt')), {
    route: '/example',
    actor: leaderActor(),
    receipt,
    team,
  });

describe('an image is served only as its WebP copy (404 until made); a PDF is served as itself', () => {
  test('an image with its copy is served as the copy, not as the original', async () => {
    const response = await serve(await addPhoto('ready-image'));
    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(WEBP_BYTES);
  });

  test('an image whose copy is not made yet is 404, though its original is stored', async () => {
    expect((await serve(await addPhoto('pending-image'))).status).toBe(404);
  });

  test('a PDF is served as its own bytes', async () => {
    const response = await serve(await addPhoto('pdf'));
    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(PDF_BYTES);
  });
});

describe('the portal serves only photographs of the team in the address', () => {
  test('a photograph of the team is served; the same photograph under another team is 404', async () => {
    const receipt = await addPhoto('pdf');
    expect((await serve(receipt, north)).status).toBe(200);
    expect((await serve(receipt, riverside)).status).toBe(404);
  });
});

// ---------------------------------------------------------------------------------------------------------
// The order of an upload
// ---------------------------------------------------------------------------------------------------------

/** A post of `fields` as a form, with the length it declares; `type` and `length` may be overridden. */
async function post(
  fields: Record<string, string | Blob>,
  override: { type?: string; length?: number } = {},
): Promise<Request> {
  const form = new FormData();
  for (const [name, each] of Object.entries(fields)) {
    if (typeof each === 'string') form.set(name, each);
    else form.set(name, each, 'photo.pdf');
  }
  const encoded = new Response(form);
  const body = new Uint8Array(await encoded.arrayBuffer());
  return new Request('http://localhost/receipts', {
    method: 'POST',
    headers: {
      'content-type': override.type ?? encoded.headers.get('content-type') ?? '',
      'content-length': String(override.length ?? body.byteLength),
    },
    body,
  });
}

const drain = (person: string): void => {
  for (let each = 0; each < 40; each += 1) UPLOAD_BUCKET.take(person);
};

const intake = (person: string, request: Request): Promise<Response> =>
  receiveCapture(contextOf(request), {
    route: '/example',
    actor: actorAs('team leader of team A', person, { type: 'team', id: north, season }),
    place: () => ({ season, team: north }),
    back: '/portal/new',
    next: '/portal/new',
  });

describe('upload order: cap 413, media type 415, per-person limit 429, then storing', () => {
  test('a body over the cap is 413 before its media type or the person’s limit is asked', async () => {
    const person = crypto.randomUUID();
    drain(person);
    const request = await post(
      { code: 'EXAMPLE-CODE' },
      { type: 'text/plain', length: RECEIPT_UPLOAD_MAX_BYTES + 1 },
    );
    expect((await intake(person, request)).status).toBe(413);
  });

  test('a body inside the cap that is no form is 415 before the person’s limit is asked', async () => {
    const person = crypto.randomUUID();
    drain(person);
    const request = await post({ code: 'EXAMPLE-CODE' }, { type: 'application/json' });
    expect((await intake(person, request)).status).toBe(415);
  });

  test('a form from a person over their limit is 429', async () => {
    const person = crypto.randomUUID();
    drain(person);
    expect((await intake(person, await post({ code: 'EXAMPLE-CODE' }))).status).toBe(429);
  });

  test('the same form from a person within their limit is stored: 303 to the form it fills', async () => {
    const response = await intake(leader, await post({ code: 'EXAMPLE-CODE' }));
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toMatch(/[?&]capture=[0-9a-f-]{36}/);
  });
});

describe('a stored file whose row is refused is deleted', () => {
  const upload = async (expense: string): Promise<Response> =>
    receiveReceiptPhoto(contextOf(await post({ photo: new Blob([PDF_BYTES]) })), {
      route: '/example',
      actor: leaderActor(),
      expense,
      back: '/portal/expense',
    });
  const assetsOf = (): Promise<string> =>
    value(`select count(*)::text as value from media_asset where uploaded_by = $1`, [leader]);

  test('a photograph for an own draft is kept; one for another author’s expense is refused and its file removed', async () => {
    const own = await value(
      `insert into expense (season_id, team_id, author_id, state) values ($1, $2, $3, 'draft')
       returning id::text as value`,
      [season, north, leader],
    );
    const before = Number(await assetsOf());
    const kept = await upload(own);
    expect(kept.headers.get('location')).toContain('done=receipt.add');
    expect(Number(await assetsOf())).toBe(before + 1);

    const refused = await upload(northExpenseByOther);
    expect(refused.headers.get('location')).toContain('error=receipt.not_yours');
    expect(Number(await assetsOf())).toBe(before + 1);
  });
});
