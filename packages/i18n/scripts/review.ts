/**
 * The second reading of the translated texts (docs/slices/P1-15.md, decision 3), from the command line:
 *
 * - `npm run i18n:unread` writes one line per unread text, its source and its key, and exits 1 when any
 *   text is unread.
 * - `npm run i18n:review -- <source> <key>…` records the digests of the named keys' current texts, and
 *   `npm run i18n:review -- <source> --all` those of every key of the source. A key the source does not
 *   have is refused and nothing is recorded.
 *
 * Exit codes: 0 done, 1 something unread or refused, 2 the command or the ledger cannot be used. No line
 * holds a text. Two readers may record at the same time: a recording holds `reviewed.json.lock`, made with
 * the `wx` flag and waited for a bounded time, while it reads and writes the ledger, writes the ledger to a
 * temporary file and renames it into place, and removes the lock when it ends.
 */
import { randomUUID } from 'node:crypto';
import { open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import {
  emailTemplates,
  TEMPLATE_TYPES,
  type TemplateLanguage,
} from '../../../apps/idp-provision/src/email-templates.ts';
import { es } from '../src/messages/es.ts';
import { ro } from '../src/messages/ro.ts';
import {
  isReviewSource,
  type Ledger,
  parseLedger,
  recordReadings,
  REVIEW_SOURCES,
  type ReviewSource,
  serializeLedger,
  type Texts,
  unreadLine,
  unreadTexts,
} from '../src/review.ts';

/** The ledger this script reads and writes. */
export const LEDGER_PATH = fileURLToPath(new URL('../reviewed.json', import.meta.url));

/** How long a recording waits for another reader's lock: 100 tries, 100 ms apart. */
const LOCK_TRIES = 100;
const LOCK_PAUSE_MS = 100;

/** The organisation's name as the provider's templates are rendered for reading: the hole of their wording. */
const ORGANISATION_HOLE = '{organisation}';

/** The placeholder of the code; its paragraph is not a text a reader reads. */
const CODE_PLACEHOLDER = '{{code}}';

const UNESCAPES: Readonly<Record<string, string>> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
};

