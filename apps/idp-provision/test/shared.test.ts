import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { EXIT_DONE, EXIT_PROVIDER, EXIT_SETTINGS, run } from '../src/run.ts';
import {
  type FakeApplication,
  type FakeHook,
  type FakeManagementApi,
  MANAGEMENT,
  startFakeManagementApi,
} from './fake-management-api.ts';

// P0-07 acceptance 8: the shared mode of the provisioning script against P0-05's stand-in.

interface SentRequest {
  method: string;
  path: string;
  body: unknown;
}

/**
 * Sits between the script and the stand-in and keeps the body of every request, which the stand-in's own
 * record leaves out: the tests read from it which fields a write held.
 */
interface Recorder {
  endpoint: string;
  sent: SentRequest[];
  close(): Promise<void>;
}

async function startRecorder(target: string): Promise<Recorder> {
  const sent: SentRequest[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      const url = new URL(request.url ?? '/', 'http://recorder');
      const method = request.method ?? 'GET';
      let body: unknown = raw;
      if ((request.headers['content-type'] ?? '').includes('application/json') && raw !== '') {
        body = JSON.parse(raw) as unknown;
      }
      sent.push({ method, path: url.pathname, body });
      const headers: Record<string, string> = {};
      for (const [name, value] of Object.entries(request.headers)) {
        if (
          typeof value === 'string' &&
          !['host', 'content-length', 'connection', 'transfer-encoding', 'keep-alive'].includes(
            name,
          )
        ) {
          headers[name] = value;
        }
      }
      fetch(`${target}${request.url ?? '/'}`, {
        method,
        headers,
        ...(method === 'GET' || method === 'HEAD' ? {} : { body: raw }),
      })
        .then(async (answer) => {
          const text = await answer.text();
          response.writeHead(answer.status, {
            'content-type': answer.headers.get('content-type') ?? 'application/json',
          });
          response.end(text);
        })
        .catch(() => {
          response.writeHead(502, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ code: 'recorder.failure' }));
        });
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;
  return {
    endpoint: `http://127.0.0.1:${port}`,
    sent,
    close: () =>
      new Promise((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      }),
  };
}

const OTHER_APPLICATION: FakeApplication = {
  id: 'owner-application',
  name: 'The owner’s other application',
  secret: 'owner-application-secret',
  description: 'Not the platform’s.',
  type: 'Traditional',
  oidcClientMetadata: {
    redirectUris: ['https://other.example.org/callback'],
    postLogoutRedirectUris: ['https://other.example.org/'],
  },
  customData: {},
  isThirdParty: false,
};

const OTHER_HOOK: FakeHook = {
  id: 'owner-hook',
  name: 'owner-user-events',
  events: ['User.Created'],
  config: { url: 'https://other.example.org/hooks' },
  signingKey: 'owner-signing-key',
  enabled: true,
};

const SHARED_SIGN_UP = {
  identifiers: ['username'],
  password: true,
  verify: false,
  secondaryIdentifiers: [],
};

const USERNAME_PASSWORD = {
  identifier: 'username',
  password: true,
  verificationCode: false,
  isPasswordPrimary: true,
};

const SHARED_BRANDING = { logoUrl: 'https://other.example.org/logo.svg' };
const SHARED_COLOR = {
  primaryColor: '#6139F6',
  isDarkModeEnabled: true,
  darkPrimaryColor: '#8768F8',
};
const SHARED_TERMS = 'https://other.example.org/terms';
const SHARED_PRIVACY = 'https://other.example.org/privacy';

/** The instance-wide fields of the seeded instance that differ from what own mode would write. */
const DIFFERING = [
  'signUp',
  'signIn',
  'socialSignInConnectorTargets',
  'passkeySignIn',
  'mfa',
  'captchaPolicy',
  'sentinelPolicy',
  'verificationCodePolicy',
  'emailBlocklistPolicy',
  'termsOfUseUrl',
  'privacyPolicyUrl',
];

let fake: FakeManagementApi;
let recorder: Recorder;
let directory: string;

/** The owner's instance: sign-up by user name and password, a social target, his own look and links. */
function seedSharedInstance(target: FakeManagementApi): void {
  target.state.connectors.push({
    id: 'owner-connector',
    connectorId: 'another-mail-service',
    type: 'Email',
    config: { from: 'owner@other.example.org' },
  });
  target.state.botCheck = {
    id: 'owner-captcha',
    config: { type: 'Turnstile', siteKey: 'owner-site-key', secretKey: 'owner-secret' },
  };
  Object.assign(target.state.signInExperience, {
    signUp: structuredClone(SHARED_SIGN_UP),
    signIn: { methods: [structuredClone(USERNAME_PASSWORD)] },
    socialSignInConnectorTargets: ['github'],
    termsOfUseUrl: SHARED_TERMS,
    privacyPolicyUrl: SHARED_PRIVACY,
    branding: structuredClone(SHARED_BRANDING),
    color: structuredClone(SHARED_COLOR),
  });
  target.state.applications.push(structuredClone(OTHER_APPLICATION));
  target.state.hooks.push(structuredClone(OTHER_HOOK));
}

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), 'idp-provision-shared-'));
  fake = await startFakeManagementApi();
  recorder = await startRecorder(fake.endpoint);
});

