// Rules of P1-18 (docs/hardening.md, "the control panel") for the layout and the language control: the
// panel's layout refuses a page reached without a session and an actor, the language control marks the
// language in use with aria-current and a check, and the frame's sheets hold the breakpoint of the side bar, the
// 44 px targets of a phone and the reduced-motion rule. The style sheets are read as text: a browser would be needed to measure
// it. Every name is invented.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import { actorOf, PERSONAS } from '@platform/core/access/harness';

import { frameOf, languageMenu } from '../src/layouts/frame.ts';
import Panel from '../src/layouts/Panel.astro';
import type { Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import { loadSettings } from '../src/settings.ts';

const SETTINGS = loadSettings({
  APP_ORIGIN: 'https://app.example.org',
  APP_SESSION_SECRET: 'session-secret-of-an-example-0001',
  IDP_ENDPOINT: 'https://id.example.org',
  IDP_APP_ID: 'example-app-id',
  IDP_APP_SECRET: 'example-app-secret-0001',
  IDP_WEBHOOK_SIGNING_KEY: 'example-signing-key-0001',
  IDP_READER_APP_ID: 'example-reader-id',
  IDP_READER_APP_SECRET: 'example-reader-secret-0001',
  WEB_ORIGIN: 'https://example.org',
  DATABASE_APP_URL: 'postgresql://app_rw:database-password-0001@db.example.org:5432/platform',
  ORG_NAME: 'Example Mission',
});

const SESSION: Session = {
  sub: 'user-example',
  signedInAt: 1_800_000_000_000,
  handle: 'example_reader',
  verifiedEmail: undefined,
};

const DIRECTOR = PERSONAS.find((each) => each.name === 'director');
const ACTOR = DIRECTOR === undefined ? undefined : actorOf(DIRECTOR);

function localsOf(held: boolean): App.Locals {
  return {
    settings: SETTINGS,
    requestId: 'example-request-id',
    access: {
      session: held ? SESSION : undefined,
      person: ACTOR?.person,
      actor: held ? ACTOR : undefined,
      decision: undefined,
    },
    services: () => ({ pool: undefined }) as unknown as AppServices,
  };
}

async function drawPanel(held: boolean): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(Panel, {
    request: new Request('https://app.example.org/admin'),
    locals: localsOf(held),
    props: { title: 'Example title', locale: 'en' },
  });
}

describe('the panel layout', () => {
  test('throws when reached without a session and an actor, and draws with both', async () => {
    await expect(drawPanel(false)).rejects.toThrow(/without a session and an actor/);
    const body = await drawPanel(true);
    expect(body).toContain('Example title');
  });
});

describe('the language control', () => {
  test('marks the language in use with aria-current and a check, and no other', () => {
    const frame = frameOf({
      locale: 'ro',
      webOrigin: 'https://example.org',
      organisation: 'Example Mission',
    });
    if (frame.languages === undefined) throw new Error('the frame has no languages');
    const markup = languageMenu(frame.languages, 'ro');
    const rows = [...markup.matchAll(/<a class="app-language"[^>]*>[\s\S]*?<\/a>/g)].map(
      (found) => found[0],
    );
    expect(rows).toHaveLength(frame.languages.links.length);
    const current = rows.filter((row) => row.includes('aria-current="true"'));
    expect(current).toHaveLength(1);
    expect(current[0]).toContain('hreflang="ro"');
    expect(current[0]).toContain('<svg');
    for (const row of rows.filter((each) => !each.includes('aria-current'))) {
      expect(row).not.toContain('<svg');
    }
  });
});

/** The two sheets that draw a page behind the sign-in, the frame's and the kit's. */
const [ONE = '', KIT = ''] = ['one', 'panel'].map((name) =>
  readFileSync(fileURLToPath(new URL(`../src/layouts/${name}.css`, import.meta.url)), 'utf8'),
);
const TOKENS = readFileSync(
  fileURLToPath(new URL('../../../packages/ui/src/tokens.css', import.meta.url)),
  'utf8',
);

/** The bodies of every `@media` block of `CSS` whose condition is exactly `condition`, joined. */
function mediaOf(CSS: string, condition: string): string {
  const head = `@media ${condition} {`;
  let found = '';
  let from = CSS.indexOf(head);
  while (from !== -1) {
    let depth = 1;
    let index = from + head.length;
    while (depth > 0 && index < CSS.length) {
      const char = CSS[index];
      if (char === '{') depth += 1;
      if (char === '}') depth -= 1;
      index += 1;
    }
    found += CSS.slice(from + head.length, index - 1);
    from = CSS.indexOf(head, index);
  }
  return found;
}

describe('the sheets of the frame', () => {
  test('draw the side bar as a column of the page from 1024 px (64rem) alone', () => {
    expect(mediaOf(ONE, '(min-width: 64rem)')).toMatch(
      /grid-template-columns:\s*var\(--pn-side\) minmax\(0, 1fr\)/,
    );
    // Under it the side bar is the sheet Menu opens: the page has one column.
    expect(ONE).not.toMatch(/^\.pn-shell\s*\{[^}]*grid-template-columns/m);
    expect(mediaOf(ONE, '(min-width: 48rem)')).not.toContain('--pn-side');
  });

  test('give the targets of a finger 44 px, on a desk with a touch screen too', () => {
    expect(TOKENS).toMatch(/--mp-target:\s*2\.75rem/);
    // The places of the bar and Receipt beside it, and the places of the side bar.
    const tab = /\.pn-tab\s*\{[^}]*min-height:\s*([\d.]+)rem/.exec(ONE)?.[1];
    expect(Number(tab)).toBeGreaterThanOrEqual(2.75);
    expect(mediaOf(ONE, '(min-width: 64rem) and (pointer: coarse)')).toMatch(
      /min-height:\s*var\(--mp-target\)/,
    );
  });

  test('take every movement away under prefers-reduced-motion', () => {
    expect(mediaOf(KIT, '(prefers-reduced-motion: reduce)')).toMatch(/transition-duration:\s*0s/);
    expect(mediaOf(ONE, '(prefers-reduced-motion: reduce)')).toMatch(/animation:\s*none/);
  });
});
