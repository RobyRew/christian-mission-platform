/**
 * The file of a question (docs/slices/P1-12.md, part 3: decision 28, rulings 48 and 53) over HTTP against the
 * built service, on a migrated database and file stores of the file's own (test/support/apply-service.ts):
 * the upload of `/apply/[season]/file`, the answer it gives, the private view of
 * `/apply/[season]/file/[asset]`, a file replaced and one taken away (ruling 58), and the questions of a
 * later version (decision 12). The build must be current: run `npm run build -w @platform/app` before this
 * file.
 *
 * The form of a question's file is read from the step `season` as drawn (the one posted as multipart that
 * names the question) and posted as a browser posts it. The service runs no worker, so a picture stays
 * `pending`; its bytes are in the private store all the same. After the review of part 3: rulings 68 to 70, 74
 * and 78. Every value and every file is invented.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { type StepKey } from '../../../packages/apply/src/steps.ts';
import {
  adminCount,
  adminRows,
  asAdmin,
  CHECK_VIOLATION,
  databaseRefusalOf,
  fullAbout,
  insertDefinition,
  newAddress,
  saveOwnStep,
  startDraft,
  yearsBefore,
} from '../../../packages/apply/test/support.ts';
import {
  fileQuestion,
  longText,
  questionKey,
  shortText,
} from '../../../packages/forms/test/support/store.ts';
import { translator } from '../../../packages/i18n/src/index.ts';
import { MAX_IMAGE_BYTES, MAX_PDF_BYTES } from '../../../packages/media/src/kinds.ts';

import {
  actionsOf,
  announced,
  type Changes,
  entriesOf,
  type Form,
  formsOf,
  targetOf,
  valueIn,
  wordsOf,
} from './support/apply-page.ts';
import {
  agedToken,
  type Answer,
  applicationRow,
  type Browser,
  DAY_MS,
  fillStep,
  foundIn,
  headerOf,
  locationOf,
  newApplicant,
  newBrowser,
  newClientAddress,
  newSeason,
  open,
  post,
  type Posted,
  postStep,
  seasonPath,
  send,
  type Service,
  signInAs,
  startService,
  type TestSeason,
  theStepForm,
} from './support/apply-service.ts';

const LONG_TIMEOUT = 180_000;

const t = translator('en');

/** The questions of the season: two of a file, one of a text, one of a file marked sensitive. */
const ANY = questionKey(1);
const PDF_ONLY = questionKey(2);
const TEXT = questionKey(3);
const SENSITIVE = questionKey(4);

const BOUNDARY = '----example-boundary-of-an-answer';

interface UploadedFile {
  name: string;
  type: string;
  bytes: Buffer;
}

/** A PDF by its first bytes, each call another file. */
function pdf(name = 'example-letter.pdf', size = 600): UploadedFile {
  const head = Buffer.from(`%PDF-1.7\n% invented ${randomUUID()}\n`, 'utf8');
  return {
    name,
    type: 'application/pdf',
    bytes: Buffer.concat([head, Buffer.alloc(Math.max(0, size - head.length), 0x20)]),
  };
}

/** A picture by its first bytes, each call another file. */
function png(name = 'example-picture.png'): UploadedFile {
  const head = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return { name, type: 'image/png', bytes: Buffer.concat([head, randomBytes(200)]) };
}

let service: Service;
let season: TestSeason;
let adult: string;

beforeAll(async () => {
  service = await startService();
  season = await newSeason(service.world, {
    questions: [
      fileQuestion(1),
      fileQuestion(2, { kinds: ['pdf'] }),
      shortText(3),
      fileQuestion(4, { class: 'C3' }),
    ],
  });
  adult = await yearsBefore(service.world, season.startsOn, 25);
}, LONG_TIMEOUT);

afterAll(async () => {
  // The service is not there when its start failed, whatever its type says.
  await (service as Service | undefined)?.close();
}, LONG_TIMEOUT);

// ---------------------------------------------------------------------------------------------------------
// What the tests share
// ---------------------------------------------------------------------------------------------------------

interface Draft {
  browser: Browser;
  person: string;
  id: string;
}

/** A person whose draft has reached the step `season`. */
async function draftAtQuestions(of: TestSeason = season): Promise<Draft> {
  const { world } = service;
  const { browser, person } = await newApplicant(service);
  let application = await startDraft(world, person, of.id, fullAbout({ birthDate: adult }));
  const steps: [StepKey, Record<string, unknown>][] = [['dependents', { hasDependents: false }]];
  for (const [step, input] of steps) {
    application = await saveOwnStep(world, person, application, step, input);
  }
  return { browser, person, id: application.id };
}

function questionsPath(of: TestSeason = season): string {
  return seasonPath(of.slug, 'season');
}

interface FileForm {
  form: Form;
  path: string;
  /** The name of the form's file input. */
  field: string;
  /** The name of the field that names the question, when one does. */
  key: string | undefined;
}

/** Every form of the questions' page that posts a file. */
async function fileForms(browser: Browser, of: TestSeason = season): Promise<FileForm[]> {
  const answer = await open(service, browser, questionsPath(of));
  expect(answer.status).toBe(200);
  return formsOf(answer.page)
    .filter(
      (form) =>
        form.element.attributes.get('enctype')?.toLowerCase() === 'multipart/form-data' &&
        form.controls.some((control) => control.type === 'file'),
    )
    .map((form) => {
      const field = form.controls.find((control) => control.type === 'file')?.name ?? '';
      const key = form.controls.find((control) => /^q[a-z0-9]{10}$/.test(control.value))?.name;
      return { form, path: targetOf(form, questionsPath(of)), field, key };
    });
}

/** The form of one question's file. */
async function fileForm(browser: Browser, key: string, of: TestSeason = season): Promise<FileForm> {
  const found = (await fileForms(browser, of)).find(
    (each) =>
      each.form.controls.some((control) => control.value === key) ||
      each.field.includes(key) ||
      each.path.includes(key),
  );
  if (found === undefined) throw new Error(`The page draws no form of the file of ${key}`);
  expect(found.path.split('?')[0]).toBe(`/apply/${of.slug}/file`);
  expect(found.field, 'the file input has a name').not.toBe('');
  return found;
}

/** A multipart body of the fields and, when one is given, a file. */
function multipart(
  fields: readonly [string, string][],
  file?: UploadedFile & { field: string },
): Buffer {
  const parts: Buffer[] = fields.map(([name, value]) =>
    Buffer.from(
      `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
      'utf8',
    ),
  );
  if (file !== undefined) {
    parts.push(
      Buffer.from(
        `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${file.field}"; ` +
          `filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`,
        'utf8',
      ),
      file.bytes,
      Buffer.from('\r\n', 'utf8'),
    );
  }
  parts.push(Buffer.from(`--${BOUNDARY}--\r\n`, 'utf8'));
  return Buffer.concat(parts);
}

const MULTIPART = `multipart/form-data; boundary=${BOUNDARY}`;

/** What the form's button posts as `action`, when it posts one. */
function pressed(form: Form): string | undefined {
  return actionsOf(form)[0];
}

/** Posts a file through the form of a question, the form's token set back as a step's is. */
async function postFile(
  browser: Browser,
  to: FileForm,
  file: UploadedFile,
  changes: Changes = {},
  posted: Posted = {},
): Promise<Answer> {
  if (file.name !== '') service.trace.typed.add(file.name);
  const token = agedToken(service, valueIn(to.form, 'token') ?? '');
  const fields = entriesOf(to.form, pressed(to.form), { token, ...changes });
  const body = multipart(fields, { ...file, field: to.field });
  return post(service, browser, to.path, body, { type: MULTIPART, ...posted });
}

