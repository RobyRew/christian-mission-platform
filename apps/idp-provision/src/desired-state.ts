import { IDENTITY_PATHS, LEGAL_PATHS, urlAt } from '@platform/core/identity';

import blockedEmailDomains from './blocked-email-domains.json' with { type: 'json' };
import { type EmailTemplate, emailTemplates, FALLBACK_LANGUAGE } from './email-templates.ts';
import type { Settings } from './settings.ts';

/** The provider's name for its SMTP connector. */
export const SMTP_CONNECTOR_ID = 'simple-mail-transfer-protocol';

/** How the script recognises, on a later run, the application it created. Stored in its custom data. */
export const APPLICATION_KEY = 'app';

/** The webhook is found again by this name. */
export const WEBHOOK_NAME = 'platform-user-events';

/** Minutes a verification code stays valid. The email templates state the same figure. */
const CODE_VALIDITY_MINUTES = 10;

export interface DesiredState {
  connector: {
    connectorId: typeof SMTP_CONNECTOR_ID;
    config: Record<string, unknown>;
  };
  emailTemplates: EmailTemplate[];
  application: {
    name: string;
    description: string;
    redirectUris: string[];
    postLogoutRedirectUris: string[];
  };
  botCheck: {
    type: 'Turnstile';
    siteKey: string;
    secretKey: string;
  };
  /**
   * The part of the provider's sign-in experience this script owns, in the provider's own field names.
   * Fields that are not listed here are left as the provider has them. `branding` is always listed, and is
   * empty when the deployment sets no logo.
   */
  signInExperience: Record<string, unknown> & { branding: Record<string, unknown> };
  /** Whether the provider's own mark is hidden on the sign-in pages. Written last (see reconcile.ts). */
  hideProviderMark: boolean;
  webhook: {
    name: string;
    events: string[];
    url: string;
  };
}

/** `"Name" <address>`, with the characters that would end the quoted name removed from it. */
function sender(name: string, address: string): string {
  const safe = name
    .replace(/["\\<>\r\n]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return `"${safe}" <${address}>`;
}

/** What the provider must hold for this deployment. A pure function of the settings. */
export function desiredState(settings: Settings): DesiredState {
  const templates = emailTemplates(settings.organisationName);

  return {
    connector: {
      connectorId: SMTP_CONNECTOR_ID,
      config: {
        host: settings.smtp.host,
        port: settings.smtp.port,
        secure: settings.smtp.secure,
        // A connection that does not start encrypted must upgrade before the account's password is sent:
        // without this the mail library carries on in clear text when the server offers no upgrade.
        requireTLS: !settings.smtp.secure,
        auth: { user: settings.smtp.user, pass: settings.smtp.password },
        fromEmail: sender(settings.organisationName, settings.smtp.from),
        ...(settings.smtp.replyTo === null ? {} : { replyTo: settings.smtp.replyTo }),
        // The connector's own templates are what the provider sends when no localised one matches.
        templates: templates
          .filter((template) => template.languageTag === FALLBACK_LANGUAGE)
          .map((template) => ({
            usageType: template.templateType,
            contentType: 'text/html',
            subject: template.subject,
            content: template.content,
          })),
      },
    },

    emailTemplates: templates,

    application: {
      name: `${settings.organisationName} — application`,
      description: 'Applications, portal and administration. Managed by the provisioning script.',
      redirectUris: [urlAt(settings.appOrigin, IDENTITY_PATHS.callback)],
      postLogoutRedirectUris: [urlAt(settings.appOrigin, IDENTITY_PATHS.afterSignOut)],
    },

    botCheck: {
      type: 'Turnstile',
      siteKey: settings.botCheck.siteKey,
      secretKey: settings.botCheck.secretKey,
    },

    signInExperience: {
      // Whoever verifies an email has an account: registering and signing in are one flow.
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
      passkeySignIn: { enabled: true, showPasskeyButton: true, allowAutofill: true },

      // Second factors are offered to every account and required of none by the provider: the platform
      // requires them of staff (docs/plan/03-data-and-permissions.md §4).
      mfa: { factors: ['Totp', 'WebAuthn', 'BackupCode'], policy: 'NoPrompt' },
      adaptiveMfa: { enabled: false },

      captchaPolicy: { enabled: true },
      // Five failed attempts lock an identifier for fifteen minutes.
      sentinelPolicy: { maxAttempts: 5, lockoutDuration: 15 },
      verificationCodePolicy: {
        expirationDuration: CODE_VALIDITY_MINUTES * 60,
        maxRetryAttempts: 5,
      },
      emailBlocklistPolicy: {
        blockSubaddressing: false,
        customBlocklist: blockedEmailDomains.map((domain) => `@${domain}`),
      },

      termsOfUseUrl: urlAt(settings.webOrigin, LEGAL_PATHS.terms),
      privacyPolicyUrl: urlAt(settings.webOrigin, LEGAL_PATHS.privacy),
      agreeToTermsPolicy: 'Automatic',
      languageInfo: { autoDetect: true, fallbackLanguage: FALLBACK_LANGUAGE },

      branding: settings.branding.logoUrl === null ? {} : { logoUrl: settings.branding.logoUrl },
      color: {
        primaryColor: settings.branding.primaryColor,
        isDarkModeEnabled: false,
        darkPrimaryColor: settings.branding.primaryColor,
      },
    },

    hideProviderMark: settings.branding.hideProviderMark,

    webhook: {
      name: WEBHOOK_NAME,
      events: ['User.Deleted', 'User.SuspensionStatus.Updated', 'User.Data.Updated'],
      url: urlAt(settings.appOrigin, IDENTITY_PATHS.webhook),
    },
  };
}
