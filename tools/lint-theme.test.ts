import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import {
  describe as explain,
  interfaceSources,
  lintSource,
  lintTheme,
  THEME_FILES,
} from './lint-theme.ts';

/** A component: markup and script, read as text. */
const PAGE = 'apps/web/src/components/Card.astro';
/** A style sheet, parsed. */
const SHEET = 'apps/web/src/styles/site.css';
const SCRIPT = 'apps/web/src/lib/tone.ts';

type Brief = [line: number, rule: string, found: string];

function brief(file: string, source: string): Brief[] {
  return lintSource(file, source).map(({ line, rule, found }) => [line, rule, found]);
}

function rules(source: string, file = PAGE): string[] {
  return lintSource(file, source).map(({ rule }) => rule);
}

function found(source: string, file = PAGE): string[] {
  return lintSource(file, source).map((finding) => finding.found);
}

describe('in markup and script, a colour written out', () => {
  test.each([
    ['<div class="bg-[#f8981d]">', '#f8981d'],
    ["gsap.to(el, { color: '#fbf8f3' })", '#fbf8f3'],
    ['<path fill="#000" />', '#000'],
    ['<path fill="#FFFA" stroke="none" />', '#FFFA'],
    ["const tone = '#1d1d1f80';", '#1d1d1f80'],
    ["const tone = 'rgb(0 0 0)';", 'rgb('],
    ["const tone = 'rgba(0, 0, 0, 0.5)';", 'rgba('],
    ["const tone = 'hsl(30 94% 54%)';", 'hsl('],
    ['<div class="text-[oklab(0.5_0_0)]">', 'oklab('],
    ['<div class="bg-[oklch(0.7_0.1_60)]">', 'oklch('],
    ["const tone = 'color(display-p3 1 0.5 0)';", 'color(display-p3'],
    ["document.querySelector('#feed')", '#feed'],
    ['// see #123 for why', '#123'],
  ])('is found in %s', (source, text) => {
    expect(brief(PAGE, source)).toEqual([[1, 'raw-colour', text]]);
  });

  test.each([
    '<a href="#main">',
    '<a href="#apply-now">',
    '<a href="#add">',
    "<a href='#feed'>",
    '<a href="/#feed">',
    '<a href={"#add"}>',
    '<a href={`#add`}>',
    "const nav = [{ label: 'Feed', href: '#feed' }];",
    '<clipPath id="abc"><use href="#abc" /></clipPath>',
    '<rect fill="url(#abc)" />',
    '&#8226; &#x2022;',
    'const pattern = /^#[0-9a-f]{6}$/i;',
    'this.#cache.clear();',
    'this.#feed.push(item);',
    '  #bad;',
    '  #bcc: string[] = [];',
    '  #bed?: Bed;',
    '  #fed!: number;',
    '  #add<T>(item: T): void {',
    '  #feed = new Map();',
    '  static #abc;',
    '  static readonly #dead = 1;',
    '  return #dead in other;',
    'const labelColor = props.color;',
    '<div class="bg-brand text-on-brand border-hair">',
  ])('is not found in %s', (source) => {
    expect(rules(source)).toEqual([]);
  });
});

