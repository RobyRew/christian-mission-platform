/**
 * The photographs of receipts and what was read of them (docs/slices/P3-02.md, FIN-07). A capture is made
 * in a context made for `expenses.enter` that reaches the team or the season: a photograph already in the
 * private store and the code's text; it is read back by its maker alone until an expense is entered from it,
 * when the photograph and the capture join that expense. The reading service, when one is on, is asked by the
 * worker after the capture is kept, and its answer written on the capture (`beginReading`, `endReading`). A
 * photograph is added to an expense by its author while it is revised. What a capture fills in the form of a new expense
 * is decided here, the code first, then the register's remembered merchant, then the reading service. Every
 * function runs in its caller's transaction and sends raw SQL with bound values only.
 */
import { isId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { enqueue, RECEIPT_READING_JOB } from '@platform/db/queue';
import { recordAccess, recordChange } from '@platform/db/records';

import { FinanceError, refusing } from './errors.ts';
import { type ExpenseField } from './expenses.ts';
import { amountInput, rowsOf } from './money.ts';
import { CODE_TEXT_MOST, type CodeFields, codeFieldsOf, parseReceiptCode } from './receipt-code.ts';
import { LOW_CONFIDENCE, type ReaderAnswer, type ReaderProposal, readProposal } from './reader.ts';

/** The most photographs an expense has, as 0051_receipts.sql holds it. */
export const RECEIPT_PHOTOS_MOST = 6;

// eslint-disable-next-line no-control-regex -- control characters are what a code's text may not hold
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/**
 * The code's text a form gives: trimmed, one line of at most 2000 characters, or nothing when it is empty.
 * `invalid` on `code` otherwise.
 */
export function readCodeText(value: unknown): string | null {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text === '') return null;
  if (Array.from(text).length > CODE_TEXT_MOST || CONTROL.test(text)) {
    throw new FinanceError('invalid', ['code']);
  }
  return text;
}

/** A photograph of a receipt as a page lists it. */
export interface ReceiptPhoto {
  id: string;
  /** The expense it joined; none while it is a capture's alone. */
  expense: string | null;
  kind: 'image' | 'pdf';
  contentType: string;
  /** An image whose copies the pipeline made; a PDF always is. */
  ready: boolean;
  addedBy: string;
  createdAt: Date;
}

/** What was read of a receipt. */
export interface Capture {
  id: string;
  season: string;
  team: string | null;
  photo: ReceiptPhoto | null;
  capturedBy: string;
  /** The code's raw text as it was decoded or typed. */
  codeText: string | null;
  /** What a recognised code filled; nothing for an unrecognised one or none. */
  code: CodeFields | null;
  /** The reader that read it, as it was then. */
  reader: string;
  proposal: ReaderProposal;
  /** Whether the reading service is still expected to answer. */
  waiting: boolean;
  /** The reading service was asked and gave nothing: it failed, came too late, or saw no field. */
  unread: boolean;
  /** The merchant confirmed before for the code's register. */
  remembered: string | null;
  expense: string | null;
  createdAt: Date;
}

interface PhotoSqlRow {
  id: string;
  expense: string | null;
  kind: 'image' | 'pdf';
  content_type: string;
  state: string;
  added_by: string;
  created_at: Date;
}

const PHOTO_SELECT = `
  select f.id::text as id, f.expense_id::text as expense, a.kind, a.content_type, a.state,
         f.added_by::text as added_by, f.created_at
    from receipt_file f
    join media_asset a on a.id = f.asset_id`;

function photoOf(row: PhotoSqlRow): ReceiptPhoto {
  return {
    id: row.id,
    expense: row.expense,
    kind: row.kind,
    contentType: row.content_type,
    ready: row.kind === 'pdf' || row.state === 'ready',
    addedBy: row.added_by,
    createdAt: row.created_at,
  };
}

