/**
 * A template made into a message (docs/slices/P1-14.md, decisions 4 to 6, 9, 10 and 27, "The pieces",
 * render.ts, and the review's rulings 1 to 3 and 5). A sender names a key of the catalogue and gives one
 * plain-text value for each of its holes; the words come from the season's override, else the
 * organisation's, else the defaults in code; the holes are filled in one pass and `renderLayout` escapes
 * the result, so no value reaches the HTML as markup. A subject and a preheader are filled from
 * `{organisation}` and `{season}` only, each cut to 80 code points; the six `application.*` keys always
 * take the shared subject and preheader of the code.
 *
 * `sendTemplate` queues the message on the client it is given, inside the sender's `withContext`: the row
 * goes with the change that caused it, or not at all. It begins no transaction.
 */
import type { Queryable } from '@platform/db/context';
import { charCount, normaliseText } from '@platform/forms/text';
import { type Locale } from '@platform/i18n';

import { EmailError } from '../errors.ts';
import type { LayoutInput } from '../layout.ts';
import { parseQueuedMessage, type QueuedMessage } from '../message.ts';
import { enqueue, isAddressSecret } from '../outbox.ts';
import type { TemplateSettings } from '../settings.ts';
import {
  type TemplateEntry,
  type TemplateKey,
  TEMPLATES,
  type TemplateValues,
} from './catalogue.ts';
import {
  byteLength,
  defaultTexts,
  fillSubject,
  HTML_BUDGET,
  layoutInputOf,
  layoutOf,
  type Override,
  readOverrides,
  type Texts,
  textIn,
} from './store.ts';

export type { TemplateSettings };

/**
 * The settings of a sender, with `MAIL_ADDRESS_SECRET` (32 bytes) when it may queue a message to a C3
 * address (docs/slices/P1-12.md, decision 21). Without it such a key is refused.
 */
export type SendSettings = TemplateSettings & { addressSecret?: Uint8Array | undefined };

export interface TemplateCall<K extends TemplateKey> {
  key: K;
  recipient: string;
  locale: Locale;
  values: TemplateValues<K>;
  /** The season the message is about: its override is read for a season-bound key. */
  seasonId?: string;
  /** The button's address; required, allowed or refused as the key's entry says. */
  action?: { href: string };
  /** The act the message tells of, when it can be taken back (`EnqueueOptions.act`, ../outbox.ts). */
  act?: string | undefined;
  /**
   * Paragraphs of the platform's own that follow the template's, in the reader's language: the days a season
   * promises (docs/slices/P1-22.md, P-297). They stand under an override too, whose writer does not know them.
   */
  after?: readonly string[];
}

/** The most code points of a value (decision 5). */
const VALUE_CHARACTERS = 200;

/**
 * The hole of `contact.reply` that holds the staff reply: several paragraphs, split on blank lines, that
 * follow the key's own paragraphs instead of being filled into a text.
 */
const BODY_HOLE = 'body';
const BODY_PARAGRAPHS = 8;
const BODY_PARAGRAPH_CHARACTERS = 1000;
const BLANK_LINE = /\n[^\S\n]*\n/;

/**
 * A value normalised as `normaliseText` normalises (line breaks, NFC, trimmed), or undefined when it holds
 * a control character, a direction control or a lone surrogate. A tag start is taken: the value goes into
 * plain text and `renderLayout` escapes it (decision 5).
 */
function plain(value: string, multiline: boolean): string | undefined {
  const result = normaliseText(value, multiline);
  if ('text' in result) return result.text;
  // `normaliseText` checks control characters before markup, so `markup` means none was found.
  if (result.error === 'markup') return value.replace(/\r\n?/g, '\n').normalize('NFC').trim();
  return undefined;
}

interface CheckedValues {
  /** Each hole's value, for filling into a text. */
  holes: Map<string, string>;
  /** The paragraphs of the staff reply, for `contact.reply`; empty for every other key. */
  body: string[];
}

/**
 * The values of a call, checked against the key's holes in their declared order. A value missing, not a
 * string, empty, over 200 code points or holding a control character is `EmailError('invalid', <hole>)`,
 * which names the hole and never the value. The staff reply is 1 to 8 paragraphs of at most 1,000 code
 * points each.
 */
