// All people as it is drawn (src/components/people/directory; docs/slices/P1-23.md, sections 4 and 7; the picture
// 23-all-people-light), with the container API and a stand-in of its loader and of the store of the invitations: the
// chips, the rows, what the ticked ones can have done, and the questions of the posts before anything is sent.
//
// Every name is invented.
import { DEFAULT_EVERYONE_VIEW } from '@platform/apply/people/everyone';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type * as InviteOf from '../src/components/people/directory/invite.ts';
import { askInvite, askWrite, inviteAll } from '../src/components/people/directory/invite.ts';
import type * as LoadOf from '../src/components/people/directory/load.ts';
import { type EveryoneScreen, readScreen } from '../src/components/people/directory/load.ts';
import { itemOf } from '../src/components/people/directory/paths.ts';
import OldPage from '../src/pages/admin/people/index.astro';
import ExportPage from '../src/pages/everyone/export/index.astro';
import ListPage from '../src/pages/everyone/index.astro';
import InvitePage from '../src/pages/everyone/invite.astro';
import WritePage from '../src/pages/everyone/write.astro';
import type * as PersonOf from '../src/portal/person.ts';
import {
  askedFor,
  entryNamed,
  everyoneScreen,
  ROWS_OF_SEASONS,
  someoneOf,
  yearSeason,
} from './support/everyone-world.ts';
import { DIRECTOR, LEADER, personOf, shellLocals, type Someone } from './support/shell-world.ts';

const world = vi.hoisted((): { who: unknown } => ({ who: undefined }));

vi.mock('../src/portal/person.ts', async (original) => ({
  ...(await original<typeof PersonOf>()),
  portalPerson: () => Promise.resolve(personOf(world.who as Someone)),
}));
vi.mock('../src/components/people/directory/load.ts', async (original) => ({
  ...(await original<typeof LoadOf>()),
  readScreen: vi.fn(),
}));
vi.mock('../src/components/people/directory/invite.ts', async (original) => ({
  ...(await original<typeof InviteOf>()),
  askInvite: vi.fn(),
  askWrite: vi.fn(),
  inviteAll: vi.fn(),
}));

type Fields = readonly (readonly [string, string])[];

interface Answer {
  status: number;
  seeOther: string | undefined;
  html: string;
  /** The words of the page, with one space between them. */
  text: string;
}

const NONE = { everyone: 0, interested: 0, new: 0, coming: 0, before: 0, role: 0 };

const wordsOf = (html: string): string =>
  html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ');

async function draw(
  page: unknown,
  path: string,
  { fields, who = DIRECTOR }: { fields?: Fields; who?: Someone } = {},
): Promise<Answer> {
  world.who = who;
  const locals = shellLocals(who, { seasons: ROWS_OF_SEASONS });
  const url = new URL(path, 'https://app.example.org');
  const body = new URLSearchParams((fields ?? []).map(([name, value]) => [name, value])).toString();
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(
    page as never,
    {
      request: new Request(
        url,
        fields === undefined
          ? undefined
          : {
              method: 'POST',
              body,
              headers: {
                'content-type': 'application/x-www-form-urlencoded',
                'content-length': String(body.length),
              },
            },
      ),
      routePattern: url.pathname,
      locals,
      partial: false,
    } as never,
  );
  const html = await response.text();
  return { status: response.status, seeOther: locals.seeOther, html, text: wordsOf(html) };
}

const itemsOf = (...names: string[]): Fields =>
  names.map((name) => ['item', itemOf(entryNamed(name))] as const);

/** The row of a name. */
function rowOf(html: string, name: string): string {
  const row = [...html.matchAll(/<tr\b[^>]*data-pick-row[\s\S]*?<\/tr>/g)]
    .map(([each]) => each)
    .find((each) => each.includes(`data-name="${name}"`));
  if (row === undefined) throw new Error(`No row of ${name}`);
  return row;
}

/** The hidden fields of the question that is drawn. */
const heldIn = (html: string, name: string): string[] =>
  [...html.matchAll(/<input\b[^>]*type="hidden"[^>]*>/g)]
    .map(([input]) => input)
    .filter((input) => input.includes(`name="${name}"`))
    .map((input) => /value="([^"]*)"/.exec(input)?.[1] ?? '');

const drawn = (screen: Partial<EveryoneScreen> = {}): void => {
  vi.mocked(readScreen).mockResolvedValue(everyoneScreen(screen));
};

