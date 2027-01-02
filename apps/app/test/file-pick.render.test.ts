// The field for one file of a form (src/components/panel/FilePick.astro; docs/panel.md). The browser's own button speaks
// the language of the browser, "Choose File, No file chosen" on a page in Romanian: this one has the page's words, the
// name and the size of what it holds, and the field itself stays in the page for the keyboard, a screen reader and a page
// without a script. Every name is invented.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import { LOCALES, translator } from '@platform/i18n';

import { fileSize } from '../src/components/panel/file-size.ts';
import FilePick from '../src/components/panel/FilePick.astro';
import { describedBy, tags, textOf } from './support/markup.ts';

const SOURCES = fileURLToPath(new URL('../src', import.meta.url));
const sheet = readFileSync(join(SOURCES, 'components/panel/file-pick.css'), 'utf8');

async function draw(props: Record<string, unknown>): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(FilePick, {
    props: { locale: 'en', id: 'paper', name: 'file', ...props },
  });
}

describe('one field for a file', () => {
  test.each(LOCALES)('has a button in the words of the page, in %s', async (locale) => {
    const t = translator(locale);
    const markup = await draw({ locale });
    const [label] = [...markup.matchAll(/<label\b[^>]*for="paper"[^>]*>([\s\S]*?)<\/label>/g)];
    expect(textOf(label?.[1] ?? '')).toBe(t('panel.file.choose'));
    expect(markup).toContain(`data-another="${t('panel.file.another')}"`);
    for (const key of ['panel.file.choose', 'panel.file.another'] as const)
      expect(t(key).length, key).toBeLessThanOrEqual(18);
  });

  test('keeps the field in the page, with what the form asks of it', async () => {
    const markup = await draw({
      accept: 'image/png',
      required: true,
      form: 'add',
      describedby: 'paper-note paper-fault',
      invalid: true,
    });
    const [input, ...more] = tags(markup, 'input');
    expect(more).toEqual([]);
    expect(Object.fromEntries(input?.attributes ?? [])).toMatchObject({
      type: 'file',
      id: 'paper',
      name: 'file',
      accept: 'image/png',
      required: '',
      form: 'add',
      'aria-invalid': 'true',
      // What it holds is read first, then what the form says of it.
      'aria-describedby': 'paper-chosen paper-note paper-fault',
    });
    for (const gone of ['hidden', 'tabindex', 'aria-hidden', 'aria-label'])
      expect(input?.attributes.has(gone), gone).toBe(false);
  });

  test('asks nothing that is not asked of it', async () => {
    const [input] = tags(await draw({}), 'input');
    for (const none of ['accept', 'required', 'form', 'aria-invalid', 'aria-required'])
      expect(input?.attributes.has(none), none).toBe(false);
    const [asked] = tags(await draw({ asked: true }), 'input');
    expect(asked?.attributes.get('aria-required')).toBe('true');
    expect(asked?.attributes.has('required')).toBe(false);
  });

  test('says what may be chosen where the name of the file will stand, for the ear too', async () => {
    const markup = await draw({ kinds: 'Picture or PDF' });
    expect(describedBy(markup, tags(markup, 'input')[0]?.attributes)).toEqual(['Picture or PDF']);
    expect(markup).toMatch(/id="paper-chosen"[^>]*role="status"/);
  });

  test('draws the button only once the script runs, and the field of the browser until then', () => {
    expect(sheet).toMatch(
      /\.pk-file:not\(\[data-live\]\) > \.pk-file-button \{[^}]*clip-path: inset\(50%\)/,
    );
    // Its own button has an edge there: the styles every page starts from take it away.
    expect(sheet).toMatch(
      /:not\(\[data-live\]\) > input\[type='file'\]::file-selector-button \{[^}]*border: 0\.0625rem solid/,
    );
    expect(sheet).toMatch(/\.pk-file\[data-live\] > input\[type='file'\] \{[^}]*opacity: 0;/);
    // Unseen and still there: a field that is not drawn takes no key and has no fault to show.
    expect(sheet).not.toMatch(/input\[type='file'\] \{[^}]*(?:display: none|visibility: hidden)/);
    expect(sheet).toMatch(/:has\(> input:focus-visible\) > \.pk-file-button \{\s*outline:/);
  });
});

test('a size is written in the language of the page, and no file has none', () => {
  expect(fileSize('en', 1_350_000)).toBe('1.3 MB');
  expect(fileSize('ro', 1_350_000)).toBe('1,3 MB');
  expect(fileSize('es', 25 * 1024 * 1024)).toBe('25 MB');
  expect(fileSize('en', 348_200)).toBe('340 KB');
  expect(fileSize('en', 12)).toBe('1 KB');
});

/** The parts that are such a field: this one, and the photograph of a receipt with its camera. */
const PARTS = ['components/finance/PhotoPick.astro', 'components/panel/FilePick.astro'];

/** Forms of the gallery, the testimonials and the pages that still draw the browser's own; each takes the part in turn. */
const TO_COME = [
  'components/application/VoiceCard.astro',
  'components/page-editor/PictureField.astro',
  'pages/admin/gallery/index.astro',
  'pages/admin/testimonials/[testimonial].astro',
];

test('no other form of the app draws the button of the browser', () => {
  const drawn = (readdirSync(SOURCES, { recursive: true }) as string[])
    .filter((file) => file.endsWith('.astro'))
    .filter((file) =>
      /<input\b[^>]*type="file"/.test(
        // What a comment shows of a field is not one.
        readFileSync(join(SOURCES, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''),
      ),
    );
  expect(drawn).toEqual(expect.arrayContaining(PARTS));
  expect(drawn.filter((file) => ![...PARTS, ...TO_COME].includes(file))).toEqual([]);
});