describe('in markup and script, a colour written out by name', () => {
  test.each([
    ['<path stroke="black" fill="none" />', 'black'],
    ["style={{ backgroundColor: 'white' }}", 'white'],
    ["gsap.to(el, { borderTop: '0.1em solid red' });", 'red'],
    ["el.style.boxShadow = '0 0 0 0.25rem gold';", 'gold'],
    ["const vars = { '--tone': 'tomato' };", 'tomato'],
    ["const css = 'color: Tomato;';", 'Tomato'],
    ["const css = 'border: 1em solid black;';", 'black'],
    ['<div class="bg-[red]">', 'red'],
    ['<div class="border-[color:tomato]">', 'tomato'],
    ['<div class="shadow-[0_0_0_0.25rem_red]">', 'red'],
    ['<div class="[box-shadow:0_0_0_0.25rem_gold]">', 'gold'],
  ])('is found in %s', (source, name) => {
    expect(brief(PAGE, source)).toEqual([[1, 'named-colour', name]]);
  });

  test('is found once for each name inside the brackets of a class', () => {
    expect(found('<div class="bg-[linear-gradient(red,blue)] text-[white]">')).toEqual([
      'red',
      'blue',
      'white',
    ]);
  });

  test.each([
    '<p>The red door and the white wall.</p>',
    "const title = 'The red door';",
    'const color: string = props.tone;',
    "const fill = 'none'; const stroke = 'currentColor';",
    "const css = 'background: var(--tan)';",
    "const css = 'background: url(/images/snow.jpg)';",
    '<rect fill="url(#gold)" />',
    '<div class="bg-[var(--mp-brand)] text-[color:var(--ink)]">',
    '<div class="bg-[url(/images/red.jpg)]">',
    '<div class="data-[tone=red]:hidden has-[.white]:flex aria-[label=black]:block">',
    'const tone = tones[red];',
    'const options = {\n  background:\n    pick(tone, white),\n};',
  ])('is not found in %s', (source) => {
    expect(rules(source)).toEqual([]);
  });
});

describe("a colour of Tailwind's own palette", () => {
  test.each([
    ['<div class="bg-red-500">', 'bg-red-500'],
    ['<div class="hover:text-slate-50">', 'text-slate-50'],
    ['<div class="md:border-t-zinc-950">', 'border-t-zinc-950'],
    ['<div class="text-white">', 'text-white'],
    ['<div class="bg-black/50">', 'bg-black'],
    ['<div class="ring-offset-orange-300">', 'ring-offset-orange-300'],
    ["const tone = 'from-amber-200';", 'from-amber-200'],
  ])('is found in %s', (source, name) => {
    expect(brief(PAGE, source)).toEqual([[1, 'palette-colour', name]]);
  });

  test('is known by the families the installed Tailwind lists, the newer ones too', () => {
    expect(
      found('<div class="bg-mauve-500 text-taupe-700 border-olive-200 ring-mist-300">'),
    ).toEqual(['bg-mauve-500', 'text-taupe-700', 'border-olive-200', 'ring-mist-300']);
  });

  test.each([
    '<div class="bg-ground text-ink border-hair">',
    '<div class="text-on-brand bg-brand">',
    '<div class="bg-ink text-ground">',
    '<div class="text-display to-transparent">',
    '<div class="my-bg-red-500-thing">',
    '<div class="text-red">',
    '<div class="bg-brand-500">',
  ])('is not found in %s', (source) => {
    expect(rules(source)).toEqual([]);
  });
});

describe('in markup and script, a pixel value', () => {
  test.each([
    ['<div class="w-[13px] top-[-2px]">', ['13px', '2px']],
    ['<img sizes="(min-width: 1200px) 1200px, 100vw">', ['1200px', '1200px']],
    ["const query = '(min-width: 768px)';", ['768px']],
    ["const css = 'padding: 24px;font-size:16px';", ['24px', '16px']],
    ["const css = 'margin: -2px auto 0 -0.5px;';", ['2px', '0.5px']],
    ["const css = 'letter-spacing: .5px';", ['.5px']],
    ['<div class="min-h-[calc(100vh-64px)]">', ['64px']],
    ['<div class="translate-y-[calc(-50%-2px)]">', ['2px']],
    ['<div class="m-[0_16px]">', ['16px']],
    ['<div class="p-[1rem_8px_2px]">', ['8px', '2px']],
    ['<div class="shadow-[0_4px_12px_var(--x)]">', ['4px', '12px']],
    ["const border = '0.5PX solid';", ['0.5PX']],
  ])('is found in %s', (source, values) => {
    expect(rules(source)).toEqual(values.map(() => 'pixel-value'));
    expect(found(source)).toEqual(values);
  });

  test.each([
    '<div class="h-px w-px p-4 px-gutter">',
    '<img width="1200" height="800">',
    'const px = 12;',
    '<p>A margin of 16 px on phones.</p>',
    'const name = "max16px";',
    '<img src="/icons/arrow-24px.svg" alt="">',
    "import icon from './ic_menu_24px.svg';",
    '<source srcset="/img/hero-800px.webp 800w">',
    "const css = 'padding: var(--step-2px); margin: var(--space_4px)';",
    '<div class="text-2px icon-16px">',
  ])('is not found in %s', (source) => {
    expect(rules(source)).toEqual([]);
  });
});

