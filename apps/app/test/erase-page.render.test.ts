// The step before a person's erasure (docs/slices/P4-02.md, part 2), drawn with the container API and a stand-in of its
// reader: opened from a request under Personal data it leads back to that request, and from the person's own page to
// that page.
//
// Every name is invented.
import { beforeEach, expect, test, vi } from 'vitest';

import { translator } from '@platform/i18n';

import { type ErasePage, loadErasePage } from '../src/components/lifecycle/load.ts';
import Erase from '../src/pages/admin/people/[person]/erase.astro';
import { drawPage, id, NOW, words } from './support/data-world.ts';
import { DIRECTOR, personOf } from './support/shell-world.ts';

vi.mock('../src/portal/person.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, portalPerson: () => Promise.resolve(personOf(DIRECTOR)) };
});
vi.mock('../src/components/lifecycle/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadErasePage: vi.fn() };
});

const PERSON = id(202);
const PATH = `/admin/people/${PERSON}/erase`;
const t = translator('en');

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
});

/** Where the button that leaves the erasure undone leads. */
async function cancel(query: string, request: ErasePage['request']): Promise<string | undefined> {
  vi.mocked(loadErasePage).mockResolvedValue({
    subject: { id: PERSON, name: 'Nadia Example', erasure: null } as ErasePage['subject'],
    holdings: [{ group: 'applications', rows: 2, kept: false }],
    request,
    recent: true,
  });
  const { body } = await drawPage(Erase, `${PATH}${query}`, { params: { person: PERSON } });
  const links = [
    ...body.matchAll(/<a class="se-button[^"]*"[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g),
  ];
  return links.find(([, , inner = '']) => words(inner) === t('lifecycle.erase.cancel'))?.[1];
}

test('leads back to the request it answers, or to the person', async () => {
  const request = {
    id: id(102),
    person: PERSON,
    kind: 'erasure',
    createdAt: '2027-04-26T10:00:00.000Z',
  } as ErasePage['request'];
  expect(await cancel(`?request=${id(102)}`, request)).toBe(
    `/settings/data?request=${id(102)}#request-${id(102)}`,
  );
  expect(await cancel('', undefined)).toBe(`/everyone/${PERSON}`);
});
