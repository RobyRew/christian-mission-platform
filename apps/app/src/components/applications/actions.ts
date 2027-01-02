/**
 * What the staff screens of applications do with a post (docs/slices/P1-13.md, decisions 8 to 11, 15, 18 to
 * 20, 23 and part 2): each post is read into a typed value first, a field out of form refused before anything
 * is changed, then handed to the function of `@platform/apply/staff` that does it, in a context made for the
 * permission of the post's own route (P1-02 ruling 25): never one read from the body.
 *
 * A post names what it changes by ids, its versions in `expected` or with each ticked row; nothing typed goes
 * into an address, a log line or an error. A refusal is thrown as the store threw it, for `refusal.ts` to draw.
 */
import { recordGuardianConsent } from '@platform/apply/guardian';
import { type Asked, askStatus } from '@platform/apply/staff/ask';
import { changeStatus, type UndoRefusal, undoStatus } from '@platform/apply/staff/decide';
import { addDocument, checkDocument, removeDocument } from '@platform/apply/staff/documents';
import { isStaffError, StaffError } from '@platform/apply/staff/errors';
import { EXPORT_IDS, exportRows, type ExportKey } from '@platform/apply/staff/export';
import { deleteNote, writeNote } from '@platform/apply/staff/notes';
import { giveReason } from '@platform/apply/staff/reason';
import { isStatus, type Status, type View } from '@platform/apply/staff/view';
import type { KeyRingHolder } from '@platform/apply/keys';
import type { Actor } from '@platform/core/access/authorize';
import { isId, normalId } from '@platform/core/access/scopes';
import { TokenBucket } from '@platform/core/http/rate-limit';
import { createLogger } from '@platform/core/log';
import { organisationDay } from '@platform/core/season/time';
import { isLocale, type Locale } from '@platform/i18n';
import { deleteAsset } from '@platform/media/assets';
import { AssetError } from '@platform/media/errors';
import type { MediaStores } from '@platform/media/store';
import { acceptUpload, cleanName } from '@platform/media/upload';
import { writeCsv } from '@platform/sheet/csv';
import type { Cell, SheetColumn } from '@platform/sheet/sheet';
import { writeXlsx } from '@platform/sheet/xlsx';
import type pg from 'pg';

import { failureFields } from '../../database.ts';
import { templateSettings } from '../../mail.ts';
import type { AppSettings } from '../../settings.ts';
import { asStaff, asStaffSensitive } from '../../staff.ts';
import { onConnection } from '../../upload.ts';
import { FieldFaults, UnknownAction, versionOf } from '../staff/form.ts';
import { asksFirst } from './moves.ts';
import { isStaffReason, type StaffReason } from './refusal.ts';

const log = createLogger({ service: 'app' });

/** A ticked application: its id and the version the page was drawn with. */
export interface Ticked {
  id: string;
  expected: number;
}

const VERSION = /^[1-9][0-9]{0,9}$/;

/** A refusal of a field of the form, by its name and its code. */
function fault(field: string, code: string): FieldFaults {
  return new FieldFaults(new Map([[field, code]]));
}

/** A ticked row as its checkbox posts it, `<id>:<version>`; undefined for any other form. */
function tickedOf(value: string): Ticked | undefined {
  const [id = '', version = ''] = value.split(':');
  const normal = normalId(id);
  if (normal === undefined || !VERSION.test(version)) return undefined;
  const expected = Number(version);
  return expected <= 2_147_483_647 ? { id: normal, expected } : undefined;
}

/**
 * The ticked rows of a post (`item`, repeated), 1 to 50, each once and in form; anything else is refused as
 * a fault of `items` and changes nothing (decision 10).
 */
export function tickedRows(form: URLSearchParams): Ticked[] {
  const given = form.getAll('item');
  if (given.length === 0) throw fault('items', 'required');
  if (given.length > EXPORT_IDS) throw fault('items', 'too_many');
  const rows: Ticked[] = [];
  for (const value of given) {
    const row = tickedOf(value);
    if (row === undefined) throw fault('items', 'invalid');
    if (rows.some((held) => held.id === row.id)) throw fault('items', 'twice');
    rows.push(row);
  }
  return rows;
}

/** The status a post moves to (`to`); a value that is none is a fault of `to`. */
function targetOf(form: URLSearchParams): Status {
  const to = form.get('to');
  if (!isStatus(to)) throw fault('to', 'required');
  return to;
}