describe('in a style sheet', () => {
  test('every kind of written-out value is found, whatever the property', () => {
    const source = [
      '.card {',
      '  color: #fff;',
      '  outline: 2px solid rgb(0 0 0 / 0.5);',
      '  margin: -2px 0 1.5px;',
      '  --surface: white;',
      '  filter: drop-shadow(0 0 1rem black);',
      '  mask-image: linear-gradient(black, transparent);',
      '  -webkit-text-stroke: 0.1em red;',
      '}',
    ].join('\n');
    expect(brief(SHEET, source)).toEqual([
      [2, 'raw-colour', '#fff'],
      [3, 'raw-colour', 'rgb('],
      [3, 'pixel-value', '2px'],
      [4, 'pixel-value', '2px'],
      [4, 'pixel-value', '1.5px'],
      [5, 'named-colour', 'white'],
      [6, 'named-colour', 'black'],
      [7, 'named-colour', 'black'],
      [8, 'named-colour', 'red'],
    ]);
  });

  test('a value is followed over the lines it runs on, however it is laid out', () => {
    const source = [
      '.a {',
      '  box-shadow:',
      '    0 0 0 0.25rem white,',
      '    0 0 0 0.5rem black;',
      '  background: linear-gradient(',
      '    to right,',
      '    red,',
      '    #fff',
      '  );',
      '  border: 0.1em solid var(--hair),',
      '    0 0 0 2px gold',
      '}',
      '.b { color: var(--ink); }',
    ].join('\n');
    expect(brief(SHEET, source)).toEqual([
      [3, 'named-colour', 'white'],
      [4, 'named-colour', 'black'],
      [7, 'named-colour', 'red'],
      [8, 'raw-colour', '#fff'],
      [11, 'pixel-value', '2px'],
      [11, 'named-colour', 'gold'],
    ]);
  });

  test('a colour after a quoted address or a data address is found', () => {
    expect(found(".a { background: url('/img/a.png') no-repeat white; }", SHEET)).toEqual([
      'white',
    ]);
    expect(
      brief(SHEET, '.a {\n  background:\n    url(data:image/svg+xml;base64,AAAA),\n    white;\n}'),
    ).toEqual([[4, 'named-colour', 'white']]);
  });

  test('a custom property of a Tailwind theme block is read like any other', () => {
    expect(brief(SHEET, '@theme {\n  --color-brand: orange;\n  --radius-card: 20px;\n}')).toEqual([
      [2, 'named-colour', 'orange'],
      [3, 'pixel-value', '20px'],
    ]);
  });

  test('an address in quotes is passed over whole, the parentheses inside it too', () => {
    const icon =
      "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'%3E%3Cg transform='rotate(45 8 8)'%3E%3Cpath fill='red' stroke-width='2px'/%3E%3C/g%3E%3C/svg%3E\")";
    expect(brief(SHEET, `.a { background-image: ${icon}; }`)).toEqual([]);
    expect(brief(SHEET, `.a { background: ${icon} no-repeat white; }`)).toEqual([
      [1, 'named-colour', 'white'],
    ]);
  });

  test('a comment inside a value is not read, and does not move the lines counted after it', () => {
    const source = [
      '.a {',
      '  box-shadow:',
      '    0 0 0 1rem var(--line), /* the inner ring;',
      '       kept 12px thin, not white */',
      '    0 0 0 4px var(--ring);',
      '}',
      '@media (min-width: 768px) /* wide',
      '  screens */ {',
      '  .a { margin: 2px; }',
      '}',
    ].join('\n');
    expect(brief(SHEET, source)).toEqual([
      [5, 'pixel-value', '4px'],
      [7, 'pixel-value', '768px'],
      [9, 'pixel-value', '2px'],
    ]);
    const allowed = source.replace(
      '4px var(--ring);',
      '4px var(--ring); /* theme-lint-allow: the ring */',
    );
    expect(brief(SHEET, allowed).map(([line]) => line)).toEqual([7, 9]);
  });

  test('the condition of an at-rule is read for pixel values', () => {
    expect(brief(SHEET, '@media (min-width: 768px) {\n  .a { color: var(--ink); }\n}')).toEqual([
      [1, 'pixel-value', '768px'],
    ]);
  });

  test('the classes an @apply names are read like a class attribute', () => {
    const source = '.a {\n  @apply bg-red-500 p-[13px] text-[white] bg-[#000];\n}';
    expect(brief(SHEET, source)).toEqual([
      [2, 'raw-colour', '#000'],
      [2, 'pixel-value', '13px'],
      [2, 'palette-colour', 'bg-red-500'],
      [2, 'named-colour', 'white'],
    ]);
  });

  test('selectors, strings and addresses are not values', () => {
    const source = [
      '#feed, .white, a:not(.red), .w-\\[13px\\] { color: var(--ink); }',
      '.a::before { content: "#fff 12px red"; }',
      ".a { background: url('/images/red-12px.png') var(--ground); }",
      '.a { background: var(--tan); padding: var(--step-2px); margin: calc(1rem * var(--rw-travel)); }',
      '/* a white card, 12px, #fff */',
    ].join('\n');
    expect(brief(SHEET, source)).toEqual([]);
  });

  test('a name the author made up is not taken for a colour', () => {
    const source = [
      '.a { animation: red 1s var(--rw-ease); animation-name: gold; }',
      '.a { font-family: Tan, "Linen", sans-serif; font: 1rem Gold; }',
      '.a { grid-area: tan; view-transition-name: coral; container-name: plum; }',
    ].join('\n');
    expect(brief(SHEET, source)).toEqual([]);
  });

  test('a keyword that is not a colour is left alone', () => {
    const source =
      '.a { color: inherit; background: transparent; fill: currentColor; outline: none; white-space: nowrap; }';
    expect(brief(SHEET, source)).toEqual([]);
  });

  test('a sheet that cannot be parsed is reported, not skipped', () => {
    const inSheet = lintSource(SHEET, '.a { color: red');
    expect(inSheet).toHaveLength(1);
    expect(inSheet[0]).toMatchObject({ file: SHEET, line: 1, rule: 'style-not-read' });
    expect(inSheet[0]?.found).toContain('Unclosed');

    const inPage = lintSource(PAGE, '<p>one</p>\n<style>\n  .a { color: red\n</style>');
    expect(inPage).toHaveLength(1);
    expect(inPage[0]).toMatchObject({ file: PAGE, line: 2, rule: 'style-not-read' });
    expect(inPage[0]?.found).toContain('Unclosed');
  });
});

