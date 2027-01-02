// The choice of light or dark on the pages of `app` that stand outside the frame of the signed-in person
// (docs/slices/P1-23.md, section 6): the root element carries it, nothing carries it where nobody chose, and the
// browser is told the colour of the ground for one set or for both.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import { translator } from '@platform/i18n';
import type { Appearance } from '@platform/ui/appearance';

import type { EnterDrawn } from '../src/components/apply/one.ts';
import OneForm from '../src/components/apply/one/OneForm.astro';
import Mail from '../src/components/campaigns/Mail.astro';
import CodePage from '../src/components/door/CodePage.astro';
import Preview from '../src/components/email-templates/Preview.astro';
import App from '../src/layouts/App.astro';
import { loadSettings } from '../src/settings.ts';
import { onePage } from './support/one-page.ts';

const settings = loadSettings({
  APP_ORIGIN: 'https://app.example.org',
  ORG_NAME: 'Example Missions',
  APP_SESSION_SECRET: 'session-secret-of-an-example-0001',
  IDP_ENDPOINT: 'https://id.example.org',
  IDP_APP_ID: 'example-app-id',
  IDP_APP_SECRET: 'example-app-secret-0001',
  IDP_WEBHOOK_SIGNING_KEY: 'example-signing-key-0001',
  IDP_READER_APP_ID: 'example-reader-id',
  IDP_READER_APP_SECRET: 'example-reader-secret-0001',
  WEB_ORIGIN: 'https://example.org',
  DATABASE_APP_URL: 'postgresql://app_rw:database-password-0001@db.example.invalid:5432/platform',
});

async function page(
  appearance: Appearance | undefined,
): Promise<{ root: string; colours: string[] }> {
  const container = await AstroContainer.create();
  const markup = await container.renderToString(App, {
    props: { title: 'A page', locale: 'en' },
    slots: { default: '<h1>A page</h1>' },
    locals: { settings, appearance } as unknown as App.Locals,
  });
  return {
    root: /<html[^>]*>/.exec(markup)?.[0] ?? '',
    colours: markup.match(/<meta name="theme-color"[^>]*>/g) ?? [],
  };
}

describe('the plain layout', () => {
  test('leaves the device to decide where nobody chose', async () => {
    const { root, colours } = await page(undefined);
    expect(root).toBe('<html lang="en">');
    expect(colours).toHaveLength(2);
    // The whole line, since the service worker looks for it in the page it keeps (src/portal/worker.ts, `asChosen`).
    const line = (set: string): RegExp =>
      new RegExp(
        `^<meta name="theme-color" content="#[0-9a-f]{6}" media="\\(prefers-color-scheme: ${set}\\)">$`,
      );
    expect(colours[0]).toMatch(line('light'));
    expect(colours[1]).toMatch(line('dark'));
  });

  test.each(['light', 'dark'] as const)('is drawn in %s for whoever chose it', async (choice) => {
    const { root, colours } = await page(choice);
    expect(root).toBe(`<html lang="en" data-theme="${choice}">`);
    expect(colours).toHaveLength(1);
    expect(colours[0]).not.toContain('media=');
  });
});

describe('the bot check', () => {
  // The vendor's widget follows the device by itself; only a choice has to be told to it.
  const botCheck = { siteKey: 'example-site-key', script: 'https://bot.example.org/api.js' };
  const enter = {
    locale: 'en',
    view: 'enter',
    status: 200,
    email: '',
    code: undefined,
    errors: [],
    notice: undefined,
    token: 'example-token',
    botCheck,
  } satisfies EnterDrawn;
  const pages = {
    'the code by email': [CodePage, { drawn: enter }],
    'the application': [OneForm, { page: onePage('en', { botCheck }), t: translator('en') }],
  } as const;

  test.each(Object.keys(pages) as (keyof typeof pages)[])(
    'of %s is told the choice, and nothing where nobody chose',
    async (name) => {
      const [component, props] = pages[name];
      const drawn = async (appearance: Appearance | undefined): Promise<string | undefined> => {
        const container = await AstroContainer.create();
        const markup = await container.renderToString(component, {
          props,
          request: new Request('https://app.example.org/applications'),
          locals: { settings, appearance } as unknown as App.Locals,
        });
        const widget = /<div[^>]*class="cf-turnstile[^>]*>/.exec(markup)?.[0];
        expect(widget).toBeDefined();
        return /data-theme="([^"]*)"/.exec(widget ?? '')?.[1];
      };
      expect(await drawn(undefined)).toBeUndefined();
      expect(await drawn('light')).toBe('light');
      expect(await drawn('dark')).toBe('dark');
    },
  );
});

describe('an email drawn inside a page', () => {
  test('of the automatic ones keeps the light set, which is the only one an email has', async () => {
    const container = await AstroContainer.create();
    const markup = await container.renderToString(Preview, {
      props: {
        letter: {
          subject: [{ text: 'An update', filled: false }],
          heading: [{ text: 'An update', filled: false }],
          paragraphs: [[{ text: 'Hello Sam', filled: false }]],
        },
        fill: {
          organisation: 'Example Missions',
          holes: {},
          after: [],
          foot: 'This message was sent by Example Missions.',
          href: 'https://app.example.org/',
        },
        language: 'en',
        locale: 'en',
      },
    });
    expect(/<div class="em-mail"[^>]*>/.exec(markup)?.[0]).toContain('data-theme="light"');
  });

  test('of a message to many keeps it too, and one read in the app has the colours of the page', async () => {
    const container = await AstroContainer.create();
    const card = async (email: boolean): Promise<string> => {
      const markup = await container.renderToString(Mail, {
        props: { language: 'en', subject: 'Bring boots', paragraphs: ['The path is wet.'], email },
        locals: { settings } as never,
      });
      return /<article[^>]*class="cm-message"[^>]*>/.exec(markup)?.[0] ?? '';
    };
    expect(await card(true)).toContain('data-theme="light"');
    expect(await card(false)).toContain('<article');
    expect(await card(false)).not.toContain('data-theme');
  });
});
