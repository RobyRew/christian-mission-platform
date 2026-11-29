import { describe, expect, test } from 'vitest';

import * as module from './email-templates.ts';
import { emailTemplates, TEMPLATE_LANGUAGES, TEMPLATE_TYPES } from './email-templates.ts';

describe('the module', () => {
  test('exports what the tool reads and nothing else (P1-14 ruling 10)', () => {
    expect(Object.keys(module).sort()).toEqual([
      'FALLBACK_LANGUAGE',
      'TEMPLATE_LANGUAGES',
      'TEMPLATE_TYPES',
      'emailTemplates',
    ]);
  });
});

describe('emailTemplates', () => {
  const templates = emailTemplates('Example Missions');

  test('gives every required kind in every language, once', () => {
    const keys = templates.map((template) => `${template.languageTag}/${template.templateType}`);

    expect(keys).toHaveLength(TEMPLATE_LANGUAGES.length * TEMPLATE_TYPES.length);
    expect(new Set(keys).size).toBe(keys.length);
    expect(TEMPLATE_TYPES).toEqual(['SignIn', 'Register', 'ForgotPassword', 'Generic']);
    expect(TEMPLATE_LANGUAGES).toEqual(['en', 'ro-RO', 'es']);
  });

  test('puts the code in the body once and never in the subject', () => {
    for (const template of templates) {
      expect(template.content.split('{{code}}')).toHaveLength(2);
      expect(template.subject).not.toContain('{{');
    }
  });

  test('builds each content on the layout’s column with {{code}} once in a row of its own', () => {
    for (const template of templates) {
      const { content } = template;
      expect(content.split('{{code}}')).toHaveLength(2);
      // The layout's one table of 600 px, centred.
      expect(content.match(/<table\b/g) ?? []).toHaveLength(1);
      expect(content).toMatch(/<table\b[^>]*\bwidth="600"[^>]*\balign="center"/);
      expect(content).toContain('max-width:600px');
      // No action and no footer link.
      expect(content).not.toMatch(/<a\b/);
      const row = content.split(/(?=<tr\b)/).find((part) => part.includes('{{code}}'));
      expect((row ?? '').replace(/<[^>]*>/g, '').trim()).toBe('{{code}}');
    }
  });

  test('signs subject and body with the organisation’s name and leaves no marker unfilled', () => {
    for (const template of templates) {
      expect(template.subject).toContain('Example Missions');
      expect(template.content).toContain('Example Missions');
      expect(`${template.subject}${template.content}`).not.toContain('{organisation}');
    }
  });

  test('states the ten minutes a code is valid, in each language', () => {
    for (const template of templates) expect(template.content).toMatch(/\b10 minut/);
  });

  test('declares the language of each document', () => {
    const language = (tag: string): string[] =>
      templates
        .filter((template) => template.languageTag === tag)
        .map((template) => /<html lang="([^"]+)">/.exec(template.content)?.[1] ?? '');

    expect(new Set(language('en'))).toEqual(new Set(['en']));
    expect(new Set(language('ro-RO'))).toEqual(new Set(['ro']));
    expect(new Set(language('es'))).toEqual(new Set(['es']));
  });

  test('words Romanian and Spanish in their own language', () => {
    const subject = (tag: string, type: string): string =>
      templates.find((template) => template.languageTag === tag && template.templateType === type)
        ?.subject ?? '';

    expect(subject('en', 'SignIn')).toBe('Your sign-in code for Example Missions');
    expect(subject('ro-RO', 'SignIn')).toBe('Codul tău de autentificare pentru Example Missions');
    expect(subject('es', 'Register')).toBe('Confirma tu correo para Example Missions');
  });

  test('renders an organisation name with markup in it as text', () => {
    const [template] = emailTemplates('Smith & <b>Sons</b> "Missions"');

    expect(template?.content).toContain('Smith &amp; &lt;b&gt;Sons&lt;/b&gt; &quot;Missions&quot;');
    expect(template?.content).not.toContain('<b>Sons</b>');
  });

  test('writes a name that holds replacement patterns as it is', () => {
    const [template] = emailTemplates("A$&B $' $1");

    expect(template?.subject).toBe("Your sign-in code for A$&B $' $1");
    expect(template?.subject).not.toContain('{organisation}');
  });

  test('keeps a subject on one line when the name holds a line break', () => {
    const [template] = emailTemplates('Example\r\nBcc: someone@example.org');

    expect(template?.subject).toBe('Your sign-in code for Example Bcc: someone@example.org');
    expect(template?.subject).not.toMatch(/[\r\n]/);
  });
});