describe('in the style element and the style attribute of a page', () => {
  test('the sheet is parsed, with its lines counted in the page', () => {
    const source = [
      '---',
      "const title = 'The red door';",
      '---',
      '<p>The red door.</p>',
      '<style>',
      '  .card {',
      '    box-shadow:',
      '      0 0 0 0.25rem white;',
      '    padding: 12px;',
      '  }',
      '</style>',
      '<p>The white wall.</p>',
    ].join('\n');
    expect(brief(PAGE, source)).toEqual([
      [8, 'named-colour', 'white'],
      [9, 'pixel-value', '12px'],
    ]);
  });

  test('markup on the lines of the style element is still read', () => {
    expect(brief(PAGE, '<style>.a{color:red}</style><div class="w-[13px]">')).toEqual([
      [1, 'named-colour', 'red'],
      [1, 'pixel-value', '13px'],
    ]);
  });

  test('each value of a style attribute is found once', () => {
    expect(brief(PAGE, '<p style="margin:8px;color:#111;background:tomato;--tone: red">')).toEqual([
      [1, 'pixel-value', '8px'],
      [1, 'raw-colour', '#111'],
      [1, 'named-colour', 'tomato'],
      [1, 'named-colour', 'red'],
    ]);
    expect(found("<p style='padding: 0 4px'>")).toEqual(['4px']);
  });

  test('a style element that closes itself holds no sheet, and the page after it is still read', () => {
    const source = [
      '<html lang="en" data-theme={Astro.locals.appearance}>',
      '<head>',
      '<style is:inline set:html={critical} />',
      '</head>',
      '<body class="bg-white p-[12px]">',
      '</body>',
      '</html>',
      '<style is:global>',
      '  body { margin: 4px }',
      '</style>',
    ].join('\n');
    expect(brief(PAGE, source)).toEqual([
      [5, 'pixel-value', '12px'],
      [5, 'palette-colour', 'bg-white'],
      [9, 'pixel-value', '4px'],
    ]);
  });

  test('the word in a comment or in the front matter does not open a sheet', () => {
    const tail = ['<div class="text-white">a</div>', '<style>.a{top:2px}</style>'];
    expect(brief(PAGE, ['<!-- the <style> below is global -->', ...tail].join('\n'))).toEqual([
      [2, 'palette-colour', 'text-white'],
      [3, 'pixel-value', '2px'],
    ]);
    expect(brief(PAGE, ['{/* a <style> element */}', ...tail].join('\n'))).toEqual([
      [2, 'palette-colour', 'text-white'],
      [3, 'pixel-value', '2px'],
    ]);
    const page = ['---', '// builds a <style> element', 'const tone = "#fff";', '---', ...tail];
    expect(brief(PAGE, page.join('\n'))).toEqual([
      [3, 'raw-colour', '#fff'],
      [5, 'palette-colour', 'text-white'],
      [6, 'pixel-value', '2px'],
    ]);
  });

  test('an opening tag may hold a > inside an attribute, and a page may hold several sheets', () => {
    const source = [
      '<style define:vars={{ wide: a > b }}>',
      '  .a { top: 2px }',
      '</style>',
      '<p class="text-white">',
      '<style></style>',
      '<style is:global>',
      '  .b { color: blue }',
      '</style>',
    ].join('\n');
    expect(brief(PAGE, source)).toEqual([
      [2, 'pixel-value', '2px'],
      [4, 'palette-colour', 'text-white'],
      [7, 'named-colour', 'blue'],
    ]);
  });

  test('an attribute called style that holds no declarations is read as text, like its neighbours', () => {
    expect(brief(PAGE, '<Icon name="heart" style="solid" />')).toEqual([]);
    expect(brief(PAGE, '<Chip style="bg-red-500 p-[12px]" />')).toEqual([
      [1, 'pixel-value', '12px'],
      [1, 'palette-colour', 'bg-red-500'],
    ]);
    const page =
      '---\nconst { style = \'solid\' } = Astro.props;\nconst tone = "bg-red-500";\n---\n<p />';
    expect(brief(PAGE, page)).toEqual([[3, 'palette-colour', 'bg-red-500']]);
    expect(found(`<p style="font-family: 'Tan'; color: red">`)).toEqual(['red']);
  });

  test('a script is not searched for style elements', () => {
    const source =
      '// injects a <style> element\nconst options = {\n  background:\n    pick(tone, white),\n};';
    expect(brief(SCRIPT, source)).toEqual([]);
  });
});