afterEach(async () => {
  await recorder.close().catch(() => undefined);
  await fake.close().catch(() => undefined);
  rmSync(directory, { recursive: true, force: true });
});

/** Shared mode needs neither SMTP, nor Turnstile, nor logo, colour or mark settings. */
function sharedSettings(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    IDP_INSTANCE: 'shared',
    IDP_ENDPOINT: recorder.endpoint,
    IDP_MANAGEMENT_APP_ID: MANAGEMENT.appId,
    IDP_MANAGEMENT_APP_SECRET: MANAGEMENT.appSecret,
    APP_ORIGIN: 'https://app.example.org',
    WEB_ORIGIN: 'https://example.org',
    ORG_NAME: 'Example Missions',
    ...overrides,
  };
}

function ownSettings(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    IDP_ENDPOINT: recorder.endpoint,
    IDP_MANAGEMENT_APP_ID: MANAGEMENT.appId,
    IDP_MANAGEMENT_APP_SECRET: MANAGEMENT.appSecret,
    APP_ORIGIN: 'https://app.example.org',
    WEB_ORIGIN: 'https://example.org',
    ORG_NAME: 'Example Missions',
    IDP_PRIMARY_COLOR: '#D9541E',
    IDP_SMTP_HOST: 'smtp.example.org',
    IDP_SMTP_PORT: '587',
    IDP_SMTP_USER: 'mailer',
    IDP_SMTP_PASSWORD: 'smtp-password-7Q',
    IDP_MAIL_FROM: 'missions@example.org',
    IDP_TURNSTILE_SITE_KEY: 'site-key-public',
    IDP_TURNSTILE_SECRET_KEY: 'turnstile-secret-9Z',
    ...overrides,
  };
}

interface Line {
  level: string;
  msg: string;
  [field: string]: unknown;
}

interface InstanceWideField {
  name: string;
  has: unknown;
  wouldWrite: unknown;
  approved: boolean;
}

interface Outcome {
  code: number;
  text: string[];
  lines: Line[];
  resources: Line[];
  actions: Record<string, unknown>;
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
    resources,
    actions: Object.fromEntries(
      resources.map((line): [string, unknown] => [String(line['resource']), line['action']]),
    ),
  };
}

function signInExperienceReport(outcome: Outcome): Line {
  const found = outcome.resources.filter((line) => line['resource'] === 'sign-in-experience');
  expect(found).toHaveLength(1);
  const [line] = found;
  if (line === undefined) throw new Error('no report of the sign-in experience');
  return line;
}

// A log line holds flat values, so the script prints the report of an instance-wide resource as its
// own line, which lists the names of the fields that differ, and one more line per field with both
// values as JSON (the specification's "As built: part 1").
function instanceWideFields(outcome: Outcome): InstanceWideField[] {
  const line = signInExperienceReport(outcome);
  expect(line['scope']).toBe('instance-wide');
  const fields = outcome.lines
    .filter(
      (each) => each.msg === 'instance-wide field' && each['resource'] === 'sign-in-experience',
    )
    .map((each): InstanceWideField => ({
      name: String(each['field']),
      has: JSON.parse(String(each['has'])) as unknown,
      wouldWrite: JSON.parse(String(each['would_write'])) as unknown,
      approved: each['approved'] === true,
    }));
  expect(line['fields']).toBe(fields.map((field) => field.name).join(','));
  return fields;
}

function writes(): string[] {
  return fake.writes().map((request) => `${request.method} ${request.path}`);
}

function sentWrites(): SentRequest[] {
  return recorder.sent.filter(
    (request) =>
      request.path.startsWith('/api/') && ['POST', 'PATCH', 'PUT'].includes(request.method),
  );
}

function signInExperiencePatches(): SentRequest[] {
  return sentWrites().filter(
    (request) => request.method === 'PATCH' && request.path === '/api/sign-in-exp',
  );
}

