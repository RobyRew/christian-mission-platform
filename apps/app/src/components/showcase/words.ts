/**
 * The words of the pages of testimonials and the gallery (docs/slices/P2-09.md): a state, a source, a
 * consent, a language, a refusal, a field and the line after an action, each a message key of
 * `@platform/i18n`.
 */
import type { MessageKey, Translate } from '@platform/i18n';
import type { ShowcaseErrorCode } from '@platform/showcase/errors';
import type { Giver, Language, Means, Source, Status } from '@platform/showcase/input';

export const STATUS_WORDS: Readonly<Record<Status, MessageKey>> = {
  pending: 'showcase.status.pending',
  published: 'showcase.status.published',
  declined: 'showcase.status.declined',
  withdrawn: 'showcase.status.withdrawn',
};

export const SOURCE_WORDS: Readonly<Record<Source, MessageKey>> = {
  upload: 'showcase.source.upload',
  instagram: 'showcase.source.instagram',
  facebook: 'showcase.source.facebook',
};

export const GIVER_WORDS: Readonly<Record<Giver, MessageKey>> = {
  self: 'showcase.consent.self',
  guardian: 'showcase.consent.guardian',
};

export const MEANS_WORDS: Readonly<Record<Means, MessageKey>> = {
  online: 'showcase.consent.online',
  in_writing: 'showcase.consent.in_writing',
  spoken: 'showcase.consent.spoken',
};

export const LANGUAGE_WORDS: Readonly<Record<Language, MessageKey>> = {
  en: 'showcase.language.en',
  ro: 'showcase.language.ro',
  es: 'showcase.language.es',
};

/** The sentence of each refusal; `form` is a post the page did not read, `failed` anything else. */
const REFUSALS: Readonly<Record<ShowcaseErrorCode | 'form' | 'failed', MessageKey>> = {
  not_found: 'showcase.refused.not_found',
  invalid: 'showcase.refused.invalid',
  stale: 'showcase.refused.stale',
  exists: 'showcase.refused.exists',
  no_consent: 'showcase.refused.no_consent',
  not_visible: 'showcase.refused.not_visible',
  not_ready: 'showcase.refused.not_ready',
  published: 'showcase.refused.published',
  withdrawn: 'showcase.refused.withdrawn',
  forbidden: 'showcase.refused.forbidden',
  in_transaction: 'error.server.text',
  form: 'showcase.refused.form',
  failed: 'error.server.text',
};

export function refusalText(t: Translate, code: ShowcaseErrorCode | 'form' | 'failed'): string {
  return t(REFUSALS[code]);
}

/** The name of each field a refusal may name. */
const FIELDS: Readonly<Record<string, MessageKey>> = {
  name: 'showcase.field.name',
  quote: 'showcase.field.quote',
  originalLocale: 'showcase.field.originalLocale',
  locale: 'showcase.field.originalLocale',
  place: 'showcase.field.place',
  season: 'showcase.field.season',
  givenBy: 'showcase.field.givenBy',
  means: 'showcase.field.means',
  consent: 'showcase.field.consent',
  alt: 'showcase.field.alt',
  caption: 'showcase.field.caption',
  photo: 'showcase.field.photo',
};

/** The fields of a refusal in words, the unknown ones left out. */
export function fieldsText(t: Translate, fields: readonly string[]): string {
  return [...new Set(fields.map((field) => FIELDS[field]))]
    .filter((key): key is MessageKey => key !== undefined)
    .map((key) => t(key))
    .join(', ');
}

/** What each action did, as the line `?done=` shows. */
const DONE: Readonly<Record<string, MessageKey>> = {
  'testimonial.add': 'showcase.done.add',
  'testimonial.save': 'showcase.done.save',
  'testimonial.consent': 'showcase.done.consent',
  'testimonial.publish': 'showcase.done.publish',
  'testimonial.unpublish': 'showcase.done.unpublish',
  'testimonial.decline': 'showcase.done.decline',
  'testimonial.reopen': 'showcase.done.reopen',
  'testimonial.delete': 'showcase.done.delete',
  'photo.set': 'showcase.done.photo',
  'photo.remove': 'showcase.done.photoRemoved',
  'gallery.upload': 'showcase.done.upload',
  'gallery.uploadMany': 'showcase.done.uploadMany',
  'gallery.save': 'showcase.done.save',
  'gallery.publish': 'showcase.done.publish',
  'gallery.unpublish': 'showcase.done.unpublish',
  'gallery.delete': 'showcase.done.delete',
  'own.send': 'showcase.done.sent',
  'own.withdraw': 'showcase.done.withdrawn',
};

/** The line of `?done=`, or nothing for a value that names no action. */
export function doneText(t: Translate, value: string | null): string | undefined {
  if (value === null || !Object.hasOwn(DONE, value)) return undefined;
  const key = DONE[value];
  return key === undefined ? undefined : t(key);
}

/** The line of `?error=upload.<code>` after an upload endpoint refused a picture. */
const UPLOAD_ERRORS: Readonly<Record<string, MessageKey>> = {
  'upload.type': 'showcase.upload.type',
  'upload.many': 'showcase.upload.many',
  'upload.stale': 'showcase.refused.stale',
  'upload.not_found': 'showcase.refused.not_found',
  'upload.published': 'showcase.refused.published',
  'upload.consent': 'showcase.upload.consent',
  'upload.failed': 'error.server.text',
};

export function uploadErrorText(t: Translate, value: string | null): string | undefined {
  if (value === null || !Object.hasOwn(UPLOAD_ERRORS, value)) return undefined;
  const key = UPLOAD_ERRORS[value];
  return key === undefined ? undefined : t(key);
}