describe('the theme on the root element', () => {
  test('is asked of every page', () => {
    expect(rules('<html lang="en">\n<body></body>\n</html>')).toEqual(['theme-not-declared']);
    expect(rules('<html>')).toEqual(['theme-not-declared']);
  });

  test('is not one that is written out, light or dark: the page would keep it whatever is chosen', () => {
    expect(rules('<html data-theme="dark">')).toEqual(['theme-not-declared']);
    expect(rules('<html lang="en" data-theme="light">')).toEqual(['theme-not-declared']);
    expect(rules("<html data-theme='light' lang={lang}>")).toEqual(['theme-not-declared']);
  });

  test('is the choice of the request, on any line of the tag, or in a page written as text', () => {
    expect(rules('<html lang={lang} data-theme={Astro.locals.appearance}>')).toEqual([]);
    expect(rules('<html\n  lang={lang}\n  data-theme={appearance}\n>')).toEqual([]);
    expect(rules('const page = `<html${chosen ? ` data-theme="${chosen}"` : ""}>`;')).toEqual([]);
  });

  test('reports the line the tag starts on', () => {
    expect(lintSource(PAGE, '---\n---\n<html\n  lang="en">')[0]).toMatchObject({
      line: 3,
      found: '<html lang="en">',
    });
  });

  test('is not asked of a file without a root element', () => {
    expect(rules('<div><slot /></div>\n<htmlish>')).toEqual([]);
  });
});

