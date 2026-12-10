/**
 * A stand-in for the identity provider's Management API, for the tests of this workspace.
 *
 * It keeps its state in memory and answers the requests the provisioning script sends. Where the script
 * depends on a rule of the provider, the stand-in applies the same rule, as read from the provider's API
 * description and source on 2026-11-25:
 *
 * - every `/api` request needs a bearer token from `/oidc/token`, which is issued for client credentials
 *   and the Management API's resource only;
 * - one email connector at most, and the SMTP connector needs its four templates;
 * - sign-in by verification code is refused while no email connector exists;
 * - hiding the provider's mark is refused, as on a self-hosted instance without a licence, unless the test
 *   asks otherwise;
 * - a write to the sign-in experience replaces each top-level field it names as a whole;
 * - the applications and the webhooks are paged, twenty items a page unless the request says otherwise
 *   (the API description gives `page` and `page_size` for these two collections);
 * - an application's named secrets are listed with their values by `GET /api/applications/{id}/secrets`,
 *   and one is made by `POST` there with a name, answered 201 with its value (read at 1.46.0 on
 *   2026-12-08, `core/src/routes/applications/application-secret.ts`);
 * - from 1.46.0 the application's own secret is internal and no answer carries it, when the test asks for
 *   that provider.
 *
 * A second secret under a name the application's secrets already hold is refused with 422; the error code
 * is the stand-in's.
 *
 * One rule is the stand-in's own, to hold the script to its order: the bot check cannot be switched on
 * before its provider is set. Whether the provider itself refuses that order was not read from its source.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

type Json = Record<string, unknown>;

export const MANAGEMENT = {
  appId: 'management-app',
  appSecret: 'management-secret-4X',
  resource: 'https://default.logto.app/api',
} as const;

const SMTP_CONNECTOR_ID = 'simple-mail-transfer-protocol';
const REQUIRED_TEMPLATES = ['Register', 'SignIn', 'ForgotPassword', 'Generic'];

export interface FakeConnector {
  id: string;
  connectorId: string;
  type: string;
  config: Json;
}

export interface FakeApplication {
  id: string;
  name: string;
  secret: string;
  description: string | null;
  type: string;
  oidcClientMetadata: Json;
  customData: Json;
  isThirdParty: boolean;
}

export interface FakeApplicationSecret {
  applicationId: string;
  name: string;
  value: string;
  createdAt: number;
  expiresAt: number | null;
}

export interface FakeHook {
  id: string;
  name: string;
  events: unknown;
  config: Json;
  signingKey: string;
  enabled: boolean;
}

export interface FakeState {
  connectors: FakeConnector[];
  emailTemplates: { id: string; languageTag: string; templateType: string; details: Json }[];
  applications: FakeApplication[];
  applicationSecrets: FakeApplicationSecret[];
  botCheck: { id: string; config: Json } | null;
  signInExperience: Json;
  hooks: FakeHook[];
}

export interface RecordedRequest {
  method: string;
  path: string;
}

export interface FakeManagementApi {
  endpoint: string;
  state: FakeState;
  /** Every request received, in order, with its query string removed. */
  requests: RecordedRequest[];
  /** The requests that write: POST, PATCH and PUT under `/api`. */
  writes(): RecordedRequest[];
  /** Answers every later `/api` request with this status; null restores normal service. */
  failWith(status: number | null): void;
  /** Answers GET requests for `path` with `body` instead of the state. */
  answerWith(path: string, body: unknown): void;
  /** Accepts every later `/api` request and never answers it. */
  stall(): void;
  close(): Promise<void>;
}

export interface FakeOptions {
  /** True for a provider whose licence lets the mark be hidden. */
  allowHidingMark?: boolean;
  /** True for a provider that answers an application without its own secret, as 1.46.0 does. */
  withholdApplicationSecret?: boolean;
}

function isJson(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    request.on('error', reject);
  });
}

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
}

