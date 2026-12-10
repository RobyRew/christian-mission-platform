import {
  chmodSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { EXIT_DONE, EXIT_PROVIDER, EXIT_SETTINGS, run } from '../src/run.ts';
import {
  type FakeManagementApi,
  type FakeOptions,
  MANAGEMENT,
  startFakeManagementApi,
} from './fake-management-api.ts';

const SMTP_PASSWORD = 'smtp-password-7Q';
const BOT_CHECK_SECRET = 'turnstile-secret-9Z';

let fake: FakeManagementApi;
let directory: string;
const open: FakeManagementApi[] = [];

async function start(options?: FakeOptions): Promise<FakeManagementApi> {
  const started = await startFakeManagementApi(options);
  open.push(started);
  return started;
}

beforeEach(async () => {
  fake = await start();
  directory = mkdtempSync(join(tmpdir(), 'idp-provision-'));
});

afterEach(async () => {
  await Promise.all(open.splice(0).map((started) => started.close().catch(() => undefined)));
  rmSync(directory, { recursive: true, force: true });
});

function settings(overrides: Record<string, string> = {}, target = fake): Record<string, string> {
  return {
    IDP_ENDPOINT: target.endpoint,
    IDP_MANAGEMENT_APP_ID: MANAGEMENT.appId,
    IDP_MANAGEMENT_APP_SECRET: MANAGEMENT.appSecret,
    APP_ORIGIN: 'https://app.example.org',
    WEB_ORIGIN: 'https://example.org',
    ORG_NAME: 'Example Missions',
    IDP_PRIMARY_COLOR: '#D9541E',
    IDP_SMTP_HOST: 'smtp.example.org',
    IDP_SMTP_PORT: '587',
    IDP_SMTP_USER: 'mailer',
    IDP_SMTP_PASSWORD: SMTP_PASSWORD,
    IDP_MAIL_FROM: 'missions@example.org',
    IDP_TURNSTILE_SITE_KEY: 'site-key-public',
    IDP_TURNSTILE_SECRET_KEY: BOT_CHECK_SECRET,
    ...overrides,
  };
}

interface Line {
  level: string;
  msg: string;
  [field: string]: unknown;
}

interface Outcome {
  code: number;
  /** The raw log lines. */
  text: string[];
  lines: Line[];
  /** Resource name → the action reported for it. */
  actions: Record<string, unknown>;
  /** Resource name → the differing fields reported for it. */
  fields: Record<string, string>;
}

async function provisionWith(
  env: Record<string, string>,
  argv: readonly string[] = [],
): Promise<Outcome> {
  const text: string[] = [];
  const code = await run({ env, argv, write: (line) => text.push(line) });
  const lines = text.map((line) => JSON.parse(line) as Line);
  const resources = lines.filter((line) => line.msg === 'resource');
  return {
    code,
    text,
    lines,
    actions: Object.fromEntries(
      resources.map((line): [string, unknown] => [String(line['resource']), line['action']]),
    ),
    fields: Object.fromEntries(
      resources.map((line): [string, string] => [String(line['resource']), String(line['fields'])]),
    ),
  };
}

const ALL_UNCHANGED = {
  'email-connector': 'unchanged',
  'email-templates': 'unchanged',
  application: 'unchanged',
  'application-secret': 'unchanged',
  'bot-check-provider': 'unchanged',
  'sign-in-experience': 'unchanged',
  webhook: 'unchanged',
  'provider-mark': 'unchanged',
};

describe('a first run on an empty provider', () => {
  test('creates every resource, writes the sign-in experience and exits 0', async () => {
    const outcome = await provisionWith(settings());

    expect(outcome.code).toBe(EXIT_DONE);
    expect(outcome.actions).toEqual({
      'email-connector': 'created',
      'email-templates': 'created',
      application: 'created',
      'application-secret': 'unchanged',
      'bot-check-provider': 'created',
      'sign-in-experience': 'updated',
      webhook: 'created',
      'provider-mark': 'unchanged',
    });
    expect(outcome.lines.at(-1)).toMatchObject({ msg: 'done', dry_run: false });
  });

  test('configures the SMTP connector with the four fallback templates', async () => {
    await provisionWith(settings({ IDP_MAIL_REPLY_TO: 'coordinator@example.org' }));

    expect(fake.state.connectors).toHaveLength(1);
    expect(fake.state.connectors[0]).toMatchObject({
      connectorId: 'simple-mail-transfer-protocol',
      config: {
        host: 'smtp.example.org',
        port: 587,
        secure: false,
        requireTLS: true,
        auth: { user: 'mailer', pass: SMTP_PASSWORD },
        fromEmail: '"Example Missions" <missions@example.org>',
        replyTo: 'coordinator@example.org',
      },
    });
    const templates = fake.state.connectors[0]?.config['templates'] as { usageType: string }[];
    expect(templates.map((template) => template.usageType)).toEqual([
      'SignIn',
      'Register',
      'ForgotPassword',
      'Generic',
    ]);
  });

  test('uploads every template in English, Romanian and Spanish', async () => {
    await provisionWith(settings());

    const keys = fake.state.emailTemplates.map(
      (template) => `${template.languageTag}/${template.templateType}`,
    );
    expect(keys).toHaveLength(12);
    expect(new Set(keys).size).toBe(12);
    expect(keys).toContain('ro-RO/SignIn');
    expect(keys).toContain('es/Register');
    for (const template of fake.state.emailTemplates) {
      expect(template.details['contentType']).toBe('text/html');
      expect(template.details['content']).toContain('{{code}}');
    }
  });

  test('registers the application as first-party with the addresses of the app service', async () => {
    await provisionWith(settings());

    expect(fake.state.applications).toHaveLength(1);
    expect(fake.state.applications[0]).toMatchObject({
      type: 'Traditional',
      isThirdParty: false,
      customData: { platformKey: 'app' },
      oidcClientMetadata: {
        redirectUris: ['https://app.example.org/auth/callback'],
        postLogoutRedirectUris: ['https://app.example.org/'],
      },
    });
  });

  test('sets the bot-check provider and the sign-in experience', async () => {
    await provisionWith(settings({ IDP_LOGO_URL: 'https://example.org/logo.svg' }));

    expect(fake.state.botCheck?.config).toEqual({
      type: 'Turnstile',
      siteKey: 'site-key-public',
      secretKey: BOT_CHECK_SECRET,
    });
    expect(fake.state.signInExperience).toMatchObject({
      signInMode: 'SignInAndRegister',
      signUp: { identifiers: ['email'], password: false, verify: true },
      signIn: {
        methods: [
          {
            identifier: 'email',
            password: false,
            verificationCode: true,
            isPasswordPrimary: false,
          },
        ],
      },
      socialSignInConnectorTargets: [],
      passkeySignIn: { enabled: true },
      mfa: { factors: ['Totp', 'WebAuthn', 'BackupCode'], policy: 'NoPrompt' },
      captchaPolicy: { enabled: true },
      sentinelPolicy: { maxAttempts: 5, lockoutDuration: 15 },
      verificationCodePolicy: { expirationDuration: 600, maxRetryAttempts: 5 },
      termsOfUseUrl: 'https://example.org/terms',
      privacyPolicyUrl: 'https://example.org/privacy',
      languageInfo: { autoDetect: true, fallbackLanguage: 'en' },
      branding: { logoUrl: 'https://example.org/logo.svg' },
      color: { primaryColor: '#d9541e', isDarkModeEnabled: false },
      hideLogtoBranding: false,
    });
  });

  test('uploads the blocked email domains in the form the provider matches domains by', async () => {
    await provisionWith(settings());

    const policy = fake.state.signInExperience['emailBlocklistPolicy'] as {
      customBlocklist: string[];
    };
    expect(policy.customBlocklist.length).toBeGreaterThan(10_000);
    expect(policy.customBlocklist).toContain('@mailinator.com');
    expect(policy.customBlocklist.every((entry) => entry.startsWith('@'))).toBe(true);
  });

  test('points the webhook at the app service for the three user events', async () => {
    await provisionWith(settings());

    expect(fake.state.hooks).toHaveLength(1);
    expect(fake.state.hooks[0]).toMatchObject({
      name: 'platform-user-events',
      events: ['User.Deleted', 'User.SuspensionStatus.Updated', 'User.Data.Updated'],
      config: { url: 'https://app.example.org/hooks/idp' },
      enabled: true,
    });
  });

  test('writes the sign-in experience after the connector and the bot-check provider exist', async () => {
    await provisionWith(settings());

    const order = fake.writes().map((request) => `${request.method} ${request.path}`);
    const signInExperience = order.indexOf('PATCH /api/sign-in-exp');
    expect(order.indexOf('POST /api/connectors')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('POST /api/connectors')).toBeLessThan(signInExperience);
    expect(order.indexOf('PUT /api/captcha-provider')).toBeLessThan(signInExperience);
  });
});

describe('the stand-in holds the script to the provider’s rules', () => {
  async function patchSignInExperience(body: unknown): Promise<number> {
    const basic = Buffer.from(`${MANAGEMENT.appId}:${MANAGEMENT.appSecret}`).toString('base64');
    const granted = await fetch(`${fake.endpoint}/oidc/token`, {
      method: 'POST',
      headers: {
        authorization: `Basic ${basic}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: `grant_type=client_credentials&scope=all&resource=${encodeURIComponent(MANAGEMENT.resource)}`,
    });
    const { access_token: token } = (await granted.json()) as { access_token: string };
    const response = await fetch(`${fake.endpoint}/api/sign-in-exp`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return response.status;
  }

  test('it refuses sign-in by verification code while no email connector exists', async () => {
    const status = await patchSignInExperience({
      signIn: { methods: [{ identifier: 'email', password: false, verificationCode: true }] },
    });

    expect(status).toBe(422);
  });

  test('it refuses to switch the bot check on before its provider is set', async () => {
    expect(await patchSignInExperience({ captchaPolicy: { enabled: true } })).toBe(422);
  });

  test('it refuses a request without a token it issued', async () => {
    const response = await fetch(`${fake.endpoint}/api/sign-in-exp`, {
      headers: { authorization: 'Bearer made-up' },
    });

    expect(response.status).toBe(401);
  });
});

describe('a second run with the same settings', () => {
  test('sends no write request and reports every resource unchanged', async () => {
    await provisionWith(settings());
    const writesAfterFirst = fake.writes().length;

    const second = await provisionWith(settings());

    expect(second.code).toBe(EXIT_DONE);
    expect(second.actions).toEqual(ALL_UNCHANGED);
    expect(fake.writes()).toHaveLength(writesAfterFirst);
    expect(second.lines.at(-1)).toMatchObject({ msg: 'done', writes: 0 });
  });

  test('finds its application again among more applications than one page holds', async () => {
    for (let index = 0; index < 130; index += 1) {
      fake.state.applications.push({
        id: `other-${index}`,
        name: `Other ${index}`,
        secret: `other-secret-${index}`,
        description: null,
        type: 'Traditional',
        oidcClientMetadata: { redirectUris: [], postLogoutRedirectUris: [] },
        customData: {},
        isThirdParty: false,
      });
    }
    await provisionWith(settings());

    const second = await provisionWith(settings());

    expect(second.actions['application']).toBe('unchanged');
    expect(fake.state.applications).toHaveLength(131);
  });
});

describe('a run after one setting changed', () => {
  test.each([
    ['IDP_SMTP_HOST', 'smtp2.example.org', 'email-connector', 'host'],
    ['IDP_SMTP_PORT', '2525', 'email-connector', 'port'],
    ['IDP_SMTP_SECURE', 'true', 'email-connector', 'secure,requireTLS'],
    ['IDP_SMTP_USER', 'another-mailer', 'email-connector', 'auth'],
    ['IDP_SMTP_PASSWORD', 'another-password-3K', 'email-connector', 'auth'],
    ['IDP_MAIL_FROM', 'hello@example.org', 'email-connector', 'fromEmail'],
    ['IDP_MAIL_REPLY_TO', 'coordinator@example.org', 'email-connector', 'replyTo'],
    ['IDP_TURNSTILE_SITE_KEY', 'another-site-key', 'bot-check-provider', 'siteKey'],
    ['IDP_TURNSTILE_SECRET_KEY', 'another-secret-2W', 'bot-check-provider', 'secretKey'],
    ['IDP_PRIMARY_COLOR', '#1D1D1F', 'sign-in-experience', 'color'],
    ['IDP_LOGO_URL', 'https://example.org/logo.svg', 'sign-in-experience', 'branding'],
    [
      'WEB_ORIGIN',
      'https://www.example.org',
      'sign-in-experience',
      'termsOfUseUrl,privacyPolicyUrl',
    ],
  ])('%s changes only the resource that carries it', async (name, value, resource, fields) => {
    await provisionWith(settings());
    const writesBefore = fake.writes().length;

    const outcome = await provisionWith(settings({ [name]: value }));

    expect(outcome.code).toBe(EXIT_DONE);
    expect(outcome.actions).toEqual({ ...ALL_UNCHANGED, [resource]: 'updated' });
    expect(outcome.fields[resource]).toBe(fields);
    expect(fake.writes()).toHaveLength(writesBefore + 1);
  });

  test('the address of the app service changes the application and the webhook', async () => {
    await provisionWith(settings());

    const outcome = await provisionWith(settings({ APP_ORIGIN: 'https://portal.example.org' }));

    expect(outcome.actions).toEqual({
      ...ALL_UNCHANGED,
      application: 'updated',
      webhook: 'updated',
    });
    expect(fake.state.applications[0]?.oidcClientMetadata).toEqual({
      redirectUris: ['https://portal.example.org/auth/callback'],
      postLogoutRedirectUris: ['https://portal.example.org/'],
    });
    expect(fake.state.hooks[0]?.config).toEqual({ url: 'https://portal.example.org/hooks/idp' });
  });

  test('the organisation’s name changes what is signed with it', async () => {
    await provisionWith(settings());

    const outcome = await provisionWith(settings({ ORG_NAME: 'Other Missions' }));

    expect(outcome.actions).toEqual({
      ...ALL_UNCHANGED,
      'email-connector': 'updated',
      'email-templates': 'updated',
      application: 'updated',
    });
    expect(outcome.fields['email-connector']).toBe('fromEmail,templates');
    expect(outcome.fields['application']).toBe('name');
  });
});

describe('a run after an optional setting was removed', () => {
  test('the logo the deployment no longer sets is taken off the sign-in pages', async () => {
    await provisionWith(settings({ IDP_LOGO_URL: 'https://example.org/logo.svg' }));
    expect(fake.state.signInExperience['branding']).toEqual({
      logoUrl: 'https://example.org/logo.svg',
    });

    const outcome = await provisionWith(settings());

    expect(outcome.actions).toEqual({ ...ALL_UNCHANGED, 'sign-in-experience': 'updated' });
    expect(outcome.fields['sign-in-experience']).toBe('branding');
    expect(fake.state.signInExperience['branding']).toEqual({});
    expect((await provisionWith(settings())).actions).toEqual(ALL_UNCHANGED);
  });

  test('a logo set or removed leaves the other branding entries as the provider holds them', async () => {
    fake.state.signInExperience['branding'] = { favicon: 'https://example.org/favicon.png' };

    await provisionWith(settings({ IDP_LOGO_URL: 'https://example.org/logo.svg' }));
    expect(fake.state.signInExperience['branding']).toEqual({
      favicon: 'https://example.org/favicon.png',
      logoUrl: 'https://example.org/logo.svg',
    });

    await provisionWith(settings());
    expect(fake.state.signInExperience['branding']).toEqual({
      favicon: 'https://example.org/favicon.png',
    });
    expect((await provisionWith(settings())).actions).toEqual(ALL_UNCHANGED);
  });

  test('the reply address the deployment no longer sets is taken off the connector', async () => {
    await provisionWith(settings({ IDP_MAIL_REPLY_TO: 'coordinator@example.org' }));

    const outcome = await provisionWith(settings());

    expect(outcome.actions).toEqual({ ...ALL_UNCHANGED, 'email-connector': 'updated' });
    expect(outcome.fields['email-connector']).toBe('replyTo');
    expect(fake.state.connectors[0]?.config).not.toHaveProperty('replyTo');
    expect((await provisionWith(settings())).actions).toEqual(ALL_UNCHANGED);
  });
});

describe('--dry-run', () => {
  test('sends no write request when every resource differs from what is wanted', async () => {
    const licensed = await start({ allowHidingMark: true });
    await provisionWith(settings({ IDP_LOGO_URL: 'https://example.org/logo.svg' }, licensed));
    const writesBefore = licensed.writes().length;
    const held = JSON.stringify(licensed.state);

    const outcome = await provisionWith(
      settings(
        {
          IDP_SMTP_HOST: 'smtp2.example.org',
          ORG_NAME: 'Other Missions',
          APP_ORIGIN: 'https://portal.example.org',
          IDP_TURNSTILE_SITE_KEY: 'another-site-key',
          IDP_PRIMARY_COLOR: '#1D1D1F',
          IDP_HIDE_PROVIDER_MARK: 'true',
        },
        licensed,
      ),
      ['--dry-run'],
    );

    expect(outcome.code).toBe(EXIT_DONE);
    expect(outcome.actions).toEqual({
      'email-connector': 'updated',
      'email-templates': 'updated',
      application: 'updated',
      'application-secret': 'unchanged',
      'bot-check-provider': 'updated',
      'sign-in-experience': 'updated',
      webhook: 'updated',
      'provider-mark': 'updated',
    });
    expect(licensed.writes()).toHaveLength(writesBefore);
    expect(JSON.stringify(licensed.state)).toBe(held);
  });

  test('sends no write request and reports what a run would do', async () => {
    const outcome = await provisionWith(
      settings({ IDP_CREDENTIALS_FILE: join(directory, 'credentials.json') }),
      ['--dry-run'],
    );

    expect(outcome.code).toBe(EXIT_DONE);
    expect(fake.writes()).toEqual([]);
    expect(outcome.actions).toEqual({
      'email-connector': 'created',
      'email-templates': 'created',
      application: 'created',
      'application-secret': 'created',
      'bot-check-provider': 'created',
      'sign-in-experience': 'updated',
      webhook: 'created',
      'provider-mark': 'unchanged',
    });
    expect(outcome.lines.filter((line) => line.msg === 'resource')).toHaveLength(8);
    expect(outcome.lines.every((line) => line.msg !== 'resource' || line['dry_run'] === true)).toBe(
      true,
    );
    expect(() => statSync(join(directory, 'credentials.json'))).toThrow();
    expect(fake.state.connectors).toEqual([]);
  });

  test('reports nothing to do once the provider is configured', async () => {
    await provisionWith(settings());

    const outcome = await provisionWith(settings(), ['--dry-run']);

    expect(outcome.actions).toEqual(ALL_UNCHANGED);
  });
});

describe('hiding the provider’s mark', () => {
  test('a refusal ends with exit 1 and a line that names it, after everything else was written', async () => {
    const file = join(directory, 'credentials.json');

    const outcome = await provisionWith(
      settings({ IDP_HIDE_PROVIDER_MARK: 'true', IDP_CREDENTIALS_FILE: file }),
    );

    expect(outcome.code).toBe(EXIT_PROVIDER);
    expect(outcome.lines.at(-1)).toMatchObject({
      level: 'error',
      msg: 'stopped',
      reason:
        'the provider refused to hide its mark: a self-hosted instance needs a licence that grants it',
    });
    expect(outcome.actions).toMatchObject({ webhook: 'created', 'provider-mark': 'refused' });
    expect(outcome.fields['provider-mark']).toBe('hideLogtoBranding');
    expect(fake.state.signInExperience).toMatchObject({
      hideLogtoBranding: false,
      captchaPolicy: { enabled: true },
    });
    expect(fake.state.hooks).toHaveLength(1);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({
      webhook: { signingKey: fake.state.hooks[0]?.signingKey },
    });
  });

  test('a later run is refused again and writes nothing else', async () => {
    await provisionWith(settings({ IDP_HIDE_PROVIDER_MARK: 'true' }));
    const writesBefore = fake.writes().length;

    const outcome = await provisionWith(settings({ IDP_HIDE_PROVIDER_MARK: 'true' }));

    expect(outcome.code).toBe(EXIT_PROVIDER);
    expect(outcome.actions).toEqual({ ...ALL_UNCHANGED, 'provider-mark': 'refused' });
    expect(
      fake
        .writes()
        .map((request) => `${request.method} ${request.path}`)
        .slice(writesBefore),
    ).toEqual(['PATCH /api/sign-in-exp']);
  });

  test('the mark is shown again when the deployment stops asking to hide it', async () => {
    const licensed = await start({ allowHidingMark: true });
    await provisionWith(settings({ IDP_HIDE_PROVIDER_MARK: 'true' }, licensed));

    const outcome = await provisionWith(settings({}, licensed));

    expect(outcome.actions).toEqual({ ...ALL_UNCHANGED, 'provider-mark': 'updated' });
    expect(licensed.state.signInExperience['hideLogtoBranding']).toBe(false);
  });

  test('is written when the provider allows it', async () => {
    const licensed = await start({ allowHidingMark: true });

    const outcome = await provisionWith(settings({ IDP_HIDE_PROVIDER_MARK: 'true' }, licensed));

    expect(outcome.code).toBe(EXIT_DONE);
    expect(licensed.state.signInExperience['hideLogtoBranding']).toBe(true);
    expect(
      (await provisionWith(settings({ IDP_HIDE_PROVIDER_MARK: 'true' }, licensed))).actions,
    ).toEqual(ALL_UNCHANGED);
  });
});

describe('secrets', () => {
  test('appear in no log line, whatever the outcome', async () => {
    const file = join(directory, 'credentials.json');
    const outcomes = [
      await provisionWith(settings({ IDP_CREDENTIALS_FILE: file, LOG_LEVEL: 'debug' })),
      await provisionWith(settings({ IDP_HIDE_PROVIDER_MARK: 'true', LOG_LEVEL: 'debug' })),
      await provisionWith(settings({ IDP_SMTP_PASSWORD: 'changed-password-5T' })),
      await provisionWith(settings({ IDP_MANAGEMENT_APP_SECRET: 'wrong-management-secret' })),
    ];
    fake.failWith(500);
    outcomes.push(await provisionWith(settings()));
    fake.failWith(null);
    outcomes.push(await provisionWith({ ...settings(), IDP_TURNSTILE_SECRET_KEY: '' }));

    const secrets = [
      MANAGEMENT.appSecret,
      'wrong-management-secret',
      SMTP_PASSWORD,
      'changed-password-5T',
      BOT_CHECK_SECRET,
      fake.state.applications[0]?.secret,
      fake.state.hooks[0]?.signingKey,
    ];
    expect(secrets.every((secret) => typeof secret === 'string' && secret.length > 0)).toBe(true);
    const logged = outcomes.flatMap((outcome) => outcome.text).join('\n');
    for (const secret of secrets) expect(logged).not.toContain(secret);
  });
});

describe('the credentials file', () => {
  test('is created for its owner only and holds what the provider generated', async () => {
    const file = join(directory, 'credentials.json');

    const outcome = await provisionWith(settings({ IDP_CREDENTIALS_FILE: file }));

    expect(outcome.code).toBe(EXIT_DONE);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
      application: {
        clientId: fake.state.applications[0]?.id,
        clientSecret: fake.state.applications[0]?.secret,
      },
      webhook: { signingKey: fake.state.hooks[0]?.signingKey },
    });
    expect(outcome.lines).toContainEqual(
      expect.objectContaining({
        msg: 'credentials written',
        application_secret: true,
        webhook_signing_key: true,
      }),
    );
  });

  test('takes the place of a file that existed, which is never written to', async () => {
    const file = join(directory, 'credentials.json');
    writeFileSync(file, 'stale');
    chmodSync(file, 0o644);
    const before = statSync(file).ino;

    await provisionWith(settings({ IDP_CREDENTIALS_FILE: file }));

    expect(statSync(file).ino).not.toBe(before);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readdirSync(directory)).toEqual(['credentials.json']);
  });

  test('is written again on a later run, and a file others could read is restricted', async () => {
    const file = join(directory, 'credentials.json');
    await provisionWith(settings());
    writeFileSync(file, 'stale');
    chmodSync(file, 0o644);

    await provisionWith(settings({ IDP_CREDENTIALS_FILE: file }));

    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({
      application: { clientSecret: fake.state.applications[0]?.secret },
    });
  });
});

describe('settings and arguments that cannot be used', () => {
  test('end with exit 2, name the settings, and send nothing to the provider', async () => {
    const env = settings({ APP_ORIGIN: 'http://app.example.org', IDP_PRIMARY_COLOR: 'orange' });
    delete env['IDP_SMTP_PASSWORD'];

    const outcome = await provisionWith(env);

    expect(outcome.code).toBe(EXIT_SETTINGS);
    expect(outcome.lines).toEqual([
      expect.objectContaining({
        level: 'error',
        msg: 'invalid settings',
        settings: 'APP_ORIGIN,IDP_PRIMARY_COLOR,IDP_SMTP_PASSWORD',
      }),
    ]);
    expect(outcome.text.join('\n')).not.toContain('orange');
    expect(fake.requests).toEqual([]);
  });

  test('an unknown argument ends with exit 2 and is not repeated', async () => {
    const outcome = await provisionWith(settings(), ['--dry-run', '--force=secret-looking']);

    expect(outcome.code).toBe(EXIT_SETTINGS);
    expect(outcome.lines).toEqual([
      expect.objectContaining({ level: 'error', msg: 'unknown arguments', count: 1 }),
    ]);
    expect(outcome.text.join('\n')).not.toContain('secret-looking');
    expect(fake.requests).toEqual([]);
  });
});

describe('a provider that does not answer as expected', () => {
  test('wrong management credentials end with exit 1 at the token request', async () => {
    const outcome = await provisionWith(settings({ IDP_MANAGEMENT_APP_SECRET: 'wrong-secret' }));

    expect(outcome.code).toBe(EXIT_PROVIDER);
    expect(outcome.lines.at(-1)).toMatchObject({
      level: 'error',
      msg: 'provider request failed',
      method: 'POST',
      path: '/oidc/token',
      status: 401,
      code: 'invalid_client',
    });
    expect(fake.writes()).toEqual([]);
  });

  test('a server error ends with exit 1 and names the request', async () => {
    fake.failWith(500);

    const outcome = await provisionWith(settings());

    expect(outcome.code).toBe(EXIT_PROVIDER);
    expect(outcome.lines.at(-1)).toMatchObject({
      msg: 'provider request failed',
      method: 'GET',
      path: '/api/connectors',
      status: 500,
      code: 'stand_in.failure',
    });
  });

  test('no answer at all ends with exit 1', async () => {
    const gone = await start();
    await gone.close();

    const outcome = await provisionWith(settings({}, gone));

    expect(outcome.code).toBe(EXIT_PROVIDER);
    expect(outcome.lines.at(-1)).toMatchObject({
      msg: 'provider request failed',
      path: '/oidc/token',
      status: null,
    });
  });

  test('a provider that accepts the request and never answers ends with exit 1', async () => {
    fake.stall();
    const text: string[] = [];
    const started = Date.now();

    const code = await run({
      env: settings(),
      argv: [],
      write: (line) => text.push(line),
      timeoutMs: 300,
    });

    expect(code).toBe(EXIT_PROVIDER);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(JSON.parse(text.at(-1) ?? '{}')).toMatchObject({
      msg: 'provider request failed',
      path: '/api/connectors',
      status: null,
    });
  });

  test('an answer of another shape ends with exit 1 and is not repeated', async () => {
    fake.answerWith('/api/connectors', { unexpected: 'private-looking-value' });

    const outcome = await provisionWith(settings());

    expect(outcome.code).toBe(EXIT_PROVIDER);
    expect(outcome.lines.at(-1)).toMatchObject({
      msg: 'provider request failed',
      path: '/api/connectors',
      code: 'unexpected_answer',
    });
    expect(outcome.text.join('\n')).not.toContain('private-looking-value');
  });

  test('an email connector the script did not create is left alone', async () => {
    fake.state.connectors.push({
      id: 'foreign',
      connectorId: 'another-mail-service',
      type: 'Email',
      config: {},
    });

    const outcome = await provisionWith(settings());

    expect(outcome.code).toBe(EXIT_PROVIDER);
    expect(outcome.lines.at(-1)).toMatchObject({ level: 'error', msg: 'stopped' });
    expect(fake.state.connectors).toHaveLength(1);
    expect(fake.writes()).toEqual([]);
  });

  test('an application registered as third-party is left alone', async () => {
    await provisionWith(settings());
    const application = fake.state.applications[0];
    if (application) application.isThirdParty = true;
    const writesBefore = fake.writes().length;

    const outcome = await provisionWith(settings({ APP_ORIGIN: 'https://portal.example.org' }));

    expect(outcome.code).toBe(EXIT_PROVIDER);
    expect(outcome.lines.at(-1)).toMatchObject({ level: 'error', msg: 'stopped' });
    expect(fake.writes()).toHaveLength(writesBefore);
  });
});

// From 1.46.0 the provider keeps an application's own secret internal: no answer of the Management API
// carries it. The script takes the application's secret named `platform-app`, and makes it when absent.
describe('a provider that withholds the application’s own secret (1.46.0)', () => {
  const SECRET_NAME = 'platform-app';

  let withheld: FakeManagementApi;

  beforeEach(async () => {
    withheld = await start({ withholdApplicationSecret: true });
  });

  function secretsOf(target: FakeManagementApi, applicationId: string | undefined) {
    return target.state.applicationSecrets.filter(
      (secret) => secret.applicationId === applicationId,
    );
  }

  test('a first run makes the named secret after the application and writes its value to the file', async () => {
    const file = join(directory, 'credentials.json');

    const outcome = await provisionWith(settings({ IDP_CREDENTIALS_FILE: file }, withheld));

    expect(outcome.code).toBe(EXIT_DONE);
    const application = withheld.state.applications[0];
    const secrets = secretsOf(withheld, application?.id);
    expect(secrets.map((secret) => secret.name)).toEqual([SECRET_NAME]);
    const order = withheld.writes().map((request) => `${request.method} ${request.path}`);
    expect(order.indexOf(`POST /api/applications/${application?.id}/secrets`)).toBe(
      order.indexOf('POST /api/applications') + 1,
    );
    expect(outcome.actions['application-secret']).toBe('created');
    expect(outcome.fields['application-secret']).toBe(SECRET_NAME);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
      application: { clientId: application?.id, clientSecret: secrets[0]?.value },
      webhook: { signingKey: withheld.state.hooks[0]?.signingKey },
    });
    expect(outcome.lines).toContainEqual(
      expect.objectContaining({ msg: 'credentials written', application_secret: true }),
    );
  });

  test('a second run reuses the named secret and writes nothing', async () => {
    const file = join(directory, 'credentials.json');
    await provisionWith(settings({}, withheld));
    const writesBefore = withheld.writes().length;

    const second = await provisionWith(settings({ IDP_CREDENTIALS_FILE: file }, withheld));

    expect(second.code).toBe(EXIT_DONE);
    expect(second.actions).toEqual(ALL_UNCHANGED);
    expect(withheld.writes()).toHaveLength(writesBefore);
    expect(second.lines.at(-1)).toMatchObject({ msg: 'done', writes: 0 });
    expect(withheld.state.applicationSecrets).toHaveLength(1);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({
      application: { clientSecret: withheld.state.applicationSecrets[0]?.value },
    });
  });

  test('a secret under another name is left alone, and the named one is made beside it', async () => {
    await provisionWith(settings({}, withheld));
    const application = withheld.state.applications[0];
    if (application === undefined) throw new Error('the first run made no application');
    withheld.state.applicationSecrets = [
      {
        applicationId: application.id,
        name: 'platform-staging',
        value: 'hand-made-secret-6M',
        createdAt: 0,
        expiresAt: null,
      },
    ];
    const file = join(directory, 'credentials.json');

    const outcome = await provisionWith(settings({ IDP_CREDENTIALS_FILE: file }, withheld));

    expect(outcome.code).toBe(EXIT_DONE);
    expect(outcome.actions).toEqual({ ...ALL_UNCHANGED, 'application-secret': 'created' });
    expect(withheld.state.applicationSecrets.map((secret) => secret.name)).toEqual([
      'platform-staging',
      SECRET_NAME,
    ]);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({
      application: { clientSecret: withheld.state.applicationSecrets[1]?.value },
    });
  });

  test('--dry-run reports the secret it would make and writes nothing', async () => {
    await provisionWith(settings({}, withheld));
    withheld.state.applicationSecrets = [];
    const writesBefore = withheld.writes().length;
    const file = join(directory, 'credentials.json');

    const outcome = await provisionWith(settings({ IDP_CREDENTIALS_FILE: file }, withheld), [
      '--dry-run',
    ]);

    expect(outcome.code).toBe(EXIT_DONE);
    expect(outcome.actions).toEqual({ ...ALL_UNCHANGED, 'application-secret': 'created' });
    expect(outcome.fields['application-secret']).toBe(SECRET_NAME);
    expect(withheld.writes()).toHaveLength(writesBefore);
    expect(withheld.state.applicationSecrets).toEqual([]);
    expect(() => statSync(file)).toThrow();
  });

  test('--dry-run on an empty provider reports the application and its secret as made', async () => {
    const outcome = await provisionWith(settings({}, withheld), ['--dry-run']);

    expect(outcome.actions).toMatchObject({
      application: 'created',
      'application-secret': 'created',
    });
    expect(withheld.writes()).toEqual([]);
  });

  test('the named secret’s value appears in no log line', async () => {
    const outcomes = [
      await provisionWith(
        settings({ IDP_CREDENTIALS_FILE: join(directory, 'credentials.json') }, withheld),
      ),
      await provisionWith(settings({ LOG_LEVEL: 'debug' }, withheld)),
      await provisionWith(settings({}, withheld), ['--dry-run']),
    ];

    const value = withheld.state.applicationSecrets[0]?.value;
    expect(typeof value).toBe('string');
    expect(outcomes.flatMap((outcome) => outcome.text).join('\n')).not.toContain(value);
  });

  test('an answer of the secrets of another shape ends with exit 1 and is not repeated', async () => {
    await provisionWith(settings({}, withheld));
    const application = withheld.state.applications[0];
    withheld.answerWith(`/api/applications/${application?.id}/secrets`, [
      { name: SECRET_NAME, unexpected: 'private-looking-value' },
    ]);

    const outcome = await provisionWith(settings({}, withheld));

    expect(outcome.code).toBe(EXIT_PROVIDER);
    expect(outcome.lines.at(-1)).toMatchObject({
      msg: 'provider request failed',
      method: 'GET',
      code: 'unexpected_answer',
    });
    expect(outcome.text.join('\n')).not.toContain('private-looking-value');
  });
});

describe('a provider that still answers the application’s own secret', () => {
  test('that secret goes to the file and the application’s secrets are not asked for', async () => {
    const file = join(directory, 'credentials.json');

    const outcome = await provisionWith(settings({ IDP_CREDENTIALS_FILE: file }));

    expect(outcome.actions['application-secret']).toBe('unchanged');
    expect(fake.requests.some((request) => request.path.endsWith('/secrets'))).toBe(false);
    expect(fake.state.applicationSecrets).toEqual([]);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({
      application: { clientSecret: fake.state.applications[0]?.secret },
    });
  });
});
