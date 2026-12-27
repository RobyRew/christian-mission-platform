/**
 * A message to many in the one app (docs/slices/P1-22.md, 3.7; docs/slices/P1-23.md, sections 4 and 10), drawn with the
 * container API and stand-ins of what the store reads: Sent and one message of it, the page a message is written on with
 * the question before it goes, the subscribers, and the addresses these pages had before. What the store itself counts,
 * refuses and keeps from whom is in packages/db/test/messages-sent.integration.test.ts. Every name is invented.
 */
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import type { Actor } from '@platform/core/access/authorize';
import { withContext } from '@platform/db/context';
import { type Campaign, EMPTY_AUDIENCE, getCampaign } from '@platform/email/campaigns/campaigns';
import { CampaignError } from '@platform/email/campaigns/errors';
import { type Locale, translator } from '@platform/i18n';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type * as ActionsModule from '../src/components/campaigns/actions.ts';
import {
  askAnnouncement,
  performAnnouncementAction,
  performCampaignAction,
  performNewsletterAction,
} from '../src/components/campaigns/actions.ts';
import { filled } from '../src/components/campaigns/fill.ts';
import type * as LoadModule from '../src/components/campaigns/load.ts';
import {
  loadAnnouncements,
  loadCompose,
  loadSentList,
  loadSentMessage,
  loadSubscribers,
} from '../src/components/campaigns/load.ts';
import { fallbackOf, whomOf, writtenOf } from '../src/components/campaigns/written.ts';
import PostCampaigns from '../src/pages/admin/campaigns/index.astro';
import PostCampaign from '../src/pages/admin/campaigns/[campaign]/index.astro';
import PreviewPage from '../src/pages/admin/campaigns/[campaign]/preview.astro';
import PostNewsletter from '../src/pages/admin/newsletter.astro';
import PostAnnouncement from '../src/pages/admin/seasons/[season]/announcements.astro';
import DraftPage from '../src/pages/messages/new/[campaign].astro';
import NewPage from '../src/pages/messages/new/index.astro';
import MessagePage from '../src/pages/messages/sent/[campaign].astro';
import SentPage from '../src/pages/messages/sent/index.astro';
import SubscribersPage from '../src/pages/messages/subscribers.astro';
import type * as SeasonModule from '../src/panel/season.ts';
import type * as WaitingModule from '../src/panel/waiting.ts';
import type * as PersonModule from '../src/portal/person.ts';
import { loadSettings } from '../src/settings.ts';
import { formFor, formsOf, textOf, valueOf } from './support/application-page.ts';
import {
  ANNOUNCED,
  DRAFT,
  DRAFT_PAGE,
  LATER,
  LEFT,
  LIST,
  NEW_PAGE,
  NOTICE,
  OLD,
  PEOPLE,
  REGIONS,
  SEASON,
  SENT_APP,
  SENT_EMAIL,
  SENT_LATER,
  SUBSCRIBERS,
  TEAMS,
} from './support/messages-sent-world.ts';

const pool = vi.hoisted(() => ({ totalCount: 0, on: () => undefined }));
const frame = vi.hoisted(() => ({
  season: {
    id: '5eed0001-0000-4000-8000-000000000001',
    slug: 'summer-2027',
    name: { en: 'Summer Camps 2027', ro: 'Tabere de vară 2027', es: 'Campamentos 2027' },
    state: 'preparation',
    featured: true,
    today: '2027-06-09',
    colour: 'orange',
    days: {},
  },
}));

vi.mock('../src/panel/season.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof SeasonModule>()),
  poolOf: () => pool,
  panelFrame: () =>
    Promise.resolve({
      name: { given: 'Ana', family: 'Marin' },
      seasons: [frame.season],
      season: frame.season,
      carried: false,
      other: false,
    }),
}));
vi.mock('../src/panel/waiting.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof WaitingModule>()),
  readWaits: () => Promise.resolve(undefined),
}));
vi.mock('../src/portal/person.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof PersonModule>()),
  portalPerson: ({ access }: App.Locals): Promise<PersonModule.PortalPerson> =>
    Promise.resolve({
      name: { given: 'Ana', family: 'Marin' },
      roles: access.actor && { ...access.actor, secondFactor: true },
      team: false,
      leads: [],
    }),
}));
vi.mock('@platform/db/context', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  withContext: vi.fn(),
}));
vi.mock('@platform/email/campaigns/campaigns', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getCampaign: vi.fn(),
}));
vi.mock('../src/components/campaigns/load.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof LoadModule>()),
  loadAnnouncements: vi.fn(),
  loadCompose: vi.fn(),
  loadSentList: vi.fn(),
  loadSentMessage: vi.fn(),
  loadSubscribers: vi.fn(),
}));
vi.mock('../src/components/campaigns/actions.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof ActionsModule>()),
  askAnnouncement: vi.fn(),
  performAnnouncementAction: vi.fn(),
  performCampaignAction: vi.fn(),
  performNewsletterAction: vi.fn(),
}));