function freshSignInExperience(): Json {
  return {
    signInMode: 'SignInAndRegister',
    signUp: { identifiers: ['username'], password: true, verify: false, secondaryIdentifiers: [] },
    signIn: {
      methods: [
        {
          identifier: 'username',
          password: true,
          verificationCode: false,
          isPasswordPrimary: true,
        },
      ],
    },
    socialSignInConnectorTargets: [],
    passkeySignIn: {},
    mfa: { factors: [], policy: 'UserControlled' },
    adaptiveMfa: { enabled: false },
    captchaPolicy: {},
    sentinelPolicy: {},
    verificationCodePolicy: {},
    emailBlocklistPolicy: {},
    termsOfUseUrl: null,
    privacyPolicyUrl: null,
    agreeToTermsPolicy: 'Automatic',
    languageInfo: { autoDetect: true, fallbackLanguage: 'en' },
    branding: {},
    color: { primaryColor: '#6139F6', isDarkModeEnabled: true, darkPrimaryColor: '#8768F8' },
    hideLogtoBranding: false,
  };
}

export async function startFakeManagementApi(
  options: FakeOptions = {},
): Promise<FakeManagementApi> {
  const state: FakeState = {
    connectors: [],
    emailTemplates: [],
    applications: [],
    applicationSecrets: [],
    botCheck: null,
    signInExperience: freshSignInExperience(),
    hooks: [],
  };
  const requests: RecordedRequest[] = [];
  const tokens = new Set<string>();
  const overrides = new Map<string, unknown>();
  let failure: number | null = null;
  let stalled = false;
  let counter = 0;
  const next = (prefix: string): string => {
    counter += 1;
    return `${prefix}-${counter}`;
  };

  function token(request: IncomingMessage, form: URLSearchParams): [number, unknown] {
    const header = request.headers.authorization ?? '';
    const [id, secret] = Buffer.from(header.replace(/^Basic /, ''), 'base64')
      .toString('utf8')
      .split(':')
      .map((part) => decodeURIComponent(part));
    const valid =
      header.startsWith('Basic ') &&
      id === MANAGEMENT.appId &&
      secret === MANAGEMENT.appSecret &&
      form.get('grant_type') === 'client_credentials' &&
      form.get('resource') === MANAGEMENT.resource &&
      form.get('scope') === 'all';
    if (!valid) return [401, { error: 'invalid_client' }];
    const issued = next('access-token');
    tokens.add(issued);
    return [200, { access_token: issued, expires_in: 3600, token_type: 'Bearer', scope: 'all' }];
  }

  function page<Item>(items: Item[], query: URLSearchParams): Item[] {
    const size = Number(query.get('page_size') ?? '20');
    const number = Number(query.get('page') ?? '1');
    return items.slice((number - 1) * size, number * size);
  }

  /** An application as the provider answers it. */
  function present(application: FakeApplication): Json {
    const answered: Json = { ...application };
    if (options.withholdApplicationSecret === true) delete answered['secret'];
    return answered;
  }

  function createApplicationSecret(id: string | undefined, body: Json): [number, unknown] {
    if (id === undefined || !state.applications.some((candidate) => candidate.id === id)) {
      return [404, { code: 'entity.not_found' }];
    }
    const name = body['name'];
    if (typeof name !== 'string' || name === '') return [400, { code: 'request.invalid_input' }];
    const taken = state.applicationSecrets.some(
      (secret) => secret.applicationId === id && secret.name === name,
    );
    if (taken) return [422, { code: 'stand_in.secret_name_taken' }];
    const secret: FakeApplicationSecret = {
      applicationId: id,
      name,
      value: next('named-secret'),
      createdAt: Date.now(),
      expiresAt: typeof body['expiresAt'] === 'number' ? body['expiresAt'] : null,
    };
    state.applicationSecrets.push(secret);
    return [201, secret];
  }

  function hasEmailConnector(): boolean {
    return state.connectors.some((connector) => connector.type === 'Email');
  }

  function patchSignInExperience(body: Json): [number, unknown] {
    if (body['hideLogtoBranding'] === true && options.allowHidingMark !== true) {
      return [400, { code: 'request.invalid_input' }];
    }
    const methods = isJson(body['signIn']) ? body['signIn']['methods'] : undefined;
    const usesCode =
      Array.isArray(methods) &&
      methods.some((method) => isJson(method) && method['verificationCode'] === true);
    if (usesCode && !hasEmailConnector()) {
      return [422, { code: 'sign_in_experiences.enabled_connector_not_found' }];
    }
    const botCheckOn = isJson(body['captchaPolicy']) && body['captchaPolicy']['enabled'] === true;
    if (botCheckOn && state.botCheck === null) {
      return [422, { code: 'sign_in_experiences.captcha_provider_not_set' }];
    }
    Object.assign(state.signInExperience, body);
    return [200, state.signInExperience];
  }

  function createConnector(body: Json): [number, unknown] {
    const config = isJson(body['config']) ? body['config'] : {};
    const templates = Array.isArray(config['templates']) ? config['templates'] : [];
    const kinds = templates.map((template) => (isJson(template) ? template['usageType'] : null));
    const complete =
      body['connectorId'] === SMTP_CONNECTOR_ID &&
      typeof config['host'] === 'string' &&
      typeof config['port'] === 'number' &&
      isJson(config['auth']) &&
      typeof config['fromEmail'] === 'string' &&
      REQUIRED_TEMPLATES.every((kind) => kinds.includes(kind));
    if (!complete) return [400, { code: 'connector.invalid_config' }];
    if (hasEmailConnector()) return [422, { code: 'connector.multiple_instances_not_supported' }];
    const connector = {
      id: next('connector'),
      connectorId: SMTP_CONNECTOR_ID,
      type: 'Email',
      config,
    };
    state.connectors.push(connector);
    return [200, connector];
  }

  function route(
    method: string,
    path: string,
    query: URLSearchParams,
    body: Json,
  ): [number, unknown] {
    const override = method === 'GET' ? overrides.get(path) : undefined;
    if (override !== undefined) return [200, override];

    const [, , collection, id, member] = path.split('/');
    const notFound: [number, unknown] = [404, { code: 'entity.not_found' }];

    switch (
      `${method} /api/${collection ?? ''}${id === undefined ? '' : '/:id'}${member === undefined ? '' : `/${member}`}`
    ) {
      case 'GET /api/connectors':
        return [200, state.connectors];
      case 'POST /api/connectors':
        return createConnector(body);
      case 'PATCH /api/connectors/:id': {
        const connector = state.connectors.find((candidate) => candidate.id === id);
        if (!connector) return notFound;
        if (isJson(body['config'])) connector.config = body['config'];
        return [200, connector];
      }

      case 'GET /api/email-templates':
        return [200, state.emailTemplates];
      case 'PUT /api/email-templates': {
        const templates = Array.isArray(body['templates']) ? body['templates'] : [];
        for (const template of templates) {
          if (!isJson(template) || !isJson(template['details'])) {
            return [400, { code: 'request.invalid_input' }];
          }
          const languageTag = String(template['languageTag']);
          const templateType = String(template['templateType']);
          const held = state.emailTemplates.find(
            (candidate) =>
              candidate.languageTag === languageTag && candidate.templateType === templateType,
          );
          if (held) held.details = template['details'];
          else {
            state.emailTemplates.push({
              id: next('template'),
              languageTag,
              templateType,
              details: template['details'],
            });
          }
        }
        return [200, state.emailTemplates];
      }

      case 'GET /api/applications': {
        const types = query.getAll('types');
        const matching = state.applications.filter(
          (application) => types.length === 0 || types.includes(application.type),
        );
        return [200, page(matching, query).map(present)];
      }
      case 'POST /api/applications': {
        if (typeof body['name'] !== 'string' || typeof body['type'] !== 'string') {
          return [400, { code: 'request.invalid_input' }];
        }
        const application: FakeApplication = {
          id: next('application'),
          name: body['name'],
          secret: next('application-secret'),
          description: typeof body['description'] === 'string' ? body['description'] : null,
          type: body['type'],
          oidcClientMetadata: isJson(body['oidcClientMetadata']) ? body['oidcClientMetadata'] : {},
          customData: isJson(body['customData']) ? body['customData'] : {},
          isThirdParty: body['isThirdParty'] === true,
        };
        state.applications.push(application);
        return [200, present(application)];
      }
      case 'PATCH /api/applications/:id': {
        const application = state.applications.find((candidate) => candidate.id === id);
        if (!application) return notFound;
        if (typeof body['name'] === 'string') application.name = body['name'];
        if (typeof body['description'] === 'string') application.description = body['description'];
        if (isJson(body['oidcClientMetadata'])) {
          application.oidcClientMetadata = body['oidcClientMetadata'];
        }
        return [200, present(application)];
      }
      case 'GET /api/applications/:id/secrets':
        if (!state.applications.some((candidate) => candidate.id === id)) return notFound;
        return [200, state.applicationSecrets.filter((secret) => secret.applicationId === id)];
      case 'POST /api/applications/:id/secrets':
        return createApplicationSecret(id, body);

      case 'GET /api/captcha-provider':
        return state.botCheck === null ? notFound : [200, state.botCheck];
      case 'PUT /api/captcha-provider': {
        if (!isJson(body['config'])) return [400, { code: 'request.invalid_input' }];
        state.botCheck = { id: state.botCheck?.id ?? next('captcha'), config: body['config'] };
        return [200, state.botCheck];
      }

      case 'GET /api/sign-in-exp':
        return [200, state.signInExperience];
      case 'PATCH /api/sign-in-exp':
        return patchSignInExperience(body);

      case 'GET /api/hooks':
        return [200, page(state.hooks, query)];
      case 'POST /api/hooks': {
        if (typeof body['name'] !== 'string' || !isJson(body['config'])) {
          return [400, { code: 'request.invalid_input' }];
        }
        const hook: FakeHook = {
          id: next('hook'),
          name: body['name'],
          events: body['events'],
          config: body['config'],
          signingKey: next('signing-key'),
          enabled: body['enabled'] !== false,
        };
        state.hooks.push(hook);
        return [200, hook];
      }
      case 'PATCH /api/hooks/:id': {
        const hook = state.hooks.find((candidate) => candidate.id === id);
        if (!hook) return notFound;
        if (body['events'] !== undefined) hook.events = body['events'];
        if (isJson(body['config'])) hook.config = body['config'];
        if (typeof body['enabled'] === 'boolean') hook.enabled = body['enabled'];
        return [200, hook];
      }

      default:
        return notFound;
    }
  }

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', 'http://stand-in');
    const method = request.method ?? 'GET';
    requests.push({ method, path: url.pathname });
    const raw = await readBody(request);

    if (method === 'POST' && url.pathname === '/oidc/token') {
      send(response, ...token(request, new URLSearchParams(raw)));
      return;
    }
    const bearer = (request.headers.authorization ?? '').replace(/^Bearer /, '');
    if (!tokens.has(bearer)) {
      send(response, 401, { code: 'auth.unauthorized' });
      return;
    }
    if (stalled) return;
    if (failure !== null) {
      send(response, failure, { code: 'stand_in.failure' });
      return;
    }
    const parsed: unknown = raw === '' ? {} : JSON.parse(raw);
    send(response, ...route(method, url.pathname, url.searchParams, isJson(parsed) ? parsed : {}));
  }

  const server = createServer((request, response) => {
    handle(request, response).catch(() => {
      send(response, 500, { code: 'stand_in.crashed' });
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;

  return {
    endpoint: `http://127.0.0.1:${port}`,
    state,
    requests,
    writes: () =>
      requests.filter(
        (request) =>
          request.path.startsWith('/api/') && ['POST', 'PATCH', 'PUT'].includes(request.method),
      ),
    failWith(status) {
      failure = status;
    },
    answerWith(path, body) {
      overrides.set(path, body);
    },
    stall() {
      stalled = true;
    },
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