/** Whether the post asks for the status email: the box is ticked unless the sender held it back. */
function emailOf(form: URLSearchParams): boolean {
  return form.get('email') === 'on';
}

/** A change of status of a selection or of one row of the table, as it was posted. */
export interface SelectionChange {
  rows: Ticked[];
  to: Status;
  email: boolean;
}

export function parseSelection(form: URLSearchParams): SelectionChange {
  return { rows: tickedRows(form), to: targetOf(form), email: emailOf(form) };
}

/**
 * The ticked rows the question said stay as they are (`left`, repeated): its form posts them beside the ones it
 * changes, so that going back finds every row ticked. One out of form is left out; none is changed.
 */
export function leftRows(form: URLSearchParams): Ticked[] {
  return form
    .getAll('left')
    .slice(0, EXPORT_IDS)
    .map(tickedOf)
    .filter((row) => row !== undefined);
}

/**
 * What a change would do, for its question (decision 28), read under `applications.decide`: who changes, who is
 * left as they are and why, who has no address, and the email as the first of them gets it. Undefined for a
 * change that is made at once. Whether a reopening is one, the status it leaves says, which is read first:
 * someone accepted loses their team by it, and accepting them again does not give it back.
 */
export async function askChange(
  pool: pg.Pool,
  actor: Actor,
  settings: AppSettings,
  change: Pick<SelectionChange, 'rows' | 'to'>,
): Promise<Asked | undefined> {
  const asks = asksFirst({ to: change.to, rows: change.rows.length });
  if (!asks && change.to !== 'in_review') return undefined;
  const asked = await asStaff(pool, actor, 'applications.decide', (client) =>
    askStatus(client, { ...change, settings: templateSettings(settings) }),
  );
  return asks || asked.people.some((person) => person.reason === null && person.accepted)
    ? asked
    : undefined;
}

/**
 * The email somebody would get with `to`, as it goes, for whoever wants to read it before they press ("See it"). Read
 * under `applications.decide`; null where the change cannot be made or no email would leave.
 */
export async function answerEmail(
  pool: pg.Pool,
  actor: Actor,
  settings: AppSettings,
  change: Pick<SelectionChange, 'rows' | 'to'>,
): Promise<Asked['message']> {
  const asked = await asStaff(pool, actor, 'applications.decide', (client) =>
    askStatus(client, { ...change, settings: templateSettings(settings) }),
  );
  return asked.people.some((person) => person.reason === null) ? asked.message : null;
}

/** What became of a selection: how many changed, and each left as it was with why, in the page's order. */
export interface SelectionOutcome {
  changed: number;
  refused: { id: string; reason: StaffReason }[];
}

/**
 * Changes each ticked application on its own, in the order of the page, each in a transaction of its own
 * under `applications.decide` by the same function as a single change (decision 10). One that cannot make
 * the move is left as it was and named with its reason; what is no refusal ends the run and is thrown, the
 * changes before it kept.
 */
export async function changeSelection(
  pool: pg.Pool,
  actor: Actor,
  settings: AppSettings,
  change: SelectionChange,
): Promise<SelectionOutcome> {
  const outcome: SelectionOutcome = { changed: 0, refused: [] };
  for (const row of change.rows) {
    try {
      await asStaff(pool, actor, 'applications.decide', (client) =>
        changeStatus(client, {
          application: row.id,
          to: change.to,
          expected: row.expected,
          email: change.email,
          settings: templateSettings(settings),
        }),
      );
      outcome.changed += 1;
    } catch (error) {
      if (!isStaffError(error) || !isStaffReason(error.reason)) throw error;
      outcome.refused.push({ id: row.id, reason: error.reason });
    }
  }
  return outcome;
}

/** The text of a search as it was posted; its form is `searchApplications`'s to check. */
export function parseSearch(form: URLSearchParams): string {
  const text = form.get('text');
  if (text === null) throw new UnknownAction();
  return text;
}

/** A change of status from the detail: the one application, at the version the page was drawn with. */
export function parseOne(application: string, form: URLSearchParams): SelectionChange {
  const to = targetOf(form);
  const expected = versionOf(form);
  if (expected === null) throw fault('expected', 'required');
  return { rows: [{ id: application, expected }], to, email: emailOf(form) };
}

/**
 * The question of a change from the detail, or undefined for one that is made at once. One that could not be made
 * is refused here, for the reason the change itself would be, and nothing is asked.
 */