describe('an allowance', () => {
  test('on the line itself covers that line only', () => {
    const source = [
      '.a { width: 600px; } /* theme-lint-allow: an email column, mail clients read no custom properties */',
      '.b { height: 600px; }',
    ].join('\n');
    expect(brief(SHEET, source)).toEqual([[2, 'pixel-value', '600px']]);
  });

  test('alone on a line covers the next line only', () => {
    const source = [
      '// theme-lint-allow: the provider asks for a colour as a hex value',
      "const fallback = '#f8981d';",
      "const other = '#000000';",
    ].join('\n');
    expect(brief(SCRIPT, source)).toEqual([[3, 'raw-colour', '#000000']]);
  });

  test('alone on a line covers the line right after it and no further, whatever that line is', () => {
    const source = '// theme-lint-allow: one value\n// a remark\nconst a = "12px";';
    expect(found(source, SCRIPT)).toEqual(['12px']);
  });

  test('followed by code on its line covers that line only', () => {
    const source =
      '.a { /* theme-lint-allow: an email column */ width: 600px; }\n.b { height: 600px; }';
    expect(brief(SHEET, source)).toEqual([[2, 'pixel-value', '600px']]);
  });

  test('at the end of a line that starts with a selector covers that line only', () => {
    const source = [
      '#map { height: 400px; } /* theme-lint-allow: the tile size of the map */',
      '#legend { color: #fff; }',
      '* { margin: 4px; } /* theme-lint-allow: a reset the browser needs */',
      'p { margin: 8px; }',
    ].join('\n');
    expect(brief(SHEET, source)).toEqual([
      [2, 'raw-colour', '#fff'],
      [4, 'pixel-value', '8px'],
    ]);
  });

  test('as a block covers every line up to and including its end', () => {
    const source = [
      '<!-- theme-lint-allow-start: an email is not a page of the platform -->',
      '<html lang="en">',
      '<body style="padding:24px;color:#111">',
      '<p style="margin:2px"><!-- theme-lint-allow-end -->',
      '<p style="margin:8px">',
    ].join('\n');
    expect(brief(PAGE, source)).toEqual([[5, 'pixel-value', '8px']]);
  });

  test('covers a value of a style sheet by the line the value is on', () => {
    const source = [
      '.a {',
      '  box-shadow:',
      '    0 0 0 1px var(--hair), /* theme-lint-allow: a hairline cannot be a rem */',
      '    0 0 0 2px var(--ink);',
      '}',
    ].join('\n');
    expect(brief(SHEET, source)).toEqual([[4, 'pixel-value', '2px']]);
  });

  test.each([
    ['.a { width: 600px; } /* theme-lint-allow */', SHEET],
    ['.a { width: 600px; } /* theme-lint-allow: */', SHEET],
    ['const width = "600px"; // theme-lint-allow: ok', SCRIPT],
    ['{/* theme-lint-allow-start: */}\n<p class="m-[8px]" />\n{/* theme-lint-allow-end */}', PAGE],
  ])('has to give a reason: %s', (source, file) => {
    expect(rules(source, file)).toEqual(['allowance-without-reason']);
  });

  test('takes its reason from the comment, not from the code after it', () => {
    expect(rules('.a { /* theme-lint-allow: */ color: #fff; }', SHEET)).toEqual([
      'allowance-without-reason',
    ]);
    expect(rules('<!-- theme-lint-allow: --><p style="margin:8px">')).toEqual([
      'allowance-without-reason',
    ]);
    expect(rules('{/* theme-lint-allow: */}<p class="w-[8px]" />')).toEqual([
      'allowance-without-reason',
    ]);
  });

  test('is not ended by a marker when no block is open, and such a line is still checked', () => {
    expect(brief(SHEET, '.a { width: 600px; } /* theme-lint-allow-end */')).toEqual([
      [1, 'allowance-not-opened', 'theme-lint-allow-end'],
      [1, 'pixel-value', '600px'],
    ]);
  });

  test('is only one of the three markers, spelt exactly', () => {
    for (const comment of [
      'theme-lint-allow-ending',
      'theme-lint-allowed: because',
      'theme-lint-allow-start-here: because',
      'no-theme-lint-allow: because',
      'my_theme-lint-allow: because',
    ]) {
      expect(rules(`.a { color: #fff; } /* ${comment} */`, SHEET), comment).toEqual(['raw-colour']);
    }
  });

  test('is a comment: the same words in a string or in the text of a page allow nothing', () => {
    expect(rules("const help = 'theme-lint-allow: <reason>'; const c = '#fff';", SCRIPT)).toEqual([
      'raw-colour',
    ]);
    expect(brief(PAGE, 'theme-lint-allow: because\n<p class="w-[8px]">')).toEqual([
      [2, 'pixel-value', '8px'],
    ]);
  });

  test('is read on a line of a block comment that starts with an asterisk', () => {
    const source =
      '/**\n * theme-lint-allow: the size the provider asks for\n */\nconst size = "512px";';
    expect(brief(SCRIPT, source)).toEqual([[4, 'pixel-value', '512px']]);
    const next =
      '/*\n * theme-lint-allow-start: an email body\n */\nconst a = "12px";\n// theme-lint-allow-end\nconst b = "14px";';
    expect(brief(SCRIPT, next)).toEqual([[6, 'pixel-value', '14px']]);
  });

  test('as a block has to be closed', () => {
    const source = '// theme-lint-allow-start: an email body\nconst a = "12px";\nconst b = "#fff";';
    expect(brief(SCRIPT, source)).toEqual([[1, 'allowance-not-closed', 'theme-lint-allow-start']]);
  });

  test('as a block opened twice reports the first as not closed', () => {
    const source = [
      '// theme-lint-allow-start: the first part of an email',
      'const a = "12px";',
      '// theme-lint-allow-start: the second part of it',
      'const b = "14px";',
      '// theme-lint-allow-end',
      'const c = "16px";',
    ].join('\n');
    expect(brief(SCRIPT, source).map(([line, rule]) => [line, rule])).toEqual([
      [1, 'allowance-not-closed'],
      [6, 'pixel-value'],
    ]);
  });

  test('counts lines the same with any kind of line end', () => {
    const lines = ['/* theme-lint-allow: because */', 'a{color:#fff}', 'b{width:12px}', ''];
    for (const end of ['\n', '\r\n', '\r']) {
      expect(brief(SHEET, lines.join(end)), JSON.stringify(end)).toEqual([
        [3, 'pixel-value', '12px'],
      ]);
    }
  });
});