const NOW = new Date('2027-06-09T10:20:00Z');
const APP = 'https://app.example.org';
const SETTINGS = {
  APP_ORIGIN: APP,
  APP_SESSION_SECRET: 'session-secret-of-an-example-0001',
  IDP_ENDPOINT: 'https://id.example.org',
  IDP_APP_ID: 'x-app-id',
  IDP_APP_SECRET: 'example-app-secret-0001',
  IDP_WEBHOOK_SIGNING_KEY: 'example-signing-key-0001',
  IDP_READER_APP_ID: 'example-reader-id',
  IDP_READER_APP_SECRET: 'example-reader-secret-0001',
  WEB_ORIGIN: 'https://example.org',
  DATABASE_APP_URL: 'postgresql://app_rw:database-password-0001@db.example.org:5432/platform',
  ORG_NAME: 'Harvest Road Mission',
  MAIL_REPLY_TO: 'replies@example.org',
};

function persona(name: string): Actor {
  const found = PERSONAS.find((each) => each.name === name);
  const actor = found === undefined ? undefined : actorOf(found);
  if (actor === undefined) throw new Error(`No persona ${name}`);
  return { ...actor, secondFactor: true };
}
const director = persona('director');

interface Drawn {
  status: number;
  /** The address the page leads to. */
  to: string | undefined;
  markup: string;
  /** The page's own part of it, and its words. */
  main: string;
  words: string;
}

async function draw(
  page: unknown,
  path: string,
  options: {
    params?: Record<string, string>;
    body?: URLSearchParams | Record<string, string>;
    actor?: Actor;
  } = {},
): Promise<Drawn> {
  const { params = {}, actor = director } = options;
  const body = options.body === undefined ? undefined : new URLSearchParams(options.body);
  const url = new URL(path, APP);
  const headers = new Headers({ origin: APP });
  if (body !== undefined) {
    headers.set('content-type', 'application/x-www-form-urlencoded');
    headers.set('content-length', String(Buffer.byteLength(body.toString())));
  }
  const locals: Record<string, unknown> = {
    settings: loadSettings(SETTINGS),
    requestId: 'request-of-a-test',
    access: {
      session: { sub: 'subject', signedInAt: NOW.getTime(), handle: 'ana' },
      person: actor.person,
      actor,
      decision: undefined,
    },
    services: () => ({ pool, actorFor: () => Promise.resolve(actor) }),
  };
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(page as never, {
    request: new Request(
      url,
      body === undefined ? { headers } : { method: 'POST', body: body.toString(), headers },
    ),
    params,
    locals: locals as never,
    partial: false,
  });
  const markup = await response.text();
  const main = /<main\b[\s\S]*<\/main>/.exec(markup)?.[0] ?? '';
  return {
    status: response.status,
    to: locals['seeOther'] as string | undefined,
    markup,
    main,
    words: textOf(main),
  };
}

const t = translator('en');
/** The part of a page between a heading and the end of its section. */
const sectionOf = (main: string, id: string): string =>
  new RegExp(`<section[^>]*aria-labelledby="${id}"[\\s\\S]*?</section>`).exec(main)?.[0] ?? '';
/** The question that stands over the page, not the ones behind its buttons. */
const dialogOf = (markup: string): string =>
  /<dialog\b(?=[^>]*\sopen\b)[\s\S]*?<\/dialog>/.exec(markup)?.[0] ?? '';
const ofDraft = { params: { campaign: DRAFT.id } };
const message = (id: string): { params: { campaign: string } } => ({ params: { campaign: id } });
/** What the form of a message posts, as a browser sends it. */
const typed = (more: [string, string][] = []): URLSearchParams =>
  new URLSearchParams([
    ['whom', 'season'],
    ['language', 'en'],
    ['subject.en', 'Bring boots'],
    ['body.en', 'The path is wet.'],
    ...more,
  ]);

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  vi.mocked(withContext).mockImplementation(((
    _pool: unknown,
    _context: unknown,
    work: (client: unknown) => Promise<unknown>,
  ) => work({ query: () => Promise.resolve({ rows: [], rowCount: 0 }) })) as never);
  vi.mocked(loadSentList).mockResolvedValue(LIST);
  vi.mocked(loadSentMessage).mockResolvedValue(SENT_EMAIL);
  vi.mocked(loadSubscribers).mockResolvedValue(SUBSCRIBERS);
  // The page is drawn with what was posted, as the store's own reading of it is.
  vi.mocked(loadCompose).mockImplementation((_pool, _actor, { id, posted }) => {
    const page = id === undefined ? NEW_PAGE : DRAFT_PAGE;
    return Promise.resolve(posted === undefined ? page : { ...page, written: posted });
  });
});