export async function askOne(
  pool: pg.Pool,
  actor: Actor,
  settings: AppSettings,
  change: SelectionChange,
): Promise<Asked | undefined> {
  const asked = await askChange(pool, actor, settings, change);
  const reason = asked?.people[0]?.reason ?? null;
  if (reason !== null) throw new StaffError(reason);
  return asked;
}

/** Changes the application of a detail; a refusal is thrown. */
export async function changeOne(
  pool: pg.Pool,
  actor: Actor,
  settings: AppSettings,
  change: SelectionChange,
): Promise<void> {
  for (const { id, expected } of change.rows) {
    await asStaff(pool, actor, 'applications.decide', (client) =>
      changeStatus(client, {
        application: id,
        to: change.to,
        expected,
        email: change.email,
        settings: templateSettings(settings),
      }),
    );
  }
}

/**
 * Takes the person's own latest change of the application back (docs/slices/P1-22.md, 3.1 "Undo"), at the version
 * that change left (`expected`): undefined when everything stands as it stood before, else why nothing was
 * changed, which the record says.
 */
export async function undoOne(
  pool: pg.Pool,
  actor: Actor,
  application: string,
  form: URLSearchParams,
): Promise<UndoRefusal | undefined> {
  const expected = versionOf(form);
  if (expected === null) throw fault('expected', 'required');
  const outcome = await asStaff(pool, actor, 'applications.decide', (client) =>
    undoStatus(client, { application, expected }),
  );
  return outcome === 'undone' ? undefined : outcome;
}

// ---------------------------------------------------------------------------------------------------------
// Notes and the reason
// ---------------------------------------------------------------------------------------------------------

/** A post of the notes: a note to write, or one to remove after the question (P-247). */
export type NoteAction =
  { kind: 'write'; text: string } | { kind: 'remove'; note: string; confirmed: boolean };

export function parseNote(form: URLSearchParams): NoteAction {
  const action = form.get('action');
  if (action === 'write') return { kind: 'write', text: form.get('text') ?? '' };
  if (action === 'remove') {
    return {
      kind: 'remove',
      note: form.get('note') ?? '',
      confirmed: form.get('confirm') === 'yes',
    };
  }
  throw new UnknownAction();
}

/**
 * Writes or removes a note in a context made for `applications.notes`, with the person's live reason when
 * their way to the notes asks for one (decision 18). The ring is the holder's, loaded before the
 * transaction begins.
 */
export async function actOnNote(
  pool: pg.Pool,
  actor: Actor,
  a: { application: string; action: NoteAction; ring: KeyRingHolder; reason: string | undefined },
): Promise<void> {
  const { action } = a;
  if (action.kind === 'remove' && !action.confirmed) throw fault('confirm', 'required');
  await a.ring.ring();
  await asStaffSensitive(
    pool,
    actor,
    'applications.notes',
    { holds: [], reason: a.reason },
    async (client) => {
      if (action.kind === 'write') {
        await writeNote(client, a.ring, { application: a.application, text: action.text });
      } else {
        await deleteNote(client, { application: a.application, note: action.note });
      }
    },
  );
}

/** Stores the person's reason for the application under `applications.read`, and gives how many were told. */
export async function giveTheReason(
  pool: pg.Pool,
  actor: Actor,
  settings: AppSettings,
  a: { application: string; form: URLSearchParams },
): Promise<{ told: number }> {
  return asStaff(pool, actor, 'applications.read', (client) =>
    giveReason(client, {
      application: a.application,
      reason: a.form.get('reason') ?? '',
      settings: templateSettings(settings),
    }),
  );
}

// ---------------------------------------------------------------------------------------------------------
// The guardian's consent
// ---------------------------------------------------------------------------------------------------------

/** The four questions of a guardian's consent, as the form names their fields. */
export const GUARDIAN_QUESTIONS = ['processing', 'rules', 'photo', 'chat'] as const;

/** A consent as staff heard it, read from the form (decision 20). */
export interface ConsentPost {
  expected: number;
  method: 'phone' | 'paper';
  locale: Locale;
  answers: Record<(typeof GUARDIAN_QUESTIONS)[number], boolean>;
  note: string;
}

