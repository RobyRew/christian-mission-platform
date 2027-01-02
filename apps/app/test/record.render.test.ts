// The record of a person (docs/slices/P1-23.md, section 4; docs/slices/P1-22.md, 3.4): one page without tabs, the line
// of steps, the strip that follows the step, the private parts closed until each is pressed, the three dots by the guard
// of each row, the people of the season beside it, and the addresses that lead to it. What is read is given: the
// readings have their own tests (packages/apply/test/staff-record.integration.test.ts, record-around.test.ts).
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { PersonPage } from '@platform/apply/people/directory';
import { PeopleError } from '@platform/apply/people/errors';
import { fieldSpec } from '@platform/apply/fields';
import { applicationIn } from '@platform/apply/staff/course';
import { viewOf } from '@platform/apply/staff/view';
import { TripError } from '@platform/apply/trip/errors';
import type { Actor } from '@platform/core/access/authorize';
import { type MessageKey, translator } from '@platform/i18n';

import Detail from '../src/components/applications/Detail.astro';
import { type DetailScreen, readDetailScreen } from '../src/components/applications/load.ts';
import AccessRows from '../src/components/people/AccessRows.astro';
import type * as PeopleBesideOf from '../src/components/people/beside.ts';
import { type PeopleBesideList, readPeopleBeside } from '../src/components/people/beside.ts';
import { loadPerson } from '../src/components/people/load.ts';
import { performContributionAction } from '../src/components/trip/actions.ts';
import OldRecord from '../src/pages/admin/applications/[application]/index.astro';
import ContributionPost from '../src/pages/admin/applications/[application]/contribution.astro';
import OldPerson from '../src/pages/admin/people/[person]/index.astro';
import PersonOutside from '../src/pages/everyone/[person]/index.astro';
import type * as PersonOf from '../src/portal/person.ts';
import { elementOf, linksOf, wordsOf } from './support/queue-world.ts';
import {
  ana,
  ANA,
  besideList,
  daysAgo,
  folds,
  idOf,
  ioana,
  IOANA,
  NADIA,
  personIdOf,
  tudor,
  TUDOR,
} from './support/record-world.ts';
import {
  actorNamed,
  DIRECTOR,
  personOf,
  shellLocals,
  type Someone,
  THIS_YEAR,
} from './support/shell-world.ts';

vi.mock('../src/portal/person.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof PersonOf>();
  return { ...actual, portalPerson: () => Promise.resolve(personOf(DIRECTOR)) };
});
vi.mock('../src/components/people/beside.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof PeopleBesideOf>();
  return { ...actual, readPeopleBeside: vi.fn() };
});
vi.mock('../src/components/people/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadPerson: vi.fn() };
});
vi.mock('../src/components/applications/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, readDetailScreen: vi.fn() };
});
vi.mock('../src/components/trip/actions.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, performContributionAction: vi.fn() };
});
vi.mock('@platform/apply/staff/course', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, applicationIn: vi.fn() };
});

const ORIGIN = 'https://app.example.org';
const ADMIN: Someone = { persona: 'system admin', given: 'Vera', family: 'Exemplu' };
const COORDINATOR: Someone = {
  persona: 'coordinator of season A',
  given: 'Olga',
  family: 'Exemplu',
};

type Page = Parameters<Awaited<ReturnType<typeof AstroContainer.create>>['renderToResponse']>[0];

async function record(
  screen: DetailScreen,
  query = '',
  who: Someone = DIRECTOR,
  locale: 'en' | 'ro' | 'es' = 'en',
): Promise<string> {
  const id = screen.page?.detail.id ?? TUDOR;
  const url = new URL(`/people/${id}?${query}`, ORIGIN);
  const container = await AstroContainer.create();
  return container.renderToString(Detail, {
    request: new Request(url),
    routePattern: '/people/[application]',
    params: { application: id },
    locals: shellLocals(who),
    props: {
      ...screen,
      view: viewOf(url.searchParams),
      neighbours: { previous: null, next: IOANA, place: 1, total: 6 },
      url,
      locale,
    },
  } as never);
}

/** One of the pages, asked for by `who`, with where it leads on to. */
async function asked(
  page: unknown,
  pattern: string,
  params: Record<string, string>,
  query = '',
  form?: Record<string, string>,
): Promise<{ status: number; body: string; leads: string | undefined }> {
  const path = pattern.replace(/\[(\w+)\]/g, (_, name: string) => params[name] ?? '');
  const locals = shellLocals(DIRECTOR);
  const text = form === undefined ? undefined : new URLSearchParams(form).toString();
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(
    page as Page,
    {
      request: new Request(new URL(`${path}${query}`, ORIGIN), {
        ...(text === undefined
          ? {}
          : {
              method: 'POST',
              headers: {
                'content-type': 'application/x-www-form-urlencoded',
                'content-length': String(Buffer.byteLength(text, 'utf8')),
                origin: ORIGIN,
              },
              body: text,
            }),
      }),
      routePattern: pattern,
      params,
      locals,
      partial: false,
    } as never,
  );
  return { status: response.status, body: await response.text(), leads: locals.seeOther };
}