beforeEach(() => {
  vi.resetAllMocks();
  drawn();
});

describe('the list of everybody', () => {
  test('stands in its place, with six chips and their numbers, each a link of its own', async () => {
    const { status, html, text } = await draw(ListPage, '/everyone');
    expect(status).toBe(200);
    expect(html).toContain('<h1');
    const chips = [...html.matchAll(/<a[^>]*class="ap-chip"[^>]*>[\s\S]*?<\/a>/g)].map(([chip]) =>
      wordsOf(chip).trim(),
    );
    expect(chips).toEqual([
      'Everyone 203',
      'Interested 64',
      'New 21',
      'Coming 43',
      'Came before 118',
      'With a role 12',
    ]);
    expect(html).toContain('href="/everyone?group=before"');
    expect(text).toContain('Page 1 of 5');
    expect(html).toContain('href="/everyone?page=2"');
  });

  test('leads from a row to the person, and says their years in words', async () => {
    const { html } = await draw(ListPage, '/everyone');
    const adela = rowOf(html, 'Adela Crâng');
    expect(adela).toContain(`href="/everyone/${entryNamed('Adela').id}"`);
    expect(wordsOf(adela)).toContain('2024, 2025 and 2026');
    expect(wordsOf(adela)).toContain('Podul Vechi');
    expect(wordsOf(adela)).toContain('Came before');
  });

  test('shows whoever only left an email masked, with the day, and without a page', async () => {
    const { html } = await draw(ListPage, '/everyone');
    const row = rowOf(html, 'a…@example.com');
    expect(row).not.toContain('<a ');
    expect(wordsOf(row)).toContain('Left an email on 9 Apr');
    expect(html).toContain(`value="mail:${entryNamed('address').id}"`);
  });

  test('says of a team that is still a secret that somebody is placed, and gives their face no colour', async () => {
    const { html } = await draw(ListPage, '/everyone');
    const andrei = rowOf(html, 'Andrei Lazăr');
    expect(wordsOf(andrei)).toContain('Placed');
    expect(andrei).not.toContain('data-team');
  });

  test('has no column of the teams for a reader who may not know them', async () => {
    drawn({ teams: null });
    const { text } = await draw(ListPage, '/everyone');
    expect(text).not.toContain('Last team');
    expect(text).not.toContain('Podul Vechi');
  });

  test('ticks what its address says, and all of the page when it is asked', async () => {
    const tick = itemOf(entryNamed('Adela'));
    const one = await draw(ListPage, `/everyone?tick=${tick}`);
    expect(one.html.match(/<input[^>]*name="item"[^>]*\bchecked\b/g)).toHaveLength(1);
    expect(one.text).toContain('1 person');
    const all = await draw(ListPage, '/everyone?select=page');
    expect(all.html.match(/<input[^>]*name="item"[^>]*\bchecked\b/g)).toHaveLength(12);
  });

  test('offers with the ticked rows what the reader may do, each at its own address', async () => {
    const tick = itemOf(entryNamed('Adela'));
    const { html } = await draw(ListPage, `/everyone?tick=${tick}`);
    for (const path of ['/everyone/invite', '/everyone/write', '/everyone/export']) {
      expect(html, path).toContain(`formaction="${path}"`);
    }
    drawn({
      invites: undefined,
      rights: { invite: false, write: false, export: true, teams: true, roles: true },
    });
    const exports = await draw(ListPage, `/everyone?tick=${tick}`);
    expect(exports.html).not.toContain('formaction="/everyone/invite"');
    expect(exports.html).not.toContain('formaction="/everyone/write"');
    expect(exports.html).toContain('formaction="/everyone/export"');
  });

  test('offers no invitation while no season takes applications', async () => {
    drawn({ invites: undefined });
    const { html } = await draw(ListPage, `/everyone?tick=${itemOf(entryNamed('Adela'))}`);
    expect(html).not.toContain('/everyone/invite');
    expect(html).toContain('formaction="/everyone/write"');
  });

  test('has no box and no bar for whoever may do nothing with a row', async () => {
    drawn({
      invites: undefined,
      rights: { invite: false, write: false, export: false, teams: true, roles: true },
    });
    const { html } = await draw(ListPage, '/everyone');
    expect(html).not.toContain('name="item"');
    expect(html).not.toContain('data-pick-bar');
  });

  test('has no chip of the roles for a reader who is not told who holds one', async () => {
    const chip = 'href="/everyone?group=role"';
    expect((await draw(ListPage, '/everyone')).html).toContain(chip);
    drawn({ rights: { invite: true, write: true, export: true, teams: true, roles: false } });
    const { html, text } = await draw(ListPage, '/everyone');
    expect(html).not.toContain(chip);
    expect(text).not.toContain('With a role');
  });

  test('has no box beside a record that was merged into another', async () => {
    drawn({ asked: { view: { ...DEFAULT_EVERYONE_VIEW, state: 'merged' }, find: undefined } });
    const { html } = await draw(ListPage, '/everyone?state=merged');
    expect(html).toContain('data-pick-row');
    expect(html).not.toContain('name="item"');
    expect(html).not.toContain('formaction=');
  });

  test('says in one line that nobody is there, and leads back to everybody', async () => {
    drawn({ search: 'xyz', page: { rows: [], counts: NONE, total: 0, pages: 1 } });
    const { text, html } = await draw(ListPage, '/everyone?find=sealed');
    expect(text).toContain('No one here');
    expect(html).toContain('Show everyone');
  });

  test('says how many invitations left', async () => {
    const { text } = await draw(ListPage, '/everyone?done=invite&count=3');
    expect(text).toContain('3 invitations are on their way.');
  });

  test('is 500 when it was not read, and says so in the page', async () => {
    vi.mocked(readScreen).mockRejectedValue(new Error('no database'));
    const { status, html } = await draw(ListPage, '/everyone');
    expect(status).toBe(500);
    expect(html).not.toContain('data-pick-row');
  });
});