interface CaptureSqlRow {
  id: string;
  season: string;
  team: string | null;
  file: string | null;
  captured_by: string;
  code_text: string | null;
  code_fields: unknown;
  reader: string;
  proposed: unknown;
  waiting: boolean;
  reading: string;
  remembered: string | null;
  expense: string | null;
  created_at: Date;
}

/**
 * A reading is expected for two minutes after its capture: a worker that is stopped, or a photograph behind
 * many others, leaves nobody waiting. An answer that comes later still fills the form when it is opened again.
 */
const WAITING = `(x.reading in ('asked', 'reading') and x.expense_id is null
                  and x.created_at > now() - interval '2 minutes')`;

const CAPTURE_SELECT = `
  select x.id::text as id, x.season_id::text as season, x.team_id::text as team,
         x.file_id::text as file, x.captured_by::text as captured_by, x.code_text, x.code_fields,
         x.reader, x.proposed, ${WAITING} as waiting, x.reading, m.merchant as remembered, x.expense_id::text as expense, x.created_at
    from receipt_extraction x
    left join register_merchant m on m.register = x.code_fields ->> 'register'`;

async function captureOf(client: Queryable, row: CaptureSqlRow): Promise<Capture> {
  const proposal = readProposal(row.proposed);
  let photo: ReceiptPhoto | null = null;
  if (row.file !== null) {
    const [found] = rowsOf<PhotoSqlRow>(
      await client.query(`${PHOTO_SELECT} where f.id = $1`, [row.file]),
    );
    photo = found === undefined ? null : photoOf(found);
  }
  return {
    id: row.id,
    season: row.season,
    team: row.team,
    photo,
    capturedBy: row.captured_by,
    codeText: row.code_text,
    code: codeFieldsOf(row.code_fields),
    reader: row.reader,
    proposal,
    waiting: row.waiting,
    unread: row.reading !== 'none' && !row.waiting && Object.keys(proposal).length === 0,
    remembered: row.remembered,
    expense: row.expense,
    createdAt: row.created_at,
  };
}

/** What a new capture says. */
export interface NewCapture {
  /** The season of a capture for the pot; one for a team is of the team's season. */
  season: string | null;
  /** The team, or null for the season's pot. */
  team: string | null;
  /** The photograph, a private file the person has just uploaded; none when only a code is given. */
  asset: string | null;
  /** The code's text, as `readCodeText` gave it. */
  code: string | null;
  /** Asks the reading service to read the photograph, an image, once the capture is kept. */
  read: boolean;
}

/**
 * Keeps a capture and gives its id: the photograph as a receipt of the team or the season, the code's raw
 * text and what it fills when it is recognised. With `read` its reading is queued in the same transaction,
 * unless the code and the merchant remembered for its register leave the service nothing to fill. Refused: `invalid` on
 * `photo` with neither a photograph nor a code, `not_found` for a team, a season or a file out of reach,
 * `archived`.
 */
export async function recordCapture(client: Queryable, input: NewCapture): Promise<string> {
  if (input.asset === null && input.code === null) throw new FinanceError('invalid', ['photo']);
  if (
    (input.team === null ? !isId(input.season) : !isId(input.team)) ||
    (input.asset !== null && !isId(input.asset))
  ) {
    throw new FinanceError('not_found');
  }
  let file: string | null = null;
  if (input.asset !== null) {
    const [row] = rowsOf<{ id: string }>(
      await refusing(() =>
        client.query(
          `insert into receipt_file (season_id, team_id, asset_id)
           values (coalesce(team_season($2::uuid), $1::uuid), $2, $3)
           returning id::text as id`,
          [input.season, input.team, input.asset],
        ),
      ),
    );
    if (row === undefined) throw new FinanceError('not_found');
    file = row.id;
  }
  const fields = input.code === null ? null : parseReceiptCode(input.code);
  const reads = input.read && file !== null && !(await codeFillsAll(client, fields));
  const [row] = rowsOf<{ id: string }>(
    await refusing(() =>
      client.query(
        `insert into receipt_extraction (season_id, team_id, file_id, code_text, code_fields, reading)
         values (coalesce(team_season($2::uuid), $1::uuid), $2, $3, $4, $5::jsonb, $6)
         returning id::text as id`,
        [
          input.season,
          input.team,
          file,
          input.code,
          fields === null ? null : JSON.stringify(fields),
          reads ? 'asked' : 'none',
        ],
      ),
    ),
  );
  if (row === undefined) throw new FinanceError('not_found');
  await recordChange(client, {
    action: 'receipt.capture',
    entity: 'receipt_extraction',
    entityId: row.id,
    fields: ['file_id', 'code_text', 'code_fields', 'reading'],
  });
  if (reads) await enqueue(client, RECEIPT_READING_JOB, { capture: row.id, step: 'begin' });
  return row.id;
}