const strip = (body: string): string => {
  const form = elementOf(body, 'form', 'class="pk-strip"');
  return form === '' ? elementOf(body, 'div', 'class="pk-strip"') : form;
};
const dots = (body: string): string => elementOf(body, 'div', 'id="ap-rare"');
const line = (body: string): string => elementOf(body, 'div', 'class="mp-line');
const buttons = (markup: string): string[] =>
  [...markup.matchAll(/<(button|a)\b([^>]*)>([\s\S]*?)<\/\1>/g)]
    .filter((found) => !(found[2] ?? '').includes('aria-hidden'))
    .map((found) => wordsOf(found[3] ?? ''));

/** What the directory gives of the person of `TUDOR`. */
const PERSON = personIdOf(TUDOR);
const PAGE: PersonPage = {
  person: {
    id: PERSON,
    givenName: 'Tudor',
    familyName: 'Exemplu',
    birthDate: '2002-11-02',
    country: 'RO',
    region: null,
    city: 'Valea Albă',
    locale: 'ro',
    source: 'self',
    email: 'tudor.exemplu@example.org',
    verified: true,
    phone: null,
    tshirtSize: null,
    tshirtFit: null,
    account: true,
    suspendedAt: null,
    suspendedBy: null,
    mergedInto: null,
    mergedAt: null,
    createdAt: daysAgo(400),
    mergeable: false,
  },
  seasons: [],
  merged: [],
  candidates: [],
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(readPeopleBeside).mockResolvedValue(besideList());
  vi.mocked(applicationIn).mockResolvedValue(null);
});

