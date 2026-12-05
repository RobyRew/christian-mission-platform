// The Mission page's season section without a featured season (docs/slices/P1-07.md, decision 7): one
// sentence, in the page's language, and no apply action.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import { translator } from '@platform/i18n';

import MissionSeason from '../src/components/MissionSeason.astro';
import { testLocals } from './support/locals.ts';

describe('MissionSeason without a featured season', () => {
  test.each(['en', 'ro', 'es'] as const)(
    'says in %s that no mission is announced',
    async (locale) => {
      const container = await AstroContainer.create();
      const markup = await container.renderToString(MissionSeason, {
        props: { facts: null },
        locals: testLocals(locale),
        partial: true,
      });
      expect(markup).toContain(translator(locale)('mission.none'));
      expect(markup).not.toContain('data-apply-anchor');
    },
  );
});
