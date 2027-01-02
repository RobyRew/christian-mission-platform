// docs/slices/P1-22.md, repair 8, as the server draws it: the sheet of the page editor that asks before typed text is
// left stands in a template that only a script opens (src/components/page-editor/Leaving.astro). The editor draws it
// once, and marks the form of a refused save, whose words are stored nowhere, as not saved
// (page-editor.render.test.ts). What the script does with them is held in a browser
// (tests/e2e/specs/page-editor-rules.spec.ts).
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import { type Locale, translator } from '@platform/i18n';

import Leaving from '../src/components/page-editor/Leaving.astro';

const LOCALES = ['en', 'ro', 'es'] as const satisfies readonly Locale[];

async function drawn(locale: Locale): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(Leaving, {
    request: new Request('https://app.example.org/website/about'),
    props: { locale },
  });
}

const templates = (markup: string): string[] =>
  [...markup.matchAll(/<template data-leaving>([\s\S]*?)<\/template>/g)].map(
    ([, inner = '']) => inner,
  );
const buttons = (markup: string): string[] =>
  [...markup.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)]
    .map(([, inner = '']) => inner.replace(/<[^>]+>/g, '').trim())
    .filter((words) => words !== '');

describe('the sheet before typed text is left', () => {
  test('it stands in a template: without the script nothing of it is on the page', async () => {
    const markup = await drawn('en');
    expect(templates(markup)).toHaveLength(1);
    expect(markup.replace(/<template\b[\s\S]*?<\/template>/g, '')).not.toContain('pk-question');
  });

  test('it has three answers in each language, each a button of at most 18 characters', async () => {
    for (const locale of LOCALES) {
      const t = translator(locale);
      const [sheet = ''] = templates(await drawn(locale));
      const answers = buttons(sheet);
      expect(answers, locale).toEqual([
        t('content.leave.drop'),
        t('content.button.save'),
        t('content.leave.keep'),
      ]);
      for (const answer of answers) expect(answer.length, answer).toBeLessThanOrEqual(18);
      // The hole for the name of the part is the script's to fill.
      expect(t('content.leave.title'), locale).toContain('{part}');
      expect(sheet, locale).toContain(t('content.leave.title'));
    }
  });
});