describe('acceptance 8: a first run in shared mode', () => {
  beforeEach(() => {
    seedSharedInstance(fake);
  });

  test('writes the application and the webhook and no field of the sign-in experience', async () => {
    const signInExperienceBefore = structuredClone(fake.state.signInExperience);

    const outcome = await provisionWith(sharedSettings());

    expect(outcome.code).toBe(EXIT_DONE);
    expect(writes()).toEqual(['POST /api/applications', 'POST /api/hooks']);
    expect(signInExperiencePatches()).toEqual([]);
    expect(fake.state.signInExperience).toEqual(signInExperienceBefore);
    expect(outcome.actions).toMatchObject({ application: 'created', webhook: 'created' });
    expect(fake.state.applications).toHaveLength(2);
    expect(fake.state.applications[1]).toMatchObject({
      customData: { platformKey: 'app', platformOrigin: 'https://app.example.org' },
      oidcClientMetadata: { redirectUris: ['https://app.example.org/auth/callback'] },
    });
    expect(fake.state.hooks).toHaveLength(2);
    expect(fake.state.hooks[1]).toMatchObject({
      name: 'platform-user-events',
      config: { url: 'https://app.example.org/hooks/idp' },
    });
  });

  test('leaves the other application and the other webhook untouched', async () => {
    await provisionWith(sharedSettings());

    expect(fake.state.applications[0]).toEqual(OTHER_APPLICATION);
    expect(fake.state.hooks[0]).toEqual(OTHER_HOOK);
    expect(writes()).not.toContain(`PATCH /api/applications/${OTHER_APPLICATION.id}`);
    expect(writes()).not.toContain(`PATCH /api/hooks/${OTHER_HOOK.id}`);
  });

  test('reads, compares and writes neither the connector, the templates, the bot check nor the mark', async () => {
    const connectors = structuredClone(fake.state.connectors);
    const botCheck = structuredClone(fake.state.botCheck);

    const outcome = await provisionWith(sharedSettings());

    const paths = fake.requests.map((request) => request.path);
    expect(paths.some((path) => path.startsWith('/api/connectors'))).toBe(false);
    expect(paths.some((path) => path.startsWith('/api/email-templates'))).toBe(false);
    expect(paths.some((path) => path.startsWith('/api/captcha-provider'))).toBe(false);
    expect(fake.state.connectors).toEqual(connectors);
    expect(fake.state.botCheck).toEqual(botCheck);
    expect(fake.state.emailTemplates).toEqual([]);
    expect(fake.state.signInExperience['hideLogtoBranding']).toBe(false);
    expect(Object.keys(outcome.actions)).not.toContain('email-connector');
    expect(Object.keys(outcome.actions)).not.toContain('email-templates');
    expect(Object.keys(outcome.actions)).not.toContain('bot-check-provider');
    expect(Object.keys(outcome.actions)).not.toContain('provider-mark');
  });

  test('leaves those resources alone even when their settings are given', async () => {
    const outcome = await provisionWith({
      ...ownSettings({ IDP_LOGO_URL: 'https://example.org/logo.svg' }),
      IDP_INSTANCE: 'shared',
    });

    expect(outcome.code).toBe(EXIT_DONE);
    const paths = fake.requests.map((request) => request.path);
    expect(paths.some((path) => path.startsWith('/api/connectors'))).toBe(false);
    expect(paths.some((path) => path.startsWith('/api/email-templates'))).toBe(false);
    expect(paths.some((path) => path.startsWith('/api/captcha-provider'))).toBe(false);
    expect(writes()).toEqual(['POST /api/applications', 'POST /api/hooks']);
    expect(fake.state.signInExperience['branding']).toEqual(SHARED_BRANDING);
    expect(fake.state.signInExperience['color']).toEqual(SHARED_COLOR);
  });

  test('reports every differing instance-wide field with both values, none approved', async () => {
    const outcome = await provisionWith(sharedSettings());

    const fields = instanceWideFields(outcome);
    expect(fields.map((field) => field.name).toSorted()).toEqual([...DIFFERING].toSorted());
    for (const field of fields) {
      expect(field.approved).toBe(false);
      expect(field.has).toEqual(fake.state.signInExperience[field.name]);
      expect(field.wouldWrite).not.toEqual(field.has);
    }
    const byName = new Map(fields.map((field) => [field.name, field]));
    expect(byName.get('captchaPolicy')).toEqual({
      name: 'captchaPolicy',
      has: {},
      wouldWrite: { enabled: true },
      approved: false,
    });
    expect(byName.get('termsOfUseUrl')).toEqual({
      name: 'termsOfUseUrl',
      has: SHARED_TERMS,
      wouldWrite: 'https://example.org/terms',
      approved: false,
    });
    expect(byName.get('socialSignInConnectorTargets')).toMatchObject({
      has: ['github'],
      wouldWrite: [],
    });
    expect(byName.get('signUp')).toMatchObject({
      has: SHARED_SIGN_UP,
      wouldWrite: {
        identifiers: ['username'],
        password: true,
        verify: false,
        secondaryIdentifiers: [{ identifier: 'email', verify: true }],
      },
    });
    expect(byName.get('signIn')?.wouldWrite).toEqual({
      methods: [
        USERNAME_PASSWORD,
        { identifier: 'email', password: false, verificationCode: true, isPasswordPrimary: false },
      ],
    });
    expect(byName.has('branding')).toBe(false);
    expect(byName.has('color')).toBe(false);
    expect(byName.has('languageInfo')).toBe(false);
  });

  test('the application and the webhook are reported as owned', async () => {
    const outcome = await provisionWith(sharedSettings());

    const owned = outcome.resources.filter((line) =>
      ['application', 'webhook'].includes(String(line['resource'])),
    );
    expect(owned).toHaveLength(2);
    for (const line of owned) expect(line['scope']).toBe('owned');
  });
});

