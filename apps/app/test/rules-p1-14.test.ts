// The rules of the notices page and of the template editor that need no database (docs/hardening.md,
// P1-14 part 2c): switchNotice, editableKey, postedTexts, faultsOfTexts, expectedOf, refusalOf and
// faultText. The read of the person's actor and the writes of the choices are stand-ins; the catalogue
// has one added entry, an editable key a season may not override, so that the season's level has a
// key to refuse. Every id and name is invented.
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { readActor } from '@platform/db/actor';
import { EmailError } from '@platform/email/errors';
import { setNotification } from '@platform/email/notifications';
import { TEMPLATES, type TemplateKey } from '@platform/email/templates/catalogue';
import { translator } from '@platform/i18n';
import type pg from 'pg';

import {
  expectedOf,
  faultsOfTexts,
  postedTexts,
} from '../src/components/email-templates/actions.ts';
import { editableKey, editableKeys } from '../src/components/email-templates/paths.ts';
import { refusalOf, TemplateNotFound } from '../src/components/email-templates/refusal.ts';
import { faultText } from '../src/components/email-templates/words.ts';
import { switchNotice } from '../src/components/notifications/notices.ts';
import { withSessionFactor } from '../src/components/portal/load.ts';
import { FieldFaults, UnknownAction } from '../src/components/staff/form.ts';

const logged = vi.hoisted(() => ({ error: vi.fn() }));

vi.mock('@platform/core/log', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    createLogger: () => ({
      error: logged.error,
      warn: vi.fn(),
      info: vi.fn(),
      debug: vi.fn(),
    }),
  };
});

vi.mock('@platform/db/actor', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, readActor: vi.fn() };
});

vi.mock('@platform/email/campaigns/choice', () => ({
  campaignsOn: () => Promise.resolve(true),
  remindersOn: () => Promise.resolve(true),
  setCampaigns: () => Promise.resolve(),
}));

vi.mock('@platform/email/notifications', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, setNotification: vi.fn(() => Promise.resolve()) };
});

vi.mock('@platform/email/templates/catalogue', async (importOriginal) => {
  const actual: { TEMPLATES: Record<string, object> } = await importOriginal();
  const added = { ...actual.TEMPLATES['role.waiting'], editable: true, seasonBound: false };
  return { ...actual, TEMPLATES: { ...actual.TEMPLATES, 'role.waiting': added } };
});

const CLIENT = { query: () => Promise.resolve({ rows: [] }) } as unknown as pg.PoolClient;

function personaActor(name: string) {
  const persona = PERSONAS.find((each) => each.name === name);
  const actor = persona === undefined ? undefined : actorOf(persona);
  if (actor === undefined) throw new Error(`The harness has no persona named ${name}`);
  return { ...actor, secondFactor: true };
}

describe('switchNotice: only the kinds the roles bring, only well-formed posts', () => {
  const treasurer = personaActor('treasurer of season A');

  beforeEach(() => {
    vi.mocked(readActor).mockResolvedValue(treasurer);
    vi.mocked(setNotification).mockClear();
  });

  const post = (fields: Record<string, string>) =>
    withSessionFactor(
      () => Promise.resolve(true),
      () => switchNotice(CLIENT, treasurer.person, new URLSearchParams(fields)),
    );

  test('a kind the roles do not bring is UnknownAction and writes nothing; the kind they bring is written for the person', async () => {
    await expect(post({ kind: 'application_digest', enabled: 'false' })).rejects.toBeInstanceOf(
      UnknownAction,
    );
    expect(setNotification).not.toHaveBeenCalled();

    await expect(post({ kind: 'contact_alert', enabled: 'false' })).resolves.toEqual({
      kind: 'contact_alert',
      enabled: false,
    });
    expect(setNotification).toHaveBeenCalledWith(CLIENT, treasurer.person, 'contact_alert', false);
  });

  test.each([
    ['a kind that is none', { kind: 'bogus', enabled: 'true' }],
    ['no kind', { enabled: 'true' }],
    ['enabled spelled another way', { kind: 'contact_alert', enabled: 'yes' }],
    ['enabled in capitals', { kind: 'contact_alert', enabled: 'TRUE' }],
    ['no enabled', { kind: 'contact_alert' }],
  ])('%s is UnknownAction and writes nothing', async (_name, fields) => {
    await expect(post(fields)).rejects.toBeInstanceOf(UnknownAction);
    expect(setNotification).not.toHaveBeenCalled();
  });
});

