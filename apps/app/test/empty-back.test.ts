// Hardening review H6 (docs/hardening.md), P1-18-pages.1 and what its verifier found beside it: an empty
// state links the list of seasons only for someone its guard lets in, and no page of a season or of the
// email templates draws that link without asking. Every value is invented.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS, TARGET_A } from '@platform/core/access/harness';

import { emptyBack, listBack } from '../src/components/form-builder/empty-back.ts';

const SEASON = TARGET_A.season ?? '';
const OTHER_SEASON = '5eed0002-0000-4000-8000-0000000000ee';

function persona(name: string): Actor {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no ${name}`);
  return { ...actor, secondFactor: true };
}

describe('the link of an empty state', () => {
  test('the list of seasons is linked for the Director and not for a Coordinator of one season', () => {
    expect(listBack(persona('director'))).toEqual({
      path: '/admin/seasons',
      words: 'season.page.back',
    });
    expect(listBack(persona('coordinator of season A'))).toBeUndefined();
  });

  test('a Coordinator of one season is led to that season, and nowhere for another season', () => {
    const coordinator = persona('coordinator of season A');
    expect(emptyBack(coordinator, SEASON)).toEqual({
      path: `/admin/seasons/${SEASON}`,
      words: 'questions.page.back',
    });
    expect(emptyBack(coordinator, OTHER_SEASON)).toBeUndefined();
    expect(emptyBack(coordinator, 'not-an-id')).toBeUndefined();
  });
});

describe('no page draws the list of seasons without asking', () => {
  const source = fileURLToPath(new URL('../src', import.meta.url));

  /** Every `.astro` file under `folder`, at any depth. */
  function pagesUnder(folder: string): string[] {
    return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) return pagesUnder(path);
      return entry.name.endsWith('.astro') ? [path] : [];
    });
  }

  test.each([
    join(source, 'pages', 'admin', 'seasons', '[season]'),
    join(source, 'components', 'email-templates'),
  ])('under %s', (folder) => {
    const pages = pagesUnder(folder);
    expect(pages.length).toBeGreaterThan(0);
    // The link to the list is drawn from `listBack` or `emptyBack`, which ask the route's guard; a page
    // that writes the list's path into a link itself decides it for everyone.
    const unasked = pages.filter((path) =>
      /withQuery\(\s*(SEASONS_PATH|'\/admin\/seasons')\s*,/u.test(readFileSync(path, 'utf8')),
    );
    expect(unasked).toEqual([]);
  });
});