describe('acceptance 8: an approved instance-wide field', () => {
  beforeEach(() => {
    seedSharedInstance(fake);
  });

  test('--instance-wide captchaPolicy sends that field alone', async () => {
    const before = structuredClone(fake.state.signInExperience);

    const outcome = await provisionWith(sharedSettings(), ['--instance-wide', 'captchaPolicy']);

    expect(outcome.code).toBe(EXIT_DONE);
    const patches = signInExperiencePatches();
    expect(patches).toHaveLength(1);
    expect(patches[0]?.body).toEqual({ captchaPolicy: { enabled: true } });
    // Own mode's fixed order (application, sign-in experience, webhook), which shared mode keeps.
    expect(writes()).toEqual([
      'POST /api/applications',
      'PATCH /api/sign-in-exp',
      'POST /api/hooks',
    ]);
    expect(fake.state.signInExperience).toEqual({ ...before, captchaPolicy: { enabled: true } });
    const fields = instanceWideFields(outcome);
    expect(fields.find((field) => field.name === 'captchaPolicy')?.approved).toBe(true);
    expect(fields.filter((field) => field.approved).map((field) => field.name)).toEqual([
      'captchaPolicy',
    ]);
  });

  test('signUp and signIn approved keep the instance’s user name, password, social targets, look and links', async () => {
    const connectors = structuredClone(fake.state.connectors);

    const outcome = await provisionWith(sharedSettings(), ['--instance-wide', 'signUp,signIn']);

    expect(outcome.code).toBe(EXIT_DONE);
    const patches = signInExperiencePatches();
    expect(patches).toHaveLength(1);
    expect(Object.keys(patches[0]?.body as Record<string, unknown>).toSorted()).toEqual([
      'signIn',
      'signUp',
    ]);
    const held = fake.state.signInExperience;
    expect(held['signUp']).toEqual({
      identifiers: ['username'],
      password: true,
      verify: false,
      secondaryIdentifiers: [{ identifier: 'email', verify: true }],
    });
    expect(held['signIn']).toEqual({
      methods: [
        USERNAME_PASSWORD,
        { identifier: 'email', password: false, verificationCode: true, isPasswordPrimary: false },
      ],
    });
    expect(held['socialSignInConnectorTargets']).toEqual(['github']);
    expect(held['branding']).toEqual(SHARED_BRANDING);
    expect(held['color']).toEqual(SHARED_COLOR);
    expect(held['termsOfUseUrl']).toBe(SHARED_TERMS);
    expect(held['privacyPolicyUrl']).toBe(SHARED_PRIVACY);
    expect(held['captchaPolicy']).toEqual({});
    expect(fake.state.connectors).toEqual(connectors);
  });

  test('a second run after an approved one sends no write', async () => {
    const approved = ['--instance-wide', 'signUp,signIn,captchaPolicy'];
    await provisionWith(sharedSettings(), approved);
    const writesAfterFirst = writes().length;
    expect(writesAfterFirst).toBe(3);

    const second = await provisionWith(sharedSettings(), approved);
    const third = await provisionWith(sharedSettings());

    expect(second.code).toBe(EXIT_DONE);
    expect(third.code).toBe(EXIT_DONE);
    expect(writes()).toHaveLength(writesAfterFirst);
    expect(second.actions).toMatchObject({ application: 'unchanged', webhook: 'unchanged' });
    const names = instanceWideFields(second).map((field) => field.name);
    expect(names).not.toContain('signUp');
    expect(names).not.toContain('signIn');
    expect(names).not.toContain('captchaPolicy');
    expect(names).toContain('termsOfUseUrl');
  });

  test('an approved field that already matches sends no write', async () => {
    const outcome = await provisionWith(sharedSettings(), ['--instance-wide', 'languageInfo']);

    expect(outcome.code).toBe(EXIT_DONE);
    expect(signInExperiencePatches()).toEqual([]);
    expect(writes()).toEqual(['POST /api/applications', 'POST /api/hooks']);
  });
});

// "As built: part 1", 7: the report of the sign-in experience carries an action, `updated` when an
// approved field differs (on a dry run as well, as own mode reports it) and `unchanged` when none does.
describe('As built 7: the action of the sign-in experience’s report', () => {
  beforeEach(() => {
    seedSharedInstance(fake);
  });

  test('an approved field that differs is reported as updated, on a real run and on a dry run', async () => {
    const dry = await provisionWith(sharedSettings(), [
      '--dry-run',
      '--instance-wide',
      'captchaPolicy',
    ]);
    expect(dry.code).toBe(EXIT_DONE);
    expect(signInExperienceReport(dry)['action']).toBe('updated');

    const real = await provisionWith(sharedSettings(), ['--instance-wide', 'captchaPolicy']);
    expect(real.code).toBe(EXIT_DONE);
    expect(signInExperienceReport(real)['action']).toBe('updated');
  });

  test('no approved field that differs is reported as unchanged', async () => {
    const outcome = await provisionWith(sharedSettings());

    expect(outcome.code).toBe(EXIT_DONE);
    expect(signInExperienceReport(outcome)['action']).toBe('unchanged');
  });
});