describe('editableKey: the keys of the catalogue whose words staff may edit', () => {
  const ORGANISATION = { kind: 'organisation' } as const;
  const SEASON = { kind: 'season', season: '5ca1e000-0000-4000-8000-0000000000a1' } as const;

  test.each([
    ['a name outside the catalogue', 'invoice.reminder'],
    ['a name of the object prototype', 'constructor'],
    ['a key that is not editable', 'survey.invitation'],
    ['nothing', undefined],
  ])('%s names no page at either level', (_name, value) => {
    expect(editableKey(ORGANISATION, value)).toBeUndefined();
    expect(editableKey(SEASON, value)).toBeUndefined();
  });

  test('an editable key names its page; at a season only if it is seasonBound', () => {
    expect(editableKey(ORGANISATION, 'application.accepted')).toBe('application.accepted');
    expect(editableKey(SEASON, 'application.accepted')).toBe('application.accepted');
    expect(TEMPLATES['role.waiting'].seasonBound).toBe(false);
    expect(editableKey(ORGANISATION, 'role.waiting')).toBe('role.waiting');
    expect(editableKey(SEASON, 'role.waiting')).toBeUndefined();
    expect(editableKeys(SEASON)).not.toContain('role.waiting');
    expect(editableKeys(ORGANISATION)).toContain('role.waiting');
  });
});

function form(fields: Record<string, string>): URLSearchParams {
  return new URLSearchParams(fields);
}

const EVERY_TEXT = {
  'subject.en': 'Subject in English',
  'preheader.en': 'Preview in English',
  'heading.en': 'Heading in English',
  'paragraphs.0.en': 'First paragraph',
  'action.en': 'Label in English',
};

describe('postedTexts', () => {
  test('a sharedSubject key never sends a subject or a preheader; a key that is not shared does', () => {
    const shared = postedTexts(TEMPLATES['application.accepted'], form(EVERY_TEXT)).texts;
    expect(shared).not.toHaveProperty('subject');
    expect(shared).not.toHaveProperty('preheader');
    expect(shared.heading).toEqual({ en: 'Heading in English' });

    const own = postedTexts(TEMPLATES['guardian.consent_request'], form(EVERY_TEXT)).texts;
    expect(own.subject).toEqual({ en: 'Subject in English' });
    expect(own.preheader).toEqual({ en: 'Preview in English' });
  });

  test("a key with action 'none' never sends a label; a key with a button does", () => {
    const plain = TEMPLATES['role.activated'];
    expect(plain.action).toBe('none');
    expect(postedTexts(plain, form(EVERY_TEXT)).texts).not.toHaveProperty('action');
    expect(postedTexts(TEMPLATES['application.accepted'], form(EVERY_TEXT)).texts.action).toEqual({
      en: 'Label in English',
    });
  });

  test('a paragraph blank in all three languages is dropped and the index of the others is kept', () => {
    const posted = postedTexts(
      TEMPLATES['application.accepted'],
      form({
        'heading.en': 'Heading in English',
        'paragraphs.0.en': 'First',
        'paragraphs.1.en': '   ',
        'paragraphs.1.ro': '',
        'paragraphs.2.ro': 'A doua, only in Romanian',
        'paragraphs.3.en': '',
        'paragraphs.4.es': 'Cuarto',
      }),
    );
    expect(posted.paragraphFields).toEqual([0, 2, 4]);
    expect(posted.texts.paragraphs).toEqual([
      { en: 'First' },
      { en: '', ro: 'A doua, only in Romanian' },
      { en: '', es: 'Cuarto' },
    ]);
  });
});

describe('faultsOfTexts', () => {
  const key: TemplateKey = 'application.accepted';

  test('a fault on paragraphs.N is named by the form field the paragraph came from', () => {
    const posted = postedTexts(
      TEMPLATES[key],
      form({
        'heading.en': 'Heading in English',
        'action.en': 'Label in English',
        'paragraphs.0.en': 'Fine',
        'paragraphs.1.en': '',
        'paragraphs.5.en': 'Names {nothing_known} as a hole',
      }),
    );
    expect(posted.paragraphFields).toEqual([0, 5]);
    const faults = faultsOfTexts(key, posted, []);
    expect([...faults.keys()]).toEqual(['paragraphs.5.en']);
    expect(faults.get('paragraphs.5.en')).toBe('hole');
  });

  test('a fault of the list as a whole is named paragraphs, and a text of a part is named part.locale', () => {
    const none = postedTexts(
      TEMPLATES[key],
      form({ 'heading.en': 'Heading in English', 'action.en': 'Label' }),
    );
    expect(none.texts.paragraphs).toEqual([]);
    expect([...faultsOfTexts(key, none, []).keys()]).toEqual(['paragraphs']);

    const blank = postedTexts(
      TEMPLATES[key],
      form({ 'paragraphs.0.en': 'Fine', 'action.en': 'Label' }),
    );
    expect([...faultsOfTexts(key, blank, []).keys()]).toEqual(['heading.en']);
  });

  test('words without a fault give no entry (the control)', () => {
    const posted = postedTexts(TEMPLATES[key], form(EVERY_TEXT));
    expect(faultsOfTexts(key, posted, []).size).toBe(0);
  });
});