function checkValues(
  entry: TemplateEntry,
  values: Readonly<Record<string, unknown>>,
): CheckedValues {
  const holes = new Map<string, string>();
  const body: string[] = [];
  for (const hole of entry.holes) {
    const given = Object.hasOwn(values, hole) ? values[hole] : undefined;
    if (typeof given !== 'string') throw new EmailError('invalid', hole);
    if (hole === BODY_HOLE) {
      const text = plain(given, true);
      const paragraphs = (text ?? '')
        .split(BLANK_LINE)
        .map((paragraph) => paragraph.trim())
        .filter((paragraph) => paragraph !== '');
      if (
        text === undefined ||
        paragraphs.length === 0 ||
        paragraphs.length > BODY_PARAGRAPHS ||
        paragraphs.some((paragraph) => charCount(paragraph) > BODY_PARAGRAPH_CHARACTERS)
      ) {
        throw new EmailError('invalid', hole);
      }
      body.push(...paragraphs);
      continue;
    }
    const text = plain(given, false);
    if (text === undefined || text === '' || charCount(text) > VALUE_CHARACTERS) {
      throw new EmailError('invalid', hole);
    }
    holes.set(hole, text);
  }
  return { holes, body };
}

/** An action as the entry takes it: required, allowed or refused (`EmailError('invalid', 'action')`). */
function checkAction(
  entry: TemplateEntry,
  action: { href: string } | undefined,
): { href: string } | undefined {
  if (entry.action === 'none' && action !== undefined) throw new EmailError('invalid', 'action');
  if (entry.action === 'required' && action === undefined) {
    throw new EmailError('invalid', 'action');
  }
  return action;
}

/**
 * The words of an override in `locale`; a part with no text in that language takes the override's
 * English, not the default's (decision 6). A key that takes a button and an override written without a
 * label keeps the default label. A key with `sharedSubject` takes the default subject and preheader even
 * when its row holds others (the review's ruling 3); a row with no subject takes the default one.
 */
function overrideTexts(override: Override, locale: Locale): Texts {
  const defaults = defaultTexts(override.key, locale);
  const shared = TEMPLATES[override.key].sharedSubject;
  const label = override.action === undefined ? defaults.action : textIn(override.action, locale);
  const preheader = shared
    ? defaults.preheader
    : override.preheader === undefined
      ? undefined
      : textIn(override.preheader, locale);
  return {
    subject:
      shared || override.subject === undefined
        ? defaults.subject
        : textIn(override.subject, locale),
    ...(preheader === undefined ? {} : { preheader }),
    heading: textIn(override.heading, locale),
    paragraphs: override.paragraphs.map((paragraph) => textIn(paragraph, locale)),
    ...(label === undefined || TEMPLATES[override.key].action === 'none' ? {} : { action: label }),
  };
}

interface Rendering {
  entry: TemplateEntry;
  recipient: string;
  locale: Locale;
  texts: Texts;
  values: CheckedValues;
  action: { href: string } | undefined;
  settings: TemplateSettings;
}

/**
 * The message: the holes filled (a subject's and a preheader's from `{organisation}` and `{season}` only,
 * cut to `SUBJECT_HOLE_LONGEST`), the staff reply's paragraphs after the key's own, the layout around them,
 * and the result checked by `parseQueuedMessage`, which refuses a subject over 200 characters at
 * `subject`. A staff reply whose HTML passes `HTML_BUDGET` is `EmailError('invalid', 'body')` (the
 * review's ruling 5).
 */
function render({
  entry,
  recipient,
  locale,
  texts,
  values,
  action,
  settings,
}: Rendering): QueuedMessage {
  const layout = layoutOf({
    locale,
    orgName: settings.orgName,
    allowedOrigins: settings.allowedOrigins,
    texts,
    holes: values.holes,
    body: values.body,
    href: action?.href,
  });
  if (entry.holes.includes(BODY_HOLE) && byteLength(layout.html) > HTML_BUDGET) {
    throw new EmailError('invalid', BODY_HOLE);
  }
  return parseQueuedMessage({
    priority: entry.priority,
    kind: entry.key,
    recipient,
    locale,
    subject: fillSubject(texts.subject, values.holes),
    text: layout.text,
    html: layout.html,
    ...(entry.replyTo && settings.replyTo !== undefined ? { replyTo: settings.replyTo } : {}),
  });
}

/**
 * The message of a call, ready for `enqueue`. A key whose entry goes to a C3 address is refused with
 * `EmailError('invalid', 'recipient')` before anything is read (decision 27) unless `settings` carries
 * the secret for addresses (docs/slices/P1-12.md, decision 21), with which `enqueue` writes the row's key.
 * Then the values and the action are checked, the overrides of an editable key are read on `client`, and
 * the message is rendered.
 */
