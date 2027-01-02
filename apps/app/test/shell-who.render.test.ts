// What the one frame says of whoever opened the page, and what it leaves out (src/shell/frame.ts, src/layouts/One.astro;
// docs/slices/P1-23.md, section 3): the line under their name, a role of staff before the second sign-in step, a page a
// device keeps, the year of a season in its own colour for whoever came in it, and the legal pages at the foot. The
// database is a stand-in that answers the frame's own reads; every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { PLACES } from '@platform/core/access/harness';
import { translator } from '@platform/i18n';

import { lastOpened } from '../src/components/search/opened.ts';
import Panel from '../src/layouts/Panel.astro';
import Portal from '../src/layouts/Portal.astro';
import { PORTAL_HOME } from '../src/portal/nav.ts';
import type * as PersonOf from '../src/portal/person.ts';
import { ME_PATH } from '../src/shell/places.ts';
import {
  actorNamed,
  APPLICANT,
  CAME_BEFORE,
  DIRECTOR,
  GOER,
  LAST_YEAR,
  LEADER,
  personOf,
  shellLocals,
  type Someone,
  type World,
} from './support/shell-world.ts';

const opened = vi.hoisted((): { who: Someone | undefined; actor: Actor | undefined } => ({
  who: undefined,
  actor: undefined,
}));

vi.mock('../src/portal/person.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof PersonOf>();
  return {
    ...actual,
    portalPerson: () => {
      if (opened.who === undefined) return Promise.resolve(undefined);
      const person = personOf(opened.who);
      return Promise.resolve(
        opened.actor === undefined
          ? person
          : { ...person, roles: { ...opened.actor, secondFactor: true } },
      );
    },
  };
});

interface Ask extends World {
  path?: string;
  /** The roles of the request, when they are not those of the persona. */
  actor?: Actor;
  offline?: boolean;
  method?: 'GET' | 'POST';
}

async function draw(
  who: Someone,
  { path = PORTAL_HOME, actor, offline = false, method = 'GET', ...world }: Ask = {},
) {
  opened.who = who;
  opened.actor = actor;
  const locals = shellLocals(who, world);
  if (actor !== undefined) locals.access = { ...locals.access, actor };
  const container = await AstroContainer.create();
  return container.renderToString(path.startsWith('/admin') ? Panel : Portal, {
    request: new Request(new URL(path, 'https://app.example.org'), { method }),
    locals,
    props: { title: 'Example title', locale: 'en', offline },
  });
}

/** The line under the name at the foot of the side bar. */
function lineOf(body: string): string | undefined {
  const [me = ''] = /<a class="sh-me"[\s\S]*?<\/a>/.exec(body) ?? [];
  expect(me).toContain('<strong>');
  return /<small>\s*([^<]*?)\s*<\/small>/.exec(me)?.[1];
}

const t = translator('en');

beforeEach(() => {
  opened.who = undefined;
  opened.actor = undefined;
});

