import assert from 'node:assert';

import { describe, expect, test } from 'vitest';

import { desiredState } from './desired-state.ts';
import { loadSettings } from './settings.ts';

const env = {
  IDP_ENDPOINT: 'https://auth.example.org',
  IDP_MANAGEMENT_APP_ID: 'management-app',
  IDP_MANAGEMENT_APP_SECRET: 'management-secret',
  APP_ORIGIN: 'https://app.example.org',
  WEB_ORIGIN: 'https://example.org',
  ORG_NAME: 'Example Missions',
  IDP_PRIMARY_COLOR: '#d9541e',
  IDP_SMTP_HOST: 'smtp.example.org',
  IDP_SMTP_PORT: '465',
  IDP_SMTP_SECURE: 'true',
  IDP_SMTP_USER: 'mailer',
  IDP_SMTP_PASSWORD: 'smtp-password',
  IDP_MAIL_FROM: 'missions@example.org',
  IDP_TURNSTILE_SITE_KEY: 'site-key',
  IDP_TURNSTILE_SECRET_KEY: 'turnstile-secret',
};

const state = (overrides: Record<string, string> = {}) => {
  const settings = loadSettings({ ...env, ...overrides });
  assert(settings.instance === 'own');
  return desiredState(settings);
};

describe('desiredState', () => {
  test('gives the connector the English templates as its fallback', () => {
    const { connector, emailTemplates } = state();
    const fallback = connector.config['templates'] as { usageType: string; subject: string }[];

    expect(connector.config).toMatchObject({ host: 'smtp.example.org', port: 465, secure: true });
    expect(fallback.map((template) => template.usageType)).toEqual([
      'SignIn',
      'Register',
      'ForgotPassword',
      'Generic',
    ]);
    expect(fallback.map((template) => template.subject)).toEqual(
      emailTemplates
        .filter((template) => template.languageTag === 'en')
        .map((template) => template.subject),
    );
  });

  test('quotes the sender’s name and removes what would end the quotes', () => {
    expect(state().connector.config['fromEmail']).toBe('"Example Missions" <missions@example.org>');
    expect(state({ ORG_NAME: 'A "B" <c@example.org>' }).connector.config['fromEmail']).toBe(
      '"A B c@example.org" <missions@example.org>',
    );
  });

  test('leaves out the reply address, and gives an empty branding, when the deployment sets neither', () => {
    expect(state().connector.config).not.toHaveProperty('replyTo');
    expect(state().signInExperience.branding).toEqual({});
    expect(state({ IDP_MAIL_REPLY_TO: 'coordinator@example.org' }).connector.config).toMatchObject({
      replyTo: 'coordinator@example.org',
    });
    expect(
      state({ IDP_LOGO_URL: 'https://example.org/logo.svg' }).signInExperience.branding,
    ).toEqual({ logoUrl: 'https://example.org/logo.svg' });
  });

  test('requires an encrypted connection to the mail server either way', () => {
    expect(state().connector.config).toMatchObject({ secure: true, requireTLS: false });
    expect(
      state({ IDP_SMTP_SECURE: 'false', IDP_SMTP_PORT: '587' }).connector.config,
    ).toMatchObject({ secure: false, requireTLS: true });
  });

  test('keeps a code valid for the ten minutes the emails state', () => {
    const { signInExperience, emailTemplates } = state();

    expect(signInExperience['verificationCodePolicy']).toMatchObject({ expirationDuration: 600 });
    for (const template of emailTemplates) expect(template.content).toMatch(/\b10 minut/);
  });

  test('blocks each domain of the list once, as a domain pattern', () => {
    const policy = state().signInExperience['emailBlocklistPolicy'] as {
      customBlocklist: string[];
    };

    expect(new Set(policy.customBlocklist).size).toBe(policy.customBlocklist.length);
    for (const entry of policy.customBlocklist) {
      expect(entry).toMatch(/^@[a-z0-9]([a-z0-9.-]*[a-z0-9])?\.[a-z0-9-]{2,}$/);
    }
  });

  test('asks for no social connector, no password, and no forced second factor', () => {
    expect(state().signInExperience).toMatchObject({
      socialSignInConnectorTargets: [],
      signUp: { password: false, verify: true },
      mfa: { policy: 'NoPrompt' },
      adaptiveMfa: { enabled: false },
    });
  });

  test('keeps the provider’s mark apart from the sign-in experience, shown unless asked', () => {
    expect(state().signInExperience).not.toHaveProperty('hideLogtoBranding');
    expect(state().hideProviderMark).toBe(false);
    expect(state({ IDP_HIDE_PROVIDER_MARK: 'true' }).hideProviderMark).toBe(true);
  });

  test('builds every address from the origins of the two services', () => {
    const wanted = state();

    expect(wanted.application.redirectUris).toEqual(['https://app.example.org/auth/callback']);
    expect(wanted.application.postLogoutRedirectUris).toEqual(['https://app.example.org/']);
    expect(wanted.webhook.url).toBe('https://app.example.org/hooks/idp');
    expect(wanted.signInExperience).toMatchObject({
      termsOfUseUrl: 'https://example.org/terms',
      privacyPolicyUrl: 'https://example.org/privacy',
    });
  });
});
