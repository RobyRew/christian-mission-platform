// docs/hardening.md, "P2-06 — checklists and the acknowledgement of the rules": the routes' guards of
// `app` and the two card components, each written from its sentence and drawn with the container API. Every
// name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import type { Card } from '@platform/season/checklists/rules';
import { translator } from '@platform/i18n';

import CheckList from '../src/components/checklists/CheckList.astro';
import RuleList from '../src/components/checklists/RuleList.astro';
import { ROUTES } from '../src/routes.ts';

const SEASON = '5eed0002-0000-4000-8000-000000000001';
const t = translator('en');

/** A word as the markup writes it. */
function escaped(text: string): string {
  return text.replace(/'/g, '&#39;');
}

const CARD: Card = {
  id: 'bexample002-1',
  tone: 'bring',
  title: 'Pack',
  titleLang: undefined,
  items: [
    { key: 'iexamplebr1', text: 'A water bottle', lang: undefined },
    { key: 'iexamplebr2', text: 'A hat', lang: undefined },
  ],
};

async function drawn(component: typeof CheckList, props: Record<string, unknown>): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(component, { props });
}

describe('the routes of the checklists are guarded as the sentence says', () => {
  test('the list and the rules ask checklists.use anywhere', () => {
    for (const [pattern, methods] of [
      ['/checklists', ['GET']],
      ['/checklists/rules', ['GET', 'POST']],
    ] as const) {
      for (const method of methods) {
        expect(ROUTES[pattern]?.methods[method]).toMatchObject({
          kind: 'permission',
          permission: 'checklists.use',
          anywhere: true,
        });
      }
    }
  });

  test('a season asks checklists.use for the season of the address', () => {
    for (const method of ['GET', 'POST'] as const) {
      const guard = ROUTES['/checklists/[season]']?.methods[method];
      expect(guard).toMatchObject({ kind: 'permission', permission: 'checklists.use' });
      if (guard?.kind !== 'permission') throw new Error('The route has no permission guard');
      expect(guard.anywhere).toBeUndefined();
      expect(guard.target({ season: SEASON })).toEqual({ season: SEASON });
      expect(guard.target({ season: 'not-an-id' })).toBeUndefined();
    }
  });

  test('the staff tab asks applications.read for the season, and only reads', () => {
    const entry = ROUTES['/admin/seasons/[season]/checklists'];
    const guard = entry?.methods.GET;
    expect(guard).toMatchObject({ kind: 'permission', permission: 'applications.read' });
    if (guard?.kind !== 'permission') throw new Error('The route has no permission guard');
    expect(guard.anywhere).toBeUndefined();
    expect(guard.target({ season: SEASON })).toEqual({ season: SEASON });
    expect(entry?.methods.POST).toBeUndefined();
  });
});

describe('CheckList.astro posts the opposite of the drawn state and says it', () => {
  test('a ticked item posts done=0 and is pressed, an open one posts done=1 and is not', async () => {
    const markup = await drawn(CheckList, {
      card: CARD,
      locale: 'en',
      ticked: new Set(['iexamplebr1']),
      action: '/checklists/season',
      readOnly: false,
    });
    const forms = markup.split('<form').slice(1);
    expect(forms).toHaveLength(2);
    // What is not done stands above what is.
    const [open, ticked] = forms;
    expect(ticked).toContain('name="item" value="iexamplebr1"');
    expect(ticked).toContain('name="done" value="0"');
    expect(ticked).toContain('aria-pressed="true"');
    expect(open).toContain('name="item" value="iexamplebr2"');
    expect(open).toContain('name="done" value="1"');
    expect(open).toContain('aria-pressed="false"');
  });

  test('in an archived season it draws no form and says each state in a hidden word', async () => {
    const markup = await drawn(CheckList, {
      card: CARD,
      locale: 'en',
      ticked: new Set(['iexamplebr1']),
      action: '/checklists/season',
      readOnly: true,
    });
    expect(markup).not.toContain('<form');
    expect(markup).not.toContain('<button');
    expect(markup).not.toContain('aria-pressed');
    expect(markup).toContain(`<span class="pn-hidden">${t('checklists.item.done')}</span>`);
    expect(markup).toContain(`<span class="pn-hidden">${t('checklists.item.todo')}</span>`);
  });
});

describe('a card says its tone in words before its title', () => {
  test.each([
    ['bring', 'blocks.ruleCards.bring'],
    ['note', 'blocks.ruleCards.note'],
  ] as const)('CheckList says the word of the %s tone first', async (tone, key) => {
    const markup = await drawn(CheckList, {
      card: { ...CARD, tone },
      locale: 'en',
      ticked: new Set<string>(),
      action: '/checklists/season',
      readOnly: false,
    });
    expect(markup).toContain(
      `<span class="pn-hidden">${escaped(t(key))}: </span><span>Pack</span>`,
    );
  });

  test.each([
    ['do', 'blocks.ruleCards.do'],
    ['dont', 'blocks.ruleCards.dont'],
    ['bring', 'blocks.ruleCards.bring'],
    ['note', 'blocks.ruleCards.note'],
  ] as const)('RuleList says the word of the %s tone first', async (tone, key) => {
    const markup = await drawn(RuleList, { card: { ...CARD, tone }, locale: 'en' });
    expect(markup).toContain(
      `<span class="pn-hidden">${escaped(t(key))}: </span><span>Pack</span>`,
    );
  });
});
