/**
 * The page of the kit's parts in a browser (docs/slices/P1-23.md, sections 8 and 9), with no server behind it: the
 * markup the render test of `app` keeps in parts.html (apps/app/test/parts.render.test.ts), the style sheets and the
 * scripts of the source itself, each asked for by its own address and answered from the disk, and answers of the test's
 * own for what a field asks. A script is given without its types, as the build gives it.
 */
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';

import type { Page, Request, Route } from '@playwright/test';

const ROOT = new URL('../../../', import.meta.url);
export const PARTS_ORIGIN = 'https://parts.example.org';

const KIT = 'apps/app/src/components/panel';
const STYLES = [
  'packages/ui/src/tokens.css',
  'apps/app/src/layouts/frame.css',
  'apps/app/src/layouts/panel.css',
  'apps/app/src/layouts/portal.css',
  'apps/app/src/layouts/one.css',
  'apps/app/src/components/search/search.css',
  `${KIT}/face.css`,
  `${KIT}/complete.css`,
  `${KIT}/pick-bar.css`,
  `${KIT}/drag.css`,
  'packages/ui/src/components/Tick.astro',
  'apps/app/test/support/parts/parts.css',
];
const START = `
  import { startComplete } from '/${KIT}/complete.ts';
  import { startPick } from '/${KIT}/pick-bar.ts';
  import { startDrag } from '/${KIT}/drag.ts';
  import { startSearch } from '/apps/app/src/components/search/client.ts';
  startComplete(document);
  startPick(document);
  startDrag(document);
  startSearch(document);
  document.documentElement.dataset.started = '';
`;

const read = (path: string): Promise<string> =>
  readFile(fileURLToPath(new URL(path, ROOT)), 'utf8');

/** The rules of a component that keeps them beside its markup; they name classes and nothing of its own. */
const rulesOf = (component: string): string =>
  /<style>([\s\S]*?)<\/style>/.exec(component)?.[1] ?? '';

export interface PartsOptions {
  /** What a field is answered: the body of the answer, or a status, or nothing for a line that is cut. */
  answer?: (words: string, path: string) => unknown;
  /** The markup, when it is not the one that is kept. */
  body?: string;
  theme?: 'light' | 'dark';
  lang?: string;
}

/** What the page asked for and what it posted. */
export interface Parts {
  /** The words of each question, in their order. */
  asked: string[];
  /** The forms sent, each as its address and its fields. */
  sent: { path: string; fields: [string, string][] }[];
}

const fieldsOf = (request: Request): [string, string][] => [
  ...new URLSearchParams(request.postData() ?? ''),
];

/** Opens the page of the parts; `scripts` of the context decides whether they run. */
export async function openParts(page: Page, options: PartsOptions = {}): Promise<Parts> {
  const parts: Parts = { asked: [], sent: [] };
  const body = options.body ?? (await read('tests/e2e/support/parts.html'));
  const html = `<!doctype html>
<html lang="${options.lang ?? 'en'}"${options.theme === undefined ? '' : ` data-theme="${options.theme}"`}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Parts</title>
${STYLES.map((path) => `<link rel="stylesheet" href="/${path}">`).join('\n')}
<script type="importmap">{"imports":{"@platform/db/search":"/packages/db/src/search.ts"}}</script>
<script type="module" src="/start.js"></script>
</head>
<body class="pn sh pf">${body}</body>
</html>`;

  await page.route(`${PARTS_ORIGIN}/**`, async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.slice(1);
    if (request.method() === 'POST') {
      if (!path.startsWith('admin/complete/')) {
        parts.sent.push({ path: `/${path}`, fields: fieldsOf(request) });
        await route.fulfill({ contentType: 'text/html', body: '<title>Sent</title>' });
        return;
      }
      const words = fieldsOf(request).find(([name]) => name === 'words')?.[1] ?? '';
      parts.asked.push(words);
      const answer = await options.answer?.(words, `/${path}`);
      if (answer === undefined) await route.abort('internetdisconnected');
      else if (typeof answer === 'number') await route.fulfill({ status: answer, json: {} });
      else await route.fulfill({ json: { answers: answer } });
      return;
    }
    if (path === '') await route.fulfill({ contentType: 'text/html', body: html });
    else if (path === 'start.js') {
      await route.fulfill({ contentType: 'text/javascript', body: START });
    } else if (path.endsWith('.ts')) {
      await route.fulfill({
        contentType: 'text/javascript',
        body: stripTypeScriptTypes(await read(path)),
      });
    } else if (STYLES.includes(path)) {
      const text = await read(path);
      await route.fulfill({
        contentType: 'text/css',
        body: path.endsWith('.astro') ? rulesOf(text) : text,
      });
    } else await route.fulfill({ status: 404, body: '' });
  });
  await page.goto(`${PARTS_ORIGIN}/`);
  return parts;
}