// "As built: part 1", 7: --instance-wide given more than once combines its lists; it is taken as
// `--instance-wide <names>` and as `--instance-wide=<names>`; the option without names is refused.
describe('As built 7: the forms of --instance-wide', () => {
  beforeEach(() => {
    seedSharedInstance(fake);
  });

  test('given twice, both lists are approved and written in one request', async () => {
    const outcome = await provisionWith(sharedSettings(), [
      '--instance-wide',
      'captchaPolicy',
      '--instance-wide',
      'termsOfUseUrl',
    ]);

    expect(outcome.code).toBe(EXIT_DONE);
    expect(signInExperiencePatches().map((request) => request.body)).toEqual([
      { captchaPolicy: { enabled: true }, termsOfUseUrl: 'https://example.org/terms' },
    ]);
    const approved = instanceWideFields(outcome)
      .filter((field) => field.approved)
      .map((field) => field.name);
    expect(approved.toSorted()).toEqual(['captchaPolicy', 'termsOfUseUrl']);
  });

  test('--instance-wide=<names> approves those names', async () => {
    const outcome = await provisionWith(sharedSettings(), ['--instance-wide=captchaPolicy']);

    expect(outcome.code).toBe(EXIT_DONE);
    expect(signInExperiencePatches().map((request) => request.body)).toEqual([
      { captchaPolicy: { enabled: true } },
    ]);
  });

  test.each([[['--instance-wide']], [['--instance-wide', '--dry-run']]])(
    '%j without names exits 2 before any request',
    async (argv) => {
      const outcome = await provisionWith(sharedSettings(), argv);

      expect(outcome.code).toBe(EXIT_SETTINGS);
      expect(outcome.lines).toContainEqual(
        expect.objectContaining({ level: 'error', msg: 'missing instance-wide fields' }),
      );
      expect(fake.requests).toEqual([]);
      expect(recorder.sent).toEqual([]);
    },
  );
});

// "As built: part 1", 7: a field the provider does not hold is printed as JSON `null`, so every field
// line carries both values.
describe('As built 7: a field the provider does not hold', () => {
  beforeEach(() => {
    seedSharedInstance(fake);
    delete fake.state.signInExperience['captchaPolicy'];
  });

  test('is printed with has null', async () => {
    const outcome = await provisionWith(sharedSettings());

    expect(outcome.code).toBe(EXIT_DONE);
    const line = outcome.lines.find(
      (each) => each.msg === 'instance-wide field' && each['field'] === 'captchaPolicy',
    );
    expect(line).toMatchObject({ has: 'null', would_write: '{"enabled":true}' });
  });
});

describe('acceptance 8: a dry run in shared mode', () => {
  beforeEach(() => {
    seedSharedInstance(fake);
  });

  test('sends no write and reports the same fields', async () => {
    const held = JSON.stringify(fake.state);

    const dry = await provisionWith(sharedSettings(), [
      '--dry-run',
      '--instance-wide',
      'captchaPolicy,signUp',
    ]);

    expect(dry.code).toBe(EXIT_DONE);
    expect(fake.writes()).toEqual([]);
    expect(sentWrites()).toEqual([]);
    expect(JSON.stringify(fake.state)).toBe(held);
    expect(dry.actions).toMatchObject({ application: 'created', webhook: 'created' });
    const dryNames = instanceWideFields(dry).map((field) => field.name);

    const real = await provisionWith(sharedSettings());
    expect(dryNames.toSorted()).toEqual(
      instanceWideFields(real)
        .map((field) => field.name)
        .toSorted(),
    );
    expect(dryNames.toSorted()).toEqual([...DIFFERING].toSorted());
  });
});

describe('acceptance 8: settings and arguments of shared mode that cannot be used', () => {
  test.each([['notAField'], ['branding'], ['color'], ['captchaPolicy,colour']])(
    '--instance-wide %s exits 2 before any request',
    async (names) => {
      seedSharedInstance(fake);

      const outcome = await provisionWith(sharedSettings(), ['--instance-wide', names]);

      expect(outcome.code).toBe(EXIT_SETTINGS);
      expect(fake.requests).toEqual([]);
      expect(recorder.sent).toEqual([]);
    },
  );

  test('--instance-wide in own mode exits 2 before any request', async () => {
    const outcome = await provisionWith(ownSettings(), ['--instance-wide', 'captchaPolicy']);

    expect(outcome.code).toBe(EXIT_SETTINGS);
    expect(fake.requests).toEqual([]);
  });

  test('an IDP_INSTANCE other than own or shared is refused by name and not repeated', async () => {
    const outcome = await provisionWith(sharedSettings({ IDP_INSTANCE: 'borrowed-instance' }));

    expect(outcome.code).toBe(EXIT_SETTINGS);
    expect(outcome.lines).toContainEqual(
      expect.objectContaining({ level: 'error', msg: 'invalid settings' }),
    );
    const refused = outcome.lines.find((line) => line.msg === 'invalid settings');
    expect(String(refused?.['settings'])).toContain('IDP_INSTANCE');
    expect(outcome.text.join('\n')).not.toContain('borrowed-instance');
    expect(fake.requests).toEqual([]);
  });

  test('own mode still asks for the SMTP settings that shared mode does without', async () => {
    const env = sharedSettings({ IDP_INSTANCE: 'own' });

    const outcome = await provisionWith(env);

    expect(outcome.code).toBe(EXIT_SETTINGS);
    expect(fake.requests).toEqual([]);
  });
});

