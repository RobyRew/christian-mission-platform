/**
 * Rules of P4-07 (docs/hardening.md, "The rules their builders named", "P4-07 — more gaps the builders
 * named") that live in pure functions of the email package: the key of a delegation's email, the words that
 * name what is delegated, and the words that say when an event is. Each test is written from the sentence of
 * the rule. Names and instants are invented.
 */
import { describe, expect, test } from 'vitest';

import { translate } from '@platform/i18n';

import { eventWhen, type NoticeEvent } from '../src/campaigns/newsletter.ts';
import { delegatedText, delegationKey } from '../src/notices/delegations.ts';

describe('delegationKey maps happened x side to the five keys and refuses unknown values', () => {
  test.each([
    ['made', 'delegate', 'delegation.received'],
    ['made', 'delegator', 'delegation.made'],
    ['waiting', 'delegate', 'delegation.waiting'],
    ['waiting', 'delegator', 'delegation.pending'],
    ['ended', 'delegate', 'delegation.ended'],
    ['ended', 'delegator', 'delegation.ended'],
  ])('%s by the %s side is %s', (happened, side, key) => {
    expect(delegationKey(happened, side)).toBe(key);
  });

  test.each([
    ['revoked', 'delegate'],
    ['made', 'witness'],
    ['', ''],
    ['constructor', 'delegate'],
    ['made', 'toString'],
    ['__proto__', 'delegator'],
  ])('%j with %j is refused', (happened, side) => {
    expect(delegationKey(happened, side)).toBeUndefined();
  });

  test('the five keys are all given, each by some pair', () => {
    const given = new Set(
      ['made', 'waiting', 'ended'].flatMap((happened) =>
        ['delegate', 'delegator'].map((side) => delegationKey(happened, side)),
      ),
    );
    expect([...given].sort()).toEqual([
      'delegation.ended',
      'delegation.made',
      'delegation.pending',
      'delegation.received',
      'delegation.waiting',
    ]);
  });
});

describe('delegatedText names a delegation of one permission with its role', () => {
  test('the whole role is named by the role alone', () => {
    expect(delegatedText('coordinator', null, 'en')).toBe('Coordinator');
  });

  test('one permission is named with the role it is a permission of', () => {
    const text = delegatedText('coordinator', 'money.view', 'en');
    expect(text).toBe('See the money, a permission of Coordinator');
    expect(text).not.toBe(delegatedText('coordinator', null, 'en'));
  });

  test('the words follow the language asked for', () => {
    const roma = delegatedText('coordinator', 'money.view', 'ro');
    expect(roma).toBe(
      translate('ro', 'delegations.mail.permissionOf', {
        permission: translate('ro', 'roles.permission.money.view'),
        role: translate('ro', 'roles.role.coordinator'),
      }),
    );
    expect(roma).not.toBe(delegatedText('coordinator', 'money.view', 'en'));
  });

  test('a role or permission with no message is named by its key', () => {
    expect(delegatedText('example_role', null, 'en')).toBe('example_role');
    expect(delegatedText('example_role', 'example.permission', 'en')).toBe(
      'example.permission, a permission of example_role',
    );
  });
});

describe('eventWhen writes days or a span of days for an all-day event, day and hour with the zone otherwise', () => {
  const ZONE = 'Europe/Bucharest';
  /** Midnight at the start of 2031-03-10 in Bucharest (UTC+2 that day). */
  const FIRST_DAY = new Date('2031-03-09T22:00:00Z');

  function event(shape: Partial<NoticeEvent>): NoticeEvent {
    return {
      title: { en: 'Example meeting' },
      place: null,
      startsAt: FIRST_DAY,
      endsAt: new Date('2031-03-10T22:00:00Z'),
      allDay: true,
      timeZone: ZONE,
      ...shape,
    };
  }

  test('a one-day all-day event gives the one day, with no hour and no zone', () => {
    const text = eventWhen(event({}), 'en');
    expect(text).toBe('March 10, 2031');
    expect(text).not.toContain(ZONE);
  });

  test('an all-day event of several days gives a span from the first day to the last', () => {
    // Ends at the midnight after its third day, which is 2031-03-12 in the zone.
    const text = eventWhen(event({ endsAt: new Date('2031-03-12T22:00:00Z') }), 'en');
    expect(text).toContain('10');
    expect(text).toContain('12');
    expect(text).toContain('2031');
    expect(text).not.toContain('13');
    expect(text).not.toContain(ZONE);
  });

  test('an event of hours gives its start day and hour in its zone, and names the zone', () => {
    const text = eventWhen(
      event({
        allDay: false,
        startsAt: new Date('2031-03-10T15:30:00Z'),
        endsAt: new Date('2031-03-10T16:30:00Z'),
      }),
      'en',
    );
    // 15:30 UTC is 17:30 in Bucharest that day.
    expect(text).toContain('March 10, 2031');
    expect(text).toContain('5:30');
    expect(text).toContain('PM');
    expect(text.endsWith(`(${ZONE})`)).toBe(true);
  });

  test('the day is the zone’s day, not the UTC day', () => {
    // 23:30 UTC on the 10th is 01:30 on the 11th in Bucharest.
    const text = eventWhen(
      event({
        allDay: false,
        startsAt: new Date('2031-03-10T23:30:00Z'),
        endsAt: new Date('2031-03-11T00:30:00Z'),
      }),
      'en',
    );
    expect(text).toContain('March 11, 2031');
  });
});
