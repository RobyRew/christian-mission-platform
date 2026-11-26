/**
 * The emails the identity provider sends with a verification code, in the three languages of the platform.
 *
 * They are plain on purpose: one column of text that inherits the mail client's own colours, so it reads in
 * light and in dark mode. `{{code}}` is filled in by the provider. No subject carries the code
 * (docs/plan/04-security-privacy.md §4.9).
 */

/** The kinds of message the provider's SMTP connector requires. */
export const TEMPLATE_TYPES = ['SignIn', 'Register', 'ForgotPassword', 'Generic'] as const;
export type TemplateType = (typeof TEMPLATE_TYPES)[number];

/** Language tags as the provider names them. */
export const TEMPLATE_LANGUAGES = ['en', 'ro-RO', 'es'] as const;
export type TemplateLanguage = (typeof TEMPLATE_LANGUAGES)[number];

/** The language the provider falls back to, and the one the connector's own templates are written in. */
export const FALLBACK_LANGUAGE: TemplateLanguage = 'en';

export interface EmailTemplate {
  languageTag: TemplateLanguage;
  templateType: TemplateType;
  subject: string;
  /** An HTML document. */
  content: string;
}

interface Wording {
  /** `{organisation}` stands for the organisation's name. */
  subject: string;
  /** The sentence above the code. */
  lead: string;
}

/** The sentence under the code. The validity matches the sign-in experience (see desired-state.ts). */
const NOTE: Record<TemplateLanguage, string> = {
  en: 'It is valid for 10 minutes. If you did not ask for it, you can ignore this email.',
  'ro-RO': 'Este valabil 10 minute. Dacă nu l-ai cerut tu, poți ignora acest email.',
  es: 'Es válido durante 10 minutos. Si no lo has pedido, puedes ignorar este correo.',
};

const VERIFICATION: Record<TemplateLanguage, Wording> = {
  en: {
    subject: 'Your verification code for {organisation}',
    lead: 'Your verification code is:',
  },
  'ro-RO': {
    subject: 'Codul tău de verificare pentru {organisation}',
    lead: 'Codul tău de verificare este:',
  },
  es: {
    subject: 'Tu código de verificación para {organisation}',
    lead: 'Tu código de verificación es:',
  },
};

const WORDING: Record<TemplateLanguage, Record<TemplateType, Wording>> = {
  en: {
    SignIn: { subject: 'Your sign-in code for {organisation}', lead: 'Your sign-in code is:' },
    Register: {
      subject: 'Confirm your email for {organisation}',
      lead: 'Your confirmation code is:',
    },
    ForgotPassword: VERIFICATION.en,
    Generic: VERIFICATION.en,
  },
  'ro-RO': {
    SignIn: {
      subject: 'Codul tău de autentificare pentru {organisation}',
      lead: 'Codul tău de autentificare este:',
    },
    Register: {
      subject: 'Confirmă-ți adresa de email pentru {organisation}',
      lead: 'Codul tău de confirmare este:',
    },
    ForgotPassword: VERIFICATION['ro-RO'],
    Generic: VERIFICATION['ro-RO'],
  },
  es: {
    SignIn: {
      subject: 'Tu código de acceso para {organisation}',
      lead: 'Tu código de acceso es:',
    },
    Register: {
      subject: 'Confirma tu correo para {organisation}',
      lead: 'Tu código de confirmación es:',
    },
    ForgotPassword: VERIFICATION.es,
    Generic: VERIFICATION.es,
  },
};

/** The `lang` attribute of the document: the provider's tag for Romanian carries a region, HTML needs none. */
const HTML_LANGUAGE: Record<TemplateLanguage, string> = { en: 'en', 'ro-RO': 'ro', es: 'es' };

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** A subject is one line of plain text: a line break in the organisation's name must not start a header. */
function singleLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function render(
  language: TemplateLanguage,
  type: TemplateType,
  organisationName: string,
): EmailTemplate {
  const wording = WORDING[language][type];
  const organisation = singleLine(organisationName);
  // A function, so that `$&` and the like in a name are text and not replacement patterns.
  const subject = wording.subject.replace('{organisation}', () => organisation);
  // theme-lint-allow-start: an email is not a page of the platform, and mail clients read neither custom
  // properties nor the theme attribute, so its sizes are written out here.
  const content = [
    '<!doctype html>',
    `<html lang="${HTML_LANGUAGE[language]}">`,
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(subject)}</title>`,
    '</head>',
    `<body style="margin:0;padding:24px;font-family:${FONT};font-size:16px;line-height:1.5">`,
    `<p style="margin:0 0 16px">${escapeHtml(wording.lead)}</p>`,
    '<p style="margin:0 0 16px;font-size:32px;font-weight:600;letter-spacing:0.12em">{{code}}</p>',
    `<p style="margin:0 0 24px">${escapeHtml(NOTE[language])}</p>`,
    `<p style="margin:0;font-size:14px">${escapeHtml(organisation)}</p>`,
    '</body>',
    '</html>',
  ].join('\n');
  // theme-lint-allow-end
  return { languageTag: language, templateType: type, subject, content };
}

/** Every template: each required kind in each language, signed with the organisation's name. */
export function emailTemplates(organisationName: string): EmailTemplate[] {
  return TEMPLATE_LANGUAGES.flatMap((language) =>
    TEMPLATE_TYPES.map((type) => render(language, type, organisationName)),
  );
}