describe('expectedOf', () => {
  test('an empty or absent expected is no override; the form Date.toISOString writes is read', () => {
    expect(expectedOf(form({}))).toBeUndefined();
    expect(expectedOf(form({ expected: '' }))).toBeUndefined();
    expect(expectedOf(form({ expected: '2026-01-02T03:04:05.678Z' }))?.toISOString()).toBe(
      '2026-01-02T03:04:05.678Z',
    );
  });

  test.each([
    ['a date without a time', '2026-01-02'],
    ['a time without milliseconds', '2026-01-02T03:04:05Z'],
    ['a time with an offset', '2026-01-02T03:04:05.678+01:00'],
    ['a time with a space', '2026-01-02 03:04:05.678Z'],
    ['words', 'yesterday'],
    ['a day that does not exist', '2026-13-45T03:04:05.678Z'],
  ])('%s is UnknownAction', (_name, expected) => {
    expect(() => expectedOf(form({ expected }))).toThrow(UnknownAction);
  });
});

describe('refusalOf', () => {
  const where = { requestId: 'example-request', page: '/admin/email-templates/example' };

  beforeEach(() => {
    logged.error.mockClear();
  });

  test('EmailError stale is 409, key and seasonId are 404, any other field is 422 on that field', () => {
    expect(refusalOf(new EmailError('invalid', 'stale'), where)).toEqual({
      kind: 'stale',
      status: 409,
    });
    expect(refusalOf(new EmailError('invalid', 'key'), where)).toEqual({
      kind: 'not_found',
      status: 404,
    });
    expect(refusalOf(new EmailError('invalid', 'seasonId'), where)).toEqual({
      kind: 'not_found',
      status: 404,
    });
    expect(refusalOf(new EmailError('invalid', 'heading'), where)).toEqual({
      kind: 'invalid',
      status: 422,
      faults: new Map([['heading', 'invalid']]),
    });
    expect(logged.error).not.toHaveBeenCalled();
  });

  test('a season or key that does not exist is 404; field faults are 422 with the faults; a form refusal keeps its status', () => {
    expect(refusalOf(new TemplateNotFound(), where)).toEqual({ kind: 'not_found', status: 404 });
    const faults = new Map([['heading.en', 'blank']]);
    expect(refusalOf(new FieldFaults(faults), where)).toEqual({
      kind: 'invalid',
      status: 422,
      faults,
    });
    expect(refusalOf(new UnknownAction(), where)).toEqual({ kind: 'form', status: 400 });
  });

  test('everything else is logged by name and answered 500, without its message', () => {
    const secret = 'a message with an address person@example.org in it';
    expect(refusalOf(new Error(secret), where)).toEqual({ kind: 'failed', status: 500 });
    expect(refusalOf(new EmailError('config', 'setting'), where)).toEqual({
      kind: 'failed',
      status: 500,
    });
    expect(logged.error).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(logged.error.mock.calls)).not.toContain(secret);
    expect(JSON.stringify(logged.error.mock.calls)).toContain('example-request');
  });
});

describe('faultText', () => {
  const t = translator('en');

  test('paragraphs with too_long reads as the whole email being too long; another field reads as a text too long', () => {
    expect(faultText(t, 'paragraphs', 'too_long')).toBe(t('templates.editor.fault.too_large'));
    expect(faultText(t, 'heading.en', 'too_long')).toBe(t('templates.editor.fault.too_long'));
    expect(t('templates.editor.fault.too_large')).not.toBe(t('templates.editor.fault.too_long'));
  });

  test('a code the messages do not name reads as the generic fault', () => {
    expect(faultText(t, 'heading.en', 'something_new')).toBe(t('templates.editor.fault.invalid'));
  });
});
