// Money for a leader without the second step (docs/slices/P1-23.md, section 4; docs/slices/P1-22.md, 3.13): the refusal of
// its guard is drawn in its place, in the frame of the app, with one sentence and one button that comes back; whoever
// works in the office, and any other address, has the card of the door as before (refused.render.test.ts). The middleware
// alone sets a refusal (door-middleware.test.ts). Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, expect, test, vi } from 'vitest';

import { PLACES } from '@platform/core/access/harness';
import { type Locale, translator } from '@platform/i18n';

import type { Refused } from '../src/middleware.ts';
import RefusedPage from '../src/pages/refused.astro';
import type * as PersonOf from '../src/portal/person.ts';
import { wordsOf } from './support/queue-world.ts';
import {
  DIRECTOR,
  GOER,
  LEADER,
  personOf,
  shellLocals,
  type Someone,
} from './support/shell-world.ts';

const world = vi.hoisted((): { who?: Someone; leads?: string[] | undefined } => ({}));
vi.mock('../src/portal/person.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof PersonOf>()),
  portalPerson: () =>
    Promise.resolve({
      ...personOf(world.who ?? LEADER),
      ...(world.leads === undefined ? {} : { leads: world.leads }),
    }),
}));

const LACKS: Refused = { status: 403, error: 'second-factor' };
const WAITS: Refused = { status: 403, error: 'forbidden', roleWaits: true };

async function draw(
  path: string,
  { who = LEADER, refused = LACKS }: { who?: Someone; refused?: Refused } = {},
): Promise<{ status: number; page: string; main: string }> {
  world.who = who;
  const locals = shellLocals(who);
  // What the middleware leaves of who asks: the session and the person.
  locals.access = { ...locals.access, actor: undefined };
  locals.portalActor = Promise.resolve(undefined);
  locals.refused = refused;
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(RefusedPage, {
    request: new Request(new URL(path, 'https://app.example.org')),
    locals,
    partial: false,
  });
  const page = await response.text();
  return {
    status: response.status,
    page,
    main: /<main\b[\s\S]*<\/main>/.exec(page)?.[0] ?? '',
  };
}

beforeEach(() => {
  world.leads = undefined;
});

test.each<Locale>(['en', 'ro', 'es'])(
  'a leader reads one sentence and has one button in the place of Money (%s)',
  async (locale) => {
    const t = translator(locale);
    for (const refused of [LACKS, WAITS]) {
      const { status, page, main } = await draw(`/money?lang=${locale}`, { refused });
      expect(status).toBe(403);
      expect(main).toMatch(new RegExp(`<h1[^>]*>\\s*${t('portal.place.money')}\\s*</h1>`));
      expect(wordsOf(main)).toContain(
        `${t('refusedPage.money.text')} ${t('refusedPage.secondFactor.link')}`,
      );
      const buttons = main.match(/<a\b[^>]*pk-button[^>]*>/g) ?? [];
      expect(buttons).toHaveLength(1);
      expect(buttons[0]).toContain('pk-button--primary');
      const [, href = ''] = /href="([^"]*)"/.exec(buttons[0] ?? '') ?? [];
      const step = new URL(href.replaceAll('&#38;', '&'), 'https://app.example.org');
      expect(step.pathname).toBe('/account/second-factor');
      expect(step.searchParams.get('returnTo')).toBe(`/money?lang=${locale}`);
      // The places stand as on any page of theirs, and the Receipt button, which would be refused too, does not.
      expect(page).toMatch(/<a[^>]*href="\/money[^"]*"[^>]*aria-current="page"/);
      expect(page).not.toContain('pt-receipt');
      expect(main).not.toMatch(/MDL|USD|\d,\d{3}/);
    }
  },
);

test('so do the addresses the money of a team had', async () => {
  for (const path of ['/portal/money', '/portal/money/5ca1e000-0000-4000-8000-0000000000a2']) {
    expect(wordsOf((await draw(path)).main)).toContain('To open the money of your team');
  }
});

test('anybody else, and any other address, has the card of the door', async () => {
  const card = translator('en')('refusedPage.secondFactor.title');
  expect((await draw('/money', { who: DIRECTOR })).page).toContain(card);
  expect((await draw('/money', { who: GOER })).page).toContain(card);
  expect((await draw('/people')).page).toContain(card);
  expect((await draw('/moneybox')).page).toContain(card);
  // Whoever leads a team and works in the office has the season's money there, not a page of a leader.
  world.leads = [PLACES.teamA];
  expect((await draw('/money', { who: DIRECTOR })).page).toContain(card);
  world.leads = undefined;
  // An account that may never open Money is promised nothing by a step.
  const never = await draw('/money', { refused: { status: 403, error: 'forbidden' } });
  expect(never.page).toContain(translator('en')('refusedPage.forbidden.title'));
});