async function upload(
  draft: Draft,
  key: string,
  file: UploadedFile,
  of: TestSeason = season,
): Promise<Answer> {
  return postFile(draft.browser, await fileForm(draft.browser, key, of), file);
}

/** The form that takes the file of a question away, when the page draws one. */
async function removeForm(
  browser: Browser,
  key: string,
  of: TestSeason = season,
): Promise<Form | undefined> {
  const answer = await open(service, browser, questionsPath(of));
  expect(answer.status).toBe(200);
  return formsOf(answer.page).find(
    (form) => actionsOf(form).includes('remove') && valueIn(form, 'question') === key,
  );
}

/** Posts a form of a question's file without a file, with the button `remove`. */
async function postRemove(
  browser: Browser,
  form: Form,
  of: TestSeason = season,
  changes: Changes = {},
): Promise<Answer> {
  const token = agedToken(service, valueIn(form, 'token') ?? '');
  const fields = entriesOf(form, 'remove', { token, ...changes });
  const path = targetOf(form, questionsPath(of));
  return post(service, browser, path, multipart(fields), { type: MULTIPART });
}

/** Sends the application past the checks of sending, which this file does not test. */
async function markSent(application: string): Promise<void> {
  await asAdmin(service.world, (client) =>
    client.query(
      `update application set status = 'submitted', submitted_at = now(),
              idempotency_key = gen_random_uuid(), version = version + 1 where id = $1`,
      [application],
    ),
  );
}

/** The fields of each edit recorded after sending. */
async function editsOf(application: string): Promise<string[][]> {
  const rows = await adminRows<{ fields: string[] }>(
    service.world,
    `select fields from application_event where application_id = $1 and kind = 'edited'
      order by created_at, id`,
    [application],
  );
  return rows.map((row) => row.fields);
}

interface DocumentRow extends Record<string, unknown> {
  question: string;
  asset: string;
  uploader: string;
}

function documentsOf(application: string): Promise<DocumentRow[]> {
  return adminRows<DocumentRow>(
    service.world,
    `select question_key as question, asset_id::text as asset, uploaded_by::text as uploader
       from document where application_id = $1 order by question_key`,
    [application],
  );
}

/** The asset of the one document of a question; fails when there is not exactly one. */
async function assetOf(application: string, key: string): Promise<string> {
  const rows = (await documentsOf(application)).filter((row) => row.question === key);
  expect(rows, `the documents of ${key}`).toHaveLength(1);
  return rows[0]?.asset ?? '';
}

/** Uploads a file that is taken, and gives its asset. */
async function stored(
  draft: Draft,
  key: string,
  file: UploadedFile,
  of: TestSeason = season,
): Promise<string> {
  const answer = await upload(draft, key, file, of);
  expect(answer.status, answer.body.slice(0, 200)).toBe(303);
  return assetOf(draft.id, key);
}

function assetCount(): Promise<number> {
  return adminCount(service.world, `select count(*) as n from media_asset`);
}

/** Every file under the private store, by its path. */
async function storedFiles(): Promise<string[]> {
  const entries = await readdir(service.privateDir, { recursive: true, withFileTypes: true }).catch(
    () => [],
  );
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(service.privateDir.length + 1))
    .sort();
}

interface Everything {
  documents: DocumentRow[];
  assets: number;
  files: string[];
  row: Awaited<ReturnType<typeof applicationRow>>;
}

/** What an upload could change for an application, read at once. */
async function everything(application: string): Promise<Everything> {
  return {
    documents: await documentsOf(application),
    assets: await assetCount(),
    files: await storedFiles(),
    row: await applicationRow(service.world, application),
  };
}

/** The step an answer leads to, which says `sentence` as an alert or a status. */
async function expectTold(browser: Browser, answer: Answer, sentence: string): Promise<Answer> {
  expect(answer.status, answer.body.slice(0, 200)).toBe(303);
  const { pathname, search } = locationOf(answer);
  const told = await open(service, browser, `${pathname}${search}`);
  expect(told.status).toBe(200);
  expect(`${announced(told.page, 'alert')} ${announced(told.page, 'status')}`).toContain(sentence);
  return told;
}

function filePath(asset: string, of: TestSeason = season): string {
  return `/apply/${of.slug}/file/${asset}`;
}

/** The name the step's form gives a question, from the one it gives the question of a text. */
function nameOf(form: Form, key: string): string {
  const text = form.controls.find((control) => control.name.endsWith(TEXT));
  if (text === undefined) throw new Error('The step draws no field of the text question');
  return `${text.name.slice(0, -TEXT.length)}${key}`;
}

// ---------------------------------------------------------------------------------------------------------
// A file stored
// ---------------------------------------------------------------------------------------------------------

