/**
 * The catalogue of templates and its rendering (docs/slices/P1-14.md, acceptance tests 1 to 7 and 40).
 * Written from the slice's text: `TEMPLATES`, `renderDefault`, `prepareMessage`, `sendTemplate` and
 * `checkOverride` as "The pieces" name them. `prepareMessage` reads overrides on the client it is given; the
 * client here answers every statement with no row, so the defaults in code are what it renders.
 */
import { type Locale, LOCALES, MESSAGES, holesOf } from '@platform/i18n';
import { describe, expect, test } from 'vitest';

import { EmailError } from '../src/errors.ts';
import { LAYOUT_COLOURS } from '../src/layout.ts';
import { parseQueuedMessage } from '../src/message.ts';
import { TEMPLATES, type TemplateKey, type TemplateValues } from '../src/templates/catalogue.ts';
import {
  prepareMessage,
  renderDefault,
  sendTemplate,
  type TemplateSettings,
} from '../src/templates/render.ts';
import { checkOverride, fillSubject } from '../src/templates/store.ts';

const SETTINGS: TemplateSettings = {
  orgName: 'Example Mission',
  allowedOrigins: ['https://app.example.org', 'https://example.org'],
  appOrigin: 'https://app.example.org',
  replyTo: 'replies@example.org',
};

const NO_REPLY_TO: TemplateSettings = {
  orgName: SETTINGS.orgName,
  allowedOrigins: SETTINGS.allowedOrigins,
  appOrigin: SETTINGS.appOrigin,
};

const ACTION = { href: 'https://app.example.org/apply/status' };
const RECIPIENT = 'person@example.org';

const KEYS = Object.keys(TEMPLATES) as TemplateKey[];
/** The two staff notices are built by notices/, not from holes (The pieces, catalogue.ts). */
const NOTICE_KEYS: readonly TemplateKey[] = ['notice.application_digest', 'notice.contact_alert'];
const HOLE_KEYS = KEYS.filter((key) => !NOTICE_KEYS.includes(key));
const APPLICATION_KEYS = KEYS.filter((key) => key.startsWith('application.'));
const STATUS_KEYS: readonly TemplateKey[] = [
  'application.in_review',
  'application.accepted',
  'application.waitlisted',
  'application.declined',
  'application.withdrawn',
];
const ROLE_KEYS: readonly TemplateKey[] = [
  'role.waiting',
  'role.active',
  'role.activated',
  'role.instance',
];
const SUBJECT_HOLES = new Set(['organisation', 'season']);

/** Romanian words with diacritics, cut to a number of code points, never ending on a space. */
const ROMANIAN =
  'Înscrierea în tabăra de vară își păstrează ținta: părinți, școli și întâlniri frățești în fiecare săptămână. ';

function romanian(length: number): string {
  const characters = Array.from(ROMANIAN.repeat(Math.ceil(length / 50) + 1)).slice(0, length);
  characters[length - 1] = 'ț';
  return characters.join('');
}

/** One value per hole of the key, each the same text unless a hole is named in `patch`. */
function valuesFor<K extends TemplateKey>(
  key: K,
  value: string,
  patch: Readonly<Record<string, string>> = {},
): TemplateValues<K> {
  const values: Record<string, string> = {};
  for (const hole of TEMPLATES[key].holes) values[hole] = patch[hole] ?? value;
  return values as unknown as TemplateValues<K>;
}

/** A client that answers every statement with no row and records what it was sent. */
function fakeClient(): {
  calls: { text: string; values: unknown[] | undefined }[];
  query: (text: string, values?: unknown[]) => Promise<unknown>;
} {
  const calls: { text: string; values: unknown[] | undefined }[] = [];
  return {
    calls,
    query(text: string, values?: unknown[]): Promise<unknown> {
      calls.push({ text, values });
      return Promise.resolve({ rows: [], rowCount: 0 });
    },
  };
}

function actionFor(key: TemplateKey): { action?: { href: string } } {
  return TEMPLATES[key].action === 'none' ? {} : { action: ACTION };
}

async function refusal(promise: Promise<unknown>): Promise<EmailError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(EmailError);
    if (error instanceof EmailError) return error;
  }
  throw new Error('the call was not refused');
}

function words(locale: Locale): Readonly<Record<string, string | undefined>> {
  return MESSAGES[locale];
}

/** The default texts of a key in one language, by message key. */
function textsOf(key: TemplateKey, locale: Locale): Record<string, string | undefined> {
  const table = words(locale);
  const entry = TEMPLATES[key];
  const names = [`email.${key}.subject`, `email.${key}.heading`];
  for (let index = 1; index <= entry.paragraphs; index += 1)
    names.push(`email.${key}.p${String(index)}`);
  if (entry.action !== 'none') names.push(`email.${key}.action`);
  const preheader = `email.${key}.preheader`;
  if (table[preheader] !== undefined) names.push(preheader);
  return Object.fromEntries(names.map((name) => [name, table[name]]));
}

const encoder = new TextEncoder();

