import { z } from 'zod';

import { APPLICATION_KEY, type DesiredState } from './desired-state.ts';
import { differingKeys, pick, satisfies } from './differences.ts';
import { expectShape, type ManagementApi, ProviderError } from './management-api.ts';

/** `refused`: the write was sent and the provider would not take it; it still holds what it held. */
export type Action = 'created' | 'updated' | 'unchanged' | 'refused';

export interface ResourceReport {
  resource: string;
  action: Action;
  /** Names of what differed. Never a value. */
  fields: string[];
}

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

/**
 * The provider is in a state this script will not change on its own.
 * The message is written here, from fixed words: it holds no value read from a setting or an answer.
 */
export class ProvisionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProvisionError';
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

const botCheckShape = z.looseObject({ config: z.record(z.string(), z.unknown()) });

const signInExperienceShape = z.record(z.string(), z.unknown());

const webhookShape = z.looseObject({
  id: z.string(),
  name: z.string(),
  signingKey: z.string(),
});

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
): Promise<ResourceReport> {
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
): Promise<ResourceReport> {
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

async function reconcileApplication(
  { api, dryRun }: Context,
  wanted: DesiredState['application'],
): Promise<{ report: ResourceReport; credentials: Credentials['application'] }> {
  const resource = 'application';
  const path = '/api/applications';
  const listed = await api.list(`${path}?types=Traditional`);
  const applications = expectShape(z.array(applicationShape), listed, 'GET', path);
  const current = applications.find(
    (application) => application.customData?.['platformKey'] === APPLICATION_KEY,
  );

  const settings = {
    name: wanted.name,
    description: wanted.description,
    oidcClientMetadata: {
      redirectUris: wanted.redirectUris,
      postLogoutRedirectUris: wanted.postLogoutRedirectUris,
    },
  };

  if (!current) {
    if (dryRun) return { report: { resource, action: 'created', fields: [] }, credentials: null };
    const created = expectShape(
      applicationShape,
      await api.post(path, {
        ...settings,
        type: 'Traditional',
        // First-party: the provider shows no consent screen for the organisation's own application.
        isThirdParty: false,
        customData: { platformKey: APPLICATION_KEY },
      }),
      'POST',
      path,
    );
    return {
      report: { resource, action: 'created', fields: [] },
      credentials: { clientId: created.id, clientSecret: created.secret ?? null },
    };
  }

  if (current.isThirdParty === true) {
    throw new ProvisionError(
      'the application is registered as third-party at the provider, which cannot be changed; remove it there, then run again',
    );
  }
  const credentials = { clientId: current.id, clientSecret: current.secret ?? null };
  const fields = differingKeys(current, settings);
  if (fields.length === 0)
    return { report: { resource, action: 'unchanged', fields }, credentials };
  if (!dryRun) await api.patch(`${path}/${current.id}`, pick(settings, fields));
  return { report: { resource, action: 'updated', fields }, credentials };
}

async function reconcileBotCheck(
  { api, dryRun }: Context,
  wanted: DesiredState['botCheck'],
): Promise<ResourceReport> {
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
): Promise<ResourceReport> {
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

async function reconcileWebhook(
  { api, dryRun }: Context,
  wanted: DesiredState['webhook'],
): Promise<{ report: ResourceReport; credentials: Credentials['webhook'] }> {
  const resource = 'webhook';
  const path = '/api/hooks';
  const hooks = expectShape(z.array(webhookShape), await api.list(path), 'GET', path);
  const current = hooks.find((hook) => hook.name === wanted.name);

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
): Promise<{ report: ResourceReport; refusal: string | null }> {
  const resource = 'provider-mark';
  const path = '/api/sign-in-exp';
  const current = expectShape(signInExperienceShape, await api.get(path), 'GET', path);

  if (satisfies(current['hideLogtoBranding'], hidden)) {
    return { report: { resource, action: 'unchanged', fields: [] }, refusal: null };
  }
  const report: ResourceReport = { resource, action: 'updated', fields: ['hideLogtoBranding'] };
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
  const application = await reconcileApplication(context, wanted.application);
  const botCheck = await reconcileBotCheck(context, wanted.botCheck);
  const signInExperience = await reconcileSignInExperience(context, wanted.signInExperience);
  const webhook = await reconcileWebhook(context, wanted.webhook);
  const mark = await reconcileProviderMark(context, wanted.hideProviderMark);

  return {
    reports: [
      connector,
      templates,
      application.report,
      botCheck,
      signInExperience,
      webhook.report,
      mark.report,
    ],
    credentials: { application: application.credentials, webhook: webhook.credentials },
    refusal: mark.refusal,
  };
}
