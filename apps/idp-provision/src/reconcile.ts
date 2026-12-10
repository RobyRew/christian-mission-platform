import { z } from 'zod';

import {
  APPLICATION_KEY,
  APPLICATION_ORIGIN_KEY,
  APPLICATION_SECRET_NAME,
  type DesiredState,
  type SharedDesiredState,
} from './desired-state.ts';
import { differingKeys, pick, satisfies } from './differences.ts';
import { expectShape, type ManagementApi, ProviderError } from './management-api.ts';
import { sharedSignInExperience } from './shared.ts';

/** `refused`: the write was sent and the provider would not take it; it still holds what it held. */
export type Action = 'created' | 'updated' | 'unchanged' | 'refused';

/** A resource the script owns: it writes what differs without asking. */
export interface OwnedResourceReport {
  resource: string;
  scope: 'owned';
  action: Action;
  /** Names of what differed. Never a value. */
  fields: string[];
}

/** A field of an instance-wide resource whose value differs from what a run would write. */
export interface InstanceWideFieldReport {
  name: string;
  /** What the provider holds; undefined when it holds nothing under that name. */
  has: unknown;
  wouldWrite: unknown;
  /** The owner listed the field in `--instance-wide`, so the run writes it (a dry run does not). */
  approved: boolean;
}

/**
 * A resource that applies to the whole provider, in shared mode. Only its approved fields are written.
 * Its values hold no secret: the sign-in experience is the only such resource, and the bot check's secret
 * key lives in a provider resource shared mode leaves alone.
 */
export interface InstanceWideResourceReport {
  resource: string;
  scope: 'instance-wide';
  action: Action;
  fields: InstanceWideFieldReport[];
}

export type ResourceReport = OwnedResourceReport | InstanceWideResourceReport;

/** What each step of an owned resource gives back; the scope is added once, in `provision`. */
type OwnedOutcome = Omit<OwnedResourceReport, 'scope'>;

/** What the provider generated and the `app` service needs in its environment. */
export interface Credentials {
  application: { clientId: string; clientSecret: string | null } | null;
  webhook: { signingKey: string } | null;
}

export interface ProvisionResult {
  reports: ResourceReport[];
  credentials: Credentials;
  /**
   * Set when the provider refused one setting after everything else was brought to the wanted state.
   * The words are fixed in this file and hold no value.
   */
  refusal: string | null;
}

/** The kinds of conflict that stop shared mode before any write (ruling 16 of P0-07). */
export type ConflictKind =
  | 'application-other-origin'
  | 'application-other-redirect'
  | 'application-duplicate'
  | 'webhook-other-address'
  | 'webhook-duplicate';

/**
 * The provider is in a state this script will not change on its own.
 * The message is written here, from fixed words: it holds no value read from a setting or an answer.
 */
export class ProvisionError extends Error {
  /** The kind of conflict, when the state is one of those; null for any other. */
  readonly kind: ConflictKind | null;

  constructor(message: string, kind: ConflictKind | null = null) {
    super(message);
    this.name = 'ProvisionError';
    this.kind = kind;
  }
}

interface Context {
  api: ManagementApi;
  /** Compare and report, but send no write. */
  dryRun: boolean;
}

const connectorShape = z.looseObject({
  id: z.string(),
  connectorId: z.string(),
  type: z.string(),
  config: z.record(z.string(), z.unknown()),
});

const templateShape = z.looseObject({
  languageTag: z.string(),
  templateType: z.string(),
  details: z.record(z.string(), z.unknown()),
});

const applicationShape = z.looseObject({
  id: z.string(),
  secret: z.string().optional(),
  isThirdParty: z.boolean().optional(),
  customData: z.record(z.string(), z.unknown()).optional(),
});

/** One of an application's named secrets, as `GET /api/applications/{id}/secrets` lists it. */
const applicationSecretShape = z.looseObject({ name: z.string(), value: z.string() });

const botCheckShape = z.looseObject({ config: z.record(z.string(), z.unknown()) });

