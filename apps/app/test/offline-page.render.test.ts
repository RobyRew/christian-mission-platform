/**
 * The row of the materials on the page of what works without a connection (docs/slices/P2-05.md, choice 8;
 * docs/slices/P1-23.md, section 4). The worker writes a row when the device holds the address its template names, which
 * is the kept list; the row itself leads to the place, and the worker answers the place with that list.
 */
import { readFileSync } from 'node:fs';

import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { expect, test } from 'vitest';

import { MATERIALS_PATH } from '../src/components/portal-resources/paths.ts';
import Offline from '../src/pages/offline.astro';
import { OFFLINE_PATHS, READING_LIST } from '../src/portal/worker.ts';
import { GOER, shellLocals } from './support/shell-world.ts';

test('the row of the materials waits for the kept list and leads to Materials', async () => {
  const container = await AstroContainer.create();
  const drawn = await container.renderToResponse(Offline, {
    request: new Request('https://app.example.org/offline?lang=en'),
    locals: shellLocals(GOER),
    partial: false,
  });
  const rows = [
    ...(await drawn.text()).matchAll(/<template data-kept-row="([^"]+)">([\s\S]*?)<\/template>/g),
  ].map(([, held, row]) => ({ held, leads: /href="([^"]+)"/.exec(row ?? '')?.[1] }));
  expect(rows).toContainEqual({ held: READING_LIST, leads: MATERIALS_PATH });
  expect(OFFLINE_PATHS).toContain(MATERIALS_PATH);
});

test('the name over what the device holds is a heading of the page, and no small capitals', () => {
  const page = readFileSync(new URL('../src/pages/offline.astro', import.meta.url), 'utf8');
  const label = page.split('.app-main .pk-list-group .pk-list-label {')[1]?.split('}')[0] ?? '';
  expect(label).toContain('text-transform: none;');
  expect(label).toContain('color: var(--ink);');
  expect(page).not.toMatch(/text-transform: uppercase|small-caps/);
});