describe('the address it had', () => {
  test('leads on in one step, with what it was asked for', async () => {
    const plain = await draw(OldPage, '/admin/people');
    expect(plain.seeOther).toBe('/everyone');
    const asked = await draw(OldPage, '/admin/people?state=suspended&page=2&lang=ro');
    expect(asked.seeOther).toBe('/everyone?state=suspended&page=2&lang=ro');
    expect(readScreen).not.toHaveBeenCalled();
  });
});

describe('Invite to a season', () => {
  test('asks first: to how many, for which season, and who is left out and why; nothing is sent', async () => {
    vi.mocked(askInvite).mockResolvedValue(
      askedFor(
        { Adela: null, address: null, Anton: null, Blanca: 'unsubscribed', Carla: 'applied' },
        ['Anton'],
      ),
    );
    const { status, html, text } = await draw(InvitePage, '/everyone/invite', {
      fields: itemsOf('Adela', 'address', 'Anton', 'Blanca', 'Carla'),
    });
    expect(status).toBe(200);
    expect(text).toContain('Invite 3 people to Summer Camps 2027?');
    expect(text).toContain('1 is under 18: that email goes to a parent.');
    expect(text).toContain('Blanca Arce: unsubscribed from our emails.');
    expect(text).toContain('Carla Roca: already applied.');
    expect(text).toContain('Send to 3 people');
    expect(heldIn(html, 'to')).toEqual([yearSeason(2027).id]);
    expect(heldIn(html, 'item')).toEqual(
      ['Adela', 'address', 'Anton'].map((name) => itemOf(entryNamed(name))),
    );
    expect(inviteAll).not.toHaveBeenCalled();
  });

  test('sends to nobody when every one is left out, and says why', async () => {
    vi.mocked(askInvite).mockResolvedValue(askedFor({ Ana: 'applied', Carmen: 'suspended' }));
    const { status, text } = await draw(InvitePage, '/everyone/invite', {
      fields: itemsOf('Ana', 'Carmen'),
    });
    expect(status).toBe(409);
    expect(text).toContain('Nobody to invite');
    expect(text).toContain('Ana Dragu: already applied.');
    expect(text).not.toContain('Send to');
  });

  test('on Not now sends nothing and ticks every row again', async () => {
    const { html, status } = await draw(InvitePage, '/everyone/invite', {
      fields: [['confirm', 'no'], ...itemsOf('Adela'), ['left', itemOf(entryNamed('Blanca'))]],
    });
    expect(status).toBe(200);
    expect(inviteAll).not.toHaveBeenCalled();
    expect(html.match(/<input[^>]*name="item"[^>]*\bchecked\b/g)).toHaveLength(2);
  });

  test('on yes sends to those of the question and the season it named, and leads back to the list', async () => {
    vi.mocked(inviteAll).mockResolvedValue({ sent: 2, left: [] });
    const { seeOther } = await draw(InvitePage, '/everyone/invite?group=before', {
      fields: [
        ['confirm', 'yes'],
        ['to', yearSeason(2027).id],
        ...itemsOf('Adela', 'Anton'),
        ['left', itemOf(entryNamed('Blanca'))],
      ],
    });
    expect(vi.mocked(inviteAll).mock.calls[0]?.[3]).toEqual({
      season: yearSeason(2027).id,
      entries: ['Adela', 'Anton'].map((name) => ({ kind: 'person', id: entryNamed(name).id })),
    });
    expect(seeOther).toBe('/everyone?group=before&done=invite&count=2');
  });

  test('says who got none in the end, beside how many left', async () => {
    vi.mocked(inviteAll).mockResolvedValue({
      sent: 1,
      left: [{ entry: { kind: 'person', id: entryNamed('Carla').id }, reason: 'invited' }],
    });
    vi.mocked(askInvite).mockResolvedValue(askedFor({ Carla: 'invited' }));
    const { status, text } = await draw(InvitePage, '/everyone/invite', {
      fields: [['confirm', 'yes'], ['to', yearSeason(2027).id], ...itemsOf('Adela', 'Carla')],
    });
    expect(status).toBe(409);
    expect(text).toContain('1 invitation is on its way.');
    expect(text).toContain('Carla Roca: already invited.');
  });

  test('is refused while no season takes applications', async () => {
    drawn({ invites: undefined });
    const { status, text } = await draw(InvitePage, '/everyone/invite', {
      fields: itemsOf('Adela'),
    });
    expect(status).toBe(409);
    expect(text).toContain('No season takes applications now.');
    expect(askInvite).not.toHaveBeenCalled();
  });

  test('is 422 without a row or with one twice', async () => {
    for (const fields of [[], itemsOf('Adela', 'Adela')]) {
      const { status } = await draw(InvitePage, '/everyone/invite', { fields });
      expect(status).toBe(422);
    }
    expect(askInvite).not.toHaveBeenCalled();
  });

  test('is 403 for whoever writes to people and does not read them all, and names nobody', async () => {
    const { status, text } = await draw(InvitePage, '/everyone/invite', {
      who: LEADER,
      fields: itemsOf('Adela'),
    });
    expect(status).toBe(403);
    expect(text).not.toContain('Adela');
    expect(readScreen).not.toHaveBeenCalled();
    expect(askInvite).not.toHaveBeenCalled();
  });
});

