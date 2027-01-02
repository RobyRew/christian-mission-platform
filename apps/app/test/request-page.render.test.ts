// One request about a person's data (docs/slices/P4-02.md, part 4; docs/slices/P1-23.md, section 4), open in the list of
// Personal data: what is held about its person stands under it, and under no other; the work that is still to do is its
// button, and once the person was erased there is no copy to make, only the way to mark it done. The README of the copy
// says to everybody alike that a team may still be a secret.
//
// Every name is invented.
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { StaffRequest } from '@platform/apply/portal/requests';
import { LifecycleError } from '@platform/db/lifecycle/errors';
import { LOCALES, translator } from '@platform/i18n';

import { type DataPage as Page, loadDataPage } from '../src/components/lifecycle/load.ts';
import { readmeText } from '../src/components/lifecycle/words.ts';
import DataPage from '../src/pages/settings/data/index.astro';
import {
  dataPage,
  type Drawn,
  drawPage,
  id,
  NOW,
  ordinaryDay,
  request,
  rowOf,
  words,
} from './support/data-world.ts';
import { DIRECTOR, personOf } from './support/shell-world.ts';

vi.mock('../src/portal/person.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, portalPerson: () => Promise.resolve(personOf(DIRECTOR)) };
});
vi.mock('../src/components/lifecycle/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadDataPage: vi.fn() };
});

const PATH = '/settings/data';
const t = translator('en');
const draw = (query = ''): Promise<Drawn> => drawPage(DataPage, `${PATH}${query}`);

/** The request as the list opens it, with three surveys held of its person. */
function shownOf(of: StaffRequest): NonNullable<NonNullable<Page['asked']>['shown']> {
  return {
    request: of,
    own: false,
    subject: undefined,
    holdings: [{ group: 'surveys', rows: 3, kept: false }],
    exports: [],
    waits: false,
    work: of.work,
    mayErase: true,
  };
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  vi.mocked(loadDataPage).mockReset();
});

describe('one request opened in the list', () => {
  test('says what is held about its person, and no other one does', async () => {
    const page = ordinaryDay();
    const [, second] = page.asked?.requests ?? [];
    if (page.asked === undefined || second === undefined) throw new Error('no request');
    page.asked.shown = shownOf(second);
    vi.mocked(loadDataPage).mockResolvedValue(page);
    const { body } = await draw(`?request=${id(102)}`);
    expect(vi.mocked(loadDataPage).mock.calls[0]?.[2]).toBe(id(102));
    expect(words(rowOf(body, 'Nadia Example'))).toContain('What we hold Surveys 3');
    expect(body.split('class="lc-holds"')).toHaveLength(2);
  });

  test('of a person erased since has no copy to make, and the way to mark it done', async () => {
    const erased = request(1, { erased: true });
    vi.mocked(loadDataPage).mockResolvedValue(dataPage([erased], { shown: shownOf(erased) }));
    const row = rowOf((await draw(`?request=${id(101)}`)).body, 'Person 1');
    expect(row).toContain(t('requests.ready.erasure'));
    expect(row).not.toContain(t('requests.ready.export'));
    expect(row).not.toContain('value="export"');
    expect(row).toContain('value="close"');
  });

  test('that is not there leads to the list', async () => {
    vi.mocked(loadDataPage).mockRejectedValue(new LifecycleError('not_found'));
    expect((await draw(`?request=${id(999)}`)).seeOther).toBe(PATH);
  });
});

describe('a copy whose team is still a secret (docs/slices/P1-24.md, section 2)', () => {
  test.each(LOCALES)('has the same line for everybody in its README, in %s', (locale) => {
    expect(readmeText(locale, 'Example Mission')).toContain(
      translator(locale)('lifecycle.readme.team'),
    );
  });
});