/** The paragraphs of a template's HTML as text: the layout escapes every string it is given. */
function paragraphsOf(html: string): string[] {
  return [...html.matchAll(/<p\b[^>]*>([^<]*)<\/p>/g)]
    .map((match) => (match[1] ?? '').replace(/&(?:amp|lt|gt|quot|#39);/g, (e) => UNESCAPES[e] ?? e))
    .filter((text) => text !== CODE_PLACEHOLDER);
}

/**
 * The texts of the provider's code emails in one language (apps/idp-provision/src/email-templates.ts), by
 * `<language tag>.<usage type>.<field>`: the subject, the sentence above the code (`lead`) and the note under
 * it (`note`). The layout's own words are messages (`email.footer.automatic`) and are read there. Throws when
 * a template has other than two paragraphs besides the code, which means its layout changed under this
 * reading.
 */
export function providerEmailTexts(language: TemplateLanguage): Record<string, string> {
  const texts: Record<string, string> = {};
  for (const template of emailTemplates(ORGANISATION_HOLE)) {
    if (template.languageTag !== language) continue;
    const prefix = `${language}.${template.templateType}`;
    const paragraphs = paragraphsOf(template.content);
    const [lead, note] = paragraphs;
    if (paragraphs.length !== 2 || lead === undefined || note === undefined) {
      throw new Error(`The provider's template ${prefix} does not have a lead and a note`);
    }
    texts[`${prefix}.subject`] = template.subject;
    texts[`${prefix}.lead`] = lead;
    texts[`${prefix}.note`] = note;
  }
  if (Object.keys(texts).length !== TEMPLATE_TYPES.length * 3) {
    throw new Error(`The provider's templates in ${language} are not one per usage type`);
  }
  return texts;
}

/** The current texts of every source. */
export function currentSources(): Record<ReviewSource, Texts> {
  return {
    'messages.ro': ro,
    'messages.es': es,
    'providerEmails.ro': providerEmailTexts('ro-RO'),
    'providerEmails.es': providerEmailTexts('es'),
  };
}

export interface ReviewOptions {
  ledgerPath: string;
  sources: Readonly<Record<ReviewSource, Texts>>;
  /** A line of the result. */
  write: (line: string) => void;
  /** A line about a refusal or a command that cannot be used. */
  warn: (line: string) => void;
}

class UsageError extends Error {}

async function readLedger(path: string): Promise<Ledger> {
  return parseLedger(JSON.parse(await readFile(path, 'utf8')));
}

function errorCode(error: unknown): unknown {
  return error instanceof Error ? Reflect.get(error, 'code') : undefined;
}

/** Holds the ledger's lock while `work` runs; waits for another reader's lock a bounded time. */
async function withLock<T>(ledgerPath: string, work: () => Promise<T>): Promise<T> {
  const lockPath = `${ledgerPath}.lock`;
  for (let tries = 1; ; tries += 1) {
    try {
      const handle = await open(lockPath, 'wx');
      await handle.close();
      break;
    } catch (error) {
      if (errorCode(error) !== 'EEXIST') throw error;
      if (tries >= LOCK_TRIES) {
        throw new UsageError(
          `The ledger is locked by another reader (${lockPath}); remove the lock if no reader is running`,
        );
      }
      await sleep(LOCK_PAUSE_MS);
    }
  }
  try {
    return await work();
  } finally {
    await rm(lockPath, { force: true });
  }
}

/** Writes the ledger beside itself and renames it into place, so that no reader sees half a file. */
async function writeLedger(path: string, ledger: Ledger): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, serializeLedger(ledger), { encoding: 'utf8', flag: 'wx' });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function listUnread(args: readonly string[], options: ReviewOptions): Promise<number> {
  if (args.length > 0) throw new UsageError('unread takes no arguments');
  const unread = unreadTexts(await readLedger(options.ledgerPath), options.sources);
  for (const text of unread) options.write(unreadLine(text));
  options.write(
    unread.length === 0 ? 'Every text has been read.' : `${unread.length} unread texts.`,
  );
  return unread.length === 0 ? 0 : 1;
}

async function record(args: readonly string[], options: ReviewOptions): Promise<number> {
  const [source, ...rest] = args;
  if (!isReviewSource(source)) {
    throw new UsageError(`review takes a source first, one of ${REVIEW_SOURCES.join(', ')}`);
  }
  const all = rest.includes('--all');
  if (all ? rest.length !== 1 : rest.length === 0) {
    throw new UsageError('review takes the keys read, or --all alone');
  }
  const texts = options.sources[source];
  const keys = all ? Object.keys(texts) : [...new Set(rest)];
  return withLock(options.ledgerPath, async () => {
    const before = await readLedger(options.ledgerPath);
    const { ledger, refused } = recordReadings(before, source, texts, keys);
    if (refused.length > 0) {
      for (const key of refused) options.warn(`Not a key of ${source}: ${key}`);
      options.warn('Nothing was recorded.');
      return 1;
    }
    await writeLedger(options.ledgerPath, ledger);
    options.write(`Recorded ${keys.length} texts of ${source}.`);
    return 0;
  });
}

/** Runs one command; returns the exit code. */
export async function runReview(args: readonly string[], options: ReviewOptions): Promise<number> {
  const [command, ...rest] = args;
  try {
    if (command === 'unread') return await listUnread(rest, options);
    if (command === 'review') return await record(rest, options);
    throw new UsageError('The command is unread, or review <source> <key>… | --all');
  } catch (error) {
    if (error instanceof UsageError || error instanceof TypeError || error instanceof SyntaxError) {
      options.warn(error.message);
      return 2;
    }
    const code = errorCode(error);
    options.warn(`The ledger cannot be used${typeof code === 'string' ? ` (${code})` : ''}`);
    return 2;
  }
}

async function main(): Promise<number> {
  const warn = (line: string): void => {
    process.stderr.write(`${line}\n`);
  };
  let sources: Record<ReviewSource, Texts>;
  try {
    sources = currentSources();
  } catch (error) {
    warn(error instanceof Error ? error.message : 'The sources cannot be read');
    return 2;
  }
  return runReview(process.argv.slice(2), {
    ledgerPath: LEDGER_PATH,
    sources,
    write: (line) => process.stdout.write(`${line}\n`),
    warn,
  });
}

if (import.meta.main) process.exitCode = await main();
