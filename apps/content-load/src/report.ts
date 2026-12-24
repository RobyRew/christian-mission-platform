/**
 * `report` (docs/slices/P1-15.md, decision 4 over a database, "src/report.ts"): every translatable text the
 * public site, the sign-in pages or an email shows, read from the database after a load, with `missing`
 * where a language asked has no text and `same` where its text equals the English one (a warning). What is
 * read, each through the store function of the slice that owns it:
 *
 * - the blocks of the current published revision of every page key (`currentRevision`,
 *   `missingTranslations`);
 * - every season's name and place, its words per state, the notes of its costs and its hero's alternative text;
 * - the texts of the current published questions of each season not archived;
 * - the title and description of each published resource;
 * - the label of each listed contact route.
 *
 * The report reads as the person named by `--as`, under the contexts of the permissions that keep each
 * section (decision 8): `content.manage` (pages, resources), `seasons.manage` (seasons and their
 * questions), `inbox.manage` (contact routes), each held for the organisation plainly. A section whose
 * permission the person lacks is reported `refused` and not read. Nothing is written.
 *
 * A finding names the section, the item's key (a page key, a season's slug, a resource's id, a route's
 * key), the field and the locale; never a text.
 */
import { type Block, missingTranslations, PAGE_KEYS, textsOf } from '@platform/content/blocks';
import { currentRevision } from '@platform/content/store';
import { listRoutes } from '@platform/contact/routes';
import { loadActor } from '@platform/db/actor';
import { type Context, type Pool, withContext } from '@platform/db/context';
import type { Definition, Translated } from '@platform/forms/definition';
import { currentPublished } from '@platform/forms/store';
import type { Locale } from '@platform/i18n';
import type { MediaClient } from '@platform/media/assets';
import { listResources } from '@platform/resources/store';
import { listCosts, listSeasons, listWords } from '@platform/season/store';

import { place } from './bundle.ts';
import { translationFindings } from './check.ts';
import type { Finding, Section } from './finding.ts';
import { organisationContext } from './load.ts';

export interface ReportOptions {
  pool: Pool<MediaClient>;
  /** The id of the person the report reads as. */
  as: string;
  /** The languages kept (decision 22); English is always among them. */
  languages: readonly Locale[];
}

type Translation = 'ro' | 'es';
type Step = string | number;

/** A block's field as a finding names it: the block's key, then the dotted path, an index as a number. */
function blockSteps(block: string, field: string): Step[] {
  const steps =
    field === ''
      ? []
      : field.split('.').map((step) => (/^[0-9]+$/.test(step) ? Number(step) : step));
  return [block, ...steps];
}

function pageFindings(
  key: string,
  blocks: readonly Block[],
  locales: readonly Translation[],
): Finding[] {
  const findings: Finding[] = [];
  for (const missing of missingTranslations(blocks)) {
    if (!locales.includes(missing.locale)) continue;
    findings.push({
      level: 'missing',
      ...place('pages', key, blockSteps(missing.block, missing.field)),
      locale: missing.locale,
    });
  }
  for (const block of blocks) {
    for (const [field, value] of textsOf(block)) {
      const same = translationFindings('pages', key, blockSteps(block.key, field), value, locales);
      findings.push(...same.filter((found) => found.level === 'same'));
    }
  }
  return findings;
}

async function readPages(client: MediaClient, locales: readonly Translation[]): Promise<Finding[]> {
  const findings: Finding[] = [];
  for (const key of PAGE_KEYS) {
    const revision = await currentRevision(client, key);
    if (revision !== null) findings.push(...pageFindings(key, revision.blocks, locales));
  }
  return findings;
}

