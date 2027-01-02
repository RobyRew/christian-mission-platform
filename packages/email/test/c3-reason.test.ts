/**
 * Acceptance test 7 of docs/slices/P1-13.md (decision 16 and "packages/email"): the notice that tells a
 * Director that a reason was given to open sensitive data. It says who, for the organisation, and leads to the
 * page of the reasons; no hole takes the reason or an applicant, so none can be written into it. No database:
 * the words are the code's, since the key is not editable.
 */
import { holesOf, type Locale, LOCALES, type MessageKey, MESSAGES } from '@platform/i18n';
import { describe, expect, test } from 'vitest';

import { EmailError } from '../src/errors.ts';
import { parseQueuedMessage, type QueuedMessage } from '../src/message.ts';
import { TEMPLATES, type TemplateValues, wordsOf } from '../src/templates/catalogue.ts';
import { prepareMessage, renderDefault, type TemplateSettings } from '../src/templates/render.ts';

const KEY = 'notice.c3_reason' as const;

const SETTINGS: TemplateSettings = {
  orgName: 'Example Mission',
  allowedOrigins: ['https://app.example.org', 'https://example.org'],
  appOrigin: 'https://app.example.org',
  replyTo: 'replies@example.org',
};

const ACTION = { href: 'https://app.example.org/settings/history?show=reasons' };

/** Each hole filled with a text found nowhere else. */
const MARKED: TemplateValues<typeof KEY> = {
  givenName: 'Quorvalin',
  personName: 'Vexillon Example',
  organisation: 'Zephyrine Mission',
};

/** What the sender of the notice knows and the notice must not say, given beside the holes. */
const UNSAID = {
  reason: 'Obeliskine reason about an allergy',
  applicant: 'Mirabelline Example',
  applicantName: 'Mirabelline Example',
  season: 'Summerine Season',
  application: '11111111-2222-4333-8444-555555555555',
};

/** The holes of a text in a language, which must have the text. */
function asked(locale: Locale, key: MessageKey): string[] {
  const text = MESSAGES[locale][key];
  if (text === undefined) throw new Error(`no text for ${key} in ${locale}`);
  return holesOf(text);
}

function rendered(locale: Locale): QueuedMessage {
  const values: TemplateValues<typeof KEY> = { ...UNSAID, ...MARKED };
  return renderDefault(KEY, locale, values, SETTINGS, ACTION);
}

/** The subject and both bodies, as a reader or a lock screen could show them. */
function everyPart(message: QueuedMessage): string {
  return [message.subject, message.text, message.html].join('\n');
}

/** Answers no query: the words of a key that cannot be edited are read from no table. */
const NO_DATABASE = {
  query: (): Promise<unknown> => Promise.reject(new Error('the notice reads no table')),
};

describe('7. notice.c3_reason', () => {
  test('is a transactional message of two paragraphs with a button, no reply-to and no override', () => {
    expect(TEMPLATES[KEY]).toEqual({
      key: KEY,
      priority: 'transactional',
      holes: ['givenName', 'personName', 'organisation'],
      paragraphs: 2,
      action: 'required',
      replyTo: false,
      editable: false,
      seasonBound: false,
      sharedSubject: false,
      recipient: 'C2',
    });
  });

  test.each(LOCALES)('renders in %s, in form and in that language', (locale) => {
    const message = rendered(locale);
    expect(() => parseQueuedMessage(message)).not.toThrow();
    expect(message.kind).toBe(KEY);
    expect(message.locale).toBe(locale);
    expect(message.priority).toBe('transactional');
    expect(message.replyTo).toBeUndefined();
    expect(message.html).toMatch(new RegExp(`<html[^>]*\\blang="${locale}"`));
    expect(everyPart(message)).not.toMatch(/\{[A-Za-z]+\}/);
  });

  test('the three languages say it in words of their own', () => {
    for (const part of ['subject', 'text'] as const) {
      expect(new Set(LOCALES.map((locale) => rendered(locale)[part])).size).toBe(LOCALES.length);
    }
  });

  test.each(LOCALES)('in %s its body names the reader and who gave the reason', (locale) => {
    const message = rendered(locale);
    for (const body of [message.text, message.html]) {
      expect(body).toContain(MARKED.givenName);
      expect(body).toContain(MARKED.personName);
    }
  });

  test.each(LOCALES)('in %s it holds neither the reason nor an applicant', (locale) => {
    const all = everyPart(rendered(locale));
    for (const value of Object.values(UNSAID)) expect(all).not.toContain(value);
  });

  test.each(LOCALES)('in %s no text of it asks for anything but its three holes', (locale) => {
    const words = wordsOf(KEY);
    const keys = [words.subject, words.preheader, words.heading, ...words.paragraphs, words.action];
    const holes = new Set<string>();
    for (const key of keys) {
      if (key === undefined) throw new Error('the notice has a button with a label');
      for (const hole of asked(locale, key)) holes.add(hole);
    }
    expect([...holes].sort()).toEqual(['givenName', 'organisation', 'personName']);
  });

  test.each(LOCALES)('in %s its subject takes the organisation and nobody', (locale) => {
    expect(asked(locale, wordsOf(KEY).subject)).toEqual(['organisation']);
    const { subject } = rendered(locale);
    expect(subject).toContain(MARKED.organisation);
    expect(subject).not.toContain(MARKED.givenName);
    expect(subject).not.toContain(MARKED.personName);
  });

  test.each(LOCALES)('in %s its preheader, which a lock screen shows, names nobody', (locale) => {
    const holes = asked(locale, wordsOf(KEY).preheader);
    expect(holes.filter((hole) => hole !== 'organisation')).toEqual([]);
  });

  test.each(LOCALES)('in %s its button leads to the page of the reasons', (locale) => {
    const message = rendered(locale);
    expect(message.html).toContain(`href="${ACTION.href}"`);
    expect(message.text).toContain(ACTION.href);
  });

  test('a name with markup is drawn as text', () => {
    const message = renderDefault(
      KEY,
      'en',
      { ...MARKED, personName: '<b>Vexillon</b>' },
      SETTINGS,
      ACTION,
    );
    expect(message.html).not.toContain('<b>Vexillon');
    expect(message.html).toContain('&lt;b&gt;Vexillon');
  });

  test('is refused without its button, and names no value when a hole is missing', async () => {
    const call = {
      key: KEY,
      recipient: 'director@example.org',
      locale: 'en' as const,
      values: MARKED,
    };
    const message = await prepareMessage(NO_DATABASE, { ...call, action: ACTION }, SETTINGS);
    expect(message.recipient).toBe('director@example.org');

    const withoutButton = await prepareMessage(NO_DATABASE, call, SETTINGS).catch(
      (error: unknown) => error,
    );
    expect(withoutButton).toBeInstanceOf(EmailError);
    expect(withoutButton).toMatchObject({ code: 'invalid', field: 'action' });

    const withoutName = await prepareMessage(
      NO_DATABASE,
      { ...call, values: { ...MARKED, personName: '' }, action: ACTION },
      SETTINGS,
    ).catch((error: unknown) => error);
    expect(withoutName).toMatchObject({ code: 'invalid', field: 'personName' });
    expect(String(withoutName)).not.toContain(MARKED.givenName);
  });
});
