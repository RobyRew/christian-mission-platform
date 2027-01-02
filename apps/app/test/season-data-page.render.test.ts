// The personal data of one season (docs/slices/P4-06.md, part 1; docs/slices/P1-22.md, section 3.9; docs/slices/P1-23.md,
// section 4), drawn with the container API and a stand-in of its reader and its post: what goes stands beside what stays,
// each with why; the export comes first, and only once it is made does the question of the deletion have its box and its
// button; before its day, or without a recent sign-in, neither is offered. The address it had leads on and takes the posts.
//
// Every name is invented.
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { LifecycleError } from '@platform/db/lifecycle/errors';
import { translator } from '@platform/i18n';

import { actOnSeason } from '../src/components/lifecycle/actions.ts';
import { loadSeasonErasePage } from '../src/components/lifecycle/load.ts';
import { SEASON_KEPT } from '../src/components/lifecycle/words.ts';
import SeasonBefore from '../src/pages/admin/lifecycle/seasons/[season]/index.astro';
import SeasonPage from '../src/pages/settings/data/seasons/[season].astro';
import { STEP_UP_PATH } from '../src/step-up.ts';
import {
  type Drawn,
  drawPage,
  DUE_SEASON,
  exportOfSeason,
  NOW,
  SEASON,
  seasonPage,
  words,
} from './support/data-world.ts';
import { actorNamed, DIRECTOR, personOf } from './support/shell-world.ts';

vi.mock('../src/portal/person.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, portalPerson: () => Promise.resolve(personOf(DIRECTOR)) };
});
vi.mock('../src/components/lifecycle/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadSeasonErasePage: vi.fn() };
});
vi.mock('../src/components/lifecycle/actions.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, actOnSeason: vi.fn() };
});

const PATH = `/settings/data/seasons/${SEASON}`;
const BEFORE = `/admin/lifecycle/seasons/${SEASON}`;
const params = { season: SEASON };
const t = translator('en');
const READER = actorNamed(DIRECTOR.persona);
const draw = (query = ''): Promise<Drawn> => drawPage(SeasonPage, `${PATH}${query}`, { params });

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  vi.mocked(loadSeasonErasePage).mockReset().mockResolvedValue(seasonPage());
  vi.mocked(actOnSeason).mockReset();
});

describe('the personal data of one season', () => {
  test('says what goes with its count, and what stays with why', async () => {
    const { status, body } = await draw();
    expect(status).toBe(200);
    const said = words(body);
    expect(said).toContain('Applications, consents, travel and contribution 212');
    // The files go with the rows, and the backups lose both only as they rotate out (docs/plan/04-security-privacy.md).
    expect(said).toContain(t('lifecycle.season.going.footer'));
    for (const { name, text } of SEASON_KEPT) expect(said).toContain(`${t(name)} ${t(text)}`);
  });

  test('has the export first: the deletion has no button until one is kept', async () => {
    const none = (await draw()).body;
    expect(none).toContain('name="action" value="export"');
    expect(none).toContain(`action="${BEFORE}"`);
    expect(none).toContain(t('lifecycle.season.erase.needsExport'));
    expect(none).not.toContain('value="decide"');
    vi.mocked(loadSeasonErasePage).mockResolvedValue(seasonPage({ exports: [exportOfSeason()] }));
    const made = (await draw('?done=exported')).body;
    expect(made).toContain(t('lifecycle.done.exported'));
    expect(made).toContain(`href="${BEFORE}/export"`);
    expect(made).toContain('name="action" value="decide"');
    expect(made).toMatch(/<input type="checkbox" name="confirm" value="yes" required/);
  });

  test('before its day has the day and nothing to press', async () => {
    vi.mocked(loadSeasonErasePage).mockResolvedValue(
      seasonPage({ season: { ...DUE_SEASON, open: false, opensOn: '2028-08-14' } }),
    );
    const { body } = await draw();
    expect(body).toContain('14 August 2028');
    expect(body).not.toContain('name="action"');
  });

  test('without a recent sign-in has the way to the second step in the place of its buttons', async () => {
    vi.mocked(loadSeasonErasePage).mockResolvedValue(
      seasonPage({ recent: false, exports: [exportOfSeason()] }),
    );
    const { body } = await draw();
    expect(body).toContain(`${STEP_UP_PATH}?returnTo=${encodeURIComponent(PATH)}`);
    expect(body).not.toContain('name="action"');
    expect(body).not.toContain(`href="${BEFORE}/export"`);
  });

  test('that is not there is 404, with the way back', async () => {
    vi.mocked(loadSeasonErasePage).mockRejectedValue(new LifecycleError('not_found'));
    const { status, body } = await draw();
    expect(status).toBe(404);
    expect(body).toContain('href="/settings/data"');
  });

  // `/settings/data` asks `exports.people`; the address of the lifecycle draws its own parts for whoever holds the
  // permission of this page alone, a role of the role editor.
  test('leads back to an address that opens to the reader', async () => {
    const alone: Actor = {
      ...READER,
      secondFactor: true,
      assignments: READER.assignments.map((each) => ({
        ...each,
        grants: each.grants.filter((grant) => grant.permission !== 'exports.people'),
      })),
    };
    const ways = (body: string): string[] =>
      [...body.matchAll(/<a class="(?:pn-back|se-button[^"]*)" href="([^"]*)"/g)].flatMap(
        ([, href = '']) => (href.includes('/export') ? [] : [href]),
      );
    const page = seasonPage({ exports: [exportOfSeason()] });
    vi.mocked(loadSeasonErasePage).mockResolvedValue(page);
    expect(ways((await draw()).body)).toEqual(['/settings/data', '/settings/data']);
    const drawn = await drawPage(SeasonPage, `${PATH}?lang=ro`, { params, actor: alone });
    expect(ways(drawn.body)).toEqual(['/admin/lifecycle?lang=ro', '/admin/lifecycle?lang=ro']);
    vi.mocked(loadSeasonErasePage).mockRejectedValue(new LifecycleError('not_found'));
    const missing = await drawPage(SeasonPage, PATH, { params, actor: alone });
    expect(ways(missing.body)).toEqual(['/admin/lifecycle', '/admin/lifecycle']);
  });
});

describe('the address it had', () => {
  const before = (given: Parameters<typeof drawPage>[2] = {}): Promise<Drawn> =>
    drawPage(SeasonBefore, BEFORE, { params, ...given });

  test('leads on, and a post comes back to the page with what was done', async () => {
    expect((await before()).seeOther).toBe(PATH);
    vi.mocked(actOnSeason).mockResolvedValue('decided');
    const decided = await before({ post: { action: 'decide', confirm: 'yes' } });
    expect(decided.seeOther).toBe(`${PATH}?done=decided`);
  });

  test('draws a refusal of the rules, and the question of the second step', async () => {
    vi.mocked(actOnSeason).mockRejectedValue(new LifecycleError('unconfirmed'));
    const refused = await before({ post: { action: 'decide' } });
    expect([refused.status, refused.seeOther]).toEqual([400, undefined]);
    expect(refused.body).toContain('role="alert"');
    const held = { fields: new URLSearchParams('action=decide'), asks: true, kept: false };
    const asks = await before({ held });
    expect(asks.seeOther).toBeUndefined();
    expect(asks.body).toContain(t('secondStep.title'));
  });
});
