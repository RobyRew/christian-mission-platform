/**
 * Adding a material from its file or its link (docs/slices/P1-23.md, section 4 and picture 34): one form, whose target is
 * a new material of a kind, or one that has nothing yet in a language.
 *
 * - `to` is `new.<kind>` or `<id>.<version>`; `locale` the language of the file or the link; `file` a PDF, or `url` an
 *   address. `title` is a new material's; left empty it is the file's name (./propose.ts). It is written in English, which
 *   every title needs (docs/slices/P1-08.md, decision 18), and in the language of the file when that is another.
 * - With `season` a new material belongs to it, and a song goes last in its list.
 * - A new song may come with its title alone: its words are written on its page.
 * - Nothing is written over: a language that has a file or a link already is refused, since the page of the material
 *   replaces it. Nothing is published.
 * - A new title that names a village, a team or a leader still a secret is asked about first (docs/slices/P1-24.md,
 *   rule 6). A browser does not send a chosen file twice, so the question asks for it again.
 *
 * A form without a file posted as before (`kind`, `title.en`, …) is the page's own to read (./form.ts).
 */
import type { Actor } from '@platform/core/access/authorize';
import { normalId } from '@platform/core/access/scopes';
import { createLogger } from '@platform/core/log';
import { UploadError } from '@platform/media/errors';
import { ResourceError } from '@platform/resources/errors';
import {
  isResourceKind,
  isResourceLocale,
  type ResourceKind,
  type ResourceLocale,
} from '@platform/resources/input';
import { deleteResource, setItem } from '@platform/resources/publish';
import { addToSetlist } from '@platform/resources/setlist';
import { createResource, getResource, type Resource, setSeasons } from '@platform/resources/store';
import type pg from 'pg';

import { failureFields } from '../../database.ts';
import { asStaff } from '../../staff.ts';
import { answerOf } from '../panel/question.ts';
import type { SecretWords } from '../panel/secret-words.ts';
import { materialSecrets } from './actions.ts';
import { changeFiles, outsideTransaction, PERMISSION } from './change.ts';
import { inputFaults, linkFaults } from './form.ts';
import { proposed } from './propose.ts';
import { withStoredPdf } from './stored.ts';

const log = createLogger({ service: 'app' });

/** What is wrong with a post, each a sentence of the strip. */
export type AddFault =
  | 'none'
  | 'again'
  | 'type'
  | 'size'
  | 'link'
  | 'title'
  | 'title_long'
  | 'title_markup'
  | 'where'
  | 'held'
  | 'stale'
  | 'gone';

const STATUS: Readonly<Record<AddFault, 404 | 409 | 413 | 422>> = {
  none: 422,
  again: 422,
  type: 422,
  size: 413,
  link: 422,
  title: 422,
  title_long: 422,
  title_markup: 422,
  where: 422,
  held: 409,
  stale: 409,
  gone: 404,
};

/** A post refused for something the person can put right in the strip. */
export class AddRefusal extends Error {
  readonly fault: AddFault;
  readonly status: 404 | 409 | 413 | 422;

  constructor(fault: AddFault) {
    super(`The material was not added: ${fault}`);
    this.name = 'AddRefusal';
    this.fault = fault;
    this.status = STATUS[fault];
  }
}

type Target = { kind: ResourceKind } | { id: string; expected: number };

/** The value of the choice for a new material, and for one that is there. */
export const newTarget = (kind: ResourceKind): string => `new.${kind}`;
export const targetOf = (material: Pick<Resource, 'id' | 'version'>): string =>
  `${material.id}.${String(material.version)}`;

function targetIn(value: string): Target | undefined {
  const [first = '', second = ''] = value.split('.');
  if (first === 'new') return isResourceKind(second) ? { kind: second } : undefined;
  const id = normalId(first);
  const expected = Number(second);
  return id !== undefined && /^[1-9]\d{0,9}$/.test(second) ? { id, expected } : undefined;
}

export interface AddOptions {
  pool: pg.Pool;
  actor: Actor;
  form: FormData;
  route: string;
  requestId: string;
}

/** The material that was added to, or the question to ask before a new one is written. */
export type AddOutcome =
  | { added: string }
  /** A song that came without a file, with the language its words are written in next. */
  | { song: string; locale: ResourceLocale }
  /** The question, and whether it asks for the file again. */
  | { words: SecretWords; file: boolean }
  /** "Change it" of that question: the form is drawn as it was typed. */
  | { back: true };

const textOf = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === 'string' ? value : '';
};

