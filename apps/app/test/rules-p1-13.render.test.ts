// Rules of P1-13 part 2 (docs/hardening.md) that read what two components of the applications screens draw:
// the export's form (the separator a language starts with, the format checked first, the columns by hand) and the
// search field of the sheet that narrows the list (the text kept in it after a refusal). The components are drawn with
// the container API. Every value is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import { viewOf } from '@platform/apply/staff/view';
import type { Locale } from '@platform/i18n';

import ExportForm from '../src/components/applications/ExportForm.astro';
import type { ExportPage } from '../src/components/applications/load.ts';
import Narrow from '../src/components/applications/Narrow.astro';

const URL_OF_PAGE = new URL('https://app.example.org/admin/applications/export');

/** The input tags of a drawn form, by their name and value, each with whether it is drawn checked. */
function inputsOf(markup: string, name: string): { value: string; checked: boolean }[] {
  return [...markup.matchAll(/<input\b[^>]*>/g)]
    .map((found) => found[0])
    .filter((tag) => new RegExp(`\\bname="${name}"`).test(tag))
    .map((tag) => ({
      value: /\bvalue="([^"]*)"/.exec(tag)?.[1] ?? '',
      checked: /\bchecked\b/.test(tag),
    }));
}

async function exportFormIn(locale: Locale, error?: 'columns'): Promise<string> {
  const page = {
    view: viewOf(new URLSearchParams()),
    ids: undefined,
    count: 3,
    columns: [{ key: 'name', header: 'Name' }],
    choices: { seasons: [], regions: [], churches: [] },
  } as unknown as ExportPage;
  const container = await AstroContainer.create();
  return container.renderToString(ExportForm, {
    props: {
      page,
      url: URL_OF_PAGE,
      locale,
      recent: true,
      here: '/admin/applications/export',
      error,
    },
  });
}

describe('the export’s form', () => {
  test.each([
    ['ro', ';'],
    ['es', ';'],
    ['en', ','],
  ] as const)(
    'in %s starts with the separator %s checked, and only that one',
    async (locale, separator) => {
      const separators = inputsOf(await exportFormIn(locale), 'separator');
      expect(separators.map((each) => each.value)).toEqual([',', ';']);
      expect(separators.filter((each) => each.checked).map((each) => each.value)).toEqual([
        separator,
      ]);
    },
  );

  test('has XLSX checked and drawn before CSV', async () => {
    const formats = inputsOf(await exportFormIn('en'), 'format');
    expect(formats.map((each) => each.value)).toEqual(['xlsx', 'csv']);
    expect(formats.filter((each) => each.checked).map((each) => each.value)).toEqual(['xlsx']);
  });

  test('has one button, and Enter presses it: the columns are one choice, the list’s first', async () => {
    const drawn = await exportFormIn('en');
    const buttons = [...drawn.slice(drawn.indexOf('<form')).matchAll(/<button\b[^>]*>/g)].map(
      (found) => found[0],
    );
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toMatch(/\btype="submit"/);
    expect(buttons[0]).not.toMatch(/\s(?:name|disabled)\b/);
    const choices = inputsOf(drawn, 'columns');
    expect(choices.filter((each) => each.checked)).toHaveLength(1);
    expect(choices[0]?.checked).toBe(true);
    // The last choice names no columns: the ones ticked by hand count then (actions.ts, `parseExport`).
    expect(choices.at(-1)?.value).toBe('');
    expect(choices.slice(0, -1).every((each) => each.value !== '')).toBe(true);
  });

  test('refused for its columns it stands at those ticked by hand, and says why', async () => {
    const drawn = await exportFormIn('en', 'columns');
    expect(drawn).toContain('role="alert"');
    expect(inputsOf(drawn, 'columns').find((each) => each.checked)?.value).toBe('');
  });
});

describe('the search field', () => {
  async function searchWith(text: string | undefined, fault: boolean): Promise<string> {
    const container = await AstroContainer.create();
    return container.renderToString(Narrow, {
      props: {
        view: viewOf(new URLSearchParams()),
        choices: { seasons: [], regions: [], countries: [], churches: [] },
        seasons: [],
        contributions: false,
        url: new URL('https://app.example.org/people'),
        locale: 'en',
        text,
        fault,
      },
    });
  }

  test('keeps a refused text in its field, quotes escaped, and marks it invalid', async () => {
    const markup = await searchWith('Example "quoted" <b>', true);
    expect(markup).toContain('value="Example &quot;quoted&quot; <b>"');
    expect(markup).toContain('aria-invalid="true"');
    expect(markup).toContain('method="post"');
  });

  test('draws an empty field, with no fault, for a search not made', async () => {
    const markup = await searchWith(undefined, false);
    const field = /<input[^>]* name="text"[^>]*>/.exec(markup)?.[0] ?? '';
    expect(field).toContain('type="search"');
    expect(field).not.toMatch(/value="[^"]/);
    expect(markup).not.toContain('aria-invalid');
    expect(markup).not.toContain('ap-search-fault');
  });
});
