// The rules of notices and of the template preview that live in packages/email (docs/hardening.md,
// P1-14 part 2c): the kinds of notice a person's roles bring (noticesOf) and the preview of an override
// (renderPreview). Pure functions; every name and address is invented.
import { describe, expect, test } from 'vitest';

import { type Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { ROLE_GRANTS } from '@platform/core/access/matrix';

import { EmailError } from '../src/errors.ts';
import { noticesOf } from '../src/notifications.ts';
import { renderPreview, type TemplateSettings } from '../src/templates/render.ts';
import type { Override } from '../src/templates/store.ts';

function actorNamed(name: string): Actor {
  const persona = PERSONAS.find((each) => each.name === name);
  const actor = persona === undefined ? undefined : actorOf(persona);
  if (actor === undefined) throw new Error(`The harness has no persona named ${name}`);
  return actor;
}

describe('noticesOf: who is brought the digest and the alert', () => {
  test.each([
    ['coordinator of the organisation', ['application_digest', 'contact_alert']],
    ['coordinator of season A', ['application_digest']],
    ['treasurer of season A', ['contact_alert']],
    ['regional coordinator of region A', ['contact_alert']],
    ['editor', []],
    ['missionary of season A', []],
  ])('%s is brought %j', (name, kinds) => {
    expect(noticesOf(actorNamed(name))).toEqual(kinds);
  });

  test('a staff role held without a second factor counts as it does for the jobs (read as with one)', () => {
    const stored = { ...actorNamed('coordinator of the organisation'), secondFactor: false };
    expect(noticesOf(stored)).toEqual(['application_digest', 'contact_alert']);
  });

  test('applications.read held only under a condition brings no digest, and the alert stays (control)', () => {
    const coordinator = actorNamed('coordinator of the organisation');
    const conditional: Actor = {
      ...coordinator,
      assignments: coordinator.assignments.map((assignment) => ({
        ...assignment,
        grants: ROLE_GRANTS.coordinator.map((grant) =>
          grant.permission === 'applications.read'
            ? { ...grant, conditions: ['reason' as const] }
            : grant,
        ),
      })),
    };
    expect(noticesOf(conditional)).toEqual(['contact_alert']);
    expect(noticesOf(coordinator)).toEqual(['application_digest', 'contact_alert']);
  });

  test('a person with an alert only in a season role gets the alert, not the digest, from inbox.manage', () => {
    // The treasurer of a season reaches the inbox only in a limited way: the alert follows any way.
    expect(noticesOf(actorNamed('treasurer of season A'))).toContain('contact_alert');
    expect(noticesOf(actorNamed('treasurer of season A'))).not.toContain('application_digest');
  });
});

const SETTINGS: TemplateSettings = {
  orgName: 'Example Mission',
  allowedOrigins: ['https://app.example.org'],
  replyTo: 'replies@example.org',
  appOrigin: 'https://app.example.org',
};

const VALUES = { givenName: 'Sam', season: 'Season Example', organisation: 'Example Mission' };

const OVERRIDE: Override = {
  key: 'application.accepted',
  seasonId: null,
  heading: { en: 'Heading in English', es: 'Titulo en espanol' },
  paragraphs: [{ en: 'Paragraph in English', es: 'Parrafo en espanol' }],
  updatedAt: new Date('2026-01-02T03:04:05.678Z'),
};

describe('renderPreview', () => {
  test('refuses an override of another key with EmailError invalid key', () => {
    const other: Override = { ...OVERRIDE, key: 'application.declined' };
    expect(() => renderPreview('application.accepted', 'en', VALUES, SETTINGS, other)).toThrow(
      EmailError,
    );
    try {
      renderPreview('application.accepted', 'en', VALUES, SETTINGS, other);
    } catch (error) {
      expect(error).toMatchObject({ code: 'invalid', field: 'key' });
    }
    // The control: the override of the key itself is taken.
    expect(() =>
      renderPreview('application.accepted', 'en', VALUES, SETTINGS, OVERRIDE),
    ).not.toThrow();
  });

  test("uses the override's English where a language is missing, and the language's own where it is there", () => {
    const romanian = renderPreview('application.accepted', 'ro', VALUES, SETTINGS, OVERRIDE);
    expect(romanian.message.text).toContain('Heading in English');
    expect(romanian.message.text).toContain('Paragraph in English');

    const spanish = renderPreview('application.accepted', 'es', VALUES, SETTINGS, OVERRIDE);
    expect(spanish.message.text).toContain('Titulo en espanol');
    expect(spanish.message.text).not.toContain('Heading in English');
  });
});
