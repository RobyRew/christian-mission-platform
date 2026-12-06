import assert from 'node:assert';

import { SettingsError } from '@platform/core/settings';
import { describe, expect, test } from 'vitest';

import { loadSettings } from './settings.ts';

const complete = {
  IDP_ENDPOINT: 'https://auth.example.org',
  IDP_MANAGEMENT_APP_ID: 'management-app',
  IDP_MANAGEMENT_APP_SECRET: 'management-secret',
  APP_ORIGIN: 'https://app.example.org',
  WEB_ORIGIN: 'https://example.org',
  ORG_NAME: 'Example Missions',
  IDP_PRIMARY_COLOR: '#D9541E',
  IDP_SMTP_HOST: 'smtp.example.org',
  IDP_SMTP_PORT: '587',
  IDP_SMTP_USER: 'mailer',
  IDP_SMTP_PASSWORD: 'smtp-password',
  IDP_MAIL_FROM: 'missions@example.org',
  IDP_TURNSTILE_SITE_KEY: 'site-key',
  IDP_TURNSTILE_SECRET_KEY: 'turnstile-secret',
};

function invalid(overrides: Record<string, string>): readonly string[] {
  try {
    loadSettings({ ...complete, ...overrides });
  } catch (error) {
    if (error instanceof SettingsError) return error.settings;
    throw error;
  }
  return [];
}

describe('loadSettings', () => {
  test('reads a complete environment and fills in what is optional', () => {
    expect(loadSettings(complete)).toEqual({
      instance: 'own',
      logLevel: 'info',
      provider: {
        endpoint: 'https://auth.example.org',
        managementAppId: 'management-app',
        managementAppSecret: 'management-secret',
        managementResource: 'https://default.logto.app/api',
      },
      appOrigin: 'https://app.example.org',
      webOrigin: 'https://example.org',
      organisationName: 'Example Missions',
      branding: { logoUrl: null, primaryColor: '#d9541e', hideProviderMark: false },
      smtp: {
        host: 'smtp.example.org',
        port: 587,
        secure: false,
        user: 'mailer',
        password: 'smtp-password',
        from: 'missions@example.org',
        replyTo: null,
      },
      botCheck: { siteKey: 'site-key', secretKey: 'turnstile-secret' },
      credentialsFile: null,
    });
  });

  test('reads the optional settings', () => {
    const settings = loadSettings({
      ...complete,
      LOG_LEVEL: 'debug',
      IDP_MANAGEMENT_RESOURCE: 'https://tenant.logto.app/api',
      IDP_LOGO_URL: 'https://example.org/logo.svg',
      IDP_HIDE_PROVIDER_MARK: 'true',
      IDP_SMTP_SECURE: 'true',
      IDP_MAIL_REPLY_TO: 'coordinator@example.org',
      IDP_CREDENTIALS_FILE: '/run/secrets/idp.json',
    });
    assert(settings.instance === 'own');

    expect(settings.logLevel).toBe('debug');
    expect(settings.provider.managementResource).toBe('https://tenant.logto.app/api');
    expect(settings.branding).toMatchObject({
      logoUrl: 'https://example.org/logo.svg',
      hideProviderMark: true,
    });
    expect(settings.smtp).toMatchObject({ secure: true, replyTo: 'coordinator@example.org' });
    expect(settings.credentialsFile).toBe('/run/secrets/idp.json');
  });

  test('names every setting that is missing', () => {
    try {
      loadSettings({});
      expect.unreachable('an empty environment is not usable');
    } catch (error) {
      expect((error as SettingsError).settings).toEqual(Object.keys(complete).sort());
    }
  });

  test('takes an origin over HTTPS, or over HTTP on the machine itself', () => {
    expect(loadSettings({ ...complete, APP_ORIGIN: 'https://app.example.org/' }).appOrigin).toBe(
      'https://app.example.org',
    );
    expect(
      loadSettings({ ...complete, IDP_ENDPOINT: 'http://127.0.0.1:3001' }).provider.endpoint,
    ).toBe('http://127.0.0.1:3001');
    expect(loadSettings({ ...complete, WEB_ORIGIN: 'http://localhost:4321' }).webOrigin).toBe(
      'http://localhost:4321',
    );
  });

  test.each([
    ['plain HTTP on another host', 'http://app.example.org'],
    ['a path', 'https://app.example.org/portal'],
    ['a query', 'https://app.example.org/?next=1'],
    ['credentials', 'https://user:password@app.example.org'],
    ['another scheme', 'ftp://app.example.org'],
    ['no scheme', 'app.example.org'],
  ])('refuses an origin with %s', (_reason, value) => {
    expect(invalid({ APP_ORIGIN: value })).toEqual(['APP_ORIGIN']);
  });

  test('refuses a colour that is not six hexadecimal digits, a port out of range, a logo over HTTP', () => {
    expect(invalid({ IDP_PRIMARY_COLOR: '#fff' })).toEqual(['IDP_PRIMARY_COLOR']);
    expect(invalid({ IDP_SMTP_PORT: '0' })).toEqual(['IDP_SMTP_PORT']);
    expect(invalid({ IDP_SMTP_PORT: '70000' })).toEqual(['IDP_SMTP_PORT']);
    expect(invalid({ IDP_SMTP_PORT: 'smtp' })).toEqual(['IDP_SMTP_PORT']);
    expect(invalid({ IDP_LOGO_URL: 'http://example.org/logo.svg' })).toEqual(['IDP_LOGO_URL']);
  });

  test('refuses a sender that is not a bare address, and a flag that is not true or false', () => {
    expect(invalid({ IDP_MAIL_FROM: 'Example <missions@example.org>' })).toEqual(['IDP_MAIL_FROM']);
    expect(invalid({ IDP_MAIL_FROM: 'missions' })).toEqual(['IDP_MAIL_FROM']);
    expect(invalid({ IDP_MAIL_REPLY_TO: 'a b@example.org' })).toEqual(['IDP_MAIL_REPLY_TO']);
    expect(invalid({ IDP_HIDE_PROVIDER_MARK: 'yes' })).toEqual(['IDP_HIDE_PROVIDER_MARK']);
  });

  test('refuses braces in the organisation’s name, and a logo address that carries credentials', () => {
    expect(invalid({ ORG_NAME: 'Example {{code}}' })).toEqual(['ORG_NAME']);
    expect(invalid({ ORG_NAME: 'Example }' })).toEqual(['ORG_NAME']);
    expect(invalid({ IDP_LOGO_URL: 'https://user:password@example.org/logo.svg' })).toEqual([
      'IDP_LOGO_URL',
    ]);
  });

  test('keeps a secret as written and trims other text', () => {
    const settings = loadSettings({
      ...complete,
      IDP_SMTP_PASSWORD: ' spaced secret ',
      IDP_SMTP_HOST: '  smtp.example.org ',
      ORG_NAME: ' Example Missions ',
    });
    assert(settings.instance === 'own');

    expect(settings.smtp.password).toBe(' spaced secret ');
    expect(settings.smtp.host).toBe('smtp.example.org');
    expect(settings.organisationName).toBe('Example Missions');
  });
});
