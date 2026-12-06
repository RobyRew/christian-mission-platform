/**
 * The provider's code emails on the platform's layout (docs/slices/P1-14.md, decision 14, acceptance tests
 * 13 and 14).
 */
import assert from 'node:assert';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { LAYOUT_COLOURS } from '@platform/email/layout';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { desiredState } from './desired-state.ts';
import { emailTemplates, TEMPLATE_LANGUAGES, TEMPLATE_TYPES } from './email-templates.ts';
import { loadSettings } from './settings.ts';

const ORGANISATION = 'Example Missions';
const templates = emailTemplates(ORGANISATION);
const allowed = new Set(Object.values(LAYOUT_COLOURS).map((colour) => colour.toLowerCase()));

/** The footer the layout writes in each language (email.footer.automatic). */
const FOOTERS = {
  en: `This message was sent by ${ORGANISATION}.`,
  'ro-RO': `Acest mesaj a fost trimis de ${ORGANISATION}.`,
  es: `Este mensaje lo ha enviado ${ORGANISATION}.`,
} as const;

describe('13. emailTemplates on the layout', () => {
  test('13. gives the four types in the three languages, once each', () => {
    expect([...TEMPLATE_TYPES]).toEqual(['SignIn', 'Register', 'ForgotPassword', 'Generic']);
    expect([...TEMPLATE_LANGUAGES]).toEqual(['en', 'ro-RO', 'es']);
    const keys = templates.map((template) => `${template.languageTag}/${template.templateType}`);
    expect(keys).toHaveLength(12);
    expect(new Set(keys).size).toBe(12);
  });

  test.each(
    templates.map((template) => [template.languageTag, template.templateType, template] as const),
  )(
    '13. %s %s is built by the layout with {{code}} once in a row of its own',
    (language, _type, template) => {
      const { content, subject } = template;
      expect(content.split('{{code}}')).toHaveLength(2);
      expect(subject).not.toContain('{{code}}');
      expect(subject).not.toContain('{{');

      // The layout's marks: one table of 600 px, a light colour scheme, the layout's colours only.
      expect(content.match(/<table\b/g) ?? []).toHaveLength(1);
      expect(content).toMatch(/<table\b[^>]*width\s*[=:]\s*"?600(px)?/);
      expect(content).toMatch(/<meta\s+name="color-scheme"\s+content="light"/);
      const colours = (content.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).map((colour) =>
        colour.toLowerCase(),
      );
      expect(colours.length).toBeGreaterThan(0);
      for (const colour of colours) expect(allowed.has(colour), colour).toBe(true);
      expect(content).not.toMatch(/<style\b/i);
      expect(content).not.toMatch(/<img\b/i);
      expect(content).toContain(FOOTERS[language]);

      // No action and no footer link.
      expect(content).not.toMatch(/<a\b/);

      const row = content.split(/(?=<tr\b)/).find((part) => part.includes('{{code}}'));
      expect(row).toBeDefined();
      expect((row ?? '').replace(/<[^>]*>/g, '').trim()).toBe('{{code}}');
    },
  );

  test('13. keeps the subjects and the validity note of P0-05', () => {
    const subject = (tag: string, type: string): string =>
      templates.find((template) => template.languageTag === tag && template.templateType === type)
        ?.subject ?? '';
    expect(subject('en', 'SignIn')).toBe('Your sign-in code for Example Missions');
    expect(subject('ro-RO', 'SignIn')).toBe('Codul tău de autentificare pentru Example Missions');
    expect(subject('es', 'Register')).toBe('Confirma tu correo para Example Missions');
    for (const template of templates) expect(template.content).toMatch(/\b10 minut/);
  });

  test('13. the desired state carries the new contents', () => {
    const settings = loadSettings({
      IDP_ENDPOINT: 'https://auth.example.org',
      IDP_MANAGEMENT_APP_ID: 'management-app',
      IDP_MANAGEMENT_APP_SECRET: 'management-secret',
      APP_ORIGIN: 'https://app.example.org',
      WEB_ORIGIN: 'https://example.org',
      ORG_NAME: ORGANISATION,
      IDP_PRIMARY_COLOR: '#d9541e',
      IDP_SMTP_HOST: 'smtp.example.org',
      IDP_SMTP_PORT: '465',
      IDP_SMTP_SECURE: 'true',
      IDP_SMTP_USER: 'mailer',
      IDP_SMTP_PASSWORD: 'smtp-password',
      IDP_MAIL_FROM: 'missions@example.org',
      IDP_TURNSTILE_SITE_KEY: 'site-key',
      IDP_TURNSTILE_SECRET_KEY: 'turnstile-secret',
    });
    assert(settings.instance === 'own');
    const state = desiredState(settings);
    expect(state.emailTemplates).toEqual(templates);
  });
});

const PACKAGE = fileURLToPath(new URL('..', import.meta.url));

describe('14. the bundle holds no mail library', () => {
  let outDir = '';

  // Builds the tool with its own Vite config into a directory of its own, so the test reads a bundle of
  // the current sources and never depends on a build run before it.
  beforeAll(async () => {
    outDir = await mkdtemp(join(tmpdir(), 'idp-provision-bundle-'));
    await build({
      root: PACKAGE,
      configFile: join(PACKAGE, 'vite.config.ts'),
      logLevel: 'silent',
      build: { outDir, emptyOutDir: true },
    });
  }, 120_000);

  afterAll(async () => {
    if (outDir !== '') await rm(outDir, { recursive: true, force: true });
  });

  test('14. main.js holds no code of node_modules/nodemailer', async () => {
    const bundle = await readFile(join(outDir, 'main.js'), 'utf8');
    // The bundle is the provisioning tool's: it holds the email templates' type names.
    expect(bundle).toContain('ForgotPassword');
    expect(bundle).not.toMatch(/nodemailer/i);
    expect(bundle).not.toContain('SMTPConnection');
    expect(bundle).not.toContain('smtp-connection');
    expect(bundle).not.toContain('createTransport');
  });
});