describe("the theme's own files", () => {
  test('may write colours and pixel values', () => {
    for (const file of THEME_FILES) {
      expect(rules(':root { --ground: #fbf8f3; --rw-r-ctl: 12px; color: white; }', file)).toEqual(
        [],
      );
    }
  });

  test('are only the three files of the theme', () => {
    expect(rules("const tone = '#fff';", 'packages/ui/src/motion.ts')).toEqual(['raw-colour']);
    expect(rules('.a { color: #fff; }', 'packages/ui/src/components/tokens.css')).toEqual([
      'raw-colour',
    ]);
    expect(rules('.a { color: #fff; }', 'packages/ui/src/fonts.css')).toEqual(['raw-colour']);
  });
});

describe('findings', () => {
  test('come in the order of their lines', () => {
    const source = '<p class="text-[#fff]">\n<html>\n<p class="m-[4px]">';
    expect(brief(PAGE, source).map(([line, rule]) => [line, rule])).toEqual([
      [1, 'raw-colour'],
      [2, 'theme-not-declared'],
      [3, 'pixel-value'],
    ]);
  });

  test('are described with their place, their rule and what to do', () => {
    const [finding] = lintSource(SHEET, '\n\n.a { color: #fff; }');
    expect(finding).toBeDefined();
    if (finding === undefined) return;
    expect(explain(finding)).toBe(
      `${SHEET}:3  raw-colour  #fff  (a colour written out; use a token of the theme)`,
    );
  });
});