describe('acceptance 8: own mode', () => {
  test.each([
    ['the default', {}],
    ['IDP_INSTANCE=own', { IDP_INSTANCE: 'own' }],
  ])(
    'with %s, every report carries scope owned',
    async (_label, overrides: Record<string, string>) => {
      const outcome = await provisionWith(ownSettings(overrides));

      expect(outcome.code).toBe(EXIT_DONE);
      expect(outcome.resources).toHaveLength(8);
      for (const line of outcome.resources) expect(line['scope']).toBe('owned');
      expect(fake.state.signInExperience['signUp']).toEqual({
        identifiers: ['email'],
        password: false,
        verify: true,
      });
    },
  );
});

// Ruling 16 of "After the review: part 1": on a shared instance, the application and the webhook the
// script owns are the ones tied to this deployment's origin. A record that carries the platform's key or
// name for another origin is another deployment's; the run leaves it as it is and stops before any write.

const ANOTHER_ORIGIN = 'https://staging.example.org';

/** The application another deployment of the platform made on the same instance. */
const ANOTHER_DEPLOYMENTS_APPLICATION: FakeApplication = {
  id: 'other-deployment-application',
  name: 'Example Missions — application',
  secret: 'other-deployment-application-secret-5K',
  description: 'Applications, portal and administration. Managed by the provisioning script.',
  type: 'Traditional',
  oidcClientMetadata: {
    redirectUris: [`${ANOTHER_ORIGIN}/auth/callback`],
    postLogoutRedirectUris: [`${ANOTHER_ORIGIN}/`],
  },
  customData: { platformKey: 'app', platformOrigin: ANOTHER_ORIGIN },
  isThirdParty: false,
};

/** The webhook another deployment made: the platform's name, its own receiver, disabled, other events. */
const ANOTHER_DEPLOYMENTS_HOOK: FakeHook = {
  id: 'other-deployment-hook',
  name: 'platform-user-events',
  events: ['User.Created'],
  config: { url: `${ANOTHER_ORIGIN}/hooks/idp` },
  signingKey: 'other-deployment-signing-key-8R',
  enabled: false,
};

/** What this deployment's run creates, as the provider would hold it after an earlier run. */
function thisDeploymentsApplication(id: string, customData: Record<string, unknown>) {
  return {
    ...structuredClone(ANOTHER_DEPLOYMENTS_APPLICATION),
    id,
    secret: `${id}-secret`,
    oidcClientMetadata: {
      redirectUris: ['https://app.example.org/auth/callback'],
      postLogoutRedirectUris: ['https://app.example.org/'],
    },
    customData,
  };
}

function thisDeploymentsHook(id: string): FakeHook {
  return {
    id,
    name: 'platform-user-events',
    events: ['User.Deleted', 'User.SuspensionStatus.Updated', 'User.Data.Updated'],
    config: { url: 'https://app.example.org/hooks/idp' },
    signingKey: `${id}-signing-key`,
    enabled: true,
  };
}

/** The run stopped by a conflict of this kind, sent no write, and wrote no credentials file. */
function expectStoppedBeforeAnyWrite(outcome: Outcome, kind: string): void {
  expect(outcome.code).toBe(EXIT_PROVIDER);
  expect(fake.writes()).toEqual([]);
  expect(sentWrites()).toEqual([]);
  expect(outcome.lines.at(-1)).toMatchObject({ level: 'error', msg: 'stopped', kind });
  expect(outcome.resources).toEqual([]);
  expect(readdirSync(directory)).toEqual([]);
}

function withCredentialsFile(): Record<string, string> {
  return sharedSettings({ IDP_CREDENTIALS_FILE: join(directory, 'credentials.json') });
}

