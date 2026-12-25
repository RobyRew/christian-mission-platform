/**
 * The choice of light or dark in what a page of the public site hands to a vendor (docs/slices/P1-23.md, section 6): the
 * widget of the bot check follows the device by itself, so only a choice has to be told to it.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { expect, test } from 'vitest';

import type { Appearance } from '@platform/ui/appearance';

import BotCheck from '../src/components/contact/BotCheck.astro';
import { testLocals } from './support/locals.ts';

async function widget(appearance: Appearance | undefined): Promise<string> {
  const container = await AstroContainer.create();
  const markup = await container.renderToString(BotCheck, {
    props: {
      siteKey: 'example-site-key',
      origin: 'https://bot.example.org',
      action: 'contact',
      callback: 'botCheckDone',
    },
    locals: { ...testLocals(), appearance },
  });
  return /<div[^>]*data-bot-check[^>]*>/.exec(markup)?.[0] ?? '';
}

test('the bot check is told the choice, and nothing where nobody chose', async () => {
  const left = await widget(undefined);
  expect(left).toContain('data-sitekey="example-site-key"');
  expect(left).not.toContain('data-theme');
  expect(await widget('light')).toContain('data-theme="light"');
  expect(await widget('dark')).toContain('data-theme="dark"');
});
