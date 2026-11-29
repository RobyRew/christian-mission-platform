/**
 * The two staff notices, rendered and planned without a database (docs/slices/P1-14.md, decisions 17, 19
 * and 20, "src/notices/digest.ts" and "src/notices/alerts.ts", acceptance tests 10 to 12).
 */
import { type Locale, LOCALES, translate } from '@platform/i18n';
import { describe, expect, test } from 'vitest';

import { EmailError } from '../src/errors.ts';
import { LAYOUT_COLOURS } from '../src/layout.ts';
import { parseQueuedMessage } from '../src/message.ts';
import {
  ALERT_GAP_MINUTES,
  ALERTS_PER_DAY,
  alertMessage,
  type AlertState,
  FIRST_ALERT_HOURS,
  planAlerts,
} from '../src/notices/alerts.ts';
import { DIGEST_SEASONS, digestMessage, type SeasonCount } from '../src/notices/digest.ts';
import type { Recipient } from '../src/notices/recipients.ts';
import type { TemplateSettings } from '../src/templates/render.ts';

const SETTINGS: TemplateSettings = {
  orgName: 'Example Mission',
  allowedOrigins: ['https://app.example.org', 'https://example.org'],
  appOrigin: 'https://app.example.org',
  replyTo: 'replies@example.org',
};

function recipient(locale: Locale): Recipient {
  return {
    person: '00000000-0000-4000-8000-000000000001',
    address: 'staff.person@example.org',
    locale,
    givenName: 'Quorvalin',
  };
}

const SUMMER: SeasonCount = {
  seasonId: '00000000-0000-4000-8000-0000000000a1',
  name: { en: 'Summer Camp', ro: 'Tabăra de Vară', es: 'Campamento de Verano' },
  submitted: 12_345,
  waiting: 2_345,
};
const HARVEST: SeasonCount = {
  seasonId: '00000000-0000-4000-8000-0000000000a2',
  name: { en: 'Harvest Gathering' },
  submitted: 3,
  waiting: 7,
};
const QUIET: SeasonCount = {
  seasonId: '00000000-0000-4000-8000-0000000000a3',
  name: { en: 'Quiet Retreat', ro: 'Retragere Liniștită', es: 'Retiro Tranquilo' },
  submitted: 0,
  waiting: 4,
};

/** The links whose style fills them with the brand colour: the buttons. */
function buttons(html: string): string[] {
  return (html.match(/<a\b[^>]*>/g) ?? []).filter((link) =>
    new RegExp(`background(-color)?\\s*:\\s*${LAYOUT_COLOURS.brand}`, 'i').test(link),
  );
}

function paragraphs(html: string): number {
  return (html.match(/<p\b/g) ?? []).length;
}

function lines(text: string): string[] {
  return text.split('\n').map((line) => line.trim());
}

const encoder = new TextEncoder();

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('expected a message');
  return value;
}