describe('ruling 16: the application shared mode owns is tied to this deployment’s origin', () => {
  beforeEach(() => {
    seedSharedInstance(fake);
  });

  test('another deployment’s application is left as it was, and the run stops before any write', async () => {
    fake.state.applications.push(structuredClone(ANOTHER_DEPLOYMENTS_APPLICATION));
    const held = JSON.stringify(fake.state);

    const outcome = await provisionWith(withCredentialsFile(), [
      '--instance-wide',
      'captchaPolicy',
    ]);

    expectStoppedBeforeAnyWrite(outcome, 'application-other-origin');
    expect(JSON.stringify(fake.state)).toBe(held);
    const text = outcome.text.join('\n');
    expect(text).not.toContain(ANOTHER_ORIGIN);
    expect(text).not.toContain(ANOTHER_DEPLOYMENTS_APPLICATION.id);
    expect(text).not.toContain(ANOTHER_DEPLOYMENTS_APPLICATION.secret);
  });

  test('an application with the platform’s key, no origin and another redirect address stops the run', async () => {
    const unclaimed = structuredClone(ANOTHER_DEPLOYMENTS_APPLICATION);
    unclaimed.customData = { platformKey: 'app' };
    fake.state.applications.push(unclaimed);
    const held = JSON.stringify(fake.state);

    const outcome = await provisionWith(withCredentialsFile());

    expectStoppedBeforeAnyWrite(outcome, 'application-other-redirect');
    expect(JSON.stringify(fake.state)).toBe(held);
    expect(outcome.text.join('\n')).not.toContain(ANOTHER_ORIGIN);
  });

  test('a dry run stops on another deployment’s application too', async () => {
    fake.state.applications.push(structuredClone(ANOTHER_DEPLOYMENTS_APPLICATION));

    const outcome = await provisionWith(withCredentialsFile(), ['--dry-run']);

    expectStoppedBeforeAnyWrite(outcome, 'application-other-origin');
  });

  test('an application of an earlier run, without the origin, is given the origin key and nothing else', async () => {
    await provisionWith(sharedSettings());
    const made = fake.state.applications[1];
    if (made === undefined) throw new Error('the first run made no application');
    // A run from before the origin key: the platform's key alone, this deployment's callback.
    made.customData = { platformKey: 'app', note: 'kept' };
    recorder.sent.length = 0;
    const writesBefore = writes().length;

    const outcome = await provisionWith(sharedSettings());

    expect(outcome.code).toBe(EXIT_DONE);
    expect(writes().slice(writesBefore)).toEqual([`PATCH /api/applications/${made.id}`]);
    expect(sentWrites().map((request) => request.body)).toEqual([
      {
        customData: { platformKey: 'app', note: 'kept', platformOrigin: 'https://app.example.org' },
      },
    ]);
    const report = outcome.resources.find((line) => line['resource'] === 'application');
    expect(report).toMatchObject({ action: 'updated', fields: 'customData' });
  });

  test('a second run on the platform’s own records sends no write', async () => {
    await provisionWith(sharedSettings());
    recorder.sent.length = 0;
    const writesBefore = writes().length;

    const second = await provisionWith(sharedSettings());

    expect(second.code).toBe(EXIT_DONE);
    expect(writes()).toHaveLength(writesBefore);
    expect(sentWrites()).toEqual([]);
    expect(second.actions).toMatchObject({ application: 'unchanged', webhook: 'unchanged' });
  });

  test.each([
    [
      'both with this origin',
      { platformKey: 'app', platformOrigin: 'https://app.example.org' },
      { platformKey: 'app', platformOrigin: 'https://app.example.org' },
    ],
    ['both of an earlier run', { platformKey: 'app' }, { platformKey: 'app' }],
    [
      'one with this origin, one of an earlier run',
      { platformKey: 'app', platformOrigin: 'https://app.example.org' },
      { platformKey: 'app' },
    ],
  ])(
    'two applications that match, %s, stop the run before any write',
    async (_label, first, second) => {
      fake.state.applications.push(
        thisDeploymentsApplication('platform-application-1', first),
        thisDeploymentsApplication('platform-application-2', second),
      );
      const held = JSON.stringify(fake.state);

      const outcome = await provisionWith(withCredentialsFile());

      expectStoppedBeforeAnyWrite(outcome, 'application-duplicate');
      expect(JSON.stringify(fake.state)).toBe(held);
    },
  );
});

describe('ruling 16: the webhook shared mode owns is tied to this deployment’s receiver', () => {
  beforeEach(() => {
    seedSharedInstance(fake);
  });

  test('another deployment’s webhook is left as it was, the run stops before any write, and its signing key goes nowhere', async () => {
    fake.state.hooks.push(structuredClone(ANOTHER_DEPLOYMENTS_HOOK));
    const held = JSON.stringify(fake.state);

    const outcome = await provisionWith(withCredentialsFile(), [
      '--instance-wide',
      'captchaPolicy',
    ]);

    expectStoppedBeforeAnyWrite(outcome, 'webhook-other-address');
    expect(JSON.stringify(fake.state)).toBe(held);
    const text = outcome.text.join('\n');
    expect(text).not.toContain(ANOTHER_DEPLOYMENTS_HOOK.signingKey);
    expect(text).not.toContain(ANOTHER_ORIGIN);
    expect(text).not.toContain(ANOTHER_DEPLOYMENTS_HOOK.id);
  });

  test('two webhooks that match stop the run before any write', async () => {
    fake.state.hooks.push(
      thisDeploymentsHook('platform-hook-1'),
      thisDeploymentsHook('platform-hook-2'),
    );
    const held = JSON.stringify(fake.state);

    const outcome = await provisionWith(withCredentialsFile());

    expectStoppedBeforeAnyWrite(outcome, 'webhook-duplicate');
    expect(JSON.stringify(fake.state)).toBe(held);
  });

  test('this deployment’s webhook beside the owner’s is found and kept', async () => {
    fake.state.hooks.push(thisDeploymentsHook('platform-hook'));

    const outcome = await provisionWith(sharedSettings());

    expect(outcome.code).toBe(EXIT_DONE);
    expect(writes()).toEqual(['POST /api/applications']);
    expect(outcome.actions).toMatchObject({ application: 'created', webhook: 'unchanged' });
  });
});

