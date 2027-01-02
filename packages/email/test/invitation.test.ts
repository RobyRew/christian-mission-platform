// The invitation to a season as it is written (src/invitation.ts; docs/slices/P1-23.md, section 7): one button, the days
// that are set, the link that stops these emails, and other words for the parent of somebody under 18. When it is sent
// and to whom is in packages/apply/test/everyone.integration.test.ts. Every name is invented.
import { describe, expect, test } from 'vitest';

import { type Invitation, INVITATION, invitationMessage } from '../src/invitation.ts';
import { GUARDIAN_INVITATION } from '../src/outbox.ts';

const SETTINGS = {
  orgName: 'Example Mission',
  appOrigin: 'https://app.example.org',
  allowedOrigins: ['https://app.example.org', 'https://example.org'],
};
const LEAVE = 'https://app.example.org/unsubscribe#example-token';

const SEASON: Invitation['season'] = {
  name: 'Summer Camps 2027',
  slug: 'summer-2027',
  startsOn: '2027-08-02',
  endsOn: '2027-08-13',
  closesOn: '2027-05-15',
};

const written = (more: Partial<Invitation> = {}) =>
  invitationMessage(
    {
      address: 'adela@example.org',
      locale: 'en',
      givenName: 'Adela',
      season: SEASON,
      unsubscribe: LEAVE,
      ...more,
    },
    SETTINGS,
  );

describe('the invitation to a season', () => {
  test('names the season, its days and the last day to apply, with one button to the application', () => {
    const message = written();
    expect(message.subject).toBe('You are invited to Summer Camps 2027');
    expect(message.kind).toBe(INVITATION);
    expect(message.priority).toBe('bulk');
    for (const part of [
      'Hello Adela,',
      'Summer Camps 2027',
      '2 August 2027',
      '13 August 2027',
      '15 May 2027',
      'https://app.example.org/apply/summer-2027',
    ]) {
      expect(message.text).toContain(part);
    }
    expect(message.html.match(/\/apply\/summer-2027/g)?.length).toBeGreaterThan(0);
  });

  test('carries the way out, in the email and for the mail program', () => {
    const message = written();
    expect(message.listUnsubscribe).toBe(LEAVE);
    expect(message.text).toContain(LEAVE);
  });

  test('says no day that is not set', () => {
    const { text } = written({
      season: { ...SEASON, startsOn: null, endsOn: null, closesOn: null },
    });
    expect(text).not.toMatch(/\b20(?!27\b)\d\d\b|until|runs from/);
    expect(text).not.toContain('null');
  });

  test('greets nobody by name who only left an email', () => {
    const { text } = written({ givenName: null });
    expect(text).not.toContain('Hello');
    expect(text).toContain('We would love to have you with us at Summer Camps 2027.');
  });

  test('to a parent is about their child, and of a kind of its own', () => {
    const message = written({ address: 'parent@example.org', guardian: { name: 'Doina' } });
    expect(message.kind).toBe(GUARDIAN_INVITATION);
    expect(message.subject).toBe('An invitation to Summer Camps 2027');
    expect(message.text).toContain('Doina');
    expect(message.text).toContain('Adela');
    expect(message.text).not.toContain('Hello Adela');
  });

  test('is in the language of whoever reads it', () => {
    expect(written({ locale: 'ro' }).text).toContain('2 august 2027');
    expect(written({ locale: 'es' }).text).toContain('2 de agosto de 2027');
    const said = (['en', 'ro', 'es'] as const).map((locale) => written({ locale }).subject);
    expect(new Set(said).size).toBe(3);
  });
});
