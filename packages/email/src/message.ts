/**
 * A message as the outbox takes it (docs/slices/P0-08.md, decisions 3, 6 and 18): rendered by the caller in
 * the recipient's language, with one recipient, and inside the limits the table's checks hold. A message out
 * of form is refused here with the field named, so that a caller learns of it before the database does.
 */
import { type Locale, LOCALES } from '@platform/i18n';
import { z } from 'zod';

import { EmailError } from './errors.ts';

/** The priorities of the outbox, lowest first (decision 6). Sign-in codes are not among them. */
export const PRIORITIES = { transactional: 0, digest: 1, bulk: 2 } as const;

export type Priority = keyof typeof PRIORITIES;

/**
 * The form of an address (docs/slices/P0-08.md, "After the review", ruling 1): a list of what an address
 * may hold. Before the one `@`, lower-case letters, digits and the signs ``. ! # $ % & ' * + / = ? ^ _ ` {
 * | } ~ -``; after it, lower-case letters, digits and hyphens, in labels joined by dots; 3 to 254
 * characters. The same rule as the database's `is_mail_address` (migrations/0010_email.sql), character
 * for character, and a test asks the database to hold the two together. Nothing a mail client reads as a
 * comment, a name, a group or a quoted part fits it, so one stored text names one mailbox: the suppression
 * list and the per-recipient limit compare stored texts. A letter outside ASCII does not fit: sending to
 * such an address needs an extension of SMTP that not every server speaks.
 */
export const MAIL_ADDRESS =
  /^(?=.{3,254}$)[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*$/;

/** True when the value is in the form of `MAIL_ADDRESS`, as it is, with nothing trimmed or folded. */
export function isMailAddress(value: string): boolean {
  return MAIL_ADDRESS.test(value);
}

/** Any character outside ASCII. */
const NOT_ASCII = /\P{ASCII}/u;

/**
 * Trims and lower-cases an address, as the outbox and the suppression list keep it. A value with a
 * character outside ASCII is left as it is, so that the form refuses it: lower-casing would turn some of
 * them into ASCII letters (U+212A, the Kelvin sign, becomes `k`), and a refused spelling would then pass
 * as another.
 */
function normalized(value: string): string {
  const trimmed = value.trim();
  return NOT_ASCII.test(trimmed) ? trimmed : trimmed.toLowerCase();
}

/**
 * An address as the outbox and the suppression list key it: trimmed and in lower case. A value out of form
 * is `EmailError('invalid', 'recipient')`, which does not repeat the value.
 */
export function normalizeAddress(value: string): string {
  const address = normalized(value);
  if (!isMailAddress(address)) throw new EmailError('invalid', 'recipient');
  return address;
}

/** The kind of a message, for counts and logs: `application.received`, `test`. */
export const KIND = /^[a-z][a-z0-9._-]{0,99}$/;

export interface QueuedMessage {
  priority: Priority;
  kind: string;
  recipient: string;
  locale: Locale;
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
  listUnsubscribe?: string;
}

/** Each of the HTML and the text part, in bytes of UTF-8: below Gmail's clipping size, with room to spare. */
const BODY_BYTES = 100_000;
const SUBJECT_CHARACTERS = 200;
const UNSUBSCRIBE_CHARACTERS = 2_000;

/** True when the value holds one of U+0000 to U+001F or U+007F: a line break has no place in a header. */
function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/** PostgreSQL's text cannot hold U+0000, so a body that has one is refused here rather than by the insert. */
const NUL = String.fromCharCode(0);
/** The unsubscribe address: on https, with no white space, `<` or `>`, as the table's check writes it. */
const UNSUBSCRIBE = /^https:\/\/[^\s<>]+$/u;

const encoder = new TextEncoder();

/** The length in code points, as PostgreSQL's `length` counts the characters of a text. */
function characters(value: string): number {
  return Array.from(value).length;
}

const address = z
  .string()
  .transform(normalized)
  .refine((value) => isMailAddress(value));

const body = z
  .string()
  .refine((value) => !value.includes(NUL) && encoder.encode(value).length <= BODY_BYTES);

const schema = z
  .object({
    priority: z.enum(Object.keys(PRIORITIES) as [Priority, ...Priority[]]),
    kind: z.string().regex(KIND),
    recipient: address,
    locale: z.enum(LOCALES),
    subject: z
      .string()
      .refine(
        (value) =>
          characters(value) >= 1 &&
          characters(value) <= SUBJECT_CHARACTERS &&
          !hasControlCharacter(value),
      ),
    text: body,
    html: body,
    replyTo: address.optional(),
    listUnsubscribe: z
      .string()
      .refine((value) => UNSUBSCRIBE.test(value) && characters(value) <= UNSUBSCRIBE_CHARACTERS)
      .optional(),
  })
  .refine((message) => message.priority !== 'bulk' || message.listUnsubscribe !== undefined, {
    path: ['listUnsubscribe'],
  });

/**
 * Checks a message for the outbox and gives it back with `recipient` and `replyTo` normalised. The first
 * fault found is `EmailError('invalid', <field>)`; neither the value nor the schema's own words reach the
 * error. A value that is not an object names no field.
 */
export function parseQueuedMessage(input: unknown): QueuedMessage {
  const result = schema.safeParse(input);
  if (result.success) {
    const { replyTo, listUnsubscribe, ...required } = result.data;
    return {
      ...required,
      ...(replyTo === undefined ? {} : { replyTo }),
      ...(listUnsubscribe === undefined ? {} : { listUnsubscribe }),
    };
  }
  const field = result.error.issues[0]?.path[0];
  throw new EmailError('invalid', typeof field === 'string' ? field : undefined);
}