describe('ruling 17: an instance that signs up by email, unverified', () => {
  const EMAIL_SIGN_UP = {
    identifiers: ['email'],
    password: false,
    verify: false,
    secondaryIdentifiers: [],
  };

  beforeEach(() => {
    seedSharedInstance(fake);
    fake.state.signInExperience['signUp'] = structuredClone(EMAIL_SIGN_UP);
  });

  test('reports signUp as differing, with verify true as what would be written, and writes it only when approved', async () => {
    const unapproved = await provisionWith(sharedSettings());

    expect(unapproved.code).toBe(EXIT_DONE);
    const field = instanceWideFields(unapproved).find((each) => each.name === 'signUp');
    expect(field).toEqual({
      name: 'signUp',
      has: EMAIL_SIGN_UP,
      wouldWrite: { ...EMAIL_SIGN_UP, verify: true },
      approved: false,
    });
    expect(signInExperiencePatches()).toEqual([]);
    expect(fake.state.signInExperience['signUp']).toEqual(EMAIL_SIGN_UP);

    const approved = await provisionWith(sharedSettings(), ['--instance-wide', 'signUp']);

    expect(approved.code).toBe(EXIT_DONE);
    expect(signInExperiencePatches().map((request) => request.body)).toEqual([
      { signUp: { ...EMAIL_SIGN_UP, verify: true } },
    ]);
    expect(fake.state.signInExperience['signUp']).toEqual({ ...EMAIL_SIGN_UP, verify: true });
  });
});

// From 1.46.0 the provider keeps an application's own secret internal. Shared mode takes the secret named
// `platform-app` of its own application, and makes it when absent; the owner's applications keep theirs.
describe('shared mode on a provider that withholds the application’s own secret (1.46.0)', () => {
  const OWNERS_SECRET = 'owners-named-secret-3J';

  beforeEach(async () => {
    await recorder.close();
    await fake.close();
    fake = await startFakeManagementApi({ withholdApplicationSecret: true });
    recorder = await startRecorder(fake.endpoint);
    seedSharedInstance(fake);
    fake.state.applicationSecrets.push({
      applicationId: OTHER_APPLICATION.id,
      name: 'platform-app',
      value: OWNERS_SECRET,
      createdAt: 0,
      expiresAt: null,
    });
  });

  test('a first run makes the named secret of its own application, and a second run writes nothing', async () => {
    const file = join(directory, 'credentials.json');

    const first = await provisionWith(sharedSettings({ IDP_CREDENTIALS_FILE: file }));

    expect(first.code).toBe(EXIT_DONE);
    const made = fake.state.applications[1];
    if (made === undefined) throw new Error('the first run made no application');
    expect(writes()).toEqual([
      'POST /api/applications',
      `POST /api/applications/${made.id}/secrets`,
      'POST /api/hooks',
    ]);
    expect(sentWrites()[1]?.body).toEqual({ name: 'platform-app' });
    expect(first.resources.find((line) => line['resource'] === 'application-secret')).toMatchObject(
      { scope: 'owned', action: 'created', fields: 'platform-app' },
    );
    const own = fake.state.applicationSecrets.find((secret) => secret.applicationId === made.id);
    const credentials = JSON.parse(readFileSync(file, 'utf8')) as {
      application: { clientId: string; clientSecret: string };
    };
    expect(credentials.application).toEqual({ clientId: made.id, clientSecret: own?.value });
    expect(credentials.application.clientSecret).not.toBe(OWNERS_SECRET);
    expect(first.text.join('\n')).not.toContain(OWNERS_SECRET);

    const writesBefore = writes().length;
    const second = await provisionWith(sharedSettings({ IDP_CREDENTIALS_FILE: file }));

    expect(second.code).toBe(EXIT_DONE);
    expect(writes()).toHaveLength(writesBefore);
    expect(second.actions).toMatchObject({
      application: 'unchanged',
      'application-secret': 'unchanged',
      webhook: 'unchanged',
    });
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(credentials);
  });

  test('a dry run reports the secret it would make and writes nothing', async () => {
    const dry = await provisionWith(sharedSettings(), ['--dry-run']);

    expect(dry.code).toBe(EXIT_DONE);
    expect(sentWrites()).toEqual([]);
    expect(dry.actions).toMatchObject({ application: 'created', 'application-secret': 'created' });
  });
});