describe('1. every key has its words in en, ro and es', () => {
  test('1. the catalogue holds the thirteen keys of decision 2, the notice of a reason (P1-13), the assignment of a team (P2-03), the announcement of a season (P2-08), the two reports (P2-13), the invitation and reminder of a survey (P3-07), the System Admin the server made (P1-20) the five emails of a delegation (P4-07), the code of an applicant (P1-19), the reminder of a trip (P1-22) and a team that is ready (P1-24)', () => {
    expect([...KEYS].sort()).toEqual(
      [
        'applicant.code',
        'application.received',
        'application.in_review',
        'application.accepted',
        'application.waitlisted',
        'application.declined',
        'application.withdrawn',
        'guardian.consent_request',
        'contact.reply',
        // To an address without an account (0061_role_invitation.sql).
        'role.invitation',
        'role.waiting',
        'role.active',
        'role.activated',
        // The server's own command made a System Admin (P1-20).
        'role.instance',
        'notice.application_digest',
        'notice.contact_alert',
        'notice.c3_reason',
        'team.ready',
        'team.assignment_published',
        'season.announcement',
        'notice.health_report',
        'notice.statistics_report',
        'survey.invitation',
        'survey.reminder',
        'trip.reminder',
        'delegation.received',
        'delegation.waiting',
        'delegation.made',
        'delegation.pending',
        'delegation.ended',
      ].sort(),
    );
    for (const key of KEYS) {
      expect(TEMPLATES[key].key).toBe(key);
      expect(TEMPLATES[key].paragraphs).toBeGreaterThanOrEqual(1);
      expect(TEMPLATES[key].paragraphs).toBeLessThanOrEqual(8);
    }
  });

  test.each(KEYS.flatMap((key) => LOCALES.map((locale) => [key, locale] as const)))(
    '1. %s has its subject, heading, paragraphs and action label in %s',
    (key, locale) => {
      for (const [name, text] of Object.entries(textsOf(key, locale))) {
        expect(text, name).toBeDefined();
        expect((text ?? '').trim(), name).not.toBe('');
      }
    },
  );

  test.each(HOLE_KEYS.flatMap((key) => LOCALES.map((locale) => [key, locale] as const)))(
    '1. every hole a default of %s names in %s is declared by its key',
    (key, locale) => {
      const declared = new Set(TEMPLATES[key].holes);
      for (const [name, text] of Object.entries(textsOf(key, locale))) {
        for (const hole of holesOf(text ?? ''))
          expect(declared.has(hole), `${name}: {${hole}}`).toBe(true);
      }
    },
  );

  test.each(KEYS.flatMap((key) => LOCALES.map((locale) => [key, locale] as const)))(
    '1. the subject of %s in %s names no hole other than {organisation} and {season}',
    (key, locale) => {
      const subject = words(locale)[`email.${key}.subject`] ?? '';
      expect(subject).not.toBe('');
      for (const hole of holesOf(subject)) expect(SUBJECT_HOLES.has(hole), hole).toBe(true);
    },
  );
});

// docs/slices/P1-24.md, section 5. What reaches a participant leaves the platform and stands on a locked screen: a hole
// for the team, the village, the function or a leader would carry the secret out of it. Every key a participant can get
// is written down here with its holes, so that a hole added to one of them is looked at.
describe('what a participant is written holds no team', () => {
  const PARTICIPANT = {
    'applicant.code': ['code', 'organisation'],
    'application.received': ['givenName', 'season', 'organisation'],
    'application.in_review': ['givenName', 'season', 'organisation'],
    'application.accepted': ['givenName', 'season', 'organisation'],
    'application.waitlisted': ['givenName', 'season', 'organisation'],
    'application.declined': ['givenName', 'season', 'organisation'],
    'application.withdrawn': ['givenName', 'season', 'organisation'],
    'guardian.consent_request': ['guardianName', 'applicantName', 'season', 'organisation'],
    'season.announcement': ['givenName', 'title', 'body', 'season', 'organisation'],
    'survey.invitation': ['givenName', 'survey', 'due', 'season', 'organisation'],
    'survey.reminder': ['givenName', 'survey', 'due', 'season', 'organisation'],
    'trip.reminder': ['givenName', 'missing', 'season'],
    'team.ready': ['givenName', 'season', 'organisation'],
    // Once a role is active; `scope` is the season for the role of a team (apps/app/src/activation.ts).
    'role.waiting': ['givenName', 'role', 'scope'],
    'role.active': ['givenName', 'role', 'scope'],
  } as const satisfies Partial<Record<TemplateKey, readonly string[]>>;
  /** Written to staff, to somebody outside, or to the two people of a delegation: of no participant's place. */
  const OTHERS: readonly TemplateKey[] = [
    'contact.reply',
    'role.invitation',
    'role.activated',
    'role.instance',
    'notice.application_digest',
    'notice.contact_alert',
    'notice.c3_reason',
    'notice.health_report',
    'notice.statistics_report',
    'delegation.received',
    'delegation.waiting',
    'delegation.made',
    'delegation.pending',
    'delegation.ended',
  ];

  test('each key has the holes written here, and only a season without a secret names a team', () => {
    expect([...Object.keys(PARTICIPANT), ...OTHERS, 'team.assignment_published'].sort()).toEqual(
      [...KEYS].sort(),
    );
    for (const [key, holes] of Object.entries(PARTICIPANT)) {
      expect(TEMPLATES[key as TemplateKey].holes, key).toEqual(holes);
    }
    const naming = KEYS.filter((key) =>
      TEMPLATES[key].holes.some((hole) =>
        ['team', 'village', 'location', 'place', 'function', 'leader'].includes(hole),
      ),
    );
    expect(naming).toEqual(['team.assignment_published']);
  });

  test.each(LOCALES)('the email of a team that is ready names no function in %s', (locale) => {
    const texts = Object.values(textsOf('team.ready', locale)).join(' ').toLowerCase();
    for (const each of ['leader', 'assistant_leader', 'teacher', 'helper', 'other'] as const) {
      expect(texts).not.toContain((MESSAGES[locale][`teams.function.${each}`] ?? '').toLowerCase());
    }
  });
});