describe('the record is one page', () => {
  test('with the person at its head, Call and Write in reach, and no tabs of its own', async () => {
    const body = await record(tudor());
    expect(wordsOf(elementOf(body, 'h1', 'class="pn-title'))).toBe('People');
    expect(wordsOf(elementOf(body, 'h2', 'class="pk-record-name'))).toBe('Tudor Exemplu');
    expect(wordsOf(elementOf(body, 'div', 'class="pk-record-about'))).toBe(
      '24, from Valea Albă. Came in 2025 with Example Hill',
    );
    const tools = elementOf(body, 'div', 'class="pk-record-tools');
    expect(linksOf(tools)).toEqual(
      expect.arrayContaining(['tel:+40700900101', 'mailto:tudor.exemplu@example.org']),
    );
    const sheet = elementOf(body, 'section', 'class="pk-beside-sheet"');
    expect(sheet).not.toMatch(/role="tab|class="[^"]*pn-tabs/);
  });

  test('a part that was not given has no button: without a number there is no Call', async () => {
    const tools = elementOf(await record(ioana()), 'div', 'class="pk-record-tools');
    expect(tools).not.toContain('tel:');
    expect(tools).toContain('mailto:');
  });

  test('the line goes from the day they applied to the team, with the step that waits marked', async () => {
    const steps = line(await record(tudor()));
    expect([...steps.matchAll(/class="mp-step-name">([^<]*)/g)].map((found) => found[1])).toEqual([
      'Applied',
      'Decision',
      'Rules',
      'Contribution',
      'Travel',
      'Team',
    ]);
    expect(steps.match(/aria-current="step"/g)).toHaveLength(1);
    expect(wordsOf(elementOf(steps, 'li', 'aria-current="step"'))).toContain('Decision');
    // For a minor the parent stands before the decision, and is the step that waits.
    const minor = line(await record(ioana()));
    expect(wordsOf(elementOf(minor, 'li', 'aria-current="step"'))).toContain('Parent');
  });

  test('says no word of the contribution or of a team to whoever may not read them', async () => {
    const reader: Someone = { ...COORDINATOR, persona: 'regional coordinator of region A' };
    const steps = line(await record(tudor(), '', reader));
    expect(steps).toContain('Applied');
    expect(steps).not.toContain('Contribution');
    expect(steps).not.toContain('500');
  });

  test('of somebody accepted holds what belongs to each step, with its act beside it', async () => {
    const body = await record(ana());
    const steps = line(body);
    expect(wordsOf(steps)).toContain('500 RON, not paid');
    expect(wordsOf(steps)).toMatch(/Example Hill ?, teacher/);
    expect(steps).toContain(`action="/admin/applications/${ANA}/contribution"`);
    expect(buttons(steps)).toEqual(expect.arrayContaining(['Mark paid', 'Change']));
    // The control: whoever reads the contributions and may not set them has the words without the button.
    const reads = await record(ana(), '', {
      ...COORDINATOR,
      persona: 'regional coordinator of region A',
    });
    expect(reads).not.toContain(`${ANA}/contribution"`);
  });

  // docs/slices/P1-24.md, 2.3, rule 5: only Teams puts the person beside the team while it is a secret.
  test('of somebody whose team is a secret says that they are placed and when everybody finds out', async () => {
    const at = new Date('2027-07-08T16:00:00Z');
    const now = new Date('2027-07-01T09:00:00Z');
    const secret = (hour: Date | null) =>
      ana({
        trip: {
          team: {
            state: 'open',
            value: { secret: { at: hour, now, timeZone: 'Europe/Bucharest' } },
          },
        },
      });
    // The people beside the record are read apart from it, and know as little.
    const placed: PeopleBesideList = {
      folds: folds(),
      teams: new Map([[personIdOf(ANA), { person: personIdOf(ANA), in: undefined }]]),
    };
    vi.mocked(readPeopleBeside).mockResolvedValue(placed);
    const dated = await record(secret(at));
    expect(wordsOf(line(dated))).toContain('Placed');
    expect(wordsOf(line(dated))).toMatch(/8 July/);
    const together = await record(secret(null));
    expect(wordsOf(line(together))).toContain('Everybody finds out together.');
    for (const page of [dated, together]) {
      expect(page).toContain('pk-beside-list');
      expect(page).not.toContain('Example Hill');
      expect(page).not.toContain('Example Village');
      expect(page).not.toContain('teacher');
      expect(page).not.toContain('data-team');
      expect(line(page)).toMatch(/href="\/teams\?[^"]*person=/);
    }
  });

  test('a part of the trip that could not be read is neither done nor missing, and what is owed is no tick', async () => {
    const stateOf = (body: string, name: string): string | undefined => {
      const steps = line(body);
      const at = steps.indexOf('<li', steps.lastIndexOf('<li', steps.indexOf(`>${name}<`)));
      return /data-state="(\w+)"/.exec(steps.slice(at))?.[1];
    };
    const parts = async (screen: DetailScreen) => {
      const body = await record(screen);
      return ['Contribution', 'Travel', 'Team'].map((name) => stateOf(body, name));
    };
    const failed = { state: 'failed' };
    const unread = ana({
      line: { missing: [] },
      trip: { contribution: failed, travel: failed, team: failed },
    });
    expect(await parts(unread)).toEqual(['next', 'next', 'next']);
    expect(wordsOf(line(await record(unread)))).toContain('This part could not be read');
    expect(await parts(ana())).toEqual(['missing', 'missing', 'done']);
    // What is around the application could not be read: the contribution itself says that it was not paid.
    expect(await parts(ana({ screen: { around: undefined } }))).toEqual([
      'missing',
      'missing',
      'done',
    ]);
  });

  test('in an archived season ends where the application stood, and nothing waits for anybody', async () => {
    const season = { ...tudor().page?.detail.season, state: 'archived' };
    const names = (body: string): (string | undefined)[] =>
      [...line(body).matchAll(/class="mp-step-name">([^<]*)/g)].map((found) => found[1]);
    const sent = await record(tudor({ detail: { season } }));
    expect(names(sent)).toEqual(['Applied']);
    expect(sent).not.toContain('aria-current="step"');
    expect(strip(sent)).toBe('');
    const waited = await record(tudor({ detail: { season, status: 'waitlisted' } }));
    expect(names(waited)).toEqual(['Applied', 'Waiting list']);
    expect(waited).not.toContain('aria-current="step"');
    const minor = await record(ioana({ detail: { season } }));
    expect(names(minor)).toEqual(['Applied', 'Parent']);
    expect(minor).not.toContain('aria-current="step"');
    // Of somebody accepted it is read: neither the contribution nor the team of that season changes any more.
    const over = await record(ana({ detail: { season }, line: { missing: [] } }));
    expect(wordsOf(line(over))).toContain('500 RON, not paid');
    expect(buttons(line(over))).not.toContain('Mark paid');
    expect(buttons(line(over))).not.toContain('Change');
    expect(strip(over)).toBe('');
  });
});

describe('what the record says of an answer', () => {
  const yes = (kind: string, given = true) => ({
    kind,
    given,
    at: daysAgo(8),
    recordedBy: null,
    locale: 'ro',
  });
  const pictures = async (detail: object): Promise<string> =>
    /May be in pictures|Not in pictures/.exec(wordsOf(line(await record(ana({ detail })))))?.[0] ??
    '';

  test('a minor is in pictures only with the yes of both, and an adult with their own', async () => {
    const minor = { minor: true, age: 17, guardian: { request: null, consentGiven: true } };
    expect(await pictures({ consents: [yes('photo')] })).toBe('May be in pictures');
    expect(await pictures({ consents: [yes('photo', false)] })).toBe('Not in pictures');
    expect(await pictures({ consents: [] })).toBe('');
    // A parent who said no, and one who said nothing of pictures.
    expect(
      await pictures({ ...minor, consents: [yes('photo'), yes('guardian_photo', false)] }),
    ).toBe('Not in pictures');
    expect(await pictures({ ...minor, consents: [yes('photo')] })).toBe('Not in pictures');
    expect(await pictures({ ...minor, consents: [yes('photo'), yes('guardian_photo')] })).toBe(
      'May be in pictures',
    );
  });

  // docs/hardening.md, H7: nobody has proven that the address of the link is a parent's.
  test('a consent given by the link says that the applicant typed the address, and no other answer does', async () => {
    const typed = translator('en')('applications.consent.byLink');
    const minor = { minor: true, age: 17, guardian: { request: null, consentGiven: true } };
    const consent = async (record_: object, detail: object = {}): Promise<string> =>
      wordsOf(line(await record(ana({ detail: { ...minor, consents: [record_], ...detail } }))));
    const given = yes('guardian_processing');
    expect(await consent({ ...given, byLink: true })).toContain(typed);
    expect(await consent({ ...given, byLink: false, recordedBy: 'Ruth Example' })).not.toContain(
      typed,
    );
    // Of somebody of the office whose name is no longer known it is no answer by the link either.
    expect(await consent({ ...given, byLink: false })).not.toContain(typed);
    const no = { guardian: { request: null, consentGiven: false } };
    expect(await consent({ ...given, given: false, byLink: true }, no)).not.toContain(typed);
  });

  test('that somebody reads it stands at the decision, for a minor who waits for a parent too', async () => {
    const decision = async (screen: DetailScreen): Promise<string> => {
      const steps = line(await record(screen));
      const from = steps.indexOf('>Decision<');
      return wordsOf(steps.slice(steps.lastIndexOf('<li', from), steps.indexOf('</li>', from)));
    };
    expect(await decision(tudor())).toContain('Waits for you');
    const read = await decision(tudor({ detail: { status: 'in_review' } }));
    expect(read).toContain('Being read');
    expect(read).toContain('by 9 June');
    expect(await decision(ioana({ detail: { status: 'in_review' } }))).toContain('Being read');
  });

  test('the region stands among the facts, and none is no line', async () => {
    const region = { id: idOf('e', 9), name: { en: 'Example North', ro: 'Nordul exemplu' } };
    const facts = (body: string): string => wordsOf(elementOf(body, 'dl', 'class="pr-facts"'));
    expect(facts(await record(tudor({ detail: { region } })))).toContain('Region Example North');
    expect(facts(await record(tudor()))).not.toContain('Region');
  });

  test('a question of the season with the label of a field is an answer of its own', async () => {
    const label = (key: MessageKey) => ({ en: translator('en')(key) });
    const [name, languages, size] = [
      fieldSpec('givenName'),
      fieldSpec('languages'),
      fieldSpec('tshirtSize'),
    ].map((spec) => label(spec?.labelKey ?? 'error.server.title'));
    const detail = {
      questions: {
        questions: [
          { key: 'name', type: 'short_text', label: name },
          { key: 'tongue', type: 'short_text', label: languages },
          { key: 'size', type: 'short_text', label: size },
        ],
      },
      extra: { name: 'Theo', tongue: 'A little Greek', size: 'A child’s' },
    };
    const body = await record(tudor({ detail }));
    const facts = wordsOf(elementOf(body, 'dl', 'class="pr-facts"'));
    expect(facts).toContain(`${name?.en ?? ''} Theo`);
    expect(facts).toContain(`${languages?.en ?? ''} A little Greek`);
    // The T-shirt of the form keeps its size and its fit.
    expect(facts).toMatch(/T-shirt \S* ?L, straight/i);
    expect(facts).toContain('A child’s');
  });
});

describe('the strip follows the step', () => {
  test('waits for an answer: Decline, Waiting list, Accept, with the email that can be read before', async () => {
    const body = await record(tudor());
    expect(buttons(strip(body))).toEqual(['See it', 'Decline', 'Waiting list', 'Accept']);
    expect(wordsOf(strip(body))).toContain('Email Tudor in Romanian');
    expect(linksOf(strip(body))[0]).toBe(`/people/${TUDOR}?see=email`);
  });

  test('a minor without a parent’s consent: Accept is not there, and "Ask again" stands in its place', async () => {
    const body = strip(await record(ioana()));
    expect(buttons(body)).toEqual(['Decline', 'Waiting list', 'Ask again']);
    expect(wordsOf(body)).toContain('Parent’s consent Asked on');
    expect(body).not.toContain('value="accepted"');
    // One who was never asked is asked for the first time.
    const never = ioana({ detail: { guardian: { request: null, consentGiven: false } } });
    expect(buttons(strip(await record(never)))).toContain('Ask the parent');
    // The control: once the parent agreed, the answer is there again.
    const agreed = ioana({
      detail: { consentMissing: false, guardian: { request: null, consentGiven: true } },
    });
    expect(buttons(strip(await record(agreed)))).toContain('Accept');
  });

  test('the email of an acceptance opens where Accept stands alone', async () => {
    const sheet = 'id="ap-see"';
    expect(await record(tudor(), 'see=email')).toContain(sheet);
    // Asked for by its address, for a minor whose parent has not agreed: the record, and no sheet about it.
    expect(await record(ioana(), 'see=email')).not.toContain(sheet);
    expect(await record(tudor({ detail: { own: true } }), 'see=email')).not.toContain(sheet);
    const reads = tudor({
      screen: {
        rights: { decide: false, consent: false, files: false, ways: tudor().rights?.ways },
      },
    });
    expect(await record(reads, 'see=email')).not.toContain(sheet);
  });

  test('accepted with something missing: what it is, and Remind', async () => {
    const body = strip(await record(ana()));
    expect(wordsOf(body)).toContain('Still missing');
    expect(wordsOf(body)).toContain('Contribution, travel details');
    expect(buttons(body)).toEqual(['Remind']);
  });

  test('nothing when all is done, and nothing for whoever may neither decide nor write', async () => {
    expect(strip(await record(ana({ line: { missing: [] } })))).toBe('');
    const reads = tudor({
      screen: {
        rights: { decide: false, consent: false, files: false, ways: tudor().rights?.ways },
      },
    });
    expect(strip(await record(reads))).toBe('');
  });

  test('one’s own application has no answer to press', async () => {
    expect(strip(await record(tudor({ detail: { own: true } })))).toBe('');
  });
});

describe('Private and History', () => {
  const parts = (body: string): string => elementOf(body, 'div', 'class="pr-private"');

  test('stand closed: a button for each part, and nothing of any of them in the page', async () => {
    const closed = Object.fromEntries(
      ['health', 'sensitive', 'guardian', 'pastor', 'notes'].map((group) => [
        group,
        { state: 'closed' },
      ]),
    );
    const body = await record(tudor({ screen: { groups: closed } }));
    expect(buttons(parts(body))).toEqual([
      'Health',
      'Emergency contact',
      'Pastor',
      'Our notes',
      'History',
    ]);
    expect(body).not.toContain('class="pr-opened"');
    expect(parts(body).match(/aria-expanded="false"/g)).toHaveLength(5);
  });

  test('a press opens one and closes the one before, so that it reads one part alone', async () => {
    const body = await record(tudor(), 'open=health&status=submitted');
    expect(body.match(/class="pr-opened"/g)).toHaveLength(1);
    const links = linksOf(parts(body)).map((href) => new URL(href, ORIGIN));
    // The open one closes itself; every other opens itself alone; the list the record came from is kept.
    expect(links.map((each) => each.searchParams.getAll('open'))).toEqual([
      [],
      ['emergency'],
      ['pastor'],
      ['notes'],
      ['history'],
    ]);
    for (const each of links) expect(each.searchParams.get('status')).toBe('submitted');
  });

  test('a parent’s details are offered for a minor, and a part without a way to it for nobody', async () => {
    expect(buttons(parts(await record(ioana())))).toContain('Parent');
    const none = tudor({ screen: { groups: { notes: { state: 'closed' } } } });
    expect(buttons(parts(await record(none)))).toEqual([
      'Emergency contact',
      'Our notes',
      'History',
    ]);
  });

  test('the form of a reason stands only where a reason must be given, for the part that was pressed', async () => {
    const asks = tudor({ screen: { groups: { health: { state: 'reason' } } } });
    const body = await record(asks, 'open=health');
    expect(body).toContain(`action="/admin/applications/${TUDOR}/reason?open=health"`);
    expect(body).not.toContain('class="pr-opened"');
    expect(await record(asks)).not.toContain(`${TUDOR}/reason`);
    expect(await record(tudor(), 'open=health')).not.toContain(`${TUDOR}/reason`);
  });

  test('who opened the record is told to whoever reads the history of the platform alone', async () => {
    const value = [
      {
        at: daysAgo(1),
        subject: 'emergency_contact',
        person: personIdOf(NADIA),
        givenName: 'Mircea',
        familyName: 'Exemplu',
        system: null,
      },
    ];
    const told = tudor({ around: { openings: { state: 'open', value } } });
    expect(wordsOf(await record(told, 'open=history'))).toContain(
      'Mircea Exemplu opened “Emergency contact”',
    );
    const untold = await record(tudor({ around: { openings: undefined } }), 'open=history');
    expect(untold).toContain('id="ap-history"');
    expect(untold).not.toContain('id="ap-openings"');
  });

  test('health says the needs, and yes or no alone where nothing else was given', async () => {
    const health = async (values: object): Promise<string> => {
      const groups = { health: { state: 'open', values } };
      const body = await record(tudor({ screen: { groups } }), 'open=health');
      return wordsOf(elementOf(body, 'dl', 'class="pr-facts pr-facts--inner"'));
    };
    expect(await health({ hasNeeds: true, allergies: 'Nuts' })).toBe('Allergies Nuts');
    expect(await health({ hasNeeds: true })).toBe('Medical needs, allergies or diet Yes');
    expect(await health({ hasNeeds: false })).toBe('Medical needs, allergies or diet No');
  });

  test('the labels are the office’s: none speaks to the person who filled in the form', async () => {
    const given = {
      health: { hasNeeds: true, allergies: 'Nuts' },
      guardian: {
        details: {
          name: 'Doina Exemplu',
          relationship: 'mother',
          email: 'doina.exemplu@example.org',
          locale: 'ro',
        },
        evidence: [],
      },
      pastor: { name: 'Sorin Exemplu', phone: '+40700900112', email: 'sorin@example.org' },
    };
    const groups = Object.fromEntries(
      Object.entries(given).map(([group, values]) => [group, { state: 'open', values }]),
    );
    const value = { name: 'Mihai Exemplu', relationship: 'sibling', phone: '+40700900111' };
    const screen = ioana({ screen: { groups } });
    const around = { ...screen.around, emergency: { state: 'open', value } };
    for (const locale of ['en', 'ro', 'es'] as const) {
      const t = translator(locale);
      for (const part of ['health', 'guardian', 'pastor', 'emergency']) {
        const body = await record(
          { ...screen, around } as unknown as DetailScreen,
          `open=${part}`,
          DIRECTOR,
          locale,
        );
        const opened = wordsOf(elementOf(body, 'section', 'class="pr-opened"'));
        expect(opened, `${part} in ${locale}`).not.toMatch(
          /\b(your|you|tău|ta|tine|ai|tu|contigo|tienes)\b/i,
        );
        if (part === 'guardian') {
          expect(opened).toContain(
            `${t('record.fact.relationship')} ${t('apply.option.guardianRelationships.mother')}`,
          );
          expect(opened).toContain(t('apply.option.languages.ro'));
        }
        if (part === 'emergency') {
          expect(opened).toContain(t('apply.option.emergencyRelationships.sibling'));
        }
      }
    }
  });
});

describe('the three dots', () => {
  test('hold what is rare, each row for whoever its guard lets through', async () => {
    const director = dots(await record(tudor()));
    expect(wordsOf(director)).toContain('Being read');
    expect(wordsOf(director)).toContain('They withdraw');
    expect(wordsOf(director)).toContain('Add a file');
    expect(linksOf(director).some((href) => href.includes('access=merge'))).toBe(true);
    // The coordinator of one season decides on the application, and has no act on somebody's account.
    const coordinator = dots(await record(tudor(), '', COORDINATOR));
    expect(wordsOf(coordinator)).toContain('They withdraw');
    expect(coordinator).not.toContain('access=');
    expect(coordinator).not.toContain('/erase');
    // Suspending is the administrator's.
    expect(coordinator).not.toContain('access=suspend');
    const admin = dots(await record(tudor(), '', ADMIN));
    expect(admin).toContain('access=suspend');
    expect(director).not.toContain('access=suspend');
  });

  test('each row of the account stands by its own right alone', async () => {
    const none = { merge: false, suspend: false, chat: false, erase: false, recent: true };
    const container = await AstroContainer.create();
    const url = new URL(`/people/${TUDOR}`, ORIGIN);
    const rows = async (rights: Partial<typeof none>): Promise<string[]> =>
      linksOf(
        await container.renderToString(AccessRows, {
          props: {
            person: PAGE.person.id,
            rights: { ...none, ...rights },
            suspended: false,
            back: url.pathname,
            url,
            locale: 'en',
          },
        }),
      );
    expect(await rows({})).toEqual([]);
    expect(await rows({ merge: true })).toEqual([`/people/${TUDOR}?access=merge`]);
    expect(await rows({ chat: true })).toEqual([`/people/${TUDOR}?access=chat`]);
    expect(await rows({ suspend: true })).toEqual([`/people/${TUDOR}?access=suspend`]);
    expect(await rows({ erase: true })).toEqual([`/admin/people/${PAGE.person.id}/erase`]);
  });

  test('a sheet asked for by whoever may not have it is not drawn', async () => {
    vi.mocked(loadPerson).mockResolvedValue(PAGE);
    const body = await record(tudor(), 'access=suspend', COORDINATOR);
    expect(body).not.toContain('/suspension');
    expect(loadPerson).not.toHaveBeenCalled();
    const admin = await record(tudor(), 'access=suspend', ADMIN);
    expect(wordsOf(elementOf(admin, 'dialog', 'id="access"'))).toContain('Suspend');
  });

  test('that the account is suspended is told to whom the directory of everyone tells it', async () => {
    const { course } = tudor().around ?? {};
    const suspended = tudor({ around: { course: { ...course, suspendedAt: daysAgo(3) } } });
    expect(wordsOf(await record(suspended))).toContain('Suspended since');
    expect(wordsOf(await record(suspended, '', ADMIN))).toContain('Suspended since');
    // The coordinator of one season never had the directory.
    expect(await record(suspended, '', COORDINATOR)).not.toContain('Suspended since');
  });
});

describe('the people beside it', () => {
  const list = (body: string): string => elementOf(body, 'section', 'class="pk-beside-list"');

  test('stand in the five folds of the table, with the fold of the open one open and it marked', async () => {
    const markup = list(await record(tudor()));
    const open = elementOf(markup, 'details', 'open');
    expect(wordsOf(open)).toContain('To decide 5');
    const current = [...markup.matchAll(/<a\b[^>]*aria-current="page"[^>]*>/g)];
    expect(current.map((found) => linksOf(`${found[0]}</a>`)[0])).toEqual([`/people/${TUDOR}`]);
    expect(markup.match(/<details\b/g)).toHaveLength(5);
    expect(wordsOf(elementOf(list(await record(ana())), 'details', 'open'))).toContain(
      'Something missing 11',
    );
  });

  test('whoever was just answered stands over the open one, with the answer in place of the days', async () => {
    const markup = list(await record(tudor(), `changed=${NADIA}`));
    const open = elementOf(markup, 'details', 'open');
    expect(wordsOf(open)).toMatch(
      /^To decide 5 Nadia Dobrin ?, 19 Accepted TE Tudor Exemplu ?, 24/,
    );
    expect(markup.match(/Nadia Dobrin/g)).toHaveLength(1);
  });

  test('are asked for by the season, with the open one and the one answered kept by name', async () => {
    await record(tudor(), `changed=${NADIA}`);
    expect(vi.mocked(readPeopleBeside).mock.calls[0]?.[2]).toMatchObject({
      season: { id: THIS_YEAR.id },
      keep: [TUDOR, NADIA],
    });
  });

  test('that cannot be read leave the record standing, and the list says so', async () => {
    vi.mocked(readPeopleBeside).mockResolvedValue(undefined);
    const body = await record(tudor());
    expect(wordsOf(elementOf(body, 'h2', 'class="pk-record-name'))).toBe('Tudor Exemplu');
    expect(wordsOf(list(body))).toContain('could not be read');
  });
});

describe('the addresses', () => {
  test('of the old record leads to the new one in one step, with all its query', async () => {
    const { leads } = await asked(
      OldRecord,
      '/admin/applications/[application]',
      { application: TUDOR },
      '?from=today&open=health',
    );
    expect(leads).toBe(`/people/${TUDOR}?from=today&open=health`);
    expect(readDetailScreen).not.toHaveBeenCalled();
  });

  test('of a person leads to their application of the season in the frame, or to their own page', async () => {
    const old = (query = '') =>
      asked(OldPerson, '/admin/people/[person]', { person: PERSON }, query);
    expect((await old('?done=merged')).leads).toBe(`/everyone/${PERSON}?done=merged`);
    vi.mocked(applicationIn).mockResolvedValue(TUDOR);
    expect((await old('?done=merged')).leads).toBe(`/people/${TUDOR}?done=merged`);
    expect(vi.mocked(applicationIn).mock.calls[0]?.slice(1)).toEqual([PERSON, THIS_YEAR.id]);
    expect(loadPerson).not.toHaveBeenCalled();
  });

  test('of somebody who is in the season reads nothing of the directory and leads to them there', async () => {
    vi.mocked(applicationIn).mockResolvedValue(TUDOR);
    const { leads } = await asked(PersonOutside, '/everyone/[person]', { person: PERSON });
    expect(leads).toBe(`/people/${TUDOR}`);
    expect(loadPerson).not.toHaveBeenCalled();
  });

  test('of somebody who is not is the same sheet, without a line of steps and without a strip', async () => {
    vi.mocked(loadPerson).mockResolvedValue({
      ...PAGE,
      person: {
        ...PAGE.person,
        region: { en: 'Example North' },
        tshirtSize: 'l',
        tshirtFit: 'straight',
      },
    });
    const { status, body, leads } = await asked(PersonOutside, '/everyone/[person]', {
      person: PERSON,
    });
    expect([status, leads]).toEqual([200, undefined]);
    const known = wordsOf(elementOf(body, 'dl', 'class="pr-facts"'));
    expect(known).toContain('Country Romania');
    expect(known).toContain('Region Example North');
    // In the words of the record of an application.
    expect(known).toContain('L, straight');
    expect(wordsOf(elementOf(body, 'h2', 'class="pk-record-name'))).toBe('Tudor Exemplu');
    expect(linksOf(elementOf(body, 'div', 'class="pk-record-tools'))).toContain(
      'mailto:tudor.exemplu@example.org',
    );
    expect(line(body)).toBe('');
    expect(strip(body)).toBe('');
    expect(dots(body)).toContain('access=merge');
  });

  test('of nobody is a page that says so', async () => {
    vi.mocked(loadPerson).mockRejectedValue(new PeopleError('not_found'));
    const { status, body } = await asked(PersonOutside, '/everyone/[person]', { person: PERSON });
    expect(status).toBe(404);
    expect(body).not.toContain('Tudor');
  });
});

describe('Mark paid on the record', () => {
  const PATTERN = '/admin/applications/[application]/contribution';
  const FORM = {
    action: 'contribution.set',
    application: ANA,
    state: 'paid',
    amount: '500',
    currency: 'RON',
    expected: '0',
  };

  test('is the act of the contributions’ own page, and leads back to the person', async () => {
    vi.mocked(performContributionAction).mockResolvedValue('contribution.set');
    const { leads } = await asked(ContributionPost, PATTERN, { application: ANA }, '', FORM);
    expect(leads).toBe(`/people/${ANA}?done=paid`);
    expect(vi.mocked(performContributionAction).mock.calls[0]?.[1].get('state')).toBe('paid');
  });

  /** Ana's contribution as it stands after it was marked paid. */
  const paid = (more: object = {}): DetailScreen => {
    const screen = ana();
    if (screen.trip?.contribution.state !== 'open') throw new Error('the stand-in has none');
    const value = {
      ...screen.trip.contribution.value,
      state: 'paid',
      version: 1,
      setBy: { givenName: 'Mircea', familyName: 'Exemplu', at: new Date() },
      ...more,
    };
    return ana({ trip: { contribution: { state: 'open', value } } });
  };
  const fieldsOf = (markup: string): Record<string, string> =>
    Object.fromEntries(
      [...markup.matchAll(/<input type="hidden" name="([^"]*)" value(?:="([^"]*)")?/g)].map(
        (found) => [found[1] ?? '', found[2] ?? ''],
      ),
    );
  const undoLine = (body: string): string => elementOf(body, 'form', 'class="pk-done-undo"');

  test('sets no amount of its own: what the season asks is still what is expected', async () => {
    const form = elementOf(await record(ana()), 'form', `${ANA}/contribution"`);
    expect(fieldsOf(form)).toEqual({
      action: 'contribution.set',
      application: ANA,
      state: 'paid',
      amount: '',
      currency: '',
    });
  });

  test('is said with its Undo, which posts what stood before, for thirty seconds', async () => {
    const undo = undoLine(await record(paid(), 'done=paid'));
    expect(undo).toContain(`action="/admin/applications/${ANA}/contribution"`);
    expect(fieldsOf(undo)).toEqual({
      action: 'contribution.set',
      application: ANA,
      state: 'pending',
      expected: '1',
      amount: '',
      currency: '',
      undo: 'yes',
    });
    // An amount that staff set stays.
    const set = { amountMinor: 30_050, currency: 'RON' };
    expect(fieldsOf(undoLine(await record(paid({ set }), 'done=paid')))).toMatchObject({
      amount: '300.50',
      currency: 'RON',
    });
    // Not for an address that is opened later, nor for one that says nothing was done, nor once it is not paid.
    const later = paid({
      setBy: { givenName: 'Mircea', familyName: 'Exemplu', at: new Date(Date.now() - 31_000) },
    });
    expect(undoLine(await record(later, 'done=paid'))).toBe('');
    expect(undoLine(await record(paid()))).toBe('');
    expect(undoLine(await record(ana(), 'done=paid'))).toBe('');
    // Nor for whoever sets no contribution.
    const reads: Someone = { ...COORDINATOR, persona: 'regional coordinator of region A' };
    expect(undoLine(await record(paid(), 'done=paid', reads))).toBe('');
  });

  test('taken back leads to the record, which says so', async () => {
    vi.mocked(performContributionAction).mockResolvedValue('contribution.set');
    const { leads } = await asked(ContributionPost, PATTERN, { application: ANA }, '', {
      ...FORM,
      state: 'pending',
      expected: '1',
      undo: 'yes',
    });
    expect(leads).toBe(`/people/${ANA}?done=undone`);
    expect(wordsOf(await record(ana(), 'done=undone'))).toContain('Undone.');
  });

  test('pressed twice leads on as the first press did, and says no refusal', async () => {
    const press = async (screen: DetailScreen, form: Record<string, string>) => {
      vi.mocked(performContributionAction).mockRejectedValue(new TripError('stale'));
      vi.mocked(readDetailScreen).mockResolvedValue(screen);
      return asked(ContributionPost, PATTERN, { application: ANA }, '', form);
    };
    // The form of a contribution without a row names no version.
    const first = Object.fromEntries(Object.entries(FORM).filter(([name]) => name !== 'expected'));
    expect((await press(paid(), first)).leads).toBe(`/people/${ANA}?done=paid`);
    // Of a version further on, or of another state, it is somebody else's change: that is told.
    expect((await press(paid({ version: 2 }), first)).status).toBe(409);
    expect((await press(paid({ version: 2 }), first)).leads).toBeUndefined();
    expect((await press(ana(), first)).leads).toBeUndefined();
    const { leads, status } = await press(paid(), { ...first, state: 'pending' });
    expect([leads, status]).toEqual([undefined, 409]);
  });

  test('of somebody else than the address names is refused, and nothing is set', async () => {
    vi.mocked(readDetailScreen).mockResolvedValue(ana());
    const { leads, status } = await asked(
      ContributionPost,
      PATTERN,
      { application: TUDOR },
      '',
      FORM,
    );
    expect(leads).toBeUndefined();
    expect(status).toBe(404);
    expect(performContributionAction).not.toHaveBeenCalled();
  });

  test('refused because it changed meanwhile, the record says so', async () => {
    vi.mocked(performContributionAction).mockRejectedValue(new TripError('stale'));
    vi.mocked(readDetailScreen).mockResolvedValue(ana());
    const { leads, status, body } = await asked(
      ContributionPost,
      PATTERN,
      { application: ANA },
      '',
      FORM,
    );
    expect(leads).toBeUndefined();
    expect(status).toBe(409);
    expect(body).toContain('role="alert"');
    expect(wordsOf(elementOf(body, 'h2', 'class="pk-record-name'))).toBe('Ana Exemplu');
  });
});

// The harness of the actors is the platform's own: a name misspelled here would draw the page for nobody.
test('the readers of these tests are who they are said to be', () => {
  const names = [DIRECTOR, ADMIN, COORDINATOR].map((who): Actor => actorNamed(who.persona));
  expect(new Set(names.map((actor) => actor.person)).size).toBe(3);
});