describe('Sent', () => {
  test('lists what waits before what left, the newest first, with whom and how in a line', async () => {
    const { status, main, words } = await draw(SentPage, '/messages/sent');
    expect(status).toBe(200);
    const waiting = textOf(sectionOf(main, 'group-waiting'));
    expect(waiting).toContain('What to bring to the training');
    expect(waiting).toContain('Draft, whole season');
    expect(waiting).toContain('The leaders meet on Friday');
    expect(waiting).toContain('Team leaders, by email');
    const sent = textOf(sectionOf(main, 'group-sent'));
    const rows = [
      'The bus leaves at eight',
      'Two weeks to go',
      t('campaign.notice.registration_open'),
    ];
    expect(rows.map((row) => sent.indexOf(row))).toEqual(
      rows.map((row) => sent.indexOf(row)).toSorted((one, other) => one - other),
    );
    expect(rows.every((row) => sent.includes(row))).toBe(true);
    expect(sent).toContain('Lunca Mare, in the app and by email');
    expect(sent).toContain('Subscribers, by itself');
    // Nothing is open, so nobody's name or address was read.
    expect(loadSentMessage).not.toHaveBeenCalled();
    expect(words).not.toContain('@');
  });

  test('a message held to a region says which, and not "Whole season"', async () => {
    const region = REGIONS[0]?.id ?? '';
    vi.mocked(loadSentList).mockResolvedValue({
      ...LIST,
      campaigns: [
        { ...DRAFT, region },
        { ...LATER, region },
        { ...LEFT, region },
      ],
    });
    const { words } = await draw(SentPage, '/messages/sent');
    expect(words).toContain('Draft, Coast');
    expect(words).toContain('Team leaders, Coast, by email');
    expect(words).toContain('Coast, by email');
    expect(words).not.toContain('Whole season');
  });

  test('a draft leads to the page it is written on, and what left to what became of it', async () => {
    const { main } = await draw(SentPage, '/messages/sent');
    expect(main).toContain(`href="/messages/new/${DRAFT.id}"`);
    expect(main).toContain(`href="/messages/sent/${LEFT.id}"`);
    expect(main).toContain(`href="/messages/sent/${LATER.id}"`);
    expect(main).toContain(`href="/messages/sent/${ANNOUNCED.id}"`);
  });

  test('another season is one press away, and only once it has a message', async () => {
    const all = `href="/messages/sent?seasons=every"`;
    expect((await draw(SentPage, '/messages/sent')).main).not.toContain(all);
    vi.mocked(loadSentList).mockResolvedValue({ ...LIST, campaigns: [...LIST.campaigns, OLD] });
    const own = await draw(SentPage, '/messages/sent');
    expect(own.main).toContain(all);
    expect(own.words).not.toContain(OLD.name);
    const every = await draw(SentPage, '/messages/sent?seasons=every');
    expect(every.words).toContain(OLD.name);
    expect(every.words).toContain('Summer Camps 2026');
  });

  test('keeps the season its address names, for a new message and for what is opened', async () => {
    const season = 'season=winter-2027';
    const { main, markup } = await draw(SentPage, `/messages/sent?${season}`);
    expect(markup).toContain(`href="/messages/new?${season}"`);
    expect(main).toContain(`href="/messages/sent/${LEFT.id}?${season}"`);
  });

  test('draws twenty-five that left, and says how many there are', async () => {
    const many = Array.from({ length: 30 }, (_, n) => ({
      ...LEFT,
      id: `${LEFT.id.slice(0, -2)}${String(n + 10)}`,
    }));
    vi.mocked(loadSentList).mockResolvedValue({ ...LIST, campaigns: many, announcements: [] });
    const rows = (main: string): number => main.match(/<li\b/g)?.length ?? 0;
    const some = await draw(SentPage, '/messages/sent');
    expect(rows(sectionOf(some.main, 'group-sent'))).toBe(25);
    expect(some.words).toContain('All 30');
    const all = await draw(SentPage, '/messages/sent?all=yes');
    expect(rows(sectionOf(all.main, 'group-sent'))).toBe(30);
  });

  test('says when nothing was sent, and answers a reading that failed with its status', async () => {
    vi.mocked(loadSentList).mockResolvedValue({
      campaigns: [],
      announcements: [],
      teams: new Map(),
      regions: new Map(),
    });
    expect((await draw(SentPage, '/messages/sent')).words).toContain(t('message.list.empty'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(loadSentList).mockRejectedValue(new Error('no database'));
    const failed = await draw(SentPage, '/messages/sent');
    expect(failed.status).toBe(500);
    expect(failed.words).toContain(t('error.server.title'));
  });
});

describe('one message that left', () => {
  const path = `/messages/sent/${LEFT.id}`;

  test('says to how many of how many, whose address sent it back and who was left out and why', async () => {
    const { main, words } = await draw(MessagePage, path, message(LEFT.id));
    expect(words).toContain('Sent to 41 of 42 people');
    expect(words).toContain('Wednesday 2 June at 11:01, by Ana Marin, by email');
    const back = textOf(sectionOf(main, 'back'));
    expect(back).toContain('1 address sent it back');
    expect(back).toContain('Sofía Riscal');
    expect(back).toContain('3@example.org');
    const left = textOf(sectionOf(main, 'left'));
    expect(left).toContain('1 was left out');
    expect(left).toContain('Luca Plop');
    expect(left).toContain(t('message.why.no_address'));
    // Everybody it was for, each with what became of it.
    expect(words).toContain('See all 42');
    expect(main).toMatch(/<ul class="cm-names" role="list" tabindex="0"/);
    expect(main.match(/<li>/g)?.length).toBeGreaterThanOrEqual(PEOPLE.length);
  });

  test('whoever the database names nobody to reads how many, and no empty row', async () => {
    if (SENT_EMAIL.way !== 'email') throw new Error('The message of the test is an email');
    const email = SENT_EMAIL;
    const nobody = { person: null, givenName: null, familyName: null, email: null };
    const drawn = async (hidden: readonly string[]): Promise<{ main: string; words: string }> => {
      vi.mocked(loadSentMessage).mockResolvedValue({
        ...email,
        results: email.results.map((each) =>
          hidden.includes(each.outcome) ? { ...each, ...nobody } : { ...each, email: null },
        ),
      });
      return draw(MessagePage, path, message(LEFT.id));
    };
    // A message to teams: who has it says who has opened their team, and the one that came back is still named.
    const teams = await drawn(['sent']);
    expect(teams.words).toContain('Sent to 41 of 42 people');
    expect(teams.words).not.toContain('See all');
    expect(teams.main).not.toContain('<details class="cm-all"');
    expect(textOf(sectionOf(teams.main, 'back'))).toContain('Sofía Riscal');
    expect(teams.words).not.toContain('@example.org');
    // The subscribers, whose addresses are all there is of them.
    const alone = await drawn(['sent', 'returned', 'skipped']);
    expect(textOf(sectionOf(alone.main, 'back')).trim()).toBe('1 address sent it back');
    expect(textOf(sectionOf(alone.main, 'left')).trim()).toBe('1 was left out');
    expect(alone.main).not.toContain('class="cm-rows"');
  });

  test('a name leads to the person for whoever may open one, and to nowhere for the others', async () => {
    const page = await draw(MessagePage, path, message(LEFT.id));
    expect(sectionOf(page.main, 'left')).toContain(`href="/everyone/${PEOPLE[41]?.person ?? ''}"`);
    const actor = persona('regional coordinator of region A');
    const other = await draw(MessagePage, path, { ...message(LEFT.id), actor });
    expect(other.words).toContain('Luca Plop');
    expect(other.main).not.toContain('href="/everyone/');
  });

  test('shows what it said in the language asked for, on the light card of an email', async () => {
    const { main } = await draw(MessagePage, `${path}?words=es`, message(LEFT.id));
    const card = /<article\b[\s\S]*?<\/article>/.exec(main)?.[0] ?? '';
    expect(card).toContain('lang="es"');
    expect(card).toContain('data-theme="light"');
    expect(textOf(card)).toContain('Faltan dos semanas');
    expect(main).toContain(`href="/messages/new?from=${LEFT.id}"`);
  });

  test('one that waits for its day says it, and is taken back with its version', async () => {
    vi.mocked(loadSentMessage).mockResolvedValue(SENT_LATER);
    const { main, words } = await draw(
      MessagePage,
      `/messages/sent/${LATER.id}`,
      message(LATER.id),
    );
    expect(words).toContain('It goes to 14 people');
    expect(words).not.toContain('Sent to 14');
    expect(words).toContain('It leaves on Friday 11 June at 09:00');
    const form = formFor(main, 'unschedule');
    expect(form.attributes.get('action')).toBe(`/admin/campaigns/${LATER.id}`);
    expect(valueOf(form, 'expected')).toBe(String(LATER.version));
  });

  test('one in the app names its team and no reader, and is taken away where it was posted', async () => {
    vi.mocked(loadSentMessage).mockResolvedValue(SENT_APP);
    const { main, words } = await draw(
      MessagePage,
      `/messages/sent/${ANNOUNCED.id}`,
      message(ANNOUNCED.id),
    );
    expect(words).toContain('Lunca Mare');
    expect(words).not.toMatch(/Sent to \d/);
    const form = formFor(main, 'remove');
    expect(form.attributes.get('action')).toBe(`/admin/seasons/${SEASON.id}/announcements`);
    expect(valueOf(form, 'id')).toBe(ANNOUNCED.id);
    // The season is over: what it said stays.
    vi.mocked(loadSentMessage).mockResolvedValue({
      ...SENT_APP,
      archived: true,
    } as typeof SENT_APP);
    const over = await draw(MessagePage, `/messages/sent/${ANNOUNCED.id}`, message(ANNOUNCED.id));
    expect(over.words).not.toContain(t('announcement.button.remove'));
  });

  test('a notice to the subscribers is not used again: its words are its own', async () => {
    vi.mocked(loadSentMessage).mockResolvedValue({
      ...SENT_EMAIL,
      campaign: NOTICE,
    } as typeof SENT_EMAIL);
    const { main, words } = await draw(
      MessagePage,
      `/messages/sent/${NOTICE.id}`,
      message(NOTICE.id),
    );
    expect(words).toContain(t('message.way.itself'));
    expect(main).not.toContain('from=');
  });

  test('a draft is written and not read here, and one out of reach is not there', async () => {
    vi.mocked(loadSentMessage).mockResolvedValue({
      ...SENT_EMAIL,
      campaign: DRAFT,
    } as typeof SENT_EMAIL);
    const draft = await draw(MessagePage, `/messages/sent/${DRAFT.id}?lang=ro`, ofDraft);
    expect(draft.to).toBe(`/messages/new/${DRAFT.id}?lang=ro`);
    vi.mocked(loadSentMessage).mockRejectedValue(new CampaignError('not_found'));
    const gone = await draw(MessagePage, path, message(LEFT.id));
    expect(gone.status).toBe(404);
    expect(gone.words).toContain(t('campaign.refused.not_found'));
    expect((await draw(MessagePage, '/messages/sent/x', message('x'))).status).toBe(404);
  });
});

describe('a new message', () => {
  test('asks to whom, how and what it says, and posts to the address the form had', async () => {
    const { main, words } = await draw(NewPage, '/messages/new');
    for (const [key, count] of [
      ['message.whom.season', ' 42'],
      ['campaign.audience.teams', ''],
      ['message.whom.leaders', ' 14'],
      ['message.whom.waiting', ' 6'],
      ['message.whom.else', ''],
    ] as const) {
      expect(words).toContain(t(key) + count);
    }
    const form = formFor(main, 'save');
    expect(form.attributes.get('action')).toBe('/admin/campaigns');
    const names = form.controls.map((control) => control.attributes.get('name'));
    for (const locale of ['en', 'ro', 'es']) {
      expect(names).toContain(`subject.${locale}`);
      expect(names).toContain(`body.${locale}`);
    }
    // In the app it goes to the season in the frame, by a button of its own.
    expect(main).toContain(`formaction="/admin/seasons/${SEASON.id}/announcements"`);
  });

  test('says the region it is held to, and offers the choice to whoever has several', async () => {
    const inRegion = {
      ...NEW_PAGE,
      written: { ...NEW_PAGE.written, region: REGIONS[1]?.id ?? '' },
      regions: [],
    };
    const regionsOf = (main: string): { value: string; checked: boolean }[] =>
      (formsOf(main).find((each) => each.attributes.has('data-message'))?.controls ?? [])
        .filter(({ attributes }) => attributes.get('name') === 'region')
        .map(({ attributes, value }) => ({ value, checked: attributes.has('checked') }));
    vi.mocked(loadCompose).mockResolvedValue({ ...inRegion, within: REGIONS });
    const several = await draw(NewPage, '/messages/new');
    expect(regionsOf(several.main)).toEqual([
      { value: REGIONS[0]?.id, checked: false },
      { value: REGIONS[1]?.id, checked: true },
    ]);
    vi.mocked(loadCompose).mockResolvedValue({ ...inRegion, within: REGIONS.slice(1) });
    const one = await draw(NewPage, '/messages/new');
    expect(one.words).toContain('Hills');
    expect(one.words).not.toContain('Coast');
    // For the whole season there is nothing to choose.
    vi.mocked(loadCompose).mockResolvedValue(NEW_PAGE);
    expect(regionsOf((await draw(NewPage, '/messages/new')).main)).toEqual([
      { value: '', checked: false },
    ]);
  });

  test('offers a team its members have not opened yet to nobody', async () => {
    const { words } = await draw(NewPage, '/messages/new');
    expect(words).toContain(`Lunca Mare 7`);
    expect(words).not.toContain('Izvorul Rece');
  });

  test('a language without words says so on its chip, and whose readers get another', async () => {
    const { words } = await draw(DraftPage, `/messages/new/${DRAFT.id}`, ofDraft);
    expect(words).toContain('Spanish, empty');
    expect(words).not.toContain('Romanian, empty');
    expect(words).toContain('No text in Spanish');
    expect(words).toContain('10 readers get the English text');
    expect(words).toContain('Send to 40 people');
  });

  test('names who does not get it, and shows it as a real reader does', async () => {
    const { main, words } = await draw(DraftPage, `/messages/new/${DRAFT.id}`, ofDraft);
    expect(words).toContain('42 people.');
    expect(words).toContain('Ioana Cireș stopped these emails.');
    expect(words).toContain('Luca Plop has no confirmed address.');
    expect(words).toContain('What Victor reads');
    const card = /<article\b[\s\S]*?<\/article>/.exec(main)?.[0] ?? '';
    expect(textOf(card)).toContain('Hello Victor,');
    expect(card).toContain('data-theme="light"');
  });

  test('one that left is not written any more: its page leads on to what became of it', async () => {
    vi.mocked(loadCompose).mockResolvedValue({ ...DRAFT_PAGE, campaign: LEFT });
    const { to } = await draw(DraftPage, `/messages/new/${LEFT.id}?lang=es`, message(LEFT.id));
    expect(to).toBe(`/messages/sent/${LEFT.id}?lang=es`);
  });

  test('asks before it goes: to how many, what is missing, who is left out, and when', async () => {
    const plain = await draw(DraftPage, `/messages/new/${DRAFT.id}`, ofDraft);
    expect(plain.words).not.toContain('Send to 40 people?');
    const { markup } = await draw(DraftPage, `/messages/new/${DRAFT.id}?ask=send`, ofDraft);
    const sheet = dialogOf(markup);
    const words = textOf(sheet);
    expect(words).toContain('Send to 40 people?');
    expect(words).toContain('No Spanish text: 10 get the English one.');
    expect(words).toContain('Ioana Cireș stopped these emails.');
    expect(words).toContain('Luca Plop has no confirmed address.');
    expect(words).toContain(t('panel.question.sent'));
    const form = formFor(sheet, 'schedule');
    expect(form.attributes.get('action')).toBe(`/admin/campaigns/${DRAFT.id}`);
    expect(valueOf(form, 'expected')).toBe('3');
    expect(valueOf(form, 'reaches')).toBe('40');
    expect(valueOf(form, 'at')).toBe('');
  });

  test('says first which village it names is still a secret, and offers to change the words', async () => {
    vi.mocked(loadCompose).mockResolvedValue({
      ...DRAFT_PAGE,
      secrets: {
        team: false,
        names: [{ kind: 'place', name: 'Livada Veche', written: ['Livada Veche'] }],
      },
    });
    const { markup } = await draw(DraftPage, `/messages/new/${DRAFT.id}?ask=send`, ofDraft);
    const words = textOf(dialogOf(markup));
    expect(words).toContain(t('secretWords.title.place', { names: 'Livada Veche' }));
    expect(words).toContain(t('secretWords.change'));
  });

  test('of a message that cannot go it asks nothing: the reason stands in its place', async () => {
    const words = { en: '', ro: '', es: '' };
    for (const [page, code] of [
      [{ ...DRAFT_PAGE, secrets: { team: true, names: [] } }, 'secret_team'],
      [
        { ...DRAFT_PAGE, written: { ...DRAFT_PAGE.written, subject: words, body: words } },
        'incomplete',
      ],
      [{ ...DRAFT_PAGE, members: [] }, 'no_audience'],
    ] as [typeof DRAFT_PAGE, 'secret_team' | 'incomplete' | 'no_audience'][]) {
      vi.mocked(loadCompose).mockResolvedValue(page);
      const drawn = await draw(DraftPage, `/messages/new/${DRAFT.id}?ask=send`, ofDraft);
      expect(dialogOf(drawn.markup), code).toBe('');
      expect(drawn.words, code).toContain(t(`campaign.refused.${code}`));
    }
  });

  test('a refused post keeps every word with its status, and shows the field that is at fault', async () => {
    vi.mocked(performCampaignAction).mockRejectedValue(
      new CampaignError('incomplete', ['subject.ro']),
    );
    const { status, main, to } = await draw(PostCampaign, `/admin/campaigns/${DRAFT.id}`, {
      ...ofDraft,
      body: typed([
        ['action', 'save.send'],
        ['expected', '3'],
        ['body.ro', 'Poteca e udă.'],
      ]),
    });
    expect(status).toBe(422);
    expect(to).toBeUndefined();
    const form = formFor(main, 'save');
    expect(valueOf(form, 'subject.en')).toBe('Bring boots');
    expect(valueOf(form, 'body.en')).toBe('The path is wet.');
    expect(valueOf(form, 'body.ro')).toBe('Poteca e udă.');
    expect(textOf(main)).toContain(t('campaign.refused.incomplete'));
    const language = form.controls.find(
      ({ attributes }) => attributes.get('name') === 'language' && attributes.has('checked'),
    );
    expect(language?.value).toBe('ro');
  });

  test('an answer that is refused draws the question again with the day it held', async () => {
    vi.mocked(performCampaignAction).mockRejectedValue(new CampaignError('invalid', ['at']));
    const { status, markup } = await draw(PostCampaign, `/admin/campaigns/${DRAFT.id}`, {
      ...ofDraft,
      body: {
        action: 'schedule',
        expected: '3',
        reaches: '40',
        when: 'later',
        at: '2027-06-01T09:00',
        confirm: 'yes',
      },
    });
    expect(status).toBe(422);
    const form = formFor(dialogOf(markup), 'schedule');
    expect(valueOf(form, 'at')).toBe('2027-06-01T09:00');
    expect(textOf(dialogOf(markup))).toContain(t('campaign.fault.at'));
  });

  test('one that left in between is drawn as what became of it, with the refusal', async () => {
    vi.mocked(performCampaignAction).mockRejectedValue(new CampaignError('not_draft'));
    vi.mocked(loadCompose).mockResolvedValue({ ...DRAFT_PAGE, campaign: LEFT });
    const { status, words } = await draw(PostCampaign, `/admin/campaigns/${LEFT.id}`, {
      ...message(LEFT.id),
      body: typed([
        ['action', 'save'],
        ['expected', '3'],
      ]),
    });
    expect(status).toBe(409);
    expect(words).toContain('Sent to 41 of 42 people');
  });
});

describe('a message in the app', () => {
  const path = `/admin/seasons/${SEASON.id}/announcements`;
  const ofSeason = { params: { season: SEASON.id } };
  const team = TEAMS[0]?.team ?? '';
  const write = (more: [string, string][] = []): URLSearchParams => {
    const form = typed([['action', 'write'], ['how', 'app'], ['teams', team], ...more]);
    form.set('whom', 'teams');
    return form;
  };

  test('asks first: how many read it, by email too, and what somebody without their team open gets', async () => {
    vi.mocked(askAnnouncement).mockResolvedValue({
      reach: { email: 6, unreachable: 1, after: 'newest' },
      teams: true,
      email: true,
      missing: ['ro', 'es'],
      secrets: [],
    } as never);
    const { markup, main } = await draw(PostAnnouncement, path, {
      ...ofSeason,
      body: write([['how', 'email']]),
    });
    expect(performAnnouncementAction).not.toHaveBeenCalled();
    const sheet = dialogOf(markup);
    const words = textOf(sheet);
    expect(words).toContain('Send to 7 people?');
    expect(words).toContain('No text in Romanian and Spanish. Its readers get the English text.');
    // To whom of a team the email goes says who has opened it: no number is said, and none that would not be so.
    expect(words).toContain(t('message.ask.opened'));
    expect(words).not.toContain('6 people');
    expect(words).toContain(t('message.ask.unopened'));
    const form = formFor(sheet, 'write');
    expect(form.attributes.get('action')).toBe(path);
    expect(valueOf(form, 'after')).toBe('newest');
    expect(valueOf(form, 'teams')).toBe(team);
    expect(valueOf(form, 'subject.en')).toBe('Bring boots');
    // Behind the question everything stands as it was typed.
    const behind = formsOf(main).find((each) => each.attributes.has('data-message'));
    expect(behind === undefined ? undefined : valueOf(behind, 'subject.en')).toBe('Bring boots');
  });

  test('"Not yet" writes nothing and keeps every word; the answer leads to the message', async () => {
    const no = await draw(PostAnnouncement, path, {
      ...ofSeason,
      body: write([['confirm', 'no']]),
    });
    expect(no.status).toBe(200);
    expect(performAnnouncementAction).not.toHaveBeenCalled();
    expect(askAnnouncement).not.toHaveBeenCalled();
    expect(no.main).toContain('value="Bring boots"');
    vi.mocked(performAnnouncementAction).mockResolvedValue({
      done: 'write',
      path: `/messages/sent/${ANNOUNCED.id}`,
    });
    const yes = await draw(PostAnnouncement, path, {
      ...ofSeason,
      body: write([['confirm', 'yes']]),
    });
    expect(yes.to).toBe(`/messages/sent/${ANNOUNCED.id}?done=write`);
  });

  test('whoever writes in the app and sends no email has the page here, with what was sent', async () => {
    const own: Actor = { ...director, assignments: [] };
    vi.mocked(loadAnnouncements).mockResolvedValue({
      season: SEASON,
      announcements: [ANNOUNCED],
    });
    vi.mocked(loadCompose).mockResolvedValue({ ...NEW_PAGE, ways: ['app'] });
    const { to, main, words } = await draw(PostAnnouncement, path, { ...ofSeason, actor: own });
    expect(to).toBeUndefined();
    expect(words).toContain('The bus leaves at eight');
    expect(valueOf(formFor(main, 'remove'), 'id')).toBe(ANNOUNCED.id);
    // No way by email is offered.
    expect(words).not.toContain(t('message.save'));
  });

  test('of an archived season whoever writes in the app alone reads what was sent, and takes nothing away', async () => {
    const own: Actor = { ...director, assignments: [] };
    vi.mocked(loadAnnouncements).mockResolvedValue({
      season: { ...SEASON, state: 'archived' },
      announcements: [ANNOUNCED],
    });
    vi.mocked(loadCompose).mockResolvedValue({ ...NEW_PAGE, ways: [] });
    const { main, words } = await draw(PostAnnouncement, path, { ...ofSeason, actor: own });
    expect(words).toContain(t('campaign.refused.archived'));
    expect(words).toContain('The bus leaves at eight');
    expect(words).not.toContain(t('announcement.button.remove'));
    expect(main).not.toContain('data-message');
  });
});

describe('the subscribers', () => {
  test('are the addresses with their language, their day and where they signed up', async () => {
    const { words, main } = await draw(SubscribersPage, '/messages/subscribers');
    expect(words).toContain('7 people hear from us');
    expect(words).toContain('12 have left.');
    expect(words).toContain('mara@example.org');
    expect(words).toContain('The application');
    expect(words).not.toContain('nil@example.org');
    const waiting = await draw(SubscribersPage, '/messages/subscribers?show=waiting');
    expect(waiting.words).toContain('nil@example.org');
    expect(waiting.words).not.toContain('mara@example.org');
    // Before anybody confirmed, an empty table is not what the page opens with.
    vi.mocked(loadSubscribers).mockResolvedValue({
      ...SUBSCRIBERS,
      live: SUBSCRIBERS.live.map((each) => ({ ...each, confirmedAt: null })),
    });
    const none = await draw(SubscribersPage, '/messages/subscribers');
    expect(none.words).toContain('0 people hear from us');
    expect(none.words).toContain('mara@example.org');
    // The field of the site promises that nothing else is sent: the page holds no way to write to them.
    const actions = formsOf(main).flatMap(({ controls }) =>
      controls.filter(({ attributes }) => attributes.get('name') === 'action'),
    );
    expect(new Set(actions.map(({ value }) => value))).toEqual(new Set(['remove']));
    expect(main).not.toContain('<textarea');
  });

  test('one is taken off once the answer was given', async () => {
    const id = SUBSCRIBERS.live[0]?.id ?? '';
    const asks = await draw(PostNewsletter, '/admin/newsletter', {
      body: { action: 'remove', id },
    });
    expect(performNewsletterAction).not.toHaveBeenCalled();
    expect(textOf(dialogOf(asks.markup))).toContain('Remove mara@example.org?');
    vi.mocked(performNewsletterAction).mockResolvedValue('subscriber.remove');
    const yes = { action: 'remove', id, confirm: 'yes' };
    expect((await draw(PostNewsletter, '/admin/newsletter', { body: yes })).to).toBe(
      '/messages/subscribers?done=subscriber.remove',
    );
    const gone = { action: 'remove', id: LEFT.id };
    expect((await draw(PostNewsletter, '/admin/newsletter', { body: gone })).status).toBe(404);
  });
});

describe('the addresses of before', () => {
  const campaign = (state: Campaign): void => {
    vi.mocked(getCampaign).mockResolvedValue(state);
  };

  test('lead on in one step with the season and the language, and draw nothing', async () => {
    const season = `season=${SEASON.id}`;
    const one = message(LEFT.id);
    campaign(LEFT);
    for (const [page, from, to, params] of [
      [PostCampaigns, '/admin/campaigns', '/messages/sent', {}],
      [PostCampaigns, `/admin/campaigns?${season}&lang=ro`, `/messages/sent?${season}&lang=ro`, {}],
      [PostCampaigns, '/admin/campaigns?add=campaign', '/messages/new', {}],
      [
        PostCampaign,
        `/admin/campaigns/${LEFT.id}?lang=es`,
        `/messages/sent/${LEFT.id}?lang=es`,
        one,
      ],
      [PreviewPage, `/admin/campaigns/${LEFT.id}/preview`, `/messages/sent/${LEFT.id}`, one],
      [PostNewsletter, '/admin/newsletter', '/messages/subscribers', {}],
      [
        PostAnnouncement,
        `/admin/seasons/${SEASON.id}/announcements`,
        `/messages/new?${season}&how=app`,
        { params: { season: SEASON.id } },
      ],
    ] as const) {
      const drawn = await draw(page, from, params);
      const address = new URL(drawn.to ?? '', APP);
      const wanted = new URL(to, APP);
      expect(address.pathname, from).toBe(wanted.pathname);
      expect(Object.fromEntries(address.searchParams), from).toEqual(
        Object.fromEntries(wanted.searchParams),
      );
      expect(drawn.main, from).toBe('');
    }
    campaign(DRAFT);
    for (const page of [PostCampaign, PreviewPage]) {
      const drawn = await draw(page, `/admin/campaigns/${DRAFT.id}`, ofDraft);
      expect(drawn.to).toBe(`/messages/new/${DRAFT.id}`);
    }
  });

  test('of a message out of reach say that it is not there', async () => {
    vi.mocked(getCampaign).mockResolvedValue(null);
    for (const page of [PostCampaign, PreviewPage]) {
      const { status, to } = await draw(page, `/admin/campaigns/${LEFT.id}`, message(LEFT.id));
      expect(status).toBe(404);
      expect(to).toBeUndefined();
    }
  });
});

describe('what the form holds', () => {
  test('a marker is drawn with its value, and any other name in braces as it was typed', () => {
    const values = { name: 'Ana', 'season.name': 'Summer Camps 2027' };
    expect(filled('{name} at {season.name}, {name}', values)).toBe('Ana at Summer Camps 2027, Ana');
    for (const text of ['{constructor}', '{season.cost}', '{Name}', '{to{name']) {
      expect(filled(text, values)).toBe(text);
    }
  });

  test('an audience is drawn as the choice that made it, and any other as "Someone else"', () => {
    expect(whomOf({ ...EMPTY_AUDIENCE, statuses: ['accepted'] })).toBe('season');
    expect(whomOf({ ...EMPTY_AUDIENCE, roles: ['assistant_leader', 'team_leader'] })).toBe(
      'leaders',
    );
    expect(whomOf({ ...EMPTY_AUDIENCE, statuses: ['waitlisted'] })).toBe('waiting');
    expect(whomOf({ ...EMPTY_AUDIENCE, teams: ['one'] })).toBe('teams');
    expect(whomOf({ ...EMPTY_AUDIENCE, teams: ['one'], statuses: ['accepted'] })).toBe('else');
    expect(whomOf(EMPTY_AUDIENCE)).toBe('else');
  });

  test('the first language written in whole stands in for the others', () => {
    const words = (en: string, ro: string, es: string): Record<Locale, string> => ({ en, ro, es });
    expect(fallbackOf({ subject: words('', 'Da', 'Sí'), body: words('Yes', 'Da', 'Sí') })).toBe(
      'ro',
    );
    expect(fallbackOf({ subject: words('', '', 'Sí'), body: words('', '', '') })).toBe('es');
    expect(fallbackOf({ subject: words('', '', ''), body: words('', '', '') })).toBe('en');
  });

  test('a post is read as it was typed, and what is no choice of the form is left out', () => {
    const form = typed([
      ['statuses', 'accepted'],
      ['statuses', 'nobody'],
      ['how', 'app'],
      ['how', 'by pigeon'],
    ]);
    const written = writtenOf(form);
    expect(written.audience.statuses).toEqual(['accepted']);
    expect(written.ways).toEqual(['app']);
    expect(written.body.en).toBe('The path is wet.');
  });
});