describe('28. a file is stored as a private asset and a row of the document', () => {
  test('303 to the step; the row names the application, the question, the asset and the person', async () => {
    const draft = await draftAtQuestions();
    const file = pdf('Letter of Example.pdf');
    const answer = await upload(draft, ANY, file);
    expect(answer.status, answer.body.slice(0, 200)).toBe(303);
    const location = locationOf(answer);
    expect(location.pathname).toBe(`/apply/${season.slug}`);
    expect(location.searchParams.get('step')).toBe('season');

    const documents = await documentsOf(draft.id);
    expect(documents).toEqual([
      { question: ANY, asset: documents[0]?.asset, uploader: draft.person },
    ]);
    const asset = documents[0]?.asset ?? '';
    const [row] = await adminRows(
      service.world,
      `select kind, content_type, visibility, public_name, name, byte_size::int as size,
              uploaded_by::text as uploader
         from media_asset where id = $1`,
      [asset],
    );
    // A file that belongs to one person has no name in the table without row security (P1-03 decision 9).
    expect(row).toEqual({
      kind: 'pdf',
      content_type: 'application/pdf',
      visibility: 'private',
      public_name: null,
      name: null,
      size: file.bytes.length,
      uploader: draft.person,
    });
    expect(await readFile(join(service.privateDir, asset, 'original'))).toEqual(file.bytes);
  });

  test.each([
    {
      what: 'as it is',
      sent: 'Scrisoare către Example.pdf',
      kept: 'Scrisoare către Example.pdf',
    },
    {
      what: 'a path, control characters and a change of direction taken out',
      sent: ' ..\\private/../Letter\u0001 of\u007f\u0085 \u202eExample.pdf ',
      kept: '..private..Letter of Example.pdf',
    },
    { what: 'nothing of it left', sent: '/\u0002/', kept: null },
  ])(
    "57. the file's name is in its document row and not beside the asset: $what",
    async ({ sent, kept }) => {
      const draft = await draftAtQuestions();
      const asset = await stored(draft, ANY, pdf(sent));
      if (kept !== null) service.trace.typed.add(kept);
      expect(
        await adminRows(
          service.world,
          `select d.name as document, m.name as asset, m.public_name as public
             from document d join media_asset m on m.id = d.asset_id where d.application_id = $1`,
          [draft.id],
        ),
      ).toEqual([{ document: kept, asset: null, public: null }]);
      // The row of the asset by every column it has: none holds the name under another key.
      const [whole] = await adminRows<{ row: string }>(
        service.world,
        `select to_jsonb(m)::text as row from media_asset m where id = $1`,
        [asset],
      );
      expect(whole?.row).not.toContain('Example.pdf');
      if (kept !== null) {
        const drawn = await open(service, draft.browser, questionsPath());
        expect(wordsOf(drawn.page)).toContain(kept);
      }
    },
  );

  test('57. the database keeps no name with a control character, none without a letter and none of 201 characters', async () => {
    const draft = await draftAtQuestions();
    await stored(draft, ANY, pdf());
    const named = (name: string): Promise<unknown> =>
      asAdmin(service.world, (client) =>
        client.query(`update document set name = $2 where application_id = $1`, [draft.id, name]),
      );
    for (const name of ['Letter\u0007.pdf', 'Letter\n.pdf', '', 'a'.repeat(201)]) {
      expect((await databaseRefusalOf(named(name))).code, JSON.stringify(name)).toBe(
        CHECK_VIOLATION,
      );
    }
    await named('a'.repeat(200));
  });

  test('78. the sentence about the other answers names the button that saves them: the way on of a draft, "Save" once sent', async () => {
    const draft = await draftAtQuestions();
    const says = async (button: string): Promise<boolean> =>
      wordsOf((await open(service, draft.browser, questionsPath())).page).includes(
        t('applyFile.saveFirst', { button }),
      );
    const [next, save] = [t('applyPage.button.next'), t('applyPage.button.save')];
    expect([await says(next), await says(save)]).toEqual([true, false]);
    await markSent(draft.id);
    expect([await says(next), await says(save)]).toEqual([false, true]);
  });

  test('the answer of the draft is the id of the asset once the step is saved', async () => {
    const draft = await draftAtQuestions();
    const asset = await stored(draft, PDF_ONLY, pdf());
    const saved = await fillStep(service, draft.browser, questionsPath(), 'next');
    expect(saved.status).toBe(303);
    expect((await applicationRow(service.world, draft.id)).extra).toEqual({ [PDF_ONLY]: asset });
  });

  test('a picture is taken where the question takes one, its type read from its bytes', async () => {
    const draft = await draftAtQuestions();
    const asset = await stored(draft, ANY, { ...png(), type: 'application/pdf' });
    const [row] = await adminRows(
      service.world,
      `select kind, content_type, visibility from media_asset where id = $1`,
      [asset],
    );
    expect(row).toEqual({ kind: 'image', content_type: 'image/png', visibility: 'private' });
  });

  test('a draft is asked for a file by a form of its own, beside the question and not in the step', async () => {
    const draft = await draftAtQuestions();
    const answer = await open(service, draft.browser, questionsPath());
    const step = theStepForm(answer);
    expect(step.element.attributes.get('enctype') ?? '').not.toContain('multipart');
    const { form } = await fileForm(draft.browser, ANY);
    expect(form.element.attributes.get('method')?.toLowerCase()).toBe('post');
    expect(valueIn(form, 'token')).toBeDefined();
    expect(valueIn(form, 'expected')).toBe(
      String((await applicationRow(service.world, draft.id)).version),
    );
  });

  test('a question marked sensitive is asked for no file', async () => {
    const draft = await draftAtQuestions();
    const forms = await fileForms(draft.browser);
    expect(forms).toHaveLength(2);
    for (const { form, field, path } of forms) {
      const said = [field, path, ...form.controls.map((control) => control.value)].join(' ');
      expect(said).not.toContain(SENSITIVE);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// The answer
// ---------------------------------------------------------------------------------------------------------

describe('28. the answer is accepted only when a document of this application and question names it', () => {
  /**
   * Saves the step with `asset` posted as the answer of the question `key`: refused with 422 (ruling 56), and
   * the row of the draft stays as it was.
   */
  async function expectNoAnswer(draft: Draft, key: string, asset: string): Promise<void> {
    const before = await applicationRow(service.world, draft.id);
    const drawn = await open(service, draft.browser, questionsPath());
    const answer = await fillStep(service, draft.browser, questionsPath(), 'next', {
      [nameOf(theStepForm(drawn), key)]: asset,
    });
    expect(answer.status).toBe(422);
    expect(await applicationRow(service.world, draft.id)).toEqual(before);
  }

  test("another person's asset, one of another question, one of nobody and a text: never the answer", async () => {
    const draft = await draftAtQuestions();
    const other = await draftAtQuestions();
    const others = await stored(other, ANY, pdf());
    const own = await stored(draft, PDF_ONLY, pdf());
    for (const asset of [others, own, randomUUID(), '../../etc/example']) {
      await expectNoAnswer(draft, ANY, asset);
      expect((await applicationRow(service.world, draft.id)).extra[ANY]).toBeUndefined();
    }
    expect((await documentsOf(draft.id)).map((row) => row.question)).toEqual([PDF_ONLY]);
  });

  test('another asset posted over a file that stands does not take its place', async () => {
    const draft = await draftAtQuestions();
    const other = await draftAtQuestions();
    const others = await stored(other, ANY, pdf());
    const own = await stored(draft, ANY, pdf());
    expect((await fillStep(service, draft.browser, questionsPath(), 'next')).status).toBe(303);
    expect((await applicationRow(service.world, draft.id)).extra[ANY]).toBe(own);
    await expectNoAnswer(draft, ANY, others);
  });

  test("a sensitive question's file is no answer, whatever asset it names", async () => {
    const draft = await draftAtQuestions();
    const own = await stored(draft, ANY, pdf());
    await expectNoAnswer(draft, SENSITIVE, own);
    expect(
      await adminCount(
        service.world,
        `select count(*) as n from application_sensitive_answer where application_id = $1`,
        [draft.id],
      ),
    ).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------------
// A file refused
// ---------------------------------------------------------------------------------------------------------

describe('48. a file that is not taken', () => {
  /**
   * Fails unless nothing of the application, the rows or the store changed and the person is told so: by one
   * of `statuses`, or by the step the answer leads to (ruling 48: "it answers 303 to the step"), which then
   * says what the same step opened by its own address does not.
   */
  async function expectRefused(
    draft: Draft,
    before: Everything,
    answer: Answer,
    statuses: readonly number[],
  ): Promise<void> {
    expect(await everything(draft.id)).toEqual(before);
    if (answer.status !== 303) {
      expect(statuses, answer.body.slice(0, 200)).toContain(answer.status);
      return;
    }
    const { pathname, search, searchParams } = locationOf(answer);
    expect(pathname).toBe(`/apply/${season.slug}`);
    expect(searchParams.get('step')).toBe('season');
    const told = await open(service, draft.browser, `${pathname}${search}`);
    const plain = await open(service, draft.browser, questionsPath());
    expect(told.status).toBe(200);
    expect(wordsOf(told.page), 'the step says why').not.toBe(wordsOf(plain.page));
  }

  test('of another type than any the platform takes, whatever it calls itself', async () => {
    const draft = await draftAtQuestions();
    const to = await fileForm(draft.browser, ANY);
    const before = await everything(draft.id);
    const script = {
      name: 'example.pdf',
      type: 'application/pdf',
      bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'),
    };
    await expectRefused(draft, before, await postFile(draft.browser, to, script), [415, 422]);
  });

  test('of a type this question does not take', async () => {
    const draft = await draftAtQuestions();
    const to = await fileForm(draft.browser, PDF_ONLY);
    const before = await everything(draft.id);
    await expectRefused(draft, before, await postFile(draft.browser, to, png()), [415, 422]);
  });

  test('empty, or no file at all', async () => {
    const draft = await draftAtQuestions();
    const to = await fileForm(draft.browser, ANY);
    const before = await everything(draft.id);
    const empty = { name: '', type: 'application/octet-stream', bytes: Buffer.alloc(0) };
    await expectRefused(draft, before, await postFile(draft.browser, to, empty), [400, 415, 422]);
    const token = agedToken(service, valueIn(to.form, 'token') ?? '');
    const body = multipart(entriesOf(to.form, pressed(to.form), { token }));
    const answer = await post(service, draft.browser, to.path, body, { type: MULTIPART });
    await expectRefused(draft, before, answer, [400, 415, 422]);
  });

  test('over the size of its kind: 413', async () => {
    const draft = await draftAtQuestions();
    const to = await fileForm(draft.browser, PDF_ONLY);
    const before = await everything(draft.id);
    const large = pdf('example-large.pdf', MAX_PDF_BYTES + 1);
    await expectRefused(draft, before, await postFile(draft.browser, to, large), [413]);
  });

  test('over the cap by its declared length: 413 before the body is sent', async () => {
    const draft = await draftAtQuestions();
    const to = await fileForm(draft.browser, ANY);
    const before = await everything(draft.id);
    const token = agedToken(service, valueIn(to.form, 'token') ?? '');
    const head = multipart(entriesOf(to.form, pressed(to.form), { token }));
    // Only the fields are written: an answer that comes back was given without the rest of the body.
    const status = await new Promise<number>((resolve, reject) => {
      const outgoing = httpRequest(
        new URL(to.path, service.main.origin),
        {
          method: 'POST',
          agent: false,
          headers: {
            origin: service.main.origin,
            cookie: draft.browser.cookie,
            'x-forwarded-for': draft.browser.address,
            'content-type': MULTIPART,
            'content-length': String(MAX_IMAGE_BYTES + 65_536 + 1),
          },
        },
        (incoming) => {
          incoming.resume();
          resolve(incoming.statusCode ?? 0);
          outgoing.destroy();
        },
      );
      outgoing.on('error', reject);
      outgoing.setTimeout(10_000, () => {
        outgoing.destroy(new Error('no answer before the body was sent'));
      });
      outgoing.write(head.subarray(0, 64));
    });
    expect(status).toBe(413);
    expect(await everything(draft.id)).toEqual(before);
  });

  test('in pieces without a length: 413', async () => {
    const draft = await draftAtQuestions();
    const to = await fileForm(draft.browser, ANY);
    const before = await everything(draft.id);
    const answer = await postFile(draft.browser, to, pdf(), {}, { chunked: true });
    await expectRefused(draft, before, answer, [413]);
  });

  test('in a body of another type: 415', async () => {
    const draft = await draftAtQuestions();
    const to = await fileForm(draft.browser, ANY);
    const before = await everything(draft.id);
    const token = agedToken(service, valueIn(to.form, 'token') ?? '');
    const body = new URLSearchParams(entriesOf(to.form, pressed(to.form), { token })).toString();
    const answer = await post(service, draft.browser, to.path, body);
    await expectRefused(draft, before, answer, [415]);
  });

  test.each([
    { what: 'a question of a text', key: TEXT },
    { what: 'a question marked sensitive', key: SENSITIVE },
    { what: 'a question the version does not ask', key: questionKey(99) },
    { what: 'no question', key: 'constructor' },
  ])('for $what: refused and not stored', async ({ key }) => {
    const draft = await draftAtQuestions();
    const to = await fileForm(draft.browser, ANY);
    const before = await everything(draft.id);
    // The question is named by a field, by the name of the file input or by the address: each is changed.
    const changes: Changes = to.key === undefined ? {} : { [to.key]: key };
    const aimed = {
      ...to,
      field: to.field.replace(ANY, key),
      path: to.path.replace(ANY, key),
    };
    expect([to.key, aimed.field, aimed.path], 'the form names its question').not.toEqual([
      undefined,
      to.field,
      to.path,
    ]);
    const answer = await postFile(draft.browser, aimed, pdf(), changes);
    await expectRefused(draft, before, answer, [400, 404, 422]);
  });

  test('with a token missing, forged, too fast or too old: 400', async () => {
    const draft = await draftAtQuestions();
    const to = await fileForm(draft.browser, ANY);
    const before = await everything(draft.id);
    const own = valueIn((await fileForm(draft.browser, ANY)).form, 'token') ?? '';
    const tokens = [null, 'forged.token', own, agedToken(service, own, { age: DAY_MS + 60_000 })];
    for (const token of tokens) {
      const answer = await postFile(draft.browser, to, pdf(), { token });
      await expectRefused(draft, before, answer, [400]);
    }
  });

  test("with another person's token: neither application takes it", async () => {
    const owner = await draftAtQuestions();
    const draft = await draftAtQuestions();
    const theirs = await fileForm(owner.browser, ANY);
    const before = [await everything(owner.id), await everything(draft.id)];
    const answer = await postFile(draft.browser, theirs, pdf());
    expect([303, 400, 403, 404, 409]).toContain(answer.status);
    expect([await everything(owner.id), await everything(draft.id)]).toEqual(before);
  });

  test('with a version the draft has left: 409', async () => {
    const draft = await draftAtQuestions();
    const to = await fileForm(draft.browser, ANY);
    const row = await applicationRow(service.world, draft.id);
    await saveOwnStep(service.world, draft.person, { id: draft.id, version: row.version }, 'help', {
      earlierTrips: 'One invented trip',
    });
    const before = await everything(draft.id);
    await expectRefused(draft, before, await postFile(draft.browser, to, pdf()), [409]);
  });

  test('by an account whose email is not verified, or that has no application', async () => {
    const owner = await draftAtQuestions();
    const to = await fileForm(owner.browser, ANY);
    const before = await everything(owner.id);
    for (const browser of [await newBrowser(service, { email: null }), await newBrowser(service)]) {
      const answer = await postFile(browser, to, pdf());
      expect([303, 400, 403, 404, 409]).toContain(answer.status);
      expect(await everything(owner.id)).toEqual(before);
      expect(
        await adminCount(service.world, `select count(*) as n from person where account_sub = $1`, [
          browser.sub,
        ]),
      ).toBe(0);
    }
  });

  test('once the review has begun', async () => {
    const draft = await draftAtQuestions();
    const to = await fileForm(draft.browser, ANY);
    const move = async (text: string): Promise<void> => {
      await asAdmin(service.world, (client) => client.query(text, [draft.id]));
    };
    await move(
      `update application set status = 'submitted', submitted_at = now(),
              idempotency_key = gen_random_uuid(), version = version + 1 where id = $1`,
    );
    await move(`update application set status = 'in_review', version = version + 1 where id = $1`);
    const before = await everything(draft.id);
    const answer = await postFile(draft.browser, to, pdf(), {
      expected: String(before.row.version),
    });
    expect([303, 400, 403, 404, 409]).toContain(answer.status);
    expect(await everything(draft.id)).toEqual(before);
  });

  test('68. with the form of another account: nothing is stored for either, and the step says so', async () => {
    const draft = await draftAtQuestions();
    const other = await draftAtQuestions();
    const theirs = await fileForm(other.browser, ANY);
    const before = [await everything(draft.id), await everything(other.id)];
    const answer = await postFile(draft.browser, theirs, pdf());
    const told = await expectTold(draft.browser, answer, t('applyFile.refused.token'));
    expect(told.body).not.toContain(other.id);
    expect([await everything(draft.id), await everything(other.id)]).toEqual(before);
  });

  test('48. the token is read before the question: a forged one, or none, is refused as a form that cannot be read whatever question it names', async () => {
    const draft = await draftAtQuestions();
    const to = await fileForm(draft.browser, ANY);
    const before = await everything(draft.id);
    const forged = [
      multipart([
        ['token', 'forged.token'],
        ['question', 'bad'],
        ['action', 'add'],
      ]),
      multipart([]),
    ];
    for (const body of forged) {
      const answer = await post(service, draft.browser, to.path, body, { type: MULTIPART });
      expect(answer.status).toBe(400);
      expect(wordsOf(answer.page)).toContain(t('applyFile.page.form.text'));
    }
    // The control: the token of the page, beside the same question, is answered as one that is not there.
    const named = await postFile(draft.browser, to, pdf(), { question: 'bad' });
    expect(named.status).toBe(404);
    expect(await everything(draft.id)).toEqual(before);
  });

  test("with the token of another step of the same draft: refused as a form that is not this step's", async () => {
    const draft = await draftAtQuestions();
    const to = await fileForm(draft.browser, ANY);
    const before = await everything(draft.id);
    const token = agedToken(service, valueIn(to.form, 'token') ?? '', { step: 'consents' });
    const answer = await postFile(draft.browser, to, pdf(), { token });
    await expectTold(draft.browser, answer, t('applyFile.refused.token'));
    expect(await everything(draft.id)).toEqual(before);
  });

  test('a PDF above the size of its kind goes back to the step, which says it is too large; a body that is no form is a page of its own', async () => {
    const draft = await draftAtQuestions();
    const to = await fileForm(draft.browser, PDF_ONLY);
    const before = await everything(draft.id);
    const large = pdf('example-large.pdf', MAX_PDF_BYTES + 1);
    const answer = await postFile(draft.browser, to, large);
    expect(locationOf(answer).searchParams.get('file')).toBe('size');
    await expectTold(draft.browser, answer, t('applyFile.refused.size'));

    const body = Buffer.from('An invented text that holds no part of a form.', 'utf8');
    const none = await post(service, draft.browser, to.path, body, { type: MULTIPART });
    expect(none.status).toBe(400);
    expect(wordsOf(none.page)).toContain(t('applyFile.page.form.title'));
    expect(await everything(draft.id)).toEqual(before);
  });

  test('69. after a refusal the form carries the version it was posted with: a file another device added in between is not replaced unseen', async () => {
    const draft = await draftAtQuestions();
    const to = await fileForm(draft.browser, ANY);
    const version = valueIn(to.form, 'expected');
    const asset = await stored(draft, ANY, pdf('example-first.pdf'));
    const own = valueIn(to.form, 'token') ?? '';

    const fast = agedToken(service, own, { age: 0 });
    const refused = await postFile(draft.browser, to, pdf(), { token: fast });
    const told = await expectTold(draft.browser, refused, t('applyFile.refused.fast'));
    const forms = formsOf(told.page).filter((form) => valueIn(form, 'question') === ANY);
    expect(forms.length).toBeGreaterThan(1);
    for (const form of forms) expect(valueIn(form, 'expected')).toBe(version);
    // Another question's form holds the application's own version.
    const beside = formsOf(told.page).find((form) => valueIn(form, 'question') === PDF_ONLY);
    if (beside === undefined) throw new Error('The page draws no form of the other question');
    const { version: current } = await applicationRow(service.world, draft.id);
    expect(valueIn(beside, 'expected')).toBe(String(current));

    const again = forms.find((form) => form.controls.some((control) => control.type === 'file'));
    if (again === undefined) throw new Error('The page draws no form of the file');
    const stale = await postFile(draft.browser, { ...to, form: again }, pdf('example-second.pdf'));
    const now = await expectTold(draft.browser, stale, t('applyFile.refused.stale'));
    expect(await assetOf(draft.id, ANY)).toBe(asset);
    expect(wordsOf(now.page)).toContain('example-first.pdf');
    // Seen now, it is replaced by the next press.
    const fresh = formsOf(now.page).find(
      (form) =>
        valueIn(form, 'question') === ANY &&
        form.controls.some((control) => control.type === 'file'),
    );
    if (fresh === undefined) throw new Error('The page draws no form of the file');
    const done = await postFile(draft.browser, { ...to, form: fresh }, pdf('example-second.pdf'));
    await expectTold(draft.browser, done, t('applyFile.done.added'));
    expect(await assetOf(draft.id, ANY)).not.toBe(asset);
  });

  test('of a season that is not there: 404', async () => {
    const draft = await draftAtQuestions();
    const to = await fileForm(draft.browser, ANY);
    const before = await everything(draft.id);
    const path = to.path.replace(season.slug, 'example-nowhere');
    const answer = await postFile(draft.browser, { ...to, path }, pdf());
    // The token is read before the season in ruling 48's order, and this one is of another season.
    await expectRefused(draft, before, answer, [400, 404]);
  });

  test(
    'the 31st of a person in ten minutes: 429 with Retry-After',
    async () => {
      const draft = await draftAtQuestions();
      const to = await fileForm(draft.browser, ANY);
      const refused = { name: 'example.txt', type: 'text/plain', bytes: Buffer.from('no file') };
      const started = Date.now();
      for (let count = 1; count <= 30; count += 1) {
        const answer = await postFile(draft.browser, to, refused);
        expect([303, 415, 422], `the upload ${String(count)}`).toContain(answer.status);
      }
      const answer = await postFile(draft.browser, to, pdf());
      expect(Date.now() - started, 'the bucket could have given one more').toBeLessThan(20_000);
      expect(answer.status).toBe(429);
      expect(headerOf(answer, 'retry-after')).toMatch(/^[1-9][0-9]*$/);
      expect(await documentsOf(draft.id)).toEqual([]);
      const other = await draftAtQuestions();
      await stored(other, ANY, pdf());
    },
    LONG_TIMEOUT,
  );
});

describe('15 and 48. the limit of the network address', () => {
  test(
    'past 120 posts of one address, of another person than the one who uploads: 429 with Retry-After, and nothing stored',
    async () => {
      const [spender, draft] = [await draftAtQuestions(), await draftAtQuestions()];
      const address = newClientAddress();
      const path = seasonPath(season.slug, 'contact');
      const drawn = { answer: await open(service, spender.browser, path), path };
      // A filled honeypot is counted and stores nothing, however often it is posted.
      const spent = await Promise.all(
        Array.from({ length: 120 }, () =>
          postStep(
            service,
            spender.browser,
            drawn,
            'next',
            { website: 'example.org' },
            { address },
          ),
        ),
      );
      expect(new Set(spent.map((answer) => answer.status))).toEqual(new Set([303]));

      const to = await fileForm(draft.browser, ANY);
      const before = await everything(draft.id);
      const answer = await postFile(draft.browser, to, pdf(), {}, { address });
      expect(answer.status).toBe(429);
      expect(headerOf(answer, 'retry-after')).toMatch(/^[1-9][0-9]*$/);
      expect(wordsOf(answer.page)).toContain(t('applyFile.page.limit.text'));
      expect(await everything(draft.id)).toEqual(before);
      // The same person from their own address is taken.
      expect((await postFile(draft.browser, to, pdf())).status).toBe(303);
      expect(await documentsOf(draft.id)).toHaveLength(1);
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// The address of the session
// ---------------------------------------------------------------------------------------------------------

describe('40 and 70. the address the provider says is verified', () => {
  async function addressOf(person: string): Promise<string | undefined> {
    const [row] = await adminRows<{ email: string }>(
      service.world,
      `select email from person_contact where person_id = $1 and verified_at is not null`,
      [person],
    );
    return row?.email;
  }

  test("a file brings the person's address to the session's", async () => {
    const draft = await draftAtQuestions();
    const email = newAddress('moved');
    service.provider.updateUser(draft.browser.sub, { primaryEmail: email });
    const browser = await signInAs(service, draft.browser.sub, email);
    await stored({ ...draft, browser }, ANY, pdf());
    expect(await addressOf(draft.person)).toBe(email);
  });

  test('one another person holds: nothing is stored or removed, and the step says so with the way to the team', async () => {
    const draft = await draftAtQuestions();
    const asset = await stored(draft, ANY, pdf());
    const before = await everything(draft.id);
    const holder = await newApplicant(service);
    const email = holder.browser.email ?? '';
    service.provider.updateUser(holder.browser.sub, { primaryEmail: newAddress('other') });
    service.provider.updateUser(draft.browser.sub, { primaryEmail: email });
    const browser = await signInAs(service, draft.browser.sub, email);

    const added = await postFile(browser, await fileForm(browser, ANY), pdf());
    const told = await expectTold(browser, added, t('applyFile.refused.held'));
    expect(told.body).toContain('https://www.example.org/contact?lang=en');
    const form = await removeForm(browser, ANY);
    if (form === undefined) throw new Error('The page draws no button that takes the file away');
    await expectTold(browser, await postRemove(browser, form), t('applyFile.refused.held'));
    expect(await everything(draft.id)).toEqual(before);
    expect(await assetOf(draft.id, ANY)).toBe(asset);
    expect(await addressOf(holder.person)).toBe(email);
  });

  test("the owner of a draft whose address is no longer verified: a file is not taken and the one held is not given, each 303 to the season's page", async () => {
    const draft = await draftAtQuestions();
    const asset = await stored(draft, ANY, pdf());
    const to = await fileForm(draft.browser, PDF_ONLY);
    const before = await everything(draft.id);
    service.provider.updateUser(draft.browser.sub, { primaryEmail: null });
    const browser = await signInAs(service, draft.browser.sub, undefined);

    const posted = await postFile(browser, to, pdf());
    const viewed = await open(service, browser, filePath(asset));
    for (const answer of [posted, viewed]) {
      expect(answer.status).toBe(303);
      const location = locationOf(answer);
      expect(`${location.pathname}${location.search}`).toBe(`/apply/${season.slug}`);
    }
    expect(await everything(draft.id)).toEqual(before);
  });
});

// ---------------------------------------------------------------------------------------------------------
// The private view
// ---------------------------------------------------------------------------------------------------------

describe('48. the view of a file, for its owner alone', () => {
  test('the owner is given the bytes as an attachment that no cache keeps', async () => {
    const draft = await draftAtQuestions();
    const file = pdf('Letter of the Owner.pdf');
    const asset = await stored(draft, ANY, file);
    const answer = await open(service, draft.browser, filePath(asset));
    expect(answer.status).toBe(200);
    expect(answer.bytes).toEqual(file.bytes);
    expect(headerOf(answer, 'content-type')).toBe('application/pdf');
    // The name its `document` row holds, and not the id of the asset (ruling 74).
    expect(headerOf(answer, 'content-disposition')).toBe(
      `attachment; filename="Letter of the Owner.pdf"; filename*=UTF-8''Letter%20of%20the%20Owner.pdf`,
    );
    expect(headerOf(answer, 'cache-control')).toBe('private, no-store');
    expect(headerOf(answer, 'x-content-type-options')).toBe('nosniff');
    const policy = headerOf(answer, 'content-security-policy');
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain('sandbox');
  });

  test('each view by the owner is recorded once, by the ids of the person and of the row; a view that gives nothing is not', async () => {
    const draft = await draftAtQuestions();
    const asset = await stored(draft, ANY, pdf());
    const views = (): Promise<Record<string, unknown>[]> =>
      adminRows(
        service.world,
        `select e.kind, e.filter ->> 'id' = d.id::text as row, e.row_count::int as count
           from data_access_event e, document d
          where e.subject = 'document' and e.actor_person = $1 and d.application_id = $2`,
        [draft.person, draft.id],
      );
    expect(await views()).toEqual([]);
    expect((await open(service, draft.browser, filePath(asset))).status).toBe(200);
    expect(await views()).toEqual([{ kind: 'read', row: true, count: 1 }]);
    const other = await draftAtQuestions();
    expect((await open(service, other.browser, filePath(asset))).status).toBe(404);
    expect((await open(service, draft.browser, filePath(randomUUID()))).status).toBe(404);
    expect(await views()).toHaveLength(1);
  });

  test('a picture that could not be opened once it was stored says so beside its name', async () => {
    const draft = await draftAtQuestions();
    const asset = await stored(draft, ANY, png('example-picture.png'));
    const sentence = t('applyFile.unreadable');
    const before = await open(service, draft.browser, questionsPath());
    expect(wordsOf(before.page)).not.toContain(sentence);
    await asAdmin(service.world, (client) =>
      client.query(`update media_asset set state = 'failed', failure = 'decode' where id = $1`, [
        asset,
      ]),
    );
    const after = wordsOf((await open(service, draft.browser, questionsPath())).page);
    expect(after).toContain('example-picture.png');
    expect(after).toContain(sentence);
  });

  test('anyone else is told there is nothing there, in the words of a file that does not exist', async () => {
    const draft = await draftAtQuestions();
    const asset = await stored(draft, ANY, pdf());
    const applicant = await draftAtQuestions();
    const visitor = await newBrowser(service);
    for (const browser of [applicant.browser, visitor]) {
      const answer = await open(service, browser, filePath(asset));
      const nothing = await open(service, browser, filePath(randomUUID()));
      expect(answer.status).toBe(404);
      expect(nothing.status).toBe(404);
      expect(answer.body).toBe(nothing.body);
    }
    const signedOut = await send(service.main, { path: filePath(asset) });
    expect([302, 303, 401]).toContain(signedOut.status);
    expect((await open(service, draft.browser, filePath(asset))).status).toBe(200);
  });

  test('an asset no document of the person names is 404: of no one, of another season, out of form', async () => {
    const draft = await draftAtQuestions();
    const asset = await stored(draft, ANY, pdf());
    const [orphan] = await adminRows<{ id: string }>(
      service.world,
      `insert into media_asset (kind, content_type, hash, byte_size, state, uploaded_by)
       values ('pdf', 'application/pdf', repeat('0', 64), 10, 'ready', $1) returning id::text as id`,
      [draft.person],
    );
    const elsewhere = await newSeason(service.world, { questions: [fileQuestion(1)] });
    const paths = [
      filePath(orphan?.id ?? ''),
      filePath(asset, elsewhere),
      filePath('not-an-id'),
      `/apply/example-nowhere/file/${asset}`,
    ];
    for (const path of paths) {
      expect((await open(service, draft.browser, path)).status, path).toBe(404);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// A file replaced
// ---------------------------------------------------------------------------------------------------------

describe('48. a file replaced', () => {
  test('the new one takes the place of the old, whose row and bytes are deleted', async () => {
    const draft = await draftAtQuestions();
    const old = await stored(draft, ANY, pdf());
    expect((await fillStep(service, draft.browser, questionsPath(), 'next')).status).toBe(303);
    expect((await applicationRow(service.world, draft.id)).extra[ANY]).toBe(old);

    const asset = await stored(draft, ANY, png());
    expect(asset).not.toBe(old);
    expect(
      await adminCount(service.world, `select count(*) as n from media_asset where id = $1`, [old]),
    ).toBe(0);
    expect((await storedFiles()).filter((name) => name.includes(old))).toEqual([]);
    expect((await storedFiles()).filter((name) => name.includes(asset))).not.toEqual([]);
    expect((await open(service, draft.browser, filePath(old))).status).toBe(404);
    expect((await open(service, draft.browser, filePath(asset))).status).toBe(200);
    // The stored answer never names a file that is gone.
    expect((await applicationRow(service.world, draft.id)).extra[ANY]).not.toBe(old);

    expect((await fillStep(service, draft.browser, questionsPath(), 'next')).status).toBe(303);
    expect((await applicationRow(service.world, draft.id)).extra[ANY]).toBe(asset);
  });

  test("the other question's file stays", async () => {
    const draft = await draftAtQuestions();
    const kept = await stored(draft, PDF_ONLY, pdf());
    await stored(draft, ANY, pdf());
    await stored(draft, ANY, pdf());
    expect(await assetOf(draft.id, PDF_ONLY)).toBe(kept);
    expect((await open(service, draft.browser, filePath(kept))).status).toBe(200);
  });

  test('a file another document still names is kept when it is replaced', async () => {
    const draft = await draftAtQuestions();
    const other = await draftAtQuestions();
    const shared = await stored(draft, ANY, pdf());
    await asAdmin(service.world, (client) =>
      client.query(
        `insert into document (application_id, question_key, asset_id, uploaded_by)
         values ($1, $2, $3, $4)`,
        [other.id, ANY, shared, other.person],
      ),
    );
    await stored(draft, ANY, pdf());
    expect(
      await adminCount(service.world, `select count(*) as n from media_asset where id = $1`, [
        shared,
      ]),
    ).toBe(1);
    expect((await storedFiles()).some((name) => name.includes(shared))).toBe(true);
    expect((await open(service, other.browser, filePath(shared))).status).toBe(200);
  });

  test('a refused file leaves the one that stands', async () => {
    const draft = await draftAtQuestions();
    const asset = await stored(draft, PDF_ONLY, pdf());
    const answer = await upload(draft, PDF_ONLY, png());
    expect([303, 415, 422]).toContain(answer.status);
    expect(await assetOf(draft.id, PDF_ONLY)).toBe(asset);
    expect((await open(service, draft.browser, filePath(asset))).status).toBe(200);
  });

  test('two uploads at once leave one document, and no file that no document names', async () => {
    const draft = await draftAtQuestions();
    const files = await storedFiles();
    const assets = await assetCount();
    const to = await fileForm(draft.browser, ANY);
    const answers = await Promise.all([
      postFile(draft.browser, to, pdf()),
      postFile(draft.browser, to, pdf()),
    ]);
    expect(answers.map((each) => each.status)).toContain(303);
    for (const answer of answers) expect([303, 409]).toContain(answer.status);
    const asset = await assetOf(draft.id, ANY);
    expect(await assetCount()).toBe(assets + 1);
    const added = (await storedFiles()).filter((name) => !files.includes(name));
    expect(added.length).toBeGreaterThan(0);
    for (const name of added) expect(name).toContain(asset);
  });
});

// ---------------------------------------------------------------------------------------------------------
// A file taken away
// ---------------------------------------------------------------------------------------------------------

describe('58. a file taken away by its own button', () => {
  /** Fails unless nothing is left of the file: its asset, its bytes and its view. */
  async function expectGone(draft: Draft, asset: string, of: TestSeason = season): Promise<void> {
    expect(
      await adminCount(service.world, `select count(*) as n from media_asset where id = $1`, [
        asset,
      ]),
    ).toBe(0);
    expect((await storedFiles()).filter((name) => name.includes(asset))).toEqual([]);
    expect((await open(service, draft.browser, filePath(asset, of))).status).toBe(404);
  }

  test('of a draft: the row, the answer, the asset and the bytes are gone, and the file of the other question stays', async () => {
    const draft = await draftAtQuestions();
    expect(await removeForm(draft.browser, ANY)).toBeUndefined();
    const asset = await stored(draft, ANY, pdf());
    const kept = await stored(draft, PDF_ONLY, pdf());
    expect((await storedFiles()).some((name) => name.includes(asset))).toBe(true);
    const before = await applicationRow(service.world, draft.id);
    expect(before.extra).toEqual({ [ANY]: asset, [PDF_ONLY]: kept });

    const form = await removeForm(draft.browser, ANY);
    if (form === undefined) throw new Error('The page draws no button that takes the file away');
    const answer = await postRemove(draft.browser, form);

    expect(answer.status).toBe(303);
    const location = locationOf(answer);
    expect(location.pathname).toBe(`/apply/${season.slug}`);
    expect(location.searchParams.get('step')).toBe('season');
    expect((await documentsOf(draft.id)).map((row) => row.asset)).toEqual([kept]);
    const after = await applicationRow(service.world, draft.id);
    expect(after.extra).toEqual({ [PDF_ONLY]: kept });
    expect(after.version).toBe(before.version + 1);
    await expectGone(draft, asset);
    expect((await open(service, draft.browser, filePath(kept))).status).toBe(200);
    const told = await open(service, draft.browser, `${location.pathname}${location.search}`);
    expect(announced(told.page, 'status')).not.toBe('');
    expect(await removeForm(draft.browser, ANY)).toBeUndefined();
  });

  test('pressed again in another tab: the version it was drawn with has been left, and nothing more changes', async () => {
    const draft = await draftAtQuestions();
    await stored(draft, ANY, pdf());
    const form = await removeForm(draft.browser, ANY);
    if (form === undefined) throw new Error('The page draws no button that takes the file away');
    expect((await postRemove(draft.browser, form)).status).toBe(303);
    const before = await everything(draft.id);
    expect((await postRemove(draft.browser, form)).status).toBe(303);
    expect(await everything(draft.id)).toEqual(before);
  });

  test('of a sent application: a required one is replaced and not taken away, another is taken away, each edit recorded', async () => {
    const asked = await newSeason(service.world, {
      questions: [fileQuestion(1, { required: true }), fileQuestion(2), shortText(3)],
    });
    const draft = await draftAtQuestions(asked);
    const required = await stored(draft, ANY, pdf(), asked);
    const optional = await stored(draft, PDF_ONLY, pdf(), asked);
    // The control: while it is a draft, the required one has its button too.
    expect(await removeForm(draft.browser, ANY, asked)).toBeDefined();
    await markSent(draft.id);

    expect(await removeForm(draft.browser, ANY, asked)).toBeUndefined();
    const form = await removeForm(draft.browser, PDF_ONLY, asked);
    if (form === undefined) throw new Error('The page draws no button that takes the file away');
    // The button of the other question, its post aimed at the required one.
    const before = await everything(draft.id);
    const refused = await postRemove(draft.browser, form, asked, { question: ANY });
    expect(refused.status).toBe(303);
    expect(await everything(draft.id)).toEqual(before);
    expect(await editsOf(draft.id)).toEqual([]);
    const { pathname, search } = locationOf(refused);
    const told = await open(service, draft.browser, `${pathname}${search}`);
    expect(announced(told.page, 'alert')).not.toBe('');

    const replaced = await stored(draft, ANY, pdf(), asked);
    expect(replaced).not.toBe(required);
    await expectGone(draft, required, asked);
    expect((await applicationRow(service.world, draft.id)).extra).toEqual({
      [ANY]: replaced,
      [PDF_ONLY]: optional,
    });

    const again = await removeForm(draft.browser, PDF_ONLY, asked);
    if (again === undefined) throw new Error('The page draws no button that takes the file away');
    expect((await postRemove(draft.browser, again, asked)).status).toBe(303);
    await expectGone(draft, optional, asked);
    expect((await applicationRow(service.world, draft.id)).extra).toEqual({ [ANY]: replaced });
    expect(await editsOf(draft.id)).toEqual([['extra'], ['extra']]);
    // And each in the audit, by the fields it changed (decision 27).
    expect(
      await adminRows(
        service.world,
        `select actor_person::text as person, fields from audit_event
          where action = 'application.edit' and entity = 'application' and entity_id = $1 order by id`,
        [draft.id],
      ),
    ).toEqual([
      { person: draft.person, fields: ['extra'] },
      { person: draft.person, fields: ['extra'] },
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// A later version of the questions
// ---------------------------------------------------------------------------------------------------------

describe('12 and 48. a later version of the questions, published while the draft answers the one before', () => {
  const ADDED = questionKey(5);

  /** A draft with a file and a sensitive answer, in a season of its own. */
  async function answered(): Promise<{ of: TestSeason; draft: Draft; asset: string }> {
    const of = await newSeason(service.world, {
      questions: [fileQuestion(1), fileQuestion(2), shortText(3), longText(6, { class: 'C3' })],
    });
    const draft = await draftAtQuestions(of);
    const { version } = await applicationRow(service.world, draft.id);
    await saveOwnStep(service.world, draft.person, { id: draft.id, version }, 'season', {
      [TEXT]: 'An invented answer',
      [questionKey(6)]: 'An invented sensitive answer',
    });
    return { of, draft, asset: await stored(draft, PDF_ONLY, pdf(), of) };
  }

  function sensitiveCount(application: string): Promise<number> {
    return adminCount(
      service.world,
      `select count(*) as n from application_sensitive_answer where application_id = $1`,
      [application],
    );
  }

  /** What the page a post led to says of the questions, and the step by its own address does not. */
  async function expectToldOfChange(draft: Draft, answer: Answer, of: TestSeason): Promise<void> {
    const location = locationOf(answer);
    expect(location.pathname).toBe(`/apply/${of.slug}`);
    expect(location.searchParams.get('step')).toBe('season');
    const told = await open(service, draft.browser, `${location.pathname}${location.search}`);
    expect(announced(told.page, 'status')).toContain(t('applyPage.notice.changed'));
  }

  test('a file question only the later one holds is drawn and takes its file, and the draft moves with it as a save moves it', async () => {
    const { of, draft, asset } = await answered();
    expect(await sensitiveCount(draft.id)).toBe(1);
    const later = await insertDefinition(service.world, of.id, 2, [
      fileQuestion(2),
      fileQuestion(5),
    ]);
    const before = await applicationRow(service.world, draft.id);
    expect(before.definition).not.toBe(later);

    const answer = await upload(draft, ADDED, pdf(), of);

    expect(answer.status, answer.body.slice(0, 200)).toBe(303);
    const added = await assetOf(draft.id, ADDED);
    const after = await applicationRow(service.world, draft.id);
    expect(after.definition).toBe(later);
    expect(after.version).toBe(before.version + 1);
    // The answers the later version does not ask are dropped, the sealed one too; the others stand.
    expect(after.extra).toEqual({ [PDF_ONLY]: asset, [ADDED]: added });
    expect(await sensitiveCount(draft.id)).toBe(0);
    await expectToldOfChange(draft, answer, of);
    const plain = await open(service, draft.browser, questionsPath(of));
    expect(announced(plain.page, 'status')).toBe('');
    expect(wordsOf(plain.page)).toContain('example-letter.pdf');
  });

  test('a file taken away moves the draft as well', async () => {
    const { of, draft } = await answered();
    const form = await removeForm(draft.browser, PDF_ONLY, of);
    if (form === undefined) throw new Error('The page draws no button that takes the file away');
    const later = await insertDefinition(service.world, of.id, 2, [fileQuestion(2), shortText(3)]);

    const answer = await postRemove(draft.browser, form, of);

    expect(answer.status).toBe(303);
    const after = await applicationRow(service.world, draft.id);
    expect(after.definition).toBe(later);
    expect(after.extra).toEqual({ [TEXT]: 'An invented answer' });
    expect(await sensitiveCount(draft.id)).toBe(0);
    await expectToldOfChange(draft, answer, of);
  });

  test('a form drawn before, of a question the later one dropped: nothing is stored or moved, and the step says the questions changed', async () => {
    const { of, draft } = await answered();
    const to = await fileForm(draft.browser, ANY, of);
    await insertDefinition(service.world, of.id, 2, [fileQuestion(2), fileQuestion(5)]);
    const before = await everything(draft.id);

    const answer = await postFile(draft.browser, to, pdf());

    expect(answer.status).toBe(303);
    expect(await everything(draft.id)).toEqual(before);
    await expectToldOfChange(draft, answer, of);
  });

  test('a file refused leaves the draft at its version', async () => {
    const { of, draft } = await answered();
    await insertDefinition(service.world, of.id, 2, [
      fileQuestion(2),
      fileQuestion(5, { kinds: ['pdf'] }),
    ]);
    const before = await everything(draft.id);
    const answer = await upload(draft, ADDED, png(), of);
    expect(answer.status).toBe(303);
    expect(await everything(draft.id)).toEqual(before);
  });

  test('after sending, a later version changes nothing: its question is no question of this application', async () => {
    const { of, draft } = await answered();
    await markSent(draft.id);
    const to = await fileForm(draft.browser, ANY, of);
    await insertDefinition(service.world, of.id, 2, [fileQuestion(2), fileQuestion(5)]);
    const before = await everything(draft.id);
    const answer = await postFile(draft.browser, to, pdf(), { question: ADDED });
    expect(answer.status).toBe(404);
    expect(await everything(draft.id)).toEqual(before);
    await stored(draft, ANY, pdf(), of);
    expect((await applicationRow(service.world, draft.id)).definition).toBe(before.row.definition);
  });
});

// ---------------------------------------------------------------------------------------------------------
// The deployment and the log
// ---------------------------------------------------------------------------------------------------------

describe('53. a deployment without the secrets', () => {
  test(
    '503 to an upload, nothing stored',
    async () => {
      const draft = await draftAtQuestions();
      const to = await fileForm(draft.browser, ANY);
      const before = await everything(draft.id);
      const instance = await service.start({ APP_FORM_SECRET: '' });
      const answer = await postFile(draft.browser, to, pdf(), {}, { instance });
      expect(answer.status).toBe(503);
      expect(await everything(draft.id)).toEqual(before);
    },
    LONG_TIMEOUT,
  );
});

describe('the name of a file', () => {
  test('is in no line of the log and in no address a browser was sent to', async () => {
    const draft = await draftAtQuestions();
    await stored(draft, ANY, pdf('Scrisoare a lui Example.pdf'));
    const log = service.main.output();
    expect(service.trace.typed).toContain('Scrisoare a lui Example.pdf');
    expect(log).toContain('"service":"app"');
    expect(foundIn(log, service.trace.typed)).toEqual([]);
    expect(service.trace.locations.length).toBeGreaterThan(0);
    expect(foundIn(service.trace.locations.join('\n'), service.trace.typed)).toEqual([]);
  });
});