export function parseConsent(form: URLSearchParams): ConsentPost {
  const faults = new Map<string, string>();
  const expected = versionOf(form);
  if (expected === null) faults.set('expected', 'required');
  const method = form.get('method');
  if (method !== 'phone' && method !== 'paper') faults.set('method', 'required');
  const locale = form.get('locale');
  if (!isLocale(locale)) faults.set('locale', 'required');
  const answers = { processing: false, rules: false, photo: false, chat: false };
  for (const question of GUARDIAN_QUESTIONS) {
    const value = form.get(question);
    if (value !== 'yes' && value !== 'no') faults.set(question, 'required');
    answers[question] = value === 'yes';
  }
  if (faults.size > 0 || expected === null || (method !== 'phone' && method !== 'paper')) {
    throw new FieldFaults(faults);
  }
  return {
    expected,
    method,
    locale: isLocale(locale) ? locale : 'en',
    answers,
    note: form.get('note') ?? '',
  };
}

/** Records the consent under `applications.record_consent`, with a ring loaded before the transaction. */
export async function recordConsent(
  pool: pg.Pool,
  actor: Actor,
  a: { application: string; consent: ConsentPost; ring: KeyRingHolder },
): Promise<void> {
  const ring = await a.ring.ring();
  await asStaff(pool, actor, 'applications.record_consent', (client) =>
    recordGuardianConsent(client, ring, {
      application: a.application,
      expected: a.consent.expected,
      answers: a.consent.answers,
      method: a.consent.method,
      note: a.consent.note,
      locale: a.consent.locale,
    }),
  );
}

// ---------------------------------------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------------------------------------

/** A post of the files: a file to add under a name, or one to remove after the question. */
export type DocumentAction =
  | { kind: 'add'; file: File; name: string; expected: number }
  | { kind: 'remove'; document: string; confirmed: boolean };

export function parseDocument(form: FormData): DocumentAction {
  const action = form.get('action');
  if (action === 'remove') {
    const document = form.get('document');
    return {
      kind: 'remove',
      document: typeof document === 'string' ? document : '',
      confirmed: form.get('confirm') === 'yes',
    };
  }
  if (action !== 'add') throw new UnknownAction();
  const file = form.get('file');
  if (!(file instanceof File) || file.size === 0) throw fault('file', 'required');
  const expected = form.get('expected');
  if (typeof expected !== 'string' || !VERSION.test(expected)) throw fault('expected', 'required');
  const typed = form.get('name');
  const given = typeof typed === 'string' ? typed.trim() : '';
  const name = cleanName(given === '' ? file.name : given) ?? '';
  return { kind: 'add', file, name, expected: Number(expected) };
}

/**
 * Adds or removes a file of the application (decision 19). Before a file is stored, the application, its
 * reach, whether it is one's own and its version are checked under `applications.decide` (`checkDocument`):
 * a refusal there stores nothing. The file is then stored on a connection outside any transaction, as
 * `acceptUpload` asks, and named by its row under `applications.decide`; a file stored for a row that could
 * not be written is deleted again. A removed file's asset is deleted once the row is gone. A deletion that
 * fails is logged by the asset's id.
 */
export async function actOnDocument(
  pool: pg.Pool,
  actor: Actor,
  a: {
    application: string;
    action: DocumentAction;
    stores: MediaStores;
    where: { requestId: string; page: string };
  },
): Promise<void> {
  const { action } = a;
  if (action.kind === 'remove') {
    if (!action.confirmed) throw fault('confirm', 'required');
    if (!isId(action.document)) throw fault('document', 'required');
    const { asset } = await asStaff(pool, actor, 'applications.decide', (client) =>
      removeDocument(client, { application: a.application, document: action.document }),
    );
    await discard(pool, a.stores, asset, a.where);
    return;
  }
  if (action.name === '') throw fault('name', 'required');
  // The checks came after acceptUpload before, so a file was stored and processed for an application out of
  // reach, one's own, an unknown id or a stale version, and removed again only by `discard`.
  await asStaff(pool, actor, 'applications.decide', (client) =>
    checkDocument(client, {
      application: a.application,
      name: action.name,
      expected: action.expected,
    }),
  );
  const stored = await onConnection(pool, (client) =>
    acceptUpload({
      client,
      store: a.stores.private,
      body: action.file.stream(),
      kinds: ['pdf', 'image'],
      name: action.name,
      uploadedBy: actor.person,
    }),
  );
  try {
    await asStaff(pool, actor, 'applications.decide', (client) =>
      addDocument(client, {
        application: a.application,
        asset: stored.id,
        name: action.name,
        expected: action.expected,
      }),
    );
  } catch (error) {
    await discard(pool, a.stores, stored.id, a.where);
    throw error;
  }
}