export async function prepareMessage<K extends TemplateKey>(
  client: Queryable,
  call: TemplateCall<K>,
  settings: SendSettings,
): Promise<QueuedMessage> {
  const entry = TEMPLATES[call.key];
  if (entry.recipient === 'C3' && !isAddressSecret(settings.addressSecret)) {
    throw new EmailError('invalid', 'recipient');
  }
  const checked = checkValues(entry, call.values);
  const values = { ...checked, body: [...checked.body, ...(call.after ?? [])] };
  const action = checkAction(entry, call.action);

  let chosen: Override | undefined;
  if (entry.editable) {
    const found = await readOverrides(
      client,
      call.key,
      entry.seasonBound ? call.seasonId : undefined,
    );
    chosen = found.season ?? found.org;
  }
  const texts =
    chosen === undefined ? defaultTexts(call.key, call.locale) : overrideTexts(chosen, call.locale);
  return render({
    entry,
    recipient: call.recipient,
    locale: call.locale,
    texts,
    values,
    action,
    settings,
  });
}

/**
 * Prepares the message and writes it into the outbox on `client`, returning the outbox id. It begins no
 * transaction: the row records the caller's context and is undone with the caller's transaction. A
 * refusal throws before the row is written. The secret for addresses, when `settings` carries it, goes to
 * `enqueue`, which writes a message to a C3 address with its key.
 */
export async function sendTemplate<K extends TemplateKey>(
  client: Queryable,
  call: TemplateCall<K>,
  settings: SendSettings,
): Promise<string> {
  const message = await prepareMessage(client, call, settings);
  return enqueue(client, message, { addressSecret: settings.addressSecret, act: call.act });
}

/** The address a rendered default is written to; `.invalid` is a name no mail ever reaches (RFC 2606). */
const PREVIEW_RECIPIENT = 'preview@example.invalid';

/**
 * A key's default words as a message, with no database: for the editor's preview and for tests. It
 * renders a key of any recipient class, the guardian's among them (decision 27 refuses only queuing). A
 * key that takes a button gets one, at `action` when given, else at the root of `settings.appOrigin`;
 * the values are checked as `prepareMessage` checks them.
 */
export function renderDefault<K extends TemplateKey>(
  key: K,
  locale: Locale,
  values: TemplateValues<K>,
  settings: TemplateSettings,
  action?: { href: string },
): QueuedMessage {
  const entry = TEMPLATES[key];
  const checked = checkValues(entry, values);
  const href =
    entry.action === 'none'
      ? undefined
      : (action ?? { href: new URL('/', settings.appOrigin).href });
  return render({
    entry,
    recipient: PREVIEW_RECIPIENT,
    locale,
    texts: defaultTexts(key, locale),
    values: checked,
    action: checkAction(entry, href),
    settings,
  });
}

/** A message as the template editor previews it, and the parts its layout was drawn from. */
export interface Preview {
  message: QueuedMessage;
  /** What the base template was given, every hole filled: what the editor draws as the email. */
  layout: LayoutInput;
}

/**
 * A key's words as a message with sample values, with no database, for the template editor's preview
 * (docs/slices/P1-14.md, decision 26): the words of `override` when given, as `prepareMessage` takes an
 * override's (a part with no text in `locale` falls to the override's English), else the defaults. A key
 * that takes a button gets one at the root of `settings.appOrigin`. The values are checked as
 * `prepareMessage` checks them; an override of another key is `EmailError('invalid', 'key')`.
 */
export function renderPreview<K extends TemplateKey>(
  key: K,
  locale: Locale,
  values: TemplateValues<K>,
  settings: TemplateSettings,
  override?: Override,
): Preview {
  if (override !== undefined && override.key !== key) throw new EmailError('invalid', 'key');
  const entry = TEMPLATES[key];
  const checked = checkValues(entry, values);
  const href = entry.action === 'none' ? undefined : new URL('/', settings.appOrigin).href;
  const texts =
    override === undefined ? defaultTexts(key, locale) : overrideTexts(override, locale);
  const message = render({
    entry,
    recipient: PREVIEW_RECIPIENT,
    locale,
    texts,
    values: checked,
    action: checkAction(entry, href === undefined ? undefined : { href }),
    settings,
  });
  const layout = layoutInputOf({
    locale,
    orgName: settings.orgName,
    allowedOrigins: settings.allowedOrigins,
    texts,
    holes: checked.holes,
    body: checked.body,
    href,
  });
  return { message, layout };
}
