/**
 * The request of a page of the automatic emails (docs/slices/P1-14.md, decision 26; docs/slices/P1-23.md, sections 4
 * and 5), the same at the organisation's level and at a season's: a list reads the level's emails; the post of one
 * runs its action and leaves the redirect in `locals.seeOther`, and a refused post is drawn again with its status, the
 * values posted kept unless somebody else saved meanwhile.
 *
 * Every reading and every action runs in one transaction under `seasons.manage` where the actor holds it
 * plainly (`asStaff`), which the route's guard checked for the level the address names.
 */
import { isLocale, type Locale } from '@platform/i18n';
import type { AstroGlobal } from 'astro';

import { templateSettings } from '../../mail.ts';
import { asStaff, readForm, type StaffRequest } from '../../staff.ts';
import { answerOf, type Kept, keptFields } from '../panel/question.ts';
import type { SecretWords } from '../panel/secret-words.ts';
import { postedValues, type Values } from '../staff/form.ts';

import { type Outcome, performPost, TEMPLATE_FORM_MAX_BYTES } from './actions.ts';
import { type EditorPage, type ListPage, loadEditor, loadList } from './load.ts';
import { keyAddress, listedKey, listedKeys, type Stand } from './paths.ts';
import { type Refusal, refusalOf } from './refusal.ts';
import { sendOne } from './send.ts';

type Astro = Pick<AstroGlobal, 'locals' | 'request' | 'url' | 'response'>;

/** The radio of the language shown, which is posted with the words, and its name in the address after a redirect. */
export const SHOWN = 'shown';
/** The button "Send me one": it posts the form of the words, under a name of its own beside their `action`. */
export const SEND = 'send';

/** What a list draws: the level's emails, or the refusal that stood in the way. */
export interface ListResult {
  data: ListPage | undefined;
  refusal: Refusal | undefined;
}

/** Reads the list of `stand`, and sets the answer's status of a refusal. */
export async function emailsPage(
  astro: Astro,
  staff: StaffRequest,
  { level }: Stand,
  page: string,
): Promise<ListResult> {
  const where = { requestId: astro.locals.requestId, page };
  try {
    const { pool } = astro.locals.services();
    const data = await asStaff(pool, staff.actor, 'seasons.manage', (client) =>
      loadList(client, level, listedKeys(level)),
    );
    return { data, refusal: undefined };
  } catch (error) {
    const refusal = refusalOf(error, where);
    astro.response.status = refusal.status;
    return { data: undefined, refusal };
  }
}

/** What the page of one email draws, once its post, if any, has run. */
export type EditorResult =
  /** The post succeeded: the middleware answers 303 to `locals.seeOther`. */
  | { kind: 'redirect' }
  | {
      kind: 'draw';
      /** Absent when the email could not be read: drawn by the refusal alone. */
      data: EditorPage | undefined;
      refusal: Refusal | undefined;
      /** The language shown first: the one posted, or the address's, or the page's own. */
      shown: Locale;
      /** The values drawn in place of the stored words: of a save refused as `invalid`, and of what was sent to try. */
      posted: Values | undefined;
      /** What was typed over words somebody else saved meanwhile: shown to copy, never put into the form. */
      typed: Values | undefined;
      /** The address "Send me one" sent it to. */
      sent: string | undefined;
      /** The question before words are saved that name a secret, and everything it posts again. */
      asks: { secrets: SecretWords; fields: Kept[] } | undefined;
      /** The question asked before a reset. */
      confirm: 'reset' | undefined;
      /**
       * The version the question's form carries: the one the reset was posted with, not the one read
       * afresh (hardening review H6, P1-14.1).
       */
      confirmExpected: string | undefined;
    };

/** A page before anything was read or posted. */
const NOTHING = {
  kind: 'draw' as const,
  data: undefined as EditorPage | undefined,
  refusal: undefined as Refusal | undefined,
  posted: undefined as Values | undefined,
  typed: undefined as Values | undefined,
  sent: undefined as string | undefined,
  asks: undefined as { secrets: SecretWords; fields: Kept[] } | undefined,
  confirm: undefined as 'reset' | undefined,
  confirmExpected: undefined as string | undefined,
};

/**
 * Runs the request of the page of the email `named` at `stand`, and sets the answer's status. `sample` is the season
 * in the frame, which the letters of the organisation's words are filled from.
 */