/** Whether a recognised code, with the merchant confirmed before for its register, fills every field. */
async function codeFillsAll(client: Queryable, fields: CodeFields | null): Promise<boolean> {
  if (fields === null) return false;
  const known = rowsOf<{ found: number }>(
    await client.query('select 1 as found from register_merchant where register = $1', [
      fields.register,
    ]),
  );
  return known.length > 0;
}

/** Whether the reading of the person's own capture is still expected; `not_found` for any other. */
export async function readingWaits(client: Queryable, id: string, team?: string): Promise<boolean> {
  if (!isId(id)) throw new FinanceError('not_found');
  const [row] = rowsOf<{ waiting: boolean }>(
    await client.query(
      `select ${WAITING} as waiting from receipt_extraction x
        where x.id = $1 and x.expense_id is null and ($2::uuid is null or x.team_id = $2)`,
      [id, team ?? null],
    ),
  );
  if (row === undefined) throw new FinanceError('not_found');
  return row.waiting;
}

/**
 * Begins the reading of a capture in the context of who made it, in the worker, and queues the step that asks
 * the service; false when it is not to be read (0083_receipt_reading.sql, `receipt_reading_begin`): joined
 * meanwhile, asked too long ago, or past the day's most.
 */
export async function beginReading(
  client: Queryable,
  capture: string,
  most: { all: number; person: number },
): Promise<boolean> {
  const [row] = rowsOf<{ begun: boolean }>(
    await client.query('select receipt_reading_begin($1::uuid, $2, $3) as begun', [
      capture,
      most.all,
      most.person,
    ]),
  );
  if (row?.begun !== true) return false;
  await enqueue(client, RECEIPT_READING_JOB, { capture, step: 'read' });
  return true;
}

/** The file of the photograph of a capture that is being read; nothing for any other. */
export async function readingPhoto(
  client: Queryable,
  capture: string,
): Promise<string | undefined> {
  const [row] = rowsOf<{ asset: string | null }>(
    await client.query('select receipt_reading_photo($1::uuid)::text as asset', [capture]),
  );
  return row?.asset ?? undefined;
}

/**
 * Ends the reading begun, with the service's answer or, without one, as failed. False when the capture joined
 * an expense meanwhile: the person entered their own values, and nothing is written.
 */
export async function endReading(
  client: Queryable,
  capture: string,
  answer: ReaderAnswer | null,
): Promise<boolean> {
  const [row] = rowsOf<{ written: boolean }>(
    await client.query(
      'select receipt_reading_end($1::uuid, $2, $3::jsonb, $4::jsonb) as written',
      [
        capture,
        answer?.reader ?? 'none',
        answer === null ? null : JSON.stringify(answer.raw),
        JSON.stringify(readProposal(answer?.proposal ?? {})),
      ],
    ),
  );
  if (row?.written !== true) return false;
  await recordChange(client, {
    action: 'receipt.read',
    entity: 'receipt_extraction',
    entityId: capture,
    fields: answer === null ? ['reading'] : ['reading', 'reader', 'reader_answer', 'proposed'],
  });
  return true;
}

