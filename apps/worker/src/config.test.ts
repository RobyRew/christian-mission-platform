import { SettingsError } from '@platform/core/settings';
import { describe, expect, test } from 'vitest';

import { loadConfig } from './config.ts';

describe('loadConfig', () => {
  test('uses the info level when LOG_LEVEL is not set', () => {
    expect(loadConfig({})).toEqual({ logLevel: 'info' });
  });

  test('reads LOG_LEVEL', () => {
    expect(loadConfig({ LOG_LEVEL: 'debug' })).toEqual({ logLevel: 'debug' });
  });

  test('ignores settings it does not know', () => {
    expect(loadConfig({ LOG_LEVEL: 'warn', UNRELATED: 'x' })).toEqual({ logLevel: 'warn' });
  });

  test('names an invalid setting without repeating its value', () => {
    const attempt = () => loadConfig({ LOG_LEVEL: 'secret-looking-value' });

    expect(attempt).toThrow(SettingsError);
    expect(attempt).toThrow('Invalid settings: LOG_LEVEL');
    expect(attempt).not.toThrow(/secret-looking-value/);
  });
});

// docs/slices/P1-14.md, decision 24, "The worker" and ruling 16: the settings the two staff notices are written
// from, read only where the mail lane that sends them runs.
describe('the staff notices', () => {
  const DATABASE = 'postgres://worker_rw:pw-placeholder@127.0.0.1:1/none';
  const NOTICES = {
    ORG_NAME: 'Example Mission',
    APP_ORIGIN: 'https://app.example.org',
    WEB_ORIGIN: 'https://www.example.org',
  };
  const MAIL = { MAIL_SMTP_HOST: 'smtp.example.org', MAIL_FROM: 'missions@example.org' };

  test('are set with the database, the name of the organisation, the two origins and the mail lane', () => {
    const config = loadConfig({ DATABASE_WORKER_URL: DATABASE, ...NOTICES, ...MAIL });

    expect(config.notices).toEqual({
      orgName: 'Example Mission',
      appOrigin: 'https://app.example.org',
      allowedOrigins: ['https://app.example.org', 'https://www.example.org'],
    });
    expect(config.mail?.smtp.host).toBe('smtp.example.org');
  });

  // ORG_NAME is not among them: the mail lane needs it, so with the lane on its absence is a fault.
  test.each(['APP_ORIGIN', 'WEB_ORIGIN'])(
    'are absent without %s, or with it left empty, and the rest is read as before',
    (name) => {
      const without: Record<string, string | undefined> = {
        DATABASE_WORKER_URL: DATABASE,
        ...NOTICES,
        ...MAIL,
        [name]: undefined,
      };

      for (const env of [without, { ...without, [name]: '' }]) {
        const config = loadConfig(env);
        expect(config).not.toHaveProperty('notices');
        expect(config.queue).toEqual({ databaseUrl: DATABASE, pollSeconds: 5 });
        expect(config.mail).toBeDefined();
      }
    },
  );

  test('are absent without the mail lane, which alone sends what they queue', () => {
    for (const host of [{}, { MAIL_SMTP_HOST: '' }]) {
      const config = loadConfig({
        DATABASE_WORKER_URL: DATABASE,
        ...NOTICES,
        MAIL_FROM: MAIL.MAIL_FROM,
        ...host,
      });

      expect(config).not.toHaveProperty('notices');
      expect(config).not.toHaveProperty('mail');
      expect(config.queue).toEqual({ databaseUrl: DATABASE, pollSeconds: 5 });
    }
  });

  test('are absent without ORG_NAME when the mail lane is off, and it is no fault', () => {
    const config = loadConfig({ DATABASE_WORKER_URL: DATABASE, ...NOTICES, ORG_NAME: '' });

    expect(config).not.toHaveProperty('notices');
  });

  test('are absent without the database: there is no queue to run them', () => {
    expect(loadConfig(NOTICES)).toEqual({ logLevel: 'info' });
  });

  test.each([
    ['APP_ORIGIN', 'http://secret-looking-value.example.org'],
    ['WEB_ORIGIN', 'secret-looking-value'],
    ['ORG_NAME', 'secret-looking-value\u0007'],
  ])('%s out of form is named, without its value, mail lane or not', (name, value) => {
    for (const mail of [{}, MAIL]) {
      const attempt = () =>
        loadConfig({ DATABASE_WORKER_URL: DATABASE, ...NOTICES, ...mail, [name]: value });

      expect(attempt).toThrow(SettingsError);
      expect(attempt).toThrow(`Invalid settings: ${name}`);
      expect(attempt).not.toThrow(/secret-looking-value|pw-placeholder/);
    }
  });
});