async function discard(
  pool: pg.Pool,
  stores: MediaStores,
  asset: string,
  where: { requestId: string; page: string },
): Promise<void> {
  try {
    await onConnection(pool, (client) => deleteAsset({ client, stores, id: asset }));
  } catch (error) {
    if (error instanceof AssetError && error.code === 'in_use') return;
    log.warn('application file not deleted', { asset, ...failureFields(error), ...where });
  }
}

// ---------------------------------------------------------------------------------------------------------
// The export
// ---------------------------------------------------------------------------------------------------------

/** What the export's file is made of, as the page posted it. */
export interface ExportPost {
  ids: string[] | undefined;
  columns: ExportKey[];
  format: 'xlsx' | 'csv';
  separator: ',' | ';';
}

/** The ids a selection posted to the export's page (`item`, as the table's checkboxes post them). */
export function chosenIds(form: URLSearchParams): string[] {
  return tickedRows(form).map((row) => row.id);
}

/**
 * The choices of an export: the columns of one of the ready choices, posted in one field (`columns`, the keys between
 * commas), else, with that field empty or absent, the ones ticked by hand (`column`).
 */
export function parseExport(form: URLSearchParams): ExportPost {
  const ids = form.getAll('id');
  if (ids.length > EXPORT_IDS) throw fault('ids', 'too_many');
  const ready = form.get('columns');
  const columns = (ready ? ready.split(',') : form.getAll('column')).filter(
    (key) => key !== '',
  ) as ExportKey[];
  if (columns.length === 0) throw fault('columns', 'required');
  const format = form.get('format');
  if (format !== 'xlsx' && format !== 'csv') throw fault('format', 'required');
  const separator = form.get('separator') === ';' ? ';' : ',';
  return { ids: ids.length === 0 ? undefined : ids, columns, format, separator };
}

/** Ten exports in ten minutes for a person (decision 23), counted in memory and emptied at a restart. */
export const EXPORT_LIMIT = { capacity: 10, refillPerSecond: 10 / 600, maxKeys: 10_000 } as const;

/** The one bucket of this process that every export takes from. */
export const EXPORT_BUCKET: TokenBucket = new TokenBucket(EXPORT_LIMIT);

/** The file of an export, with its name. */
export interface ExportFile {
  bytes: Uint8Array<ArrayBuffer>;
  contentType: string;
  name: string;
  rows: number;
  columns: number;
}

/**
 * Reads the rows of the export under `exports.people`, which records the export before it gives a row
 * (decision 23), and writes the file in memory (decision 22). The file is named by the season's slug, or
 * `all`, and the day.
 */
export async function makeExport(
  pool: pg.Pool,
  actor: Actor,
  a: {
    view: View;
    post: ExportPost;
    /** What the view's group holds (people.ts, `heldBy`). */
    held?: readonly string[] | undefined;
    locale: Locale;
    now: Date;
    /** The sheet's name on its tab, in the page's language. */
    sheetName: string;
  },
): Promise<ExportFile> {
  const read = await asStaff(pool, actor, 'exports.people', async (client) => {
    const rows: { columns: SheetColumn[]; rows: Cell[][] } = await exportRows(client, {
      view: a.view,
      ...(a.post.ids === undefined ? {} : { ids: a.post.ids }),
      held: a.held,
      columns: a.post.columns,
      locale: a.locale,
      format: a.post.format,
    });
    const { rows: seasons } = await client.query(`select slug from season where id = $1::uuid`, [
      a.view.season ?? null,
    ]);
    return { ...rows, slug: (seasons as { slug: string }[])[0]?.slug };
  });
  const sheet = { name: a.sheetName, columns: read.columns, rows: read.rows };
  const day = organisationDay(a.now);
  // A slug is lower-case letters, digits and hyphens (P1-01), so it is a name a file may carry as it is.
  const slug = read.slug !== undefined && /^[a-z0-9-]{1,60}$/.test(read.slug) ? read.slug : 'all';
  const base = `applications-${slug}-${day}`;
  if (a.post.format === 'xlsx') {
    return {
      bytes: writeXlsx(sheet),
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      name: `${base}.xlsx`,
      rows: read.rows.length,
      columns: read.columns.length,
    };
  }
  return {
    bytes: writeCsv(sheet, { separator: a.post.separator }),
    contentType: 'text/csv; charset=utf-8',
    name: `${base}.csv`,
    rows: read.rows.length,
    columns: read.columns.length,
  };
}