/**
 * A capture the context reads and that no expense was entered from yet: its maker's own. `not_found` for
 * any other. The reading is recorded.
 */
export async function readCapture(client: Queryable, id: string): Promise<Capture> {
  if (!isId(id)) throw new FinanceError('not_found');
  const [row] = rowsOf<CaptureSqlRow>(
    await client.query(`${CAPTURE_SELECT} where x.id = $1 and x.expense_id is null`, [id]),
  );
  if (row === undefined) throw new FinanceError('not_found');
  await recordAccess(client, {
    kind: 'read',
    subject: 'receipt_extraction',
    filter: { id },
    rowCount: 1,
  });
  return captureOf(client, row);
}

/** Where a filled field came from, as the form says it. */
export type FillSource = 'code' | 'remembered' | 'reader';

/** One field a capture fills in the form of a new expense. */
export interface FilledField {
  field: ExpenseField;
  value: string;
  source: FillSource;
  /** The reader proposed it with a confidence below `LOW_CONFIDENCE`. */
  unsure: boolean;
}

/** What a capture fills in the form of a new expense, one entry a field at most. */
export interface CaptureFill {
  fields: FilledField[];
}

/**
 * The form's values from a capture: a recognised code fills the amount, MDL, the day and a fiscal receipt
 * (07 §2 rule 2); the merchant confirmed before for its register comes next (rule 5); the reading service
 * proposes what is still empty, and a field it is unsure of is marked (07 §3). Nothing is decided here that
 * the person does not see and correct.
 */
export function captureFill(
  capture: Pick<Capture, 'code' | 'proposal' | 'remembered'>,
): CaptureFill {
  const fill: CaptureFill = { fields: [] };
  const put = (
    field: ExpenseField,
    value: string,
    source: FillSource,
    confidence?: number,
  ): void => {
    if (fill.fields.some((each) => each.field === field)) return;
    fill.fields.push({
      field,
      value,
      source,
      unsure: confidence !== undefined && confidence < LOW_CONFIDENCE,
    });
  };
  const { code, proposal, remembered } = capture;
  if (code !== null) {
    put('amount', amountInput(code.amountMinor), 'code');
    put('currency', code.currency, 'code');
    put('spentOn', code.spentOn, 'code');
    put('document', 'fiscal_receipt', 'code');
  }
  if (remembered !== null) put('merchant', remembered, 'remembered');
  if (proposal.merchant !== undefined) {
    put('merchant', proposal.merchant.value, 'reader', proposal.merchant.confidence);
  }
  if (proposal.amountMinor !== undefined) {
    put(
      'amount',
      amountInput(proposal.amountMinor.value),
      'reader',
      proposal.amountMinor.confidence,
    );
  }
  if (proposal.currency !== undefined) {
    put('currency', proposal.currency.value, 'reader', proposal.currency.confidence);
  }
  if (proposal.spentOn !== undefined) {
    put('spentOn', proposal.spentOn.value, 'reader', proposal.spentOn.confidence);
  }
  return fill;
}

/**
 * Joins a capture, and its photograph, to the expense just entered from it, in the same context: the
 * person who captured it is the expense's author, and the place is the same. Refused: `not_found` for a
 * capture out of reach or already joined, `not_yours`, `state`, `full`, `archived`.
 */
