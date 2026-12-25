// docs/slices/P1-21.md, "The button": Share stands on the row of the home page's last action. The two components
// that draw that action take it in their default slot; without it they write what they wrote before they had one,
// since the call is also drawn on the content pages and in the editor's preview.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, it } from 'vitest';

import type { Block, CallToActionBlock } from '@platform/content/blocks';
import CallToAction from '@platform/content/components/CallToAction.astro';
import { type PublicImage } from '@platform/content/public';
import { SECTION_CLASS } from '@platform/content/section';
import { translate } from '@platform/i18n';
import type { PublicSeason } from '@platform/season/public';

import FinalCall from '../src/components/FinalCall.astro';
import HomePage from '../src/components/HomePage.astro';

const APPLY = 'https://app.example.test/apply/larkspur-2031';
const SHARE = '<a href="/share">Share</a>';

const CALL: CallToActionBlock = {
  key: 'bcall000001',
  type: 'call_to_action',
  line: { en: 'Come with us' },
  action: { kind: 'apply' },
};

/** A call with nothing to lead to: the site has no donate action here. */
const NOT_LED: CallToActionBlock = { ...CALL, action: { kind: 'donate' } };

function season(state: PublicSeason['state'] = 'registration_open'): PublicSeason {
  return {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    slug: 'larkspur-2031',
    name: { en: 'Larkspur Summer' },
    place: null,
    kind: 'mission',
    state,
    featured: true,
    timeZone: 'Europe/Bucharest',
    registrationOpensOn: '2031-03-01',
    registrationClosesOn: '2031-04-30',
    trainingDay: null,
    startsOn: '2031-08-03',
    endsOn: '2031-08-14',
    evaluationDay: null,
    answersOn: null,
    contributionDueOn: null,
    travelDueOn: null,
    statedAge: null,
    startHour: null,
    startsAt: new Date('2031-08-03T07:00:00Z'),
    trainingVenue: null,
    trainingAddress: null,
    trainingHour: null,
    hero: null,
    words: null,
    costs: [],
  };
}

type Component = Parameters<AstroContainer['renderToString']>[0];

async function draw(
  component: Component,
  props: Record<string, unknown>,
  slots: Record<string, string> = {},
): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(component, { props, slots, partial: true });
}

const call = (slots?: Record<string, string>, block: CallToActionBlock = CALL): Promise<string> =>
  draw(CallToAction, { block, locale: 'en', apply: APPLY, class: 'frame' }, slots);
const final = (slots?: Record<string, string>, block: CallToActionBlock | null = null) =>
  draw(FinalCall, { block, locale: 'en', values: undefined, apply: APPLY }, slots);

/** The row the action and what stands beside it are in, with what it holds. */
const row = (markup: string): string | undefined =>
  /<div class="flex flex-wrap items-center gap-3">(.*?)<\/div>/s.exec(markup)?.[1];

/** What the two components wrote before they had a slot, `@` standing for the section's own classes. */
const TITLE = 'class="max-w-measure text-title text-ink"';
const APPLY_CALL =
  `<section id="bcall000001" class="@ flex flex-col items-start gap-8"><h2 ${TITLE}>Come with us</h2>` +
  `<a href="${APPLY}" class="rw-btn rw-btn--primary rw-btn--lg rounded-full px-7 text-body shadow-none">Apply</a>` +
  '</section>';
const DEFAULT_CALL =
  `<section id="final-call" class="@ flex flex-col items-start gap-8"><h2 ${TITLE}>${translate('en', 'home.finalCall.line')}</h2>` +
  `<a class="rw-btn rounded-full rw-btn--primary shadow-none rw-btn--lg px-7 text-body" href="${APPLY}">Apply</a>` +
  '</section>';

describe('without an action beside it', () => {
  it('CallToAction writes the markup it wrote before it had a slot', async () => {
    expect(await call()).toBe(APPLY_CALL.replace('@', 'frame'));
    expect(await call(undefined, NOT_LED)).toBe('');
  });

  it('FinalCall writes the markup it wrote before it had a slot', async () => {
    expect(await final()).toBe(DEFAULT_CALL.replace('@', SECTION_CLASS));
    expect(await final(undefined, CALL)).toBe(APPLY_CALL.replace('@', SECTION_CLASS));
  });
});

describe('with an action beside it', () => {
  const beside = { default: SHARE };

  it('has both in one row, the call first, in the default call and in an editor’s', async () => {
    for (const markup of [await call(beside), await final(beside), await final(beside, CALL)]) {
      expect(row(markup)).toMatch(/^<a [^>]*>Apply<\/a><a href="\/share">Share<\/a>$/);
    }
  });

  it('is that action alone, in the section’s place, when the call leads nowhere', async () => {
    expect(await call(beside, NOT_LED)).toBe(`<div class="frame">${SHARE}</div>`);
  });
});

describe('the end of the home page', () => {
  const slots = { closing: '<p>The next step.</p>', share: SHARE };
  const page = (blocks: readonly Block[], given: PublicSeason | null): Promise<string> =>
    draw(
      HomePage,
      {
        blocks,
        images: new Map<string, PublicImage>(),
        season: given,
        regions: [],
        locale: 'en',
        acceptLanguage: null,
        links: { signIn: 'https://app.example.test/auth/sign-in', apply: APPLY },
        donateButtonId: 'TESTBUTTON0001',
        pagePaths: [],
        organisation: 'Lantern Hollow Fellowship',
        src: (name: string) => `/files/${name}`,
        now: new Date('2031-04-02T03:55:55Z'),
      },
      slots,
    );
  const give: CallToActionBlock = { ...CALL, key: 'bgive000001', action: { kind: 'donate' } };
  const words: Block = { key: 'brich000001', type: 'rich_text', body: { en: 'Some words.' } };

  it.each([
    ['its default call', []],
    ['an editor’s call', [CALL]],
    ['an editor’s call after another', [give, CALL]],
  ] as const)('has Share once, beside the action of %s', async (_, blocks) => {
    const markup = await page(blocks, season());
    expect(markup.split(SHARE)).toHaveLength(2);
    expect(row(markup)).toMatch(/>Apply<\/a><a href="\/share">Share<\/a>$/);
    expect(markup).not.toContain('The next step.');
  });

  it('leaves Share to the closing step after a section that is no call', async () => {
    const markup = await page([words], season('preparation'));
    expect(markup).toContain('The next step.');
    expect(markup).not.toContain(SHARE);
  });

  it('has none without a season, and no row for it', async () => {
    const markup = await page([give], null);
    expect(markup).toContain('id="bgive000001"');
    expect(markup).not.toContain(SHARE);
    expect(row(markup)).toBeUndefined();
  });
});