function questionFindings(
  slug: string,
  definition: Definition,
  locales: readonly Translation[],
): Finding[] {
  const findings: Finding[] = [];
  const texts = (field: Step[], value: Translated | null | undefined): void => {
    findings.push(...translationFindings('seasons', slug, field, value, locales));
  };
  for (const question of definition.questions) {
    texts(['questions', question.key, 'label'], question.label);
    texts(['questions', question.key, 'hint'], question.hint);
    if (question.type === 'single_choice' || question.type === 'multiple_choice') {
      for (const option of question.options) {
        texts(['questions', question.key, 'options', option.key, 'label'], option.label);
      }
    }
  }
  return findings;
}

async function readSeasons(
  client: MediaClient,
  locales: readonly Translation[],
): Promise<Finding[]> {
  const findings: Finding[] = [];
  for (const season of await listSeasons(client)) {
    const texts = (field: Step[], value: Translated | null | undefined): void => {
      findings.push(...translationFindings('seasons', season.slug, field, value, locales));
    };
    texts(['name'], season.name);
    texts(['place'], season.place);
    for (const words of await listWords(client, season.id)) {
      texts(['words', words.state, 'headline'], words.headline);
      texts(['words', words.state, 'sentence'], words.sentence);
    }
    for (const cost of await listCosts(client, season.id)) {
      texts(['costs', cost.region, 'note'], cost.note);
    }
    if (season.hero !== null) texts(['hero', 'alt'], season.hero.alt);
    if (season.state !== 'archived') {
      const questions = await currentPublished(client, season.id, 'application');
      if (questions !== null) {
        findings.push(...questionFindings(season.slug, questions.definition, locales));
      }
    }
  }
  return findings;
}

async function readResources(
  client: MediaClient,
  locales: readonly Translation[],
): Promise<Finding[]> {
  const findings: Finding[] = [];
  for (const resource of await listResources(client, { published: true })) {
    findings.push(
      ...translationFindings('resources', resource.id, ['title'], resource.title, locales),
      ...translationFindings(
        'resources',
        resource.id,
        ['description'],
        resource.description,
        locales,
      ),
    );
  }
  return findings;
}

async function readRoutes(
  client: MediaClient,
  locales: readonly Translation[],
): Promise<Finding[]> {
  const findings: Finding[] = [];
  for (const route of await listRoutes(client)) {
    if (!route.listed) continue;
    findings.push(
      ...translationFindings('contactRoutes', route.key, ['label'], route.label, locales),
    );
  }
  return findings;
}

/** The sections of the report, in the order they are read, each with the permission that keeps it. */
const SECTIONS: readonly {
  section: Section;
  permission: string;
  read: (client: MediaClient, locales: readonly Translation[]) => Promise<Finding[]>;
}[] = [
  { section: 'pages', permission: 'content.manage', read: readPages },
  { section: 'seasons', permission: 'seasons.manage', read: readSeasons },
  { section: 'resources', permission: 'content.manage', read: readResources },
  { section: 'contactRoutes', permission: 'inbox.manage', read: readRoutes },
];

/**
 * The translations the database lacks in the languages asked, section by section: `missing` for each text
 * without one, `same` for each equal to English. An empty list, or one of `same` alone, is a database whose
 * texts are complete.
 */
export async function translationReport(options: ReportOptions): Promise<Finding[]> {
  const locales = (['ro', 'es'] as const).filter((locale) => options.languages.includes(locale));
  const connection = await options.pool.connect();
  try {
    const client: MediaClient = connection;
    const actor = await loadActor(client, options.as, { secondFactor: true });
    if (actor === undefined) return [{ level: 'refused', section: 'bundle', code: 'no_person' }];

    const contexts = new Map<string, Context | null>();
    for (const { permission } of SECTIONS) {
      if (!contexts.has(permission)) {
        contexts.set(permission, organisationContext(actor, permission));
      }
    }

    const findings: Finding[] = [];
    for (const { section, permission, read } of SECTIONS) {
      const context = contexts.get(permission) ?? null;
      if (context === null) {
        findings.push({ level: 'refused', section, code: 'not_allowed' });
        continue;
      }
      findings.push(...(await withContext(client, context, (inner) => read(inner, locales))));
    }
    return findings;
  } finally {
    connection.release();
  }
}