describe('2. renderDefault at the longest values', () => {
  const allowed = new Set(Object.values(LAYOUT_COLOURS).map((colour) => colour.toLowerCase()));

  test.each(HOLE_KEYS.flatMap((key) => LOCALES.map((locale) => [key, locale] as const)))(
    '2. %s in %s with every hole at 200 code points of Romanian stays in form and budget',
    (key, locale) => {
      const value = romanian(200);
      expect(Array.from(value)).toHaveLength(200);
      const message = renderDefault(key, locale, valuesFor(key, value), SETTINGS);

      expect(() => parseQueuedMessage(message)).not.toThrow();
      expect(message.priority).toBe(TEMPLATES[key].priority);
      expect(message.kind).toBe(key);
      expect(message.locale).toBe(locale);
      expect(encoder.encode(message.html).length).toBeLessThanOrEqual(30_000);
      expect(message.html.match(/<table\b/g) ?? []).toHaveLength(1);
      expect(message.html).toMatch(/<table\b[^>]*width\s*[=:]\s*"?600(px)?/);
      expect(message.html).not.toMatch(/<style\b/i);
      expect(message.html).not.toMatch(/<img\b/i);
      const html: string = message.html;
      const colours = (html.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).map((colour) =>
        colour.toLowerCase(),
      );
      expect(colours.length).toBeGreaterThan(0);
      for (const colour of colours) expect(allowed.has(colour), colour).toBe(true);
      expect(message.html).not.toMatch(/\b(rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch)\(/i);
    },
  );

  test('2. the priorities follow decision 11: every key transactional but the digest, an announcement (P2-08, choice 9) and the two reports (P2-13)', () => {
    for (const key of KEYS) {
      expect(TEMPLATES[key].priority, key).toBe(
        key === 'notice.application_digest' ||
          key === 'season.announcement' ||
          key === 'notice.health_report' ||
          key === 'notice.statistics_report'
          ? 'digest'
          : 'transactional',
      );
    }
  });
});

describe('3. a value is plain text', () => {
  const VALUE = '<b>Quorvalin</b> "Q" & {season}';

  test('3. a value with <b>, ", & and {season} reaches the HTML escaped and the text part as written', () => {
    const message = renderDefault(
      'application.accepted',
      'en',
      valuesFor('application.accepted', 'Example', {
        givenName: VALUE,
        season: 'Summer Camp',
        organisation: 'Example Mission',
      }),
      SETTINGS,
    );
    expect(message.html).toContain('&lt;b&gt;Quorvalin&lt;/b&gt; &quot;Q&quot; &amp; {season}');
    expect(message.html).not.toContain('<b>Quorvalin</b>');
    expect(message.text).toContain(VALUE);
  });

  test('3. a hole written inside a value is not filled a second time', () => {
    const message = renderDefault(
      'application.accepted',
      'ro',
      valuesFor('application.accepted', 'Example', {
        givenName: VALUE,
        season: 'Tabăra de Vară',
        organisation: 'Example Mission',
      }),
      SETTINGS,
    );
    expect(message.text).toContain('& {season}');
    expect(message.text).not.toContain('& Tabăra de Vară');
    expect(message.html).not.toContain('&amp; Tabăra de Vară');
  });

  test('3. prepareMessage writes the same value the same way', async () => {
    const message = await prepareMessage(
      fakeClient(),
      {
        key: 'application.accepted',
        recipient: RECIPIENT,
        locale: 'es',
        values: valuesFor('application.accepted', 'Example', {
          givenName: VALUE,
          season: 'Campamento',
          organisation: 'Example Mission',
        }),
        ...actionFor('application.accepted'),
      },
      SETTINGS,
    );
    expect(message.html).toContain('&lt;b&gt;Quorvalin&lt;/b&gt; &quot;Q&quot; &amp; {season}');
    expect(message.text).toContain(VALUE);
  });
});

describe('4. values and actions out of form', () => {
  const KEY = 'application.accepted' as const;

  function call(values: TemplateValues<typeof KEY>, action?: { href: string }) {
    return {
      key: KEY,
      recipient: RECIPIENT,
      locale: 'en' as const,
      values,
      ...(action === undefined ? {} : { action }),
    };
  }

  const base = (): Record<string, string> => ({
    givenName: 'Quorvalin',
    season: 'Summer Camp',
    organisation: 'Example Mission',
  });

  test.each([
    ['a bell character', 'Quorvalin\u0007'],
    ['an escape character', 'Quor\u001bvalin'],
    ['a delete character', 'Quorvalin\u007f'],
    ['201 code points', romanian(201)],
  ])('4. a value with %s is invalid at the hole, not naming the value', async (_name, value) => {
    const values = { ...base(), givenName: value } as unknown as TemplateValues<typeof KEY>;
    const error = await refusal(prepareMessage(fakeClient(), call(values, ACTION), SETTINGS));
    expect(error.code).toBe('invalid');
    expect(error.field).toBe('givenName');
    expect(error.message).not.toContain('Quor');
    expect(error.message).not.toContain('Înscrierea');
  });

  test('4. a value of exactly 200 code points is taken', async () => {
    const values = { ...base(), givenName: romanian(200) } as unknown as TemplateValues<typeof KEY>;
    const message = await prepareMessage(fakeClient(), call(values, ACTION), SETTINGS);
    expect(message.kind).toBe(KEY);
  });

  test('4. a missing value is invalid at the hole', async () => {
    const values = { season: 'Summer Camp', organisation: 'Example Mission' };
    const error = await refusal(
      prepareMessage(
        fakeClient(),
        call(values as unknown as TemplateValues<typeof KEY>, ACTION),
        SETTINGS,
      ),
    );
    expect(error.code).toBe('invalid');
    expect(error.field).toBe('givenName');
  });

  test('4. an action off the allowed origins is invalid at the action', async () => {
    const values = base() as unknown as TemplateValues<typeof KEY>;
    for (const href of [
      'https://evil.example.net/x',
      'javascript:alert(1)',
      'http://app.example.org/x',
    ]) {
      const error = await refusal(prepareMessage(fakeClient(), call(values, { href }), SETTINGS));
      expect(error.code).toBe('invalid');
      expect(error.field).toBe('action');
    }
  });

  const NONE = KEYS.find((key) => TEMPLATES[key].action === 'none');
  const REQUIRED = KEYS.find(
    (key) => TEMPLATES[key].action === 'required' && TEMPLATES[key].recipient === 'C2',
  );

  test('4. the catalogue holds a key with action none', () => {
    expect(NONE).toBeDefined();
  });

  test('4. an action given to a key with action none is invalid at the action', async () => {
    if (NONE === undefined) throw new Error('no key with action none');
    const error = await refusal(
      prepareMessage(
        fakeClient(),
        {
          key: NONE,
          recipient: RECIPIENT,
          locale: 'en',
          values: valuesFor(NONE, 'Example'),
          action: ACTION,
        },
        SETTINGS,
      ),
    );
    expect(error.code).toBe('invalid');
    expect(error.field).toBe('action');
  });

  test.skipIf(REQUIRED === undefined)(
    '4. a key with a required action and no action is invalid at the action (skipped when no C2 key requires one)',
    async () => {
      if (REQUIRED === undefined) return;
      const error = await refusal(
        prepareMessage(
          fakeClient(),
          {
            key: REQUIRED,
            recipient: RECIPIENT,
            locale: 'en',
            values: valuesFor(REQUIRED, 'Example'),
          },
          SETTINGS,
        ),
      );
      expect(error.code).toBe('invalid');
      expect(error.field).toBe('action');
    },
  );
});

describe('5. reply-to', () => {
  const WITH_REPLY_TO: readonly TemplateKey[] = [
    ...APPLICATION_KEYS,
    'contact.reply',
    'trip.reminder',
  ];

  test('5. the catalogue sets replyTo for the applicant, guardian, contact reply and trip keys only', () => {
    for (const key of KEYS) {
      const expected =
        key.startsWith('application.') ||
        key === 'guardian.consent_request' ||
        key === 'contact.reply' ||
        key === 'trip.reminder';
      expect(TEMPLATES[key].replyTo, key).toBe(expected);
    }
    expect(APPLICATION_KEYS).toHaveLength(6);
  });

  test.each(WITH_REPLY_TO)('5. %s carries settings.replyTo', async (key) => {
    const message = await prepareMessage(
      fakeClient(),
      {
        key,
        recipient: RECIPIENT,
        locale: 'en',
        values: valuesFor(key, 'Example'),
        ...actionFor(key),
      },
      SETTINGS,
    );
    expect(message.replyTo).toBe('replies@example.org');
  });

  test.each(ROLE_KEYS)('5. %s carries no reply-to', async (key) => {
    const message = await prepareMessage(
      fakeClient(),
      {
        key,
        recipient: RECIPIENT,
        locale: 'en',
        values: valuesFor(key, 'Example'),
        ...actionFor(key),
      },
      SETTINGS,
    );
    expect(message.replyTo).toBeUndefined();
  });

  test('5. guardian.consent_request renders with settings.replyTo', () => {
    const message = renderDefault(
      'guardian.consent_request',
      'en',
      valuesFor('guardian.consent_request', 'Example'),
      SETTINGS,
    );
    expect(message.replyTo).toBe('replies@example.org');
  });

  test('5. with no settings.replyTo an application message carries none', async () => {
    const message = await prepareMessage(
      fakeClient(),
      {
        key: 'application.accepted',
        recipient: RECIPIENT,
        locale: 'en',
        values: valuesFor('application.accepted', 'Example'),
        ...actionFor('application.accepted'),
      },
      NO_REPLY_TO,
    );
    expect(message.replyTo).toBeUndefined();
  });
});

describe('6. subjects carry no outcome and no name', () => {
  test.each(LOCALES)('6. the five status keys share one subject in %s', (locale) => {
    const subjects = STATUS_KEYS.map((key) => words(locale)[`email.${key}.subject`]);
    expect(subjects[0]).toBeDefined();
    expect(new Set(subjects).size).toBe(1);
    const rendered = STATUS_KEYS.map(
      (key) =>
        renderDefault(key, locale, valuesFor(key, 'Example', { season: 'Summer Camp' }), SETTINGS)
          .subject,
    );
    expect(new Set(rendered).size).toBe(1);
  });

  test.each(HOLE_KEYS.flatMap((key) => LOCALES.map((locale) => [key, locale] as const)))(
    '6. the subject of %s in %s holds no given name',
    (key, locale) => {
      const message = renderDefault(
        key,
        locale,
        valuesFor(key, 'Example', {
          givenName: 'Quorvalin',
          guardianName: 'Ystrabel',
          applicantName: 'Pellinor',
          personName: 'Varduan',
          season: 'Summer Camp',
          organisation: 'Example Mission',
        }),
        SETTINGS,
      );
      for (const name of ['Quorvalin', 'Ystrabel', 'Pellinor', 'Varduan']) {
        expect(message.subject).not.toContain(name);
      }
    },
  );

  test('6. a given name does reach the body, so the subject check above can fail', () => {
    const message = renderDefault(
      'application.accepted',
      'en',
      valuesFor('application.accepted', 'Example', { givenName: 'Quorvalin' }),
      SETTINGS,
    );
    expect(`${message.html}${message.text}`).toContain('Quorvalin');
  });
});

describe('7. checkOverride', () => {
  type Texts = Parameters<typeof checkOverride>[1];
  // The guardian's key keeps its own subject; the six application keys take the shared one (ruling 3).
  const KEY = 'guardian.consent_request';
  const takesAction = TEMPLATES[KEY].action !== 'none';

  function texts(patch: Partial<Texts> = {}): Texts {
    const base = {
      subject: {
        en: 'A request about an application for {season}',
        ro: 'O cerere despre o înscriere pentru {season}',
        es: 'Una petición sobre una solicitud para {season}',
      },
      preheader: {
        en: 'News from {organisation}',
        ro: 'Vești de la {organisation}',
        es: 'Noticias de {organisation}',
      },
      heading: {
        en: 'Hello {guardianName}',
        ro: 'Bună, {guardianName}',
        es: 'Hola, {guardianName}',
      },
      paragraphs: [
        {
          en: 'You have a place for {season} with {organisation}.',
          ro: 'Ai un loc pentru {season} cu {organisation}.',
          es: 'Tienes una plaza para {season} con {organisation}.',
        },
      ],
      ...(takesAction ? { action: { en: 'Open', ro: 'Deschide', es: 'Abrir' } } : {}),
    };
    return { ...base, ...patch };
  }

  interface Listed {
    part: string;
    locale: string;
    code?: string;
  }

  /** The entries of a list that name the locale, a part matching `part` and, when given, the code. */
  function entries(list: unknown, locale: string, part: RegExp, code?: string): Listed[] {
    if (!Array.isArray(list)) return [];
    return list.filter((item: unknown): item is Listed => {
      if (typeof item !== 'object' || item === null) return false;
      const entry = item as Partial<Listed>;
      return (
        entry.locale === locale &&
        typeof entry.part === 'string' &&
        part.test(entry.part) &&
        (code === undefined || entry.code === code)
      );
    });
  }

  function errorsOf(patch: Partial<Texts>): unknown {
    return checkOverride(KEY, texts(patch), SETTINGS.allowedOrigins).errors;
  }

  function missingOf(result: unknown): unknown {
    return Reflect.get(result as object, 'missing');
  }

  test('7. a complete override in three languages has no error and nothing missing', () => {
    const result = checkOverride(KEY, texts(), SETTINGS.allowedOrigins);
    expect(result.errors).toEqual([]);
    const missing = missingOf(result);
    expect(missing === undefined || (Array.isArray(missing) && missing.length === 0)).toBe(true);
  });

  test('7. a blank English text is refused', () => {
    const errors = errorsOf({ heading: { en: '   ', ro: 'Bună', es: 'Hola' } });
    expect(entries(errors, 'en', /heading/, 'blank'), JSON.stringify(errors)).not.toHaveLength(0);
  });

  test('7. a text over its limit is refused, in the language it is in', () => {
    const heading = errorsOf({ heading: { en: 'Hello', ro: 'a'.repeat(121), es: 'Hola' } });
    expect(entries(heading, 'ro', /heading/, 'too_long'), JSON.stringify(heading)).not.toHaveLength(
      0,
    );
    const paragraph = errorsOf({ paragraphs: [{ en: 'p'.repeat(1001), ro: 'Bună', es: 'Hola' }] });
    expect(
      entries(paragraph, 'en', /paragraph/, 'too_long'),
      JSON.stringify(paragraph),
    ).not.toHaveLength(0);
    expect(errorsOf({ heading: { en: 'a'.repeat(120), ro: 'b', es: 'c' } })).toEqual([]);
  });

  test('7. a tag start is refused', () => {
    const errors = errorsOf({
      paragraphs: [{ en: 'Read <b>this</b> now', ro: 'Citește', es: 'Lee' }],
    });
    expect(entries(errors, 'en', /paragraph/, 'markup'), JSON.stringify(errors)).not.toHaveLength(
      0,
    );
  });

  test('7. a hole the key does not declare is refused', () => {
    const errors = errorsOf({ paragraphs: [{ en: 'Hello {nickname}', ro: 'Bună', es: 'Hola' }] });
    expect(entries(errors, 'en', /paragraph/, 'hole'), JSON.stringify(errors)).not.toHaveLength(0);
  });

  test('7. a subject hole other than {organisation} and {season} is refused', () => {
    const errors = errorsOf({
      subject: { en: 'News for {guardianName}', ro: 'Vești', es: 'Noticias' },
    });
    expect(
      entries(errors, 'en', /subject/, 'subject_hole'),
      JSON.stringify(errors),
    ).not.toHaveLength(0);
  });

  test('7. a subject that passes 200 characters with every hole at its longest is refused', () => {
    const errors = errorsOf({
      subject: { en: `${'A'.repeat(120)} {season}`, ro: 'Vești', es: 'Noticias' },
    });
    expect(
      entries(errors, 'en', /subject/, 'subject_too_long'),
      JSON.stringify(errors),
    ).not.toHaveLength(0);
    expect(errorsOf({ subject: { en: 'A'.repeat(190), ro: 'Vești', es: 'Noticias' } })).toEqual([]);
  });

  test('7. each missing Romanian or Spanish text is listed', () => {
    const result = checkOverride(
      KEY,
      texts({
        heading: { en: 'Hello {guardianName}', es: 'Hola, {guardianName}' },
        paragraphs: [{ en: 'You have a place for {season}.', ro: 'Ai un loc pentru {season}.' }],
      }),
      SETTINGS.allowedOrigins,
    );
    expect(result.errors).toEqual([]);
    const missing = missingOf(result);
    expect(Array.isArray(missing)).toBe(true);
    expect(entries(missing, 'ro', /heading/)).toHaveLength(1);
    expect(entries(missing, 'es', /paragraph/)).toHaveLength(1);
    expect(entries(missing, 'es', /heading/)).toHaveLength(0);
    expect(entries(missing, 'ro', /paragraph/)).toHaveLength(0);
  });
});

describe('hardening H6, P1-14.2: an address in an override is on an allowed origin', () => {
  const KEY = 'application.accepted' as const;

  /** The faults of an override of `application.accepted` whose one paragraph is `paragraph`. */
  function faultsOf(paragraph: { en: string; ro?: string; es?: string }): unknown {
    return checkOverride(
      KEY,
      { heading: { en: 'Hello {givenName}' }, paragraphs: [paragraph], action: { en: 'Open' } },
      SETTINGS.allowedOrigins,
    ).errors;
  }

  test.each([
    'Pay your fee now at https://pay.elsewhere.example/login',
    'Pay your fee now at http://elsewhere.example',
    'Pay your fee now at www.elsewhere.example/login.',
    'Pay your fee now at WWW.elsewhere.example',
    'Open ftp://elsewhere.example/file',
    'Open https://app.example.org@elsewhere.example/login',
    'Open https://user:secret@app.example.org/apply',
    'Open https://{season}.example.org/apply',
    'Open https://app.example.org:8443/apply',
    // A backslash, which one reader takes for a slash and another for part of a user name.
    'Open https://app.example.org\\@elsewhere.example/login',
  ])('a text holding an address off the allowed origins is refused: %s', (text) => {
    expect(faultsOf({ en: text })).toEqual([
      { part: 'paragraphs.0', locale: 'en', code: 'address' },
    ]);
  });

  test('the fault names the language the address is in', () => {
    expect(
      faultsOf({ en: 'A place for {season}.', es: 'Paga en https://elsewhere.example/pago' }),
    ).toEqual([{ part: 'paragraphs.0', locale: 'es', code: 'address' }]);
  });

  test('a heading and a label are checked too', () => {
    const result = checkOverride(
      KEY,
      {
        heading: { en: 'See www.elsewhere.example' },
        paragraphs: [{ en: 'A place for {season}.' }],
        action: { en: 'https://elsewhere.example' },
      },
      SETTINGS.allowedOrigins,
    );
    expect(result.errors).toEqual([
      { part: 'heading', locale: 'en', code: 'address' },
      { part: 'action', locale: 'en', code: 'address' },
    ]);
  });

  test.each([
    'Read more at https://app.example.org/apply/status.',
    'Read more at https://example.org (our site).',
    'Read more at https://APP.example.org/',
    'Write to office@example.org or to office@www.example.org.',
    'No link here: javascript:alert(1) and mailto:office@example.org are not addresses.',
    'A place for {season} with {organisation}.',
  ])('a text with no address off the allowed origins is kept: %s', (text) => {
    expect(faultsOf({ en: text })).toEqual([]);
  });

  test('with no allowed origin, any address is refused', () => {
    const result = checkOverride(
      KEY,
      {
        heading: { en: 'Hello' },
        paragraphs: [{ en: 'Read more at https://app.example.org/apply.' }],
        action: { en: 'Open' },
      },
      [],
    );
    expect(result.errors).toEqual([{ part: 'paragraphs.0', locale: 'en', code: 'address' }]);
  });
});

describe('40. no message to a C3 address is queued', () => {
  const KEY = 'guardian.consent_request' as const;
  const call = {
    key: KEY,
    recipient: RECIPIENT,
    locale: 'en' as const,
    values: valuesFor(KEY, 'Example'),
    action: ACTION,
  };

  test('40. the guardian entry is marked as going to a C3 address, and only it', () => {
    for (const key of KEYS) expect(TEMPLATES[key].recipient, key).toBe(key === KEY ? 'C3' : 'C2');
  });

  test('40. prepareMessage refuses it at the recipient before any statement', async () => {
    const client = fakeClient();
    const error = await refusal(prepareMessage(client, call, SETTINGS));
    expect(error.code).toBe('invalid');
    expect(error.field).toBe('recipient');
    expect(client.calls).toHaveLength(0);
  });

  test('40. sendTemplate refuses it at the recipient before any statement', async () => {
    const client = fakeClient();
    const error = await refusal(sendTemplate(client, call, SETTINGS));
    expect(error.code).toBe('invalid');
    expect(error.field).toBe('recipient');
    expect(client.calls).toHaveLength(0);
  });

  test.each(LOCALES)('40. renderDefault renders it in %s', (locale) => {
    const message = renderDefault(KEY, locale, valuesFor(KEY, 'Example'), SETTINGS);
    expect(message.kind).toBe(KEY);
    expect(message.locale).toBe(locale);
    expect(message.subject.length).toBeGreaterThan(0);
    expect(message.html).toMatch(new RegExp(`<html[^>]*\\blang="${locale}"`));
  });
});

describe('the review of P1-14 (rulings 1 to 6, 9 and 10)', () => {
  const STATUS_SUBJECT: Readonly<Record<Locale, string>> = {
    en: 'An update on your application for {season}',
    ro: 'Noutăți despre înscrierea ta pentru {season}',
    es: 'Novedades sobre tu solicitud para {season}',
  };

  test.each(LOCALES)(
    '1. the six application keys share the status subject with {season} in %s',
    (locale) => {
      for (const key of APPLICATION_KEYS) {
        expect(words(locale)[`email.${key}.subject`], key).toBe(STATUS_SUBJECT[locale]);
      }
    },
  );

  test.each(LOCALES)(
    '1. a season of 200 code points is cut to 80 in the subject in %s',
    (locale) => {
      const season = romanian(200);
      const message = renderDefault(
        'application.accepted',
        locale,
        valuesFor('application.accepted', 'Example', { season }),
        SETTINGS,
      );
      const cut = `${Array.from(season).slice(0, 79).join('')}…`;
      expect(message.subject).toBe(STATUS_SUBJECT[locale].replace('{season}', cut));
      expect(Array.from(message.subject).length).toBeLessThanOrEqual(200);
      // The body still holds the whole name.
      expect(message.text).toContain(season);
    },
  );

  test('2. a subject is filled from {organisation} and {season} only, each cut to 80', () => {
    const values = new Map([
      ['givenName', 'Quorvalin'],
      ['season', romanian(81)],
      ['organisation', 'Example Mission'],
    ]);
    const filled = fillSubject('{givenName} of {organisation}: {season} {role}', values);
    expect(filled).toBe(
      `{givenName} of Example Mission: ${Array.from(romanian(81)).slice(0, 79).join('')}… {role}`,
    );
    expect(filled).not.toContain('Quorvalin');
  });

  /** A client that answers the read of overrides with one organisation row of `application.accepted`. */
  function clientWithRow(row: Record<string, unknown>): {
    query: (text: string, values?: unknown[]) => Promise<unknown>;
  } {
    return {
      query(text: string): Promise<unknown> {
        const rows = text.includes('from email_template')
          ? [
              {
                key: 'application.accepted',
                season_id: null,
                heading: { en: 'Override heading' },
                paragraphs: [{ en: 'Override paragraph for {givenName}.' }],
                action: { en: 'Open' },
                updated_at: new Date('2026-11-29T10:00:00Z'),
                ...row,
              },
            ]
          : [];
        return Promise.resolve({ rows, rowCount: rows.length });
      },
    };
  }

  test('3. an application key takes the shared subject and preheader even when its row holds others', async () => {
    const call = {
      key: 'application.accepted' as const,
      recipient: RECIPIENT,
      locale: 'en' as const,
      values: valuesFor('application.accepted', 'Example', { givenName: 'Quorvalin' }),
      action: ACTION,
    };
    const message = await prepareMessage(
      clientWithRow({
        subject: { en: 'Accepted, {givenName}!' },
        preheader: { en: 'You are in, {givenName}' },
      }),
      call,
      SETTINGS,
    );
    const shared = renderDefault('application.accepted', 'en', call.values, SETTINGS, ACTION);
    expect(message.subject).toBe(shared.subject);
    expect(message.text).toContain('Override paragraph for Quorvalin.');
    expect(`${message.html}${message.text}`).not.toContain('You are in');
    expect(message.html).toContain(
      words('en')['email.application.accepted.preheader'] ?? 'missing',
    );
  });

  test('3. an application row with a null subject and preheader renders', async () => {
    const message = await prepareMessage(
      clientWithRow({ subject: null, preheader: null }),
      {
        key: 'application.accepted',
        recipient: RECIPIENT,
        locale: 'ro',
        values: valuesFor('application.accepted', 'Example'),
        action: ACTION,
      },
      SETTINGS,
    );
    expect(message.subject).toBe(STATUS_SUBJECT.ro.replace('{season}', 'Example'));
    expect(message.text).toContain('Override heading');
  });

  test('3. an application override with no subject and no preheader has no error', () => {
    const result = checkOverride(
      'application.accepted',
      {
        heading: { en: 'Hello {givenName}' },
        paragraphs: [{ en: 'A place for {season}.' }],
        action: { en: 'Open' },
      },
      SETTINGS.allowedOrigins,
    );
    expect(result.errors).toEqual([]);
  });

  test('3. the guardian override still needs a subject', () => {
    const result = checkOverride(
      'guardian.consent_request',
      {
        heading: { en: 'Hello {guardianName}' },
        paragraphs: [{ en: 'A request for {season}.' }],
        action: { en: 'Open' },
      },
      SETTINGS.allowedOrigins,
    );
    expect(result.errors).toContainEqual({ part: 'subject', locale: 'en', code: 'blank' });
  });

  test('3. a preheader is held to the holes of a subject', () => {
    const result = checkOverride(
      'guardian.consent_request',
      {
        subject: { en: 'A request for {season}' },
        preheader: { en: 'From {organisation}', ro: 'Pentru {guardianName}' },
        heading: { en: 'Hello {guardianName}' },
        paragraphs: [{ en: 'A request for {season}.' }],
        action: { en: 'Open' },
      },
      SETTINGS.allowedOrigins,
    );
    expect(result.errors).toEqual([{ part: 'preheader', locale: 'ro', code: 'subject_hole' }]);
  });

  /** An override of `application.accepted` whose one paragraph is its holes, `count` times each. */
  function holeParagraph(count: number): string {
    return Array.from({ length: count }, () => '{season}').join(' ');
  }

  test('4. an override that passes the HTML budget with every hole at its longest is refused at paragraphs', () => {
    // 1000 code points hold 111 holes; each filled with 200 code points of two bytes is 400 bytes.
    const long = holeParagraph(100);
    expect(Array.from(long).length).toBeLessThanOrEqual(1000);
    const result = checkOverride(
      'application.accepted',
      {
        heading: { en: 'Hello' },
        paragraphs: [{ en: 'A place.', ro: long }],
        action: { en: 'Open' },
      },
      SETTINGS.allowedOrigins,
    );
    expect(result.errors).toEqual([{ part: 'paragraphs', locale: 'ro', code: 'too_long' }]);
  });

  test('4. an override within the budget with every hole at its longest has no error', () => {
    const result = checkOverride(
      'application.accepted',
      {
        heading: { en: 'Hello' },
        paragraphs: [{ en: holeParagraph(40), ro: holeParagraph(40), es: holeParagraph(40) }],
        action: { en: 'Open' },
      },
      SETTINGS.allowedOrigins,
    );
    expect(result.errors).toEqual([]);
  });

  test('5. a staff reply whose HTML would pass the budget is refused at the body', async () => {
    const paragraph = '&'.repeat(1000);
    const body = Array.from({ length: 8 }, () => paragraph).join('\n\n');
    const error = await refusal(
      prepareMessage(
        fakeClient(),
        {
          key: 'contact.reply',
          recipient: RECIPIENT,
          locale: 'en',
          values: { body, organisation: 'Example Mission' },
        },
        SETTINGS,
      ),
    );
    expect(error.code).toBe('invalid');
    expect(error.field).toBe('body');
  });

  test('5. a staff reply of eight paragraphs of 1000 code points of Romanian is taken', async () => {
    const body = Array.from({ length: 8 }, () => romanian(1000)).join('\n\n');
    const message = await prepareMessage(
      fakeClient(),
      {
        key: 'contact.reply',
        recipient: RECIPIENT,
        locale: 'ro',
        values: { body, organisation: romanian(80) },
      },
      { ...SETTINGS, orgName: romanian(80) },
    );
    expect(encoder.encode(message.html).length).toBeLessThanOrEqual(30_000);
  });

  /** The holes each notice's words are filled with (notices/digest.ts and notices/alerts.ts). */
  const NOTICE_LINE_HOLES: Readonly<Record<string, readonly string[]>> = {
    'email.notice.digest.season': ['season', 'submitted', 'waiting'],
    'email.notice.digest.more': ['count'],
    'email.notice.alert.count': ['count'],
    'email.notice.footerLink': [],
  };

  test.each(LOCALES)('9. the notices name only the holes they are filled with in %s', (locale) => {
    for (const key of NOTICE_KEYS) {
      for (const [name, text] of Object.entries(textsOf(key, locale))) {
        expect(holesOf(text ?? ''), name).toEqual([]);
      }
    }
    for (const [name, holes] of Object.entries(NOTICE_LINE_HOLES)) {
      const text = words(locale)[name];
      expect(text, name).toBeDefined();
      expect([...new Set(holesOf(text ?? ''))].sort(), name).toEqual([...holes].sort());
    }
  });

  test('10. the two Romanian lines say what the English says', () => {
    expect(words('ro')['email.role.waiting.action']).toBe('Configurează autentificarea');
    expect(words('ro')['email.application.received.heading']).toBe('Am primit înscrierea ta');
  });
});
