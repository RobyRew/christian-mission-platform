// The line of the health email about the copies of the platform (docs/slices/P1-20.md; 0080_loose_ends.sql): the
// last good one by its day, hour and size, and the warnings of the System page's box, in each language; and
// the moment near now both write.
import { translate } from '@platform/i18n';
import type { BackupFigures } from '@platform/db/reports/system';
import { describe, expect, test } from 'vitest';

import { nearText } from '../src/reports/format.ts';
import { type HealthFigures, healthLines, systemLink } from '../src/reports/health.ts';

const AT = new Date('2027-03-02T06:00:00Z');

function figures(backup: BackupFigures | undefined): HealthFigures {
  return {
    window: 'day',
    at: AT,
    uptime: [],
    certificates: [],
    backup,
    jobsDead: 0,
    jobErrors: [],
    mail: { total: 0, sent: 0, undelivered: 0 },
    suppressionsAdded: 0,
    storage: { files: 0, bytes: 0 },
  };
}

const good = (at: string): NonNullable<BackupFigures['good']> => ({
  at: new Date(at),
  bytes: 312_000_000,
  copy: '20270302T031000Z',
});

/** The lines the copies add beside those of every report. */
function backupLines(
  backup: BackupFigures | undefined,
  locale: 'en' | 'ro' | 'es' = 'en',
): string[] {
  const none = translate(locale, 'email.report.health.noBackup');
  const others = healthLines(locale, figures(undefined)).filter((line) => line !== none);
  return healthLines(locale, figures(backup)).filter((line) => !others.includes(line));
}

describe('the copies in the health email', () => {
  test('none recorded', () => {
    expect(backupLines(undefined)).toEqual([translate('en', 'email.report.health.noBackup')]);
  });

  test.each([
    ['en', 'Last good backup: Today, 03:10 UTC · 312 MB.'],
    ['ro', 'Ultima copie de siguranță reușită: Azi, 03:10 UTC · 312 MB.'],
    ['es', 'Última copia de seguridad correcta: Hoy, 03:10 UTC · 312 MB.'],
  ] as const)('the last good one in %s, with no warning', (locale, line) => {
    const at = new Date('2027-03-02T03:10:00Z');
    expect(backupLines({ latest: { at, ok: true }, good: good(at.toISOString()) }, locale)).toEqual(
      [line],
    );
  });

  test('the latest failed: the last good one, and a warning', () => {
    const latest = { at: new Date('2027-03-02T03:10:00Z'), ok: false };
    expect(backupLines({ latest, good: good('2027-03-01T03:10:00Z') })).toEqual([
      'Last good backup: Yesterday, 03:10 UTC · 312 MB.',
      'Warning: the latest backup failed: Today, 03:10 UTC.',
    ]);
    expect(backupLines({ latest, good: undefined })).toEqual([
      'Warning: the latest backup failed: Today, 03:10 UTC.',
    ]);
  });

  test('older than 36 hours: a warning', () => {
    const at = new Date('2027-02-28T17:59:00Z');
    expect(backupLines({ latest: { at, ok: true }, good: good(at.toISOString()) })).toEqual([
      'Last good backup: 28 Feb 2027, 17:59 UTC · 312 MB.',
      translate('en', 'email.report.health.backupLate'),
    ]);
  });
});

// Whoever gets the email opens the page itself, without the step from the address the figures had.
test('the email leads to the server in Settings', () => {
  const settings = {
    appOrigin: 'https://app.example.org',
    orgName: 'Example Mission',
    allowedOrigins: ['https://app.example.org'],
  };
  expect(systemLink(settings)).toBe('https://app.example.org/settings/server');
});

test('nearText counts days in UTC, not in hours', () => {
  const now = new Date('2027-03-02T00:05:00Z');
  expect(nearText('en', new Date('2027-03-01T23:59:00Z'), now)).toBe('Yesterday, 23:59');
  expect(nearText('en', new Date('2027-03-02T00:01:00Z'), now)).toBe('Today, 00:01');
  expect(nearText('en', new Date('2027-02-28T23:59:00Z'), now)).toBe('28 Feb 2027, 23:59');
});