describe('Write', () => {
  test('names whom a message does not reach before it is begun', async () => {
    const [adela, carla] = [entryNamed('Adela'), entryNamed('Carla')];
    vi.mocked(askWrite).mockResolvedValue({
      reached: [adela.id],
      left: [{ id: carla.id, name: 'Carla Roca' }],
    });
    const { status, text, html } = await draw(WritePage, '/everyone/write', {
      fields: itemsOf('Adela', 'Carla', 'address'),
    });
    expect(status).toBe(200);
    expect(text).toContain('Carla Roca');
    expect(text).toContain('a…@example.com');
    expect(heldIn(html, 'item')).toEqual([adela.id]);
  });

  test('is refused when it reaches nobody', async () => {
    vi.mocked(askWrite).mockResolvedValue({ reached: [], left: [] });
    const { status } = await draw(WritePage, '/everyone/write', { fields: itemsOf('address') });
    expect(status).toBe(409);
  });
});

describe('Export', () => {
  test('counts the people of the file, says whom it leaves out, and asks for a recent sign-in', async () => {
    const { status, text, html } = await draw(ExportPage, '/everyone/export', {
      fields: itemsOf('Adela', 'Anton', 'address'),
    });
    expect(status).toBe(200);
    expect(text).toContain('2 people');
    expect(text).toContain('Whoever only left an email is not in the file.');
    expect(text).toContain('Sign in again');
    expect(html).not.toContain('action="/everyone/export/file"');
    expect(html).toContain(encodeURIComponent('/everyone?export=1'));
  });

  test('has nothing to write for an address alone', async () => {
    const { html } = await draw(ExportPage, '/everyone/export', { fields: itemsOf('address') });
    expect(html).not.toContain('/everyone/export/file');
    expect(html).not.toContain('Sign in again');
  });
});

test('nobody of the stand-in shares an id with another', () => {
  const ids = everyoneScreen().page.rows.map(({ id }) => id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids).not.toContain(someoneOf(99));
});
