// docs/slices/P1-21.md, "The button", and docs/slices/P1-22.md, 3.14: the home page ends with one line, very large, its
// action and Share on the row of that action. The components that draw a call take what stands beside it in their
// default slot; `CallToAction` without it writes what it wrote before it had one, since it is also drawn on the
// content pages and in the editor's preview.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, it } from 'vitest';

import type { Block, CallToActionBlock } from '@platform/content/blocks';
import CallToAction from '@platform/content/components/CallToAction.astro';
import { type PublicImage } from '@platform/content/public';
import { SECTION_CLASS } from '@platform/content/section';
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
const final = (slots?: Record<string, string>, block: CallToActionBlock = CALL) =>
  draw(FinalCall, { block, locale: 'en', values: undefined, apply: APPLY }, slots);

/** The row the action and what stands beside it are in, with what it holds. */
const row = (markup: string): string | undefined =>
  /<div class="flex flex-wrap items-center gap-[^"]*">(.*?)<\/div>/s.exec(markup)?.[1];

/** What the two components wrote before they had a slot, `@` standing for the section's own classes. */
const TITLE = 'class="max-w-measure text-title text-ink"';
const APPLY_CALL =
  `<section id="bcall000001" class="@ flex flex-col items-start gap-8"><h2 ${TITLE}>Come with us</h2>` +
  `<a href="${APPLY}" class="rw-btn rw-btn--primary rw-btn--lg rounded-full px-7 text-body shadow-none" data-apply-end="true">Apply</a>` +
  '</section>';
describe('without an action beside it', () => {
  it('CallToAction writes the markup it wrote before it had a slot, with the mark of its action', async () => {
    expect(await call()).toBe(APPLY_CALL.replace('@', 'frame'));
    expect(await call(undefined, NOT_LED)).toBe('');
  });

  it('FinalCall draws its line as the last of the page is drawn, with the large action alone', async () => {
    const markup = await final();
    expect(markup).toContain(`<section id="bcall000001" class="${SECTION_CLASS} `);
    expect(markup).toMatch(/<h2 class="[^"]*\btext-split\b[^"]*">\s*Come with us\s*<\/h2>/);
    expect(row(markup)).toMatch(/^\s*<a [^>]*>\s*Apply\s*<\/a>\s*$/);
  });

  it('FinalCall marks its action as the page’s last, for which the bar’s button steps aside', async () => {
    const [action] = (await final()).match(/<a\b[^>]*>/g) ?? [];
    expect(action).toMatch(/\sdata-apply-end(?=[\s>=])/);
    // The mark of the first screen hides the bar's button before a script has looked: the opening's alone.
    expect(action).not.toContain('data-apply-anchor');
  });

  it('CallToAction marks the season’s action too, and no other action', async () => {
    const mark = /\sdata-apply-end(?=[\s>=])/;
    expect(await call()).toMatch(mark);
    expect(await call({ default: SHARE })).toMatch(mark);
    const read: CallToActionBlock = {
      ...CALL,
      action: { kind: 'link', label: { en: 'Read more' }, href: '/about' },
    };
    const give: CallToActionBlock = { ...CALL, action: { kind: 'donate' } };
    for (const block of [read, give]) {
      const markup = await draw(CallToAction, {
        block,
        locale: 'en',
        apply: APPLY,
        donateButtonId: 'EXAMPLEBUTTON1',
      });
      expect(markup).toContain('<a href=');
      expect(markup).not.toMatch(mark);
    }
  });

  it('FinalCall draws nothing without words or without a way to apply', async () => {
    expect((await final(undefined, { ...CALL, line: { en: ' ' } })).trim()).toBe('');
    const nowhere = await draw(FinalCall, {
      block: CALL,
      locale: 'en',
      values: undefined,
      apply: undefined,
    });
    expect(nowhere.trim()).toBe('');
  });
});

describe('with an action beside it', () => {
  const beside = { default: SHARE };

  it('has both in one row, the call first', async () => {
    for (const markup of [await call(beside), await final(beside)]) {
      expect(row(markup)).toMatch(
        /^\s*<a [^>]*>\s*Apply\s*<\/a>\s*<a href="\/share">Share<\/a>\s*$/,
      );
    }
  });

  it('is that action alone, in the section’s place, when the call leads nowhere', async () => {
    expect(await call(beside, NOT_LED)).toBe(`<div class="frame">${SHARE}</div>`);
  });
});

describe('the end of the home page', () => {
  const slots = { closing: '<p>The next step.</p>', share: SHARE };
  const page = (
    blocks: readonly Block[],
    given: PublicSeason | null,
    now = new Date('2031-04-02T03:55:55Z'),
  ): Promise<string> =>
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
        organisation: 'Lantern Hollow Fellowship',
        src: (name: string) => `/files/${name}`,
        now,
      },
      slots,
    );
  const give: CallToActionBlock = { ...CALL, key: 'bgive000001', action: { kind: 'donate' } };
  const words: Block = { key: 'brich000001', type: 'rich_text', body: { en: 'Some words.' } };

  it.each([
    ['an editor’s call', [CALL]],
    ['an editor’s call before another', [CALL, give]],
  ] as const)('has Share once, beside the action of %s', async (_, blocks) => {
    const markup = await page(blocks, season());
    expect(markup.split(SHARE)).toHaveLength(2);
    expect(markup).toMatch(
      />\s*Apply\s*<\/a>\s*<a href="\/share">Share<\/a>\s*<\/div>\s*<\/section>/,
    );
    expect(markup).not.toContain('The next step.');
  });

  it('is the site’s next step, which has its own Share, without an editor’s call or past the last day', async () => {
    const late = new Date('2031-05-01T10:00:00Z');
    for (const markup of [
      await page([], season()),
      await page([{ ...CALL, line: { en: ' ' } }], season()),
      await page([CALL], season(), late),
    ]) {
      expect(markup).toContain('The next step.');
      expect(markup).not.toContain(SHARE);
      expect(markup).not.toContain('Come with us');
    }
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
