/**
 * The files of the pages that became a part of another one (docs/slices/P1-22.md, "Every old address of the site"),
 * asked through Astro's container API: each answers with the one step of src/moved.ts, on the site's own origin,
 * whatever origin the request names. The two of the form still answer their post, which contact.integration.test.ts
 * reads.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { expect, test } from 'vitest';

import { movedTo } from '../src/moved.ts';
import Calendar from '../src/pages/calendar.astro';
import Contact from '../src/pages/contact/index.astro';
import Location from '../src/pages/contact/location.astro';
import Mission from '../src/pages/mission.astro';
import Resources from '../src/pages/resources.astro';
import Testimonials from '../src/pages/testimonials.astro';
import { testLocals } from './support/locals.ts';

test.each([
  ['/mission', Mission],
  ['/testimonials', Testimonials],
  ['/calendar', Calendar],
  ['/resources', Resources],
  ['/contact', Contact],
  ['/contact/location', Location],
])('%s is answered by its own page file', async (path, page) => {
  const container = await AstroContainer.create();
  const answer = await container.renderToResponse(page, {
    request: new Request(`https://other.example.net${path}?lang=ro&next=https://evil.example/`),
    locals: testLocals('ro', { path }),
  });
  expect(answer.status).toBe(301);
  expect(answer.headers.get('Location')).toBe(
    `https://www.example.org${movedTo(path, new URLSearchParams('lang=ro'))}`,
  );
  expect(await answer.text()).toBe('');
});
