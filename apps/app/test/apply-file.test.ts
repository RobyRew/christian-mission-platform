/**
 * What is pure in the file of a question (docs/slices/P1-12.md, decision 28 and ruling 48; docs/slices/P1-19.md,
 * rule 10): the address of its view, and the page the view answers with when the service does not. The file
 * itself travels with the post of the form (apply-one.integration.test.ts).
 */
import { describe, expect, test } from 'vitest';

import { LOCALES, translate } from '../../../packages/i18n/src/index.ts';
import { filePage } from '../src/components/apply-file/answer.ts';
import { fileAddress } from '../src/components/application/paths.ts';

const ASSET = '3c9e1f7a-52b4-4d0e-8f61-7a2b9c4d5e61';

test('the address of a view keeps the language, and nothing else of the page', () => {
  const at = (address: string): string => fileAddress('example', new URL(address), ASSET);
  expect(at('https://app.example.org/apply/example?lang=es&edit=1')).toBe(
    `/apply/example/file/${ASSET}?lang=es`,
  );
  expect(at('https://app.example.org/apply/example')).toBe(`/apply/example/file/${ASSET}`);
});

describe('the page of a service that does not answer', () => {
  const settings = { webOrigin: 'https://www.example.org', organisation: 'Example & Mission' };

  test('holds its sentence and the way back, escaped, in each language', async () => {
    for (const locale of LOCALES) {
      const answer = filePage(settings, locale, '/apply/example?lang=es&edit=1');
      expect(answer.status).toBe(503);
      expect(answer.headers.get('Cache-Control')).toBe('no-store');
      const text = await answer.text();
      expect(text).toContain(`<html lang="${locale}"`);
      expect(text).toContain('href="/apply/example?lang=es&amp;edit=1"');
      expect(text).toContain(translate(locale, 'applyFile.page.back'));
      expect(text).not.toContain('Example & Mission');
      expect(text).not.toContain('<script');
    }
  });
});