describe('the sources that are read', () => {
  let root: string;

  function write(path: string, content = ''): void {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'theme-lint-'));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  test('are the source files of every workspace under apps and packages', () => {
    write('apps/web/src/pages/index.astro');
    write('apps/web/src/styles/site.css');
    write('apps/web/src/lib/format.ts');
    write('apps/web/src/icons/mark.svg');
    write('packages/ui/src/tokens.css');
    write('packages/ui/src/components/Button.astro');
    write('packages/email/src/layout.html');
    expect(interfaceSources(root)).toEqual([
      'apps/web/src/icons/mark.svg',
      'apps/web/src/lib/format.ts',
      'apps/web/src/pages/index.astro',
      'apps/web/src/styles/site.css',
      'packages/email/src/layout.html',
      'packages/ui/src/components/Button.astro',
      'packages/ui/src/tokens.css',
    ]);
  });

  test('leave out tests, declarations, data, build output and everything outside src', () => {
    write('apps/web/src/lib/format.test.ts');
    write('apps/web/src/env.d.ts');
    write('apps/web/src/data/list.json');
    write('apps/web/src/dist/old.css');
    write('apps/web/src/node_modules/pkg/index.js');
    write('apps/web/test/page.test.ts');
    write('apps/web/dist/client/site.css');
    write('apps/web/astro.config.ts');
    write('tools/lint-theme.ts');
    write('tests/e2e/specs/a11y.spec.ts');
    write('apps/README.md');
    expect(interfaceSources(root)).toEqual([]);
  });

  test('work in a repository that has no packages directory', () => {
    write('apps/web/src/pages/index.astro');
    expect(interfaceSources(root)).toEqual(['apps/web/src/pages/index.astro']);
  });

  test('are each checked, the theme files for their allowances and root element only', () => {
    write('apps/web/src/pages/index.astro', '<html lang="en">\n<p class="text-white">');
    write('packages/ui/src/tokens.css', ':root { --ground: #fbf8f3; }');
    write('packages/ui/src/components/Card.astro', '<div style="padding: 8px">');
    write('apps/web/src/styles/site.css', '.a {\n  color: white;\n}');
    expect(lintTheme(root)).toEqual([
      {
        file: 'apps/web/src/pages/index.astro',
        line: 1,
        rule: 'theme-not-declared',
        found: '<html lang="en">',
      },
      {
        file: 'apps/web/src/pages/index.astro',
        line: 2,
        rule: 'palette-colour',
        found: 'text-white',
      },
      { file: 'apps/web/src/styles/site.css', line: 2, rule: 'named-colour', found: 'white' },
      { file: 'packages/ui/src/components/Card.astro', line: 1, rule: 'pixel-value', found: '8px' },
    ]);
  });
});