/** The faults of a title in the words of the strip. */
function refuseTitle(kind: ResourceKind, title: Resource['title']): void {
  const faults = inputFaults({ kind, title, description: { en: '' } });
  const [code] = [...faults].flatMap(([field, fault]) =>
    field.startsWith('title') ? [fault] : [],
  );
  if (code === undefined) return;
  throw new AddRefusal(
    code === 'too_long' ? 'title_long' : code === 'markup' ? 'title_markup' : 'title',
  );
}

/** What the item of a language becomes. */
type Value = { asset: string } | { url: string };

export async function addMaterial(options: AddOptions): Promise<AddOutcome> {
  const { pool, actor, form, route, requestId } = options;
  const answer = answerOf(form);
  if (answer === 'no') return { back: true };
  const target = targetIn(textOf(form, 'to'));
  const locale = form.get('locale');
  if (target === undefined || !isResourceLocale(locale)) throw new AddRefusal('where');

  const url = textOf(form, 'url').trim();
  const sent = form.get('file');
  const file = sent instanceof File && sent.size > 0 ? sent : undefined;
  if (url !== '' && linkFaults(url).size > 0) throw new AddRefusal('link');
  const empty = url === '' && file === undefined;
  // The question about a secret name asks again for a file that was sent, so without one the song is not made of its
  // title alone.
  const again = answer === 'yes' && form.has('file');
  const wordsAlone = empty && !again && 'kind' in target && target.kind === 'song';
  if (empty && !wordsAlone) throw new AddRefusal(again ? 'again' : 'none');

  /** The file is kept before anything names it, and deleted again when nothing does. */
  const withValue = async <T>(work: (value: Value) => Promise<T>): Promise<T> => {
    if (url !== '' || file === undefined) return work({ url });
    try {
      return await withStoredPdf({ pool, actor, file, route, requestId }, (asset) =>
        work({ asset }),
      );
    } catch (error) {
      if (!(error instanceof UploadError)) throw error;
      throw new AddRefusal(error.code === 'too_large' ? 'size' : 'type');
    }
  };
  const fill = (id: string, expected: number, value: Value): Promise<void> =>
    changeFiles(pool, { actor, resource: id, requestId }, (outside) =>
      setItem({ ...outside, id, expected, locale, value }),
    );

  if ('id' in target) {
    const { id, expected } = target;
    const resource = await asStaff(pool, actor, PERMISSION, (client) => getResource(client, id));
    if (resource === null) throw new AddRefusal('gone');
    if (resource.items.some((item) => item.locale === locale)) throw new AddRefusal('held');
    if (resource.version !== expected) throw new AddRefusal('stale');
    try {
      await withValue((value) => fill(id, expected, value));
    } catch (error) {
      if (error instanceof ResourceError && error.code === 'stale') throw new AddRefusal('stale');
      throw error;
    }
    return { added: id };
  }

  const { kind } = target;
  const typed = textOf(form, 'title').trim();
  const name = typed === '' && file !== undefined ? proposed(file.name).title : typed;
  const title: Resource['title'] = { en: name, ...(locale === 'en' ? {} : { [locale]: name }) };
  refuseTitle(kind, title);
  const input = { kind, title, description: { en: '' } };
  const words =
    answer === 'yes'
      ? undefined
      : await asStaff(pool, actor, PERMISSION, (client) => materialSecrets(client, input));
  if (words !== undefined) return { words, file: file !== undefined };
  const season = normalId(textOf(form, 'season'));

  const make = (): Promise<Resource> =>
    asStaff(pool, actor, PERMISSION, async (client) => {
      const created = await createResource(client, input);
      if (season === undefined) return created;
      if (kind === 'song') await addToSetlist(client, { season, resource: created.id });
      return setSeasons(client, {
        id: created.id,
        seasons: [season],
        expected: created.version,
      });
    });
  if (wordsAlone) return { song: (await make()).id, locale };

  const added = await withValue(async (value) => {
    const made = await make();
    try {
      await fill(made.id, made.version, value);
    } catch (error) {
      // A material whose file could not be set is no material: it goes, and the file with it.
      await outsideTransaction(pool, actor, (outside) =>
        deleteResource({ ...outside, id: made.id, expected: made.version }),
      ).catch((deletion: unknown) => {
        log.warn('material without a file not deleted', {
          route,
          requestId,
          resource: made.id,
          ...failureFields(deletion),
        });
      });
      throw error;
    }
    return made.id;
  });
  return { added };
}