const signInExperienceShape = z.record(z.string(), z.unknown());

const webhookShape = z.looseObject({
  id: z.string(),
  name: z.string(),
  signingKey: z.string(),
  config: z.record(z.string(), z.unknown()).optional(),
});

type Application = z.infer<typeof applicationShape>;
type Webhook = z.infer<typeof webhookShape>;

/** True for a value the provider holds and a deployment that no longer sets it would want gone. */
function isSet(value: unknown): boolean {
  return value !== undefined && value !== null && value !== '';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function reconcileConnector(
  { api, dryRun }: Context,
  wanted: DesiredState['connector'],
): Promise<OwnedOutcome> {
  const resource = 'email-connector';
  const path = '/api/connectors';
  const connectors = expectShape(z.array(connectorShape), await api.get(path), 'GET', path);
  const [current, ...others] = connectors.filter((connector) => connector.type === 'Email');

  if (others.length > 0 || (current && current.connectorId !== wanted.connectorId)) {
    throw new ProvisionError(
      'the provider holds an email connector this script did not create; remove it there, then run again',
    );
  }
  if (!current) {
    if (!dryRun) await api.post(path, wanted);
    return { resource, action: 'created', fields: [] };
  }
  const fields = differingKeys(current.config, wanted.config);
  // The reply address is optional. One the deployment no longer sets is still held by the provider, and
  // comparing only what is wanted would not see it.
  if (!('replyTo' in wanted.config) && isSet(current.config['replyTo'])) fields.push('replyTo');
  if (fields.length === 0) return { resource, action: 'unchanged', fields };
  // The provider replaces the whole configuration, so what is not wanted any more goes with it.
  if (!dryRun) await api.patch(`${path}/${current.id}`, { config: wanted.config });
  return { resource, action: 'updated', fields };
}

async function reconcileEmailTemplates(
  { api, dryRun }: Context,
  wanted: DesiredState['emailTemplates'],
): Promise<OwnedOutcome> {
  const resource = 'email-templates';
  const path = '/api/email-templates';
  const current = expectShape(z.array(templateShape), await api.get(path), 'GET', path);

  const payload = wanted.map((template) => ({
    languageTag: template.languageTag,
    templateType: template.templateType,
    details: { subject: template.subject, content: template.content, contentType: 'text/html' },
  }));
  const differing = payload.filter(
    (template) =>
      !current.some(
        (held) =>
          held.languageTag === template.languageTag &&
          held.templateType === template.templateType &&
          satisfies(held.details, template.details),
      ),
  );
  const fields = differing.map((template) => `${template.languageTag}/${template.templateType}`);
  if (fields.length === 0) return { resource, action: 'unchanged', fields };
  if (!dryRun) await api.put(path, { templates: payload });
  return { resource, action: current.length === 0 ? 'created' : 'updated', fields };
}

const APPLICATIONS_PATH = '/api/applications';
const HOOKS_PATH = '/api/hooks';

async function listApplications(api: ManagementApi): Promise<Application[]> {
  const listed = await api.list(`${APPLICATIONS_PATH}?types=Traditional`);
  return expectShape(z.array(applicationShape), listed, 'GET', APPLICATIONS_PATH);
}

async function listWebhooks(api: ManagementApi): Promise<Webhook[]> {
  return expectShape(z.array(webhookShape), await api.list(HOOKS_PATH), 'GET', HOOKS_PATH);
}

function hasPlatformKey(application: Application): boolean {
  return application.customData?.['platformKey'] === APPLICATION_KEY;
}

/** Own mode: the provider is the platform's alone, so the platform's key is enough. */
async function findOwnApplication(api: ManagementApi): Promise<Application | undefined> {
  return (await listApplications(api)).find(hasPlatformKey);
}

/**
 * Shared mode: the application that carries the platform's key and this deployment's origin, or the one
 * an earlier run made before the origin key was written (the platform's key, no origin key, and this
 * deployment's redirect address alone).
 *
 * Any other application with the platform's key is another deployment's, and two that match leave the
 * script no way to tell which is its own: either stops the run, before any write.
 */
async function findSharedApplication(
  api: ManagementApi,
  wanted: SharedDesiredState,
): Promise<Application | undefined> {
  const matching: Application[] = [];
  for (const application of (await listApplications(api)).filter(hasPlatformKey)) {
    const customData = application.customData ?? {};
    if (APPLICATION_ORIGIN_KEY in customData) {
      if (customData[APPLICATION_ORIGIN_KEY] !== wanted.origin) {
        throw new ProvisionError(
          "the provider holds an application with the platform's key for another origin; it is left as it is and nothing was written",
          'application-other-origin',
        );
      }
    } else if (!satisfies(redirectUrisOf(application), wanted.application.redirectUris)) {
      throw new ProvisionError(
        "the provider holds an application with the platform's key, no origin and another redirect address; it is left as it is and nothing was written",
        'application-other-redirect',
      );
    }
    matching.push(application);
  }
  if (matching.length > 1) {
    throw new ProvisionError(
      "the provider holds more than one application with the platform's key for this origin; remove all but one there, then run again",
      'application-duplicate',
    );
  }
  return matching[0];
}

function redirectUrisOf(application: Application): unknown {
  const metadata = application['oidcClientMetadata'];
  return isRecord(metadata) ? metadata['redirectUris'] : undefined;
}

/**
 * Shared mode: the webhook with the platform's name that points at this deployment's receiver.
 *
 * One with the name that points elsewhere is another deployment's, and two that match leave the script no
 * way to tell which is its own: either stops the run, before any write.
 */
async function findSharedWebhook(
  api: ManagementApi,
  wanted: SharedDesiredState['webhook'],
): Promise<Webhook | undefined> {
  const named = (await listWebhooks(api)).filter((hook) => hook.name === wanted.name);
  if (named.some((hook) => hook.config?.['url'] !== wanted.url)) {
    throw new ProvisionError(
      "the provider holds a webhook with the platform's name and another address; it is left as it is and nothing was written",
      'webhook-other-address',
    );
  }
  if (named.length > 1) {
    throw new ProvisionError(
      "the provider holds more than one webhook with the platform's name and this address; remove all but one there, then run again",
      'webhook-duplicate',
    );
  }
  return named[0];
}

/**
 * Creates the application, or brings the one found to the wanted settings.
 *
 * `customData` is what the application's custom data must hold: the platform's key, and in shared mode
 * the origin. An application found without one of them is given it beside the entries it holds.
 *
 * Gives back the application as the provider answered it, or null when a dry run would create it.
 */
async function reconcileApplication(
  { api, dryRun }: Context,
  wanted: DesiredState['application'],
  current: Application | undefined,
  customData: Record<string, unknown>,
): Promise<{ report: OwnedOutcome; application: Application | null }> {
  const resource = 'application';
  const path = APPLICATIONS_PATH;

  const settings = {
    name: wanted.name,
    description: wanted.description,
    oidcClientMetadata: {
      redirectUris: wanted.redirectUris,
      postLogoutRedirectUris: wanted.postLogoutRedirectUris,
    },
  };

  if (!current) {
    if (dryRun) return { report: { resource, action: 'created', fields: [] }, application: null };
    const created = expectShape(
      applicationShape,
      await api.post(path, {
        ...settings,
        type: 'Traditional',
        // First-party: the provider shows no consent screen for the organisation's own application.
        isThirdParty: false,
        customData,
      }),
      'POST',
      path,
    );
    return { report: { resource, action: 'created', fields: [] }, application: created };
  }

  if (current.isThirdParty === true) {
    throw new ProvisionError(
      'the application is registered as third-party at the provider, which cannot be changed; remove it there, then run again',
    );
  }
  const fields = differingKeys(current, settings);
  const payload = pick(settings, fields);
  if (!satisfies(current.customData, customData)) {
    fields.push('customData');
    payload['customData'] = { ...current.customData, ...customData };
  }
  if (fields.length === 0)
    return { report: { resource, action: 'unchanged', fields }, application: current };
  if (!dryRun) await api.patch(`${path}/${current.id}`, payload);
  return { report: { resource, action: 'updated', fields }, application: current };
}

/**
 * The client secret the `app` service signs in with, as a step of its own after the application's.
 *
 * A provider older than 1.46.0 answers the application with its own secret, which is taken as it is and
 * nothing else is asked. From 1.46.0 that secret is internal and no answer carries it: the application's
 * named secrets are read, the one named `APPLICATION_SECRET_NAME` is taken, and when there is none it is
 * made, a write of an owned resource. Secrets under other names, such as one made by hand in the
 * provider's console, are left as they are.
 *
 * `application` is null when a dry run would create the application, which would then need its secret.
 * The report names the secret by its name, never by its value.
 */
async function reconcileApplicationSecret(
  { api, dryRun }: Context,
  application: Application | null,
): Promise<{ report: OwnedOutcome; credentials: Credentials['application'] }> {
  const resource = 'application-secret';
  const made: OwnedOutcome = { resource, action: 'created', fields: [APPLICATION_SECRET_NAME] };

  if (application === null) return { report: made, credentials: null };
  const clientId = application.id;
  const own = application.secret;
  if (own !== undefined && own !== '') {
    return {
      report: { resource, action: 'unchanged', fields: [] },
      credentials: { clientId, clientSecret: own },
    };
  }

  const path = `${APPLICATIONS_PATH}/${clientId}/secrets`;
  const secrets = expectShape(z.array(applicationSecretShape), await api.get(path), 'GET', path);
  const named = secrets.find((secret) => secret.name === APPLICATION_SECRET_NAME);
  if (named) {
    return {
      report: { resource, action: 'unchanged', fields: [] },
      credentials: { clientId, clientSecret: named.value },
    };
  }
  if (dryRun) return { report: made, credentials: { clientId, clientSecret: null } };
  const created = expectShape(
    applicationSecretShape,
    await api.post(path, { name: APPLICATION_SECRET_NAME }),
    'POST',
    path,
  );
  return { report: made, credentials: { clientId, clientSecret: created.value } };
}

async function reconcileBotCheck(
  { api, dryRun }: Context,
  wanted: DesiredState['botCheck'],
): Promise<OwnedOutcome> {
  const resource = 'bot-check-provider';
  const path = '/api/captcha-provider';
  const answer = await api.find(path);
  const current = answer === null ? null : expectShape(botCheckShape, answer, 'GET', path);

  const fields = current === null ? [] : differingKeys(current.config, wanted);
  if (current !== null && fields.length === 0) return { resource, action: 'unchanged', fields };
  if (!dryRun) await api.put(path, { config: wanted });
  return { resource, action: current === null ? 'created' : 'updated', fields };
}

async function reconcileSignInExperience(
  { api, dryRun }: Context,
  wanted: DesiredState['signInExperience'],
): Promise<OwnedOutcome> {
  const resource = 'sign-in-experience';
  const path = '/api/sign-in-exp';
  const current = expectShape(signInExperienceShape, await api.get(path), 'GET', path);

  const fields = differingKeys(current, wanted);
  // The logo is optional. One the deployment no longer sets is still held by the provider.
  const held = current['branding'];
  const logoIsStale =
    !isSet(wanted.branding['logoUrl']) && isRecord(held) && isSet(held['logoUrl']);
  if (logoIsStale && !fields.includes('branding')) fields.push('branding');

  if (fields.length === 0) return { resource, action: 'unchanged', fields };
  const payload = pick(wanted, fields);
  if (fields.includes('branding')) {
    // The provider replaces `branding` as a whole, and this script owns only the logo in it: the other
    // entries (a favicon, a logo for dark mode) are sent back as the provider holds them.
    const others = Object.entries(isRecord(held) ? held : {}).filter(([key]) => key !== 'logoUrl');
    payload['branding'] = { ...Object.fromEntries(others), ...wanted.branding };
  }
  if (!dryRun) await api.patch(path, payload);
  return { resource, action: 'updated', fields };
}

/**
 * Shared mode's step for the sign-in experience, which applies to every application of the provider.
 *
 * Every considered field whose held value does not satisfy what shared mode would write is reported with
 * both values. Only the fields the owner approved are sent, together, in one request that holds them
 * alone; the provider replaces each field it is sent as a whole, and leaves the others as they are.
 */
async function reconcileSharedSignInExperience(
  { api, dryRun }: Context,
  wanted: SharedDesiredState['signInExperience'],
  approved: ReadonlySet<string>,
): Promise<InstanceWideResourceReport> {
  const resource = 'sign-in-experience';
  const path = '/api/sign-in-exp';
  const current = expectShape(signInExperienceShape, await api.get(path), 'GET', path);
  const merged = sharedSignInExperience(current, wanted);

  const fields = Object.keys(merged)
    .filter((name) => !satisfies(current[name], merged[name]))
    .map((name) => ({
      name,
      has: current[name],
      wouldWrite: merged[name],
      approved: approved.has(name),
    }));
  const writing = fields.filter((field) => field.approved).map((field) => field.name);
  if (writing.length === 0) {
    return { resource, scope: 'instance-wide', action: 'unchanged', fields };
  }
  if (!dryRun) await api.patch(path, pick(merged, writing));
  return { resource, scope: 'instance-wide', action: 'updated', fields };
}

/** Own mode: the provider is the platform's alone, so the platform's name is enough. */
async function findOwnWebhook(
  api: ManagementApi,
  wanted: DesiredState['webhook'],
): Promise<Webhook | undefined> {
  return (await listWebhooks(api)).find((hook) => hook.name === wanted.name);
}

async function reconcileWebhook(
  { api, dryRun }: Context,
  wanted: DesiredState['webhook'],
  current: Webhook | undefined,
): Promise<{ report: OwnedOutcome; credentials: Credentials['webhook'] }> {
  const resource = 'webhook';
  const path = HOOKS_PATH;

  const settings = { events: wanted.events, config: { url: wanted.url }, enabled: true };

  if (!current) {
    if (dryRun) return { report: { resource, action: 'created', fields: [] }, credentials: null };
    const created = expectShape(
      webhookShape,
      await api.post(path, { name: wanted.name, ...settings }),
      'POST',
      path,
    );
    return {
      report: { resource, action: 'created', fields: [] },
      credentials: { signingKey: created.signingKey },
    };
  }

  const credentials = { signingKey: current.signingKey };
  const fields = differingKeys(current, settings);
  if (fields.length === 0)
    return { report: { resource, action: 'unchanged', fields }, credentials };
  if (!dryRun) await api.patch(`${path}/${current.id}`, pick(settings, fields));
  return { report: { resource, action: 'updated', fields }, credentials };
}

/**
 * Shows or hides the provider's own mark on the sign-in pages.
 *
 * It is a step of its own, the last one, and it travels in a request of its own: a self-hosted provider
 * refuses to hide the mark without a licence, and that refusal must neither be mistaken for a fault in
 * another setting nor keep the rest of the configuration from being written.
 */
async function reconcileProviderMark(
  { api, dryRun }: Context,
  hidden: boolean,
): Promise<{ report: OwnedOutcome; refusal: string | null }> {
  const resource = 'provider-mark';
  const path = '/api/sign-in-exp';
  const current = expectShape(signInExperienceShape, await api.get(path), 'GET', path);

  if (satisfies(current['hideLogtoBranding'], hidden)) {
    return { report: { resource, action: 'unchanged', fields: [] }, refusal: null };
  }
  const report: OwnedOutcome = { resource, action: 'updated', fields: ['hideLogtoBranding'] };
  if (dryRun) return { report, refusal: null };
  try {
    await api.patch(path, { hideLogtoBranding: hidden });
    return { report, refusal: null };
  } catch (error) {
    const refused =
      hidden &&
      error instanceof ProviderError &&
      error.status === 400 &&
      error.code === 'request.invalid_input';
    if (!refused) throw error;
    return {
      report: { resource, action: 'refused', fields: ['hideLogtoBranding'] },
      refusal:
        'the provider refused to hide its mark: a self-hosted instance needs a licence that grants it',
    };
  }
}

/**
 * Brings the provider to the wanted state, one resource after the other, writing only what differs.
 *
 * The order is part of the contract. The provider refuses sign-in by verification code while no email
 * connector exists, so the connector comes before the sign-in experience. This script also sets the
 * bot-check provider before it switches the bot check on. The provider's mark comes last, so that a refusal
 * leaves everything else written.
 */
export async function provision(
  api: ManagementApi,
  wanted: DesiredState,
  options: { dryRun: boolean },
): Promise<ProvisionResult> {
  const context: Context = { api, dryRun: options.dryRun };

  const connector = await reconcileConnector(context, wanted.connector);
  const templates = await reconcileEmailTemplates(context, wanted.emailTemplates);
  const application = await reconcileApplication(
    context,
    wanted.application,
    await findOwnApplication(api),
    { platformKey: APPLICATION_KEY },
  );
  const applicationSecret = await reconcileApplicationSecret(context, application.application);
  const botCheck = await reconcileBotCheck(context, wanted.botCheck);
  const signInExperience = await reconcileSignInExperience(context, wanted.signInExperience);
  const webhook = await reconcileWebhook(
    context,
    wanted.webhook,
    await findOwnWebhook(api, wanted.webhook),
  );
  const mark = await reconcileProviderMark(context, wanted.hideProviderMark);

  return {
    reports: [
      connector,
      templates,
      application.report,
      applicationSecret.report,
      botCheck,
      signInExperience,
      webhook.report,
      mark.report,
    ].map((report): OwnedResourceReport => ({ ...report, scope: 'owned' })),
    credentials: { application: applicationSecret.credentials, webhook: webhook.credentials },
    refusal: mark.refusal,
  };
}

/**
 * Shared mode: brings the application and the webhook to the wanted state as own mode does, and writes
 * the sign-in-experience fields listed in `approved` and no other instance-wide field.
 *
 * The application and the webhook are the ones tied to this deployment's origin (ruling 16), and both are
 * looked up before anything is written, so that a conflict over either stops the run with the provider as
 * it was. The application is created with the platform's key and the origin.
 *
 * The email connector and templates, the bot-check provider and the provider's mark are neither read nor
 * written: they serve the owner's other applications too. The writes come in the order the application,
 * its secret, the sign-in experience, the webhook.
 */
export async function provisionShared(
  api: ManagementApi,
  wanted: SharedDesiredState,
  options: { dryRun: boolean; approved: readonly string[] },
): Promise<ProvisionResult> {
  const context: Context = { api, dryRun: options.dryRun };
  const currentApplication = await findSharedApplication(api, wanted);
  const currentWebhook = await findSharedWebhook(api, wanted.webhook);

  const application = await reconcileApplication(context, wanted.application, currentApplication, {
    platformKey: APPLICATION_KEY,
    [APPLICATION_ORIGIN_KEY]: wanted.origin,
  });
  const applicationSecret = await reconcileApplicationSecret(context, application.application);
  const signInExperience = await reconcileSharedSignInExperience(
    context,
    wanted.signInExperience,
    new Set(options.approved),
  );
  const webhook = await reconcileWebhook(context, wanted.webhook, currentWebhook);

  return {
    reports: [
      { ...application.report, scope: 'owned' },
      { ...applicationSecret.report, scope: 'owned' },
      signInExperience,
      { ...webhook.report, scope: 'owned' },
    ],
    credentials: { application: applicationSecret.credentials, webhook: webhook.credentials },
    refusal: null,
  };
}
