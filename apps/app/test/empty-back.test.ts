// Hardening review H6 (docs/hardening.md), P1-18-pages.1 and what its verifier found beside it: an empty
// state links only a page its reader's guard lets them open. The list of seasons, which a Coordinator of one season was
// led to and refused by, is no page any more: the link is the settings of a season (docs/slices/P1-23.md, section 5),
// which open for whoever may change one, and for nobody else. No page of a season or of the email templates writes the
// address of the list itself. Every value is invented.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';

import { listBack } from '../src/components/form-builder/empty-back.ts';

function persona(name: string): Actor {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no ${name}`);
  return { ...actor, secondFactor: true };
}

describe('the link of an empty state', () => {
  test.each(['director', 'coordinator of season A'])(
    'the settings of a season are linked for the %s',
    (name) => {
      expect(listBack(persona(name))).toEqual({ path: '/season', words: 'app.place.season' });
    },
  );

  test('nothing is linked for a Team Leader, who may change no season', () => {
    expect(listBack(persona('team leader of team A'))).toBeUndefined();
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
    // The link is drawn from `listBack`, which asks the route's guard; a page that writes the address of the
    // list into a link itself decides it for everyone.
    const unasked = pages.filter((path) =>
      /withQuery\(\s*(SEASONS_PATH|'\/admin\/seasons')\s*,/u.test(readFileSync(path, 'utf8')),
    );
    expect(unasked).toEqual([]);
  });
});