export async function confirmCapture(
  client: Queryable,
  input: { capture: string; expense: string },
): Promise<void> {
  if (!isId(input.capture) || !isId(input.expense)) throw new FinanceError('not_found');
  const [row] = rowsOf<{ file: string | null }>(
    await client.query(
      `select file_id::text as file from receipt_extraction where id = $1 and expense_id is null`,
      [input.capture],
    ),
  );
  if (row === undefined) throw new FinanceError('not_found');
  if (row.file !== null) {
    const joined = rowsOf<{ id: string }>(
      await refusing(() =>
        client.query(
          `update receipt_file set expense_id = $2 where id = $1 and expense_id is null
           returning id::text as id`,
          [row.file, input.expense],
        ),
      ),
    );
    if (joined.length !== 1) throw new FinanceError('not_found');
  }
  const joined = rowsOf<{ id: string }>(
    await refusing(() =>
      client.query(
        `update receipt_extraction set expense_id = $2 where id = $1 and expense_id is null
         returning id::text as id`,
        [input.capture, input.expense],
      ),
    ),
  );
  if (joined.length !== 1) throw new FinanceError('not_found');
  await recordChange(client, {
    action: 'receipt.confirm',
    entity: 'expense',
    entityId: input.expense,
    fields: ['receipt_extraction'],
  });
}

/**
 * Adds a photograph, a private file the person has just uploaded, to an expense its author is still
 * revising, and gives its id. Refused: `not_found`, `not_yours`, `state`, `full`, `archived`.
 */
export async function addReceiptPhoto(
  client: Queryable,
  input: { expense: string; asset: string },
): Promise<string> {
  if (!isId(input.expense) || !isId(input.asset)) throw new FinanceError('not_found');
  const [place] = rowsOf<{ season: string; team: string | null }>(
    await client.query(
      `select season_id::text as season, team_id::text as team from expense where id = $1`,
      [input.expense],
    ),
  );
  if (place === undefined) throw new FinanceError('not_found');
  const [row] = rowsOf<{ id: string }>(
    await refusing(() =>
      client.query(
        `insert into receipt_file (season_id, team_id, expense_id, asset_id)
         values ($1, $2, $3, $4)
         returning id::text as id`,
        [place.season, place.team, input.expense, input.asset],
      ),
    ),
  );
  if (row === undefined) throw new FinanceError('not_found');
  await recordChange(client, {
    action: 'receipt.add',
    entity: 'expense',
    entityId: input.expense,
    fields: ['receipt_file'],
  });
  return row.id;
}

/** The photographs of an expense and what was read of its receipt. */
export interface ExpenseReceipts {
  photos: ReceiptPhoto[];
  /** The capture the expense was entered from, when it was. */
  capture: Capture | null;
}

/** The photographs of an expense the context reads, the first added first, and its capture. Recorded. */
export async function listReceipts(client: Queryable, expense: string): Promise<ExpenseReceipts> {
  if (!isId(expense)) throw new FinanceError('not_found');
  const photos = rowsOf<PhotoSqlRow>(
    await client.query(`${PHOTO_SELECT} where f.expense_id = $1 order by f.created_at, f.id`, [
      expense,
    ]),
  ).map(photoOf);
  const [row] = rowsOf<CaptureSqlRow>(
    await client.query(`${CAPTURE_SELECT} where x.expense_id = $1`, [expense]),
  );
  const capture = row === undefined ? null : await captureOf(client, row);
  await recordAccess(client, {
    kind: 'read',
    subject: 'receipt_file',
    filter: { expense_id: expense },
    rowCount: photos.length + (capture === null ? 0 : 1),
  });
  return { photos, capture };
}

/** The file of one photograph the context reads, with its place; nothing for one it does not. */
export async function receiptPhotoFile(
  client: Queryable,
  id: string,
): Promise<{ asset: string; season: string; team: string | null } | null> {
  if (!isId(id)) return null;
  const [row] = rowsOf<{ asset: string; season: string; team: string | null }>(
    await client.query(
      `select asset_id::text as asset, season_id::text as season, team_id::text as team
         from receipt_file where id = $1`,
      [id],
    ),
  );
  if (row === undefined) return null;
  await recordAccess(client, {
    kind: 'read',
    subject: 'receipt_file',
    filter: { id },
    rowCount: 1,
  });
  return row;
}