describe('10. digestMessage', () => {
  test.each(LOCALES)(
    '10. a message in %s is in form, of priority digest and kind notice.application_digest',
    (locale) => {
      const message = required(digestMessage(recipient(locale), [SUMMER, HARVEST], SETTINGS));
      expect(() => parseQueuedMessage(message)).not.toThrow();
      expect(message.priority).toBe('digest');
      expect(message.kind).toBe('notice.application_digest');
      expect(message.locale).toBe(locale);
      expect(message.recipient).toBe('staff.person@example.org');
      expect(message.replyTo).toBeUndefined();
      expect(message.html).toMatch(new RegExp(`<html[^>]*\\blang="${locale}"`));
      expect(encoder.encode(message.html).length).toBeLessThanOrEqual(30_000);
    },
  );

  test('10. writes one paragraph per season with a submission, and none for a season without', () => {
    const one = required(digestMessage(recipient('en'), [SUMMER], SETTINGS));
    const two = required(digestMessage(recipient('en'), [SUMMER, HARVEST], SETTINGS));
    const withQuiet = required(digestMessage(recipient('en'), [SUMMER, HARVEST, QUIET], SETTINGS));
    expect(paragraphs(two.html) - paragraphs(one.html)).toBe(1);
    expect(paragraphs(withQuiet.html)).toBe(paragraphs(two.html));
    expect(withQuiet.html).not.toContain('Quiet Retreat');
    expect(withQuiet.text).not.toContain('Quiet Retreat');
  });

  test('10. names a season in the recipient language, and in English where it has none', () => {
    const ro = required(digestMessage(recipient('ro'), [SUMMER, HARVEST], SETTINGS));
    expect(ro.text).toContain('Tabăra de Vară');
    expect(ro.text).not.toContain('Summer Camp');
    expect(ro.text).toContain('Harvest Gathering');
    const es = required(digestMessage(recipient('es'), [SUMMER], SETTINGS));
    expect(es.text).toContain('Campamento de Verano');
    const en = required(digestMessage(recipient('en'), [SUMMER], SETTINGS));
    expect(en.text).toContain('Summer Camp');
    expect(en.text).not.toBe(ro.text);
  });

  test.each(LOCALES)('10. writes the counts as Intl.NumberFormat of %s writes them', (locale) => {
    const message = required(digestMessage(recipient(locale), [SUMMER], SETTINGS));
    const format = new Intl.NumberFormat(locale);
    expect(message.text).toContain(format.format(12_345));
    expect(message.text).toContain(format.format(2_345));
    if (locale !== 'en') expect(message.text).not.toContain('12,345');
  });

  test('10. gives undefined when every count of submitted is 0', () => {
    expect(digestMessage(recipient('en'), [QUIET], SETTINGS)).toBeUndefined();
    expect(digestMessage(recipient('en'), [], SETTINGS)).toBeUndefined();
    expect(
      digestMessage(recipient('en'), [QUIET, { ...HARVEST, submitted: 0 }], SETTINGS),
    ).toBeUndefined();
  });

  test('10. lists 20 seasons and "and N more seasons" for more', () => {
    const seasons: SeasonCount[] = Array.from({ length: 25 }, (_unused, index) => ({
      seasonId: `00000000-0000-4000-8000-0000000001${String(index).padStart(2, '0')}`,
      name: { en: `Camp ${String(index + 1).padStart(2, '0')}` },
      submitted: 1,
      waiting: 1,
    }));
    const message = required(digestMessage(recipient('en'), seasons, SETTINGS));
    const listed = seasons.filter((season) => message.text.includes(season.name.en));
    expect(listed).toHaveLength(20);
    expect(message.text).toMatch(/\band 5 more seasons\b/i);

    const twenty = required(digestMessage(recipient('en'), seasons.slice(0, 20), SETTINGS));
    expect(seasons.slice(0, 20).every((season) => twenty.text.includes(season.name.en))).toBe(true);
    expect(twenty.text).not.toMatch(/more seasons/);
  });

  test.each(LOCALES)('10. its subject in %s holds no figure', (locale) => {
    for (const counts of [[SUMMER], [SUMMER, HARVEST]]) {
      const message = required(digestMessage(recipient(locale), counts, SETTINGS));
      expect(message.subject).not.toMatch(/\d/);
    }
  });

  test('10. holds one button: to the season when one is listed, to the table otherwise', () => {
    const one = required(digestMessage(recipient('en'), [SUMMER], SETTINGS));
    expect(buttons(one.html)).toHaveLength(1);
    expect(lines(one.text)).toContain(
      `https://app.example.org/admin/applications?season=${SUMMER.seasonId}&status=submitted`,
    );
    const two = required(digestMessage(recipient('en'), [SUMMER, HARVEST], SETTINGS));
    expect(buttons(two.html)).toHaveLength(1);
    expect(lines(two.text)).toContain('https://app.example.org/admin/applications');
  });

  test('10. a season name holding a direction control falls to the English name, normalised', () => {
    const turned: SeasonCount = {
      ...SUMMER,
      name: { en: '  Summer Camp  ', ro: 'Tabăra \u202Ede Vară', es: 'Campamento \u202Ede Verano' },
    };
    for (const locale of LOCALES) {
      const message = required(digestMessage(recipient(locale), [turned], SETTINGS));
      for (const part of [message.text, message.html]) {
        expect(part).not.toContain('\u202E');
        expect(part).not.toContain('Tabăra');
        expect(part).not.toContain('Campamento');
        expect(part).not.toContain('  Summer Camp');
      }
      expect(lines(message.text)).toContain(
        translate(locale, 'email.notice.digest.season', {
          season: 'Summer Camp',
          submitted: new Intl.NumberFormat(locale).format(SUMMER.submitted),
          waiting: new Intl.NumberFormat(locale).format(SUMMER.waiting),
        }),
      );
    }
  });

  test('10. a season name is written as NFC and trimmed', () => {
    const decomposed: SeasonCount = {
      ...HARVEST,
      name: { en: 'Harvest', ro: ' Tabăra de Vară '.normalize('NFD') },
    };
    const message = required(digestMessage(recipient('ro'), [decomposed], SETTINGS));
    expect(message.text).toContain('Tabăra de Vară — ');
    expect(message.text).not.toContain('Tabăra de Vară'.normalize('NFD'));
  });

  test('10. a season whose own and English names are both refused is EmailError invalid season', () => {
    const neither: SeasonCount = {
      ...HARVEST,
      name: { en: 'Harvest \u202EGathering', ro: 'Recolta \u202Etoamnei' },
    };
    for (const locale of LOCALES) {
      let caught: unknown;
      try {
        digestMessage(recipient(locale), [SUMMER, neither], SETTINGS);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(EmailError);
      expect(caught).toMatchObject({ code: 'invalid', field: 'season' });
      expect(String(caught)).not.toContain('Harvest');
    }
  });

  test.each(LOCALES)(
    '10. in %s, 21 seasons of 200 code points under a name of 80 stay within 30 000 bytes and list twenty',
    (locale) => {
      const romanian = 'Tabăra de vară și întâlnirea țării în pădurea străveche, ';
      // A text of `length` code points that ends in a letter, so that trimming leaves it whole.
      const fill = (prefix: string, length: number): string =>
        `${Array.from(`${prefix}${romanian.repeat(10)}`)
          .slice(0, length - 1)
          .join('')}ș`;
      const orgName = fill('Misiunea ', 80);
      expect(Array.from(orgName)).toHaveLength(80);
      const seasons: SeasonCount[] = Array.from(
        { length: DIGEST_SEASONS + 1 },
        (_unused, index) => {
          const name = fill(`Sezonul ${String(index + 1).padStart(2, '0')} `, 200);
          return {
            seasonId: `00000000-0000-4000-8000-0000000002${String(index).padStart(2, '0')}`,
            name: { en: name, ro: name, es: name },
            submitted: 1_234_567,
            waiting: 7_654_321,
          };
        },
      );
      for (const season of seasons) expect(Array.from(season.name.en)).toHaveLength(200);

      const message = required(digestMessage(recipient(locale), seasons, { ...SETTINGS, orgName }));
      expect(encoder.encode(message.html).length).toBeLessThanOrEqual(30_000);
      expect(() => parseQueuedMessage(message)).not.toThrow();
      const listed = seasons.filter((season) => message.text.includes(season.name.en));
      expect(listed).toHaveLength(DIGEST_SEASONS);
      expect(listed).toEqual(seasons.slice(0, DIGEST_SEASONS));
      expect(lines(message.text)).toContain(
        translate(locale, 'email.notice.digest.more', {
          count: new Intl.NumberFormat(locale).format(1),
        }),
      );
    },
  );

  test.each(LOCALES)(
    '10. in %s it names no person: its text is the words, the seasons, the counts and the links',
    (locale) => {
      const person: Recipient = { ...recipient(locale), givenName: 'Thessalyne' };
      const message = required(digestMessage(person, [SUMMER, HARVEST], SETTINGS));
      const say = (key: Parameters<typeof translate>[1], values?: Record<string, string>): string =>
        translate(locale, key, values);
      const number = new Intl.NumberFormat(locale);
      const season = (count: SeasonCount): string =>
        say('email.notice.digest.season', {
          season: count.name[locale] ?? count.name.en,
          submitted: number.format(count.submitted),
          waiting: number.format(count.waiting),
        });
      const expected = [
        SETTINGS.orgName,
        say('email.notice.application_digest.heading'),
        say('email.notice.application_digest.p1'),
        season(SUMMER),
        season(HARVEST),
        `${say('email.notice.application_digest.action')}\nhttps://app.example.org/admin/applications`,
        say('email.footer.automatic', { organisation: SETTINGS.orgName }),
        `${say('email.notice.footerLink')}\nhttps://app.example.org/settings/notifications`,
      ].join('\n\n');
      expect(message.text).toBe(`${expected}\n`);

      const visible = message.html.replace(/<[^>]*>/g, ' ');
      for (const part of [message.subject, message.text, message.html, visible]) {
        expect(part).not.toContain('Thessalyne');
        expect(part).not.toContain('Quorvalin');
        expect(part).not.toContain('staff.person');
        expect(part).not.toContain(person.person);
      }
    },
  );

  test('10. carries the footer link to the settings page', () => {
    const message = required(digestMessage(recipient('en'), [SUMMER], SETTINGS));
    expect(message.text).toContain('https://app.example.org/settings/notifications');
    expect(message.html).toContain('href="https://app.example.org/settings/notifications"');
  });
});

describe('11. planAlerts', () => {
  const NOW = new Date('2027-03-10T12:00:00.000Z');
  const minutes = (count: number, from: Date = NOW): Date =>
    new Date(from.getTime() - count * 60_000);
  const hours = (count: number): Date => minutes(count * 60);
  const FRESH: AlertState = { alertedUntil: null, lastSentAt: null, day: null, sentOnDay: 0 };

  test('11. the constants are those of decision 20', () => {
    expect(ALERT_GAP_MINUTES).toBe(15);
    expect(ALERTS_PER_DAY).toBe(10);
    expect(FIRST_ALERT_HOURS).toBe(24);
  });

  test('11. no message since alertedUntil: no send', () => {
    const state: AlertState = {
      alertedUntil: minutes(10),
      lastSentAt: minutes(30),
      day: '2027-03-10',
      sentOnDay: 1,
    };
    expect(planAlerts({ now: NOW, messages: [], state })).toEqual({ send: false });
    expect(
      planAlerts({
        now: NOW,
        messages: [{ createdAt: minutes(20) }, { createdAt: minutes(10) }],
        state,
      }),
    ).toEqual({ send: false });
  });

  test('11. a first alert counts the messages of the last 24 hours', () => {
    const plan = planAlerts({
      now: NOW,
      messages: [
        { createdAt: hours(25) },
        { createdAt: minutes(23 * 60 + 59) },
        { createdAt: hours(1) },
      ],
      state: FRESH,
    });
    expect(plan).toEqual({ send: true, count: 2, alertedUntil: hours(1) });
  });

  test('11. a first alert with every message older than 24 hours: no send', () => {
    expect(planAlerts({ now: NOW, messages: [{ createdAt: hours(30) }], state: FRESH })).toEqual({
      send: false,
    });
  });

  test('11. a last alert 14 minutes old: no send; 15 minutes old: send', () => {
    const at = (age: number): AlertState => ({
      alertedUntil: minutes(age),
      lastSentAt: minutes(age),
      day: '2027-03-10',
      sentOnDay: 1,
    });
    const messages = [{ createdAt: minutes(1) }];
    expect(planAlerts({ now: NOW, messages, state: at(14) })).toEqual({ send: false });
    expect(planAlerts({ now: NOW, messages, state: at(15) })).toEqual({
      send: true,
      count: 1,
      alertedUntil: minutes(1),
    });
  });

  test('11. the 11th alert of a UTC day: no send; the 10th: send', () => {
    const state = (sentOnDay: number): AlertState => ({
      alertedUntil: hours(2),
      lastSentAt: hours(1),
      day: '2027-03-10',
      sentOnDay,
    });
    const messages = [{ createdAt: minutes(5) }];
    expect(planAlerts({ now: NOW, messages, state: state(10) })).toEqual({ send: false });
    expect(planAlerts({ now: NOW, messages, state: state(9) })).toMatchObject({
      send: true,
      count: 1,
    });
  });

  test('11. the first alert after 00:00 UTC is sent after a day of ten', () => {
    const now = new Date('2027-03-11T00:00:30.000Z');
    const state: AlertState = {
      alertedUntil: new Date('2027-03-10T23:30:00.000Z'),
      lastSentAt: new Date('2027-03-10T23:40:00.000Z'),
      day: '2027-03-10',
      sentOnDay: 10,
    };
    const before = new Date('2027-03-10T23:59:30.000Z');
    expect(
      planAlerts({
        now: before,
        messages: [{ createdAt: new Date('2027-03-10T23:50:00.000Z') }],
        state,
      }),
    ).toEqual({ send: false });
    expect(
      planAlerts({ now, messages: [{ createdAt: new Date('2027-03-10T23:50:00.000Z') }], state }),
    ).toEqual({ send: true, count: 1, alertedUntil: new Date('2027-03-10T23:50:00.000Z') });
  });

  test('11. alertedUntil moves to the newest message counted', () => {
    const state: AlertState = {
      alertedUntil: hours(3),
      lastSentAt: hours(3),
      day: '2027-03-10',
      sentOnDay: 2,
    };
    const plan = planAlerts({
      now: NOW,
      messages: [
        { createdAt: minutes(40) },
        { createdAt: minutes(5) },
        { createdAt: hours(4) },
        { createdAt: minutes(90) },
      ],
      state,
    });
    expect(plan).toEqual({ send: true, count: 3, alertedUntil: minutes(5) });
  });
});

describe('12. alertMessage', () => {
  const SENDER = 'Velmora Quistan';
  const TEXT = 'Please ring me about the Brașov stall on 0712 000 000';
  const SENDER_ADDRESS = 'velmora.quistan@example.net';

  test.each(LOCALES)(
    '12. in %s it holds the count and one button to the inbox, and no field of a message',
    (locale) => {
      // Messages as P1-09 will hold them; only createdAt is the planner's, the rest must not travel.
      const messages = Array.from({ length: 23 }, (_unused, index) => ({
        createdAt: new Date(Date.UTC(2027, 2, 10, 11, index)),
        sender: SENDER,
        address: SENDER_ADDRESS,
        subject: 'Stall at the fair',
        text: TEXT,
      }));
      const plan = planAlerts({
        now: new Date('2027-03-10T12:00:00.000Z'),
        messages,
        state: { alertedUntil: null, lastSentAt: null, day: null, sentOnDay: 0 },
      });
      if (!plan.send) throw new Error('expected a send');
      expect(plan.count).toBe(23);

      const message = alertMessage(recipient(locale), plan.count, SETTINGS);
      expect(() => parseQueuedMessage(message)).not.toThrow();
      expect(message.priority).toBe('transactional');
      expect(message.kind).toBe('notice.contact_alert');
      expect(message.recipient).toBe('staff.person@example.org');
      expect(message.replyTo).toBeUndefined();
      expect(message.text).toContain(new Intl.NumberFormat(locale).format(23));
      expect(encoder.encode(message.html).length).toBeLessThanOrEqual(30_000);

      const found = buttons(message.html);
      expect(found).toHaveLength(1);
      expect(found[0]).toMatch(/href="https:\/\/app\.example\.org\//);
      expect(found[0]).toContain(`href="${SETTINGS.appOrigin}/admin/inbox"`);
      expect(lines(message.text)).toContain(`${SETTINGS.appOrigin}/admin/inbox`);

      for (const field of [
        SENDER,
        'Velmora',
        'Quistan',
        TEXT,
        'Brașov',
        '0712',
        SENDER_ADDRESS,
        'Stall at the fair',
      ]) {
        expect(message.html).not.toContain(field);
        expect(message.text).not.toContain(field);
        expect(message.subject).not.toContain(field);
      }
    },
  );

  test('12. the count it is given is the count it writes', () => {
    const three = alertMessage(recipient('en'), 3, SETTINGS);
    const forty = alertMessage(recipient('en'), 41, SETTINGS);
    expect(forty.text).toContain('41');
    expect(three.text).not.toContain('41');
  });
});
