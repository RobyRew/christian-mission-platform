import { describe, expect, test } from 'vitest';

import {
  emailTemplates,
  escapeHtml,
  TEMPLATE_LANGUAGES,
  TEMPLATE_TYPES,
} from './email-templates.ts';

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

describe('escapeHtml', () => {
  test('escapes the five characters that can end text or an attribute', () => {
    expect(escapeHtml(`<a href="x" title='y'>&</a>`)).toBe(
      '&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;',
    );
  });
});