describe('the line under the name', () => {
  test('is the team they lead, the team they are of, or how often they came', async () => {
    expect(lineOf(await draw(LEADER))).toBe('Leads Example Village');
    expect(lineOf(await draw(GOER))).toBe('Example Village');
    expect(lineOf(await draw(CAME_BEFORE, { seasons: [LAST_YEAR] }))).toBe('Came 1 time');
  });

  // docs/slices/P1-24.md, section 3: the line of somebody whose team is a secret is that of everybody who goes.
  test('names no team of another season, which would say that the one of this season is not open yet', async () => {
    const role = lineOf(await draw({ persona: GOER.persona, given: 'Ana', family: 'Exemplu' }));
    const elsewhere: Someone = {
      ...GOER,
      team: { name: 'Example Hill', leads: false, season: PLACES.seasonB, over: false },
    };
    const body = await draw(elsewhere);
    expect(lineOf(body)).toBe(role);
    expect(body).not.toContain('Example Hill');
  });

  test('is the role held in the office, also for whoever goes, and none that was only lent', async () => {
    const director = actorNamed(DIRECTOR.persona);
    const goes = actorNamed(GOER.persona).assignments;
    const both = { ...director, assignments: [...goes, ...director.assignments] };
    expect(lineOf(await draw(DIRECTOR, { actor: both }))).toBe('Director');
    // Whoever stands in opens the pages of the role, and is not called by it.
    const [treasurer] = actorNamed('treasurer of the organisation').assignments;
    if (treasurer === undefined) throw new Error('The treasurer has a role');
    const lent = { ...treasurer, delegated: 'money.view' };
    const standsIn = { ...director, assignments: [lent] };
    expect(lineOf(await draw(DIRECTOR, { actor: standsIn }))).toBeUndefined();
  });

  test('is a role made in the role editor before the one the platform gives whoever came', async () => {
    const keeper: Someone = { ...DIRECTOR, made: 'Keeper of the camp shop' };
    const came = actorNamed(CAME_BEFORE.persona).assignments;
    const actor = personOf(keeper).roles;
    if (actor === undefined) throw new Error('The keeper has a role');
    const both = { ...actor, assignments: [...actor.assignments, ...came] };
    expect(lineOf(await draw(keeper, { actor: both }))).toBe('Keeper of the camp shop');
  });
});

test('a role of the office has nothing of it before the second step: no page, no search, no season to choose', async () => {
  const director = actorNamed(DIRECTOR.persona);
  const before = await draw(DIRECTOR, { actor: { ...director, secondFactor: false } });
  expect(before).not.toMatch(/href="\/admin/);
  expect(before).not.toContain('data-search-open');
  expect(before).not.toContain('id="sh-seasons"');
  // The control: after it the same address has all three.
  const after = await draw(DIRECTOR);
  expect(after).toMatch(/href="\/admin/);
  expect(after).toContain('data-search-open');
  expect(after).toContain('id="sh-seasons"');
});

test('a page a device keeps has no number, which would stand there until the page is kept again', async () => {
  const world = { notices: 4, chat: 3 };
  expect(await draw(GOER, { ...world, offline: true })).not.toContain('sh-count');
  // The control: the page itself says how much is not read.
  expect(await draw(GOER, world)).toContain('sh-count');
});

test('a year of whoever came keeps its own colour: grey is for the office, which works on an archived season', async () => {
  const body = await draw(CAME_BEFORE, { seasons: [LAST_YEAR] });
  expect(body).toMatch(/class="sh-sea sh-sea--small" data-season="orange"/);
  expect(body).not.toContain('data-season="grey"');
});

test('the season under the title of Today is the office’s: whoever goes has theirs in the page', async () => {
  expect(await draw(GOER)).not.toContain('sh-strip');
  // The control: a Director.
  expect(await draw(DIRECTOR, { path: '/admin' })).toContain('class="sh-strip"');
});

test('the legal pages stand under the page of the person alone', async () => {
  const legal = `aria-label="${t('app.frame.legal')}"`;
  expect(await draw(GOER, { path: ME_PATH })).toContain(legal);
  expect(await draw(GOER)).not.toContain(legal);
});

test('nothing is counted for somebody who waits: they have no menu to read a number in', async () => {
  const counts = /from notification|from chat_unread/;
  const asked: string[] = [];
  await draw(APPLICANT, { asked });
  expect(asked.filter((text) => counts.test(text))).toEqual([]);
  // The control: whoever goes has Messages, and what is not read is counted for it.
  await draw(GOER, { asked });
  expect(asked.filter((text) => counts.test(text))).not.toEqual([]);
});

test('a page that was posted to is not among the pages opened last, which the search offers', async () => {
  const { person } = actorNamed(DIRECTOR.persona);
  const path = '/settings/access';
  const roles = { kind: 'page', pattern: path };
  await draw(DIRECTOR, { path, method: 'POST' });
  expect(lastOpened(person)).not.toContainEqual(roles);
  // The control: the same page, read.
  await draw(DIRECTOR, { path });
  expect(lastOpened(person)).toContainEqual(roles);
});