export async function emailPage(
  astro: Astro,
  staff: StaffRequest,
  stand: Stand,
  { named, page, sample }: { named: string | undefined; page: string; sample?: string | undefined },
): Promise<EditorResult> {
  const where = { requestId: astro.locals.requestId, page };
  const { level } = stand;
  const asked = astro.url.searchParams.get(SHOWN);
  const drawn = { ...NOTHING, shown: isLocale(asked) ? asked : staff.locale };
  const key = listedKey(level, named);
  if (key === undefined) {
    astro.response.status = 404;
    return { ...drawn, refusal: { kind: 'not_found', status: 404 } };
  }
  const { pool } = astro.locals.services();
  const settings = templateSettings(astro.locals.settings);

  if (astro.request.method === 'POST') {
    let form: URLSearchParams | undefined;
    try {
      const read = await readForm(astro.request, TEMPLATE_FORM_MAX_BYTES);
      form = read;
      const language = read.get(SHOWN);
      if (isLocale(language)) drawn.shown = language;
      if (read.has(SEND)) {
        drawn.sent = await asStaff(pool, staff.actor, 'seasons.manage', async (client) =>
          sendOne(client, {
            page: await loadEditor(client, level, key, settings, sample),
            form: read,
            language: drawn.shown,
            settings,
            person: staff.actor.person,
          }),
        );
        drawn.posted = postedValues(read);
      } else if (read.get('action') === 'save' && answerOf(read) === 'no') {
        // The way back of the question before a save: the form as it was typed, and nothing saved.
        drawn.posted = postedValues(read);
      } else {
        const outcome: Outcome = await asStaff(pool, staff.actor, 'seasons.manage', (client) =>
          performPost(client, {
            level,
            key,
            form: read,
            personId: staff.actor.person,
            allowedOrigins: settings.allowedOrigins,
          }),
        );
        if ('secrets' in outcome) {
          drawn.asks = { secrets: outcome.secrets, fields: keptFields(read) };
          drawn.posted = postedValues(read);
        } else if ('confirm' in outcome) {
          drawn.confirm = outcome.confirm;
          drawn.confirmExpected = outcome.expected;
        } else {
          astro.locals.seeOther = keyAddress(stand, key, astro.url, {
            done: outcome.done,
            ...(drawn.shown === staff.locale ? {} : { [SHOWN]: drawn.shown }),
          });
          return { kind: 'redirect' };
        }
      }
    } catch (error) {
      drawn.refusal = refusalOf(error, where);
      const kept = ['invalid', 'no_address', 'too_many'].includes(drawn.refusal.kind);
      if (form !== undefined) {
        if (kept) drawn.posted = postedValues(form);
        if (drawn.refusal.kind === 'stale') drawn.typed = typedOf(form);
      }
    }
  }

  if (drawn.refusal?.kind !== 'failed') {
    try {
      drawn.data = await asStaff(pool, staff.actor, 'seasons.manage', (client) =>
        loadEditor(client, level, key, settings, sample),
      );
    } catch (error) {
      drawn.refusal = refusalOf(error, where);
      drawn.posted = undefined;
    }
  }
  const { data, posted } = drawn;
  // The words were saved by someone else between the refused post and this reading: the values posted
  // belong to the words as they were, and drawing them with the newer version would write over that save.
  if (
    data?.editable === true &&
    posted !== undefined &&
    (posted['expected'] ?? '') !== data.expected
  ) {
    drawn.typed = typedOf(posted);
    drawn.posted = undefined;
    drawn.asks = undefined;
    // What was sent went, whoever saved meanwhile: the page says both.
    drawn.refusal = { kind: 'stale', status: 409 };
  }
  // The same for the question before a reset: words saved between the comparison and this reading are
  // not the words the person chose to remove, so the reset is answered as stale and nothing is asked.
  if (
    drawn.confirm !== undefined &&
    data !== undefined &&
    drawn.confirmExpected !== data.expected
  ) {
    drawn.confirm = undefined;
    drawn.confirmExpected = undefined;
    drawn.refusal = { kind: 'stale', status: 409 };
  }
  if (drawn.refusal !== undefined) astro.response.status = drawn.refusal.status;
  if (drawn.refusal?.kind === 'too_many') {
    astro.response.headers.set('Retry-After', String(drawn.refusal.retryAfterSeconds));
  }
  return drawn;
}

/**
 * Where a read of the address the page of an email had leads on to, in one step; nothing for a post, and for a key that
 * stands in no list, which is answered there.
 */
export function keyLeads(
  { request, url }: Pick<Astro, 'request' | 'url'>,
  stand: Stand,
  named: string | undefined,
): string | undefined {
  if (request.method === 'POST') return undefined;
  const key = listedKey(stand.level, named);
  if (key === undefined) return undefined;
  const shown = url.searchParams.get(SHOWN);
  return keyAddress(stand, key, url, isLocale(shown) ? { [SHOWN]: shown } : {});
}

/** What the page of an email draws while there is no season it could be of, or none could be read. */
export function unread(
  locale: Locale,
  status: number,
): Extract<EditorResult, { kind: 'draw' }> & { data: undefined } {
  return {
    ...NOTHING,
    data: undefined,
    refusal: status === 404 ? { kind: 'not_found', status } : { kind: 'failed', status: 500 },
    shown: locale,
  };
}

/** The texts somebody typed, by the names of their fields; none for a form without any, as a reset is. */
function typedOf(given: URLSearchParams | Values): Values | undefined {
  const entries = given instanceof URLSearchParams ? [...given] : Object.entries(given);
  const texts = entries.filter(
    ([name, value]) => /\.(en|ro|es)$/.test(name) && value.trim() !== '',
  );
  return texts.length === 0 ? undefined : Object.fromEntries(texts);
}
