// docs/slices/P1-01.md, part 2, ruling 24 (the regions screen) with rulings 25 and 26 (how a staff page acts
// and answers), drawn with the container API: `/admin/regions`, `GET` and `POST`, with stand-ins of
// packages/season's `listRegions`, `addRegion` and `saveRegion` and of the transaction under a context. The
// page lists the regions in the order the store gives them with their countries, each in a form of its own
// that posts `region.save`; it acts in one transaction under the context of `seasons.manage`; a save answers
// by leaving the path with `?done=region.save` for the middleware's 303, and a refusal draws the page again
// with its status (422 with the field marked and the values kept, 403, 404, 500). Ruling 41: the add form
// adds through `addRegion`, and a region's own form saves the region its hidden `form` names through
// `saveRegion`. Ruling 48: the add form's button is the screen's one primary. The integration test
// (season-editor.integration.test.ts) runs the same screen over HTTP against the database.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { withContext } from '@platform/db/context';
import { type Locale, translator } from '@platform/i18n';
import { SeasonError } from '@platform/season/errors';
import { currentRevision, type Revision } from '@platform/content/store';
import { getAsset, type MediaAsset } from '@platform/media/assets';
import { readiness, type ReadinessItem } from '@platform/season/readiness';
import {
  addRegion,
  contactCandidates,
  getSeason,
  history,
  listContacts,
  listCosts,
  listRegions,
  listSeasons,
  listWords,
  readLowestAge,
  type Region,
  saveRegion,
  type Season,
  setAges,
  setHeroAsset,
  setWords,
} from '@platform/season/store';

import type { Access, Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import SeasonPage from '../src/pages/admin/seasons/[season]/index.astro';
import StatePage from '../src/pages/admin/seasons/[season]/state.astro';
import RegionsPage from '../src/pages/admin/regions.astro';
import ListPage from '../src/pages/admin/seasons/index.astro';
import { languageName, stateName } from '../src/components/season-editor/words.ts';
import type * as WaitingModule from '../src/panel/waiting.ts';
import { loadSettings } from '../src/settings.ts';
import { ownScripts } from './support/scripts.ts';

/** The stand-ins: a connection that answers every statement with no row, and a pool that hands it out. */
const standIn = vi.hoisted(() => {
  const client = {
    query: (): Promise<{ rows: never[]; rowCount: number }> =>
      Promise.resolve({ rows: [], rowCount: 0 }),
    release: (): void => undefined,
  };
  const pool = {
    totalCount: 0,
    connect: (): Promise<typeof client> => Promise.resolve(client),
    query: client.query,
    on: (): unknown => pool,
    end: (): Promise<void> => Promise.resolve(),
  };
  return { client, pool };
});

// The frame counts what waits for the person, in transactions of its own (src/panel/waiting.ts); these tests hold
// the readings of the page alone.
vi.mock('../src/panel/waiting.ts', async (importOriginal) => {
  const original = await importOriginal<typeof WaitingModule>();
  return { ...original, readWaits: () => Promise.resolve(undefined) };
});

vi.mock('@platform/db/context', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, withContext: vi.fn() };
});

vi.mock('@platform/season/store', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    listRegions: vi.fn(),
    addRegion: vi.fn(),
    saveRegion: vi.fn(),
    // The reads and writes of a season's page and its state page (rulings 46 to 48).
    getSeason: vi.fn(),
    listCosts: vi.fn(),
    listContacts: vi.fn(),
    listWords: vi.fn(),
    contactCandidates: vi.fn(),
    setWords: vi.fn(),
    setHeroAsset: vi.fn(),
    readLowestAge: vi.fn(),
    setAges: vi.fn(),
    history: vi.fn(),
    // The read of the list of seasons (decision 8, rulings 26 and 36).
    listSeasons: vi.fn(),
  };
});

vi.mock('@platform/media/assets', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, getAsset: vi.fn() };
});

vi.mock('@platform/season/readiness', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, readiness: vi.fn() };
});

vi.mock('@platform/content/store', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, currentRevision: vi.fn() };
});

const APP_ORIGIN = 'https://app.example.org';
const PATH = '/admin/regions';

/** Every setting of `app` with invented values. */
const FULL: Readonly<Record<string, string>> = {
  APP_ORIGIN,
  APP_SESSION_SECRET: 'session-secret-of-an-example-0001',
  IDP_ENDPOINT: 'https://id.example.org',
  IDP_APP_ID: 'example-app-id',
  IDP_APP_SECRET: 'example-app-secret-0001',
  IDP_WEBHOOK_SIGNING_KEY: 'example-signing-key-0001',
  IDP_READER_APP_ID: 'example-reader-id',
  IDP_READER_APP_SECRET: 'example-reader-secret-0001',
  WEB_ORIGIN: 'https://example.org',
  DATABASE_APP_URL: 'postgresql://app_rw:database-password-0001@db.example.org:5432/platform',
  ORG_NAME: 'Example Mission',
};

const SESSION: Session = {
  sub: 'user-example',
  signedInAt: 1_800_000_000_000,
  handle: 'example_director',
  verifiedEmail: undefined,
};

/** The Director of the access harness, with a second factor: `seasons.manage` for the organisation. */
function director(): Actor {
  const who = PERSONAS.find((persona) => persona.name === 'director');
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error('The harness has no Director');
  return { ...actor, secondFactor: true };
}

const ACTOR = director();

const ACCESS: Access = {
  session: SESSION,
  person: ACTOR.person,
  actor: ACTOR,
  decision: undefined,
};

/** The regions as the store gives them, in their order: not the order of their keys or names. */
const REGIONS: Region[] = [
  {
    id: '5eed0006-0000-4000-8000-0000000000a1',
    key: 'west',
    name: { en: 'Example West', ro: 'Vestul Exemplu', es: 'Oeste Ejemplo' },
    position: 0,
    countries: ['ES', 'PT'],
  },
  {
    id: '5eed0006-0000-4000-8000-0000000000a2',
    key: 'east',
    name: { en: 'Example East', ro: 'Estul Exemplu' },
    position: 1,
    countries: ['MD', 'RO'],
  },
  {
    id: '5eed0006-0000-4000-8000-0000000000a3',
    key: 'americas',
    name: { en: 'Example Americas' },
    position: 2,
    countries: [],
  },
];

/** Each context a transaction was opened with, in turn. */
let contexts: unknown[] = [];

beforeEach(() => {
  contexts = [];
  vi.mocked(withContext).mockImplementation(((
    _pool: unknown,
    context: unknown,
    work: (client: unknown) => Promise<unknown>,
  ) => {
    // The frame reads the person and what they have not read in their own context: nothing here, and
    // no transaction of the page's.
    if ((context as { actor?: { purpose?: string } }).actor?.purpose === '')
      return Promise.resolve(undefined);
    contexts.push(context);
    return work(standIn.client);
  }) as unknown as typeof withContext);
  vi.mocked(listRegions).mockResolvedValue(REGIONS.map((region) => ({ ...region })));
  const stored = (input: Parameters<typeof saveRegion>[1]): Promise<Region> =>
    Promise.resolve({
      id: '5eed0006-0000-4000-8000-0000000000a4',
      key: input.key,
      name: { en: input.name.en },
      position: input.position,
      countries: [...input.countries],
    });
  vi.mocked(saveRegion).mockImplementation((_client, input) => stored(input));
  vi.mocked(addRegion).mockImplementation((_client, input) => stored(input));
});

interface Drawn {
  status: number;
  headers: Headers;
  body: string;
  /** The path the page left for the middleware's 303, if any. */
  seeOther: string | undefined;
}

/** The page's answer to a read of `path`, or to a post of `body` there. */
async function draw(
  options: {
    path?: string;
    body?: URLSearchParams | string;
    headers?: Record<string, string>;
    /** Sends the body without `Content-Length`. */
    unmeasured?: boolean;
  } = {},
): Promise<Drawn> {
  const url = new URL(options.path ?? PATH, APP_ORIGIN);
  const headers = new Headers(options.headers);
  let init: RequestInit = { method: 'GET', headers };
  if (options.body !== undefined) {
    const text = options.body.toString();
    if (!headers.has('content-type'))
      headers.set('content-type', 'application/x-www-form-urlencoded');
    if (options.unmeasured !== true && !headers.has('content-length')) {
      headers.set('content-length', String(Buffer.byteLength(text, 'utf8')));
    }
    headers.set('origin', APP_ORIGIN);
    init = { method: 'POST', headers, body: text };
  }
  const locals: App.Locals = {
    settings: loadSettings(FULL),
    requestId: 'example-request-id',
    access: ACCESS,
    services: () => ({ pool: standIn.pool }) as unknown as AppServices,
  };
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(RegionsPage, {
    request: new Request(url, init),
    locals,
    partial: false,
  });
  return {
    status: response.status,
    headers: response.headers,
    body: await response.text(),
    seeOther: locals.seeOther,
  };
}

// ---------------------------------------------------------------------------------------------------------
// Reading the markup
// ---------------------------------------------------------------------------------------------------------

function decoded(markup: string): string {
  return markup
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** A tag's attributes, a quoted value holding any character but its quote. */
const ATTRIBUTES = `((?:[^>"']|"[^"]*"|'[^']*')*)`;

function textOf(markup: string): string {
  return decoded(
    markup
      .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
      .replace(new RegExp(`<${ATTRIBUTES}>`, 'g'), ' ')
      .replace(/\s+/g, ' '),
  ).trim();
}

function attributesOf(source: string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const match of source.matchAll(
    /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,
  )) {
    const [, name, double, single, bare] = match;
    if (name !== undefined) {
      attributes.set(name.toLowerCase(), decoded(double ?? single ?? bare ?? ''));
    }
  }
  return attributes;
}

interface Tag {
  attributes: Map<string, string>;
  at: number;
}

function tags(markup: string, name: string): Tag[] {
  return [...markup.matchAll(new RegExp(`<${name}\\b${ATTRIBUTES}>`, 'gi'))].map((match) => ({
    attributes: attributesOf(match[1] ?? ''),
    at: match.index,
  }));
}

interface Form {
  attributes: Map<string, string>;
  markup: string;
  inputs: Map<string, Map<string, string>>;
}

function formsOf(markup: string): Form[] {
  return [...markup.matchAll(new RegExp(`<form\\b${ATTRIBUTES}>([\\s\\S]*?)</form>`, 'gi'))].map(
    (match) => {
      const inner = match[2] ?? '';
      const inputs = new Map<string, Map<string, string>>();
      for (const input of tags(inner, 'input')) {
        const name = input.attributes.get('name');
        if (name !== undefined) inputs.set(name, input.attributes);
      }
      return { attributes: attributesOf(match[1] ?? ''), markup: inner, inputs };
    },
  );
}

/** The forms that post `region.save`, each by the value of its `key` control. */
function regionForms(markup: string): Form[] {
  return formsOf(markup).filter(
    (form) => form.inputs.get('action')?.get('value') === 'region.save',
  );
}

function formOfKey(markup: string, key: string): Form {
  const form = regionForms(markup).find((each) => each.inputs.get('key')?.get('value') === key);
  if (form === undefined) throw new Error(`No form saves the region ${key}`);
  return form;
}

/** The form that adds a region: the one whose key is not yet given. */
function newForm(markup: string): Form {
  const known = new Set(REGIONS.map((region) => region.key));
  const form = regionForms(markup).find(
    (each) => !known.has(each.inputs.get('key')?.get('value') ?? ''),
  );
  if (form === undefined) throw new Error('No form adds a region');
  return form;
}

/** The text of the elements of `role`; empty when there is none. */
function roleText(markup: string, role: string): string {
  return [
    ...markup.matchAll(new RegExp(`<(\\w+)\\b[^>]*role="${role}"[^>]*>([\\s\\S]*?)</\\1>`, 'gi')),
  ]
    .map((match) => textOf(match[2] ?? ''))
    .join(' ')
    .trim();
}

/** The text of the label whose `for` names `id`. */
function labelOf(markup: string, id: string): string {
  const match = new RegExp(`<label\\b[^>]*for="${id}"[^>]*>([\\s\\S]*?)</label>`).exec(markup);
  return textOf(match?.[1] ?? '');
}

/** The body the new region's form posts with `values` over what it holds. */
function postOf(markup: string, values: Record<string, string>): URLSearchParams {
  const form = newForm(markup);
  const body = new URLSearchParams();
  for (const [name, attributes] of form.inputs) body.set(name, attributes.get('value') ?? '');
  for (const [name, value] of Object.entries(values)) body.set(name, value);
  return body;
}

const NEW_REGION = {
  key: 'example-north',
  'name.en': 'Example North',
  'name.ro': 'Nordul Exemplu',
  'name.es': 'Norte Ejemplo',
  position: '7',
  countries: 'NO SE',
};

const t = translator('en');

// ---------------------------------------------------------------------------------------------------------
// The screen
// ---------------------------------------------------------------------------------------------------------

describe('ruling 24. the regions screen, read', () => {
  test('24. lists the regions in the order the store gives, each in a form of region.save', async () => {
    const drawn = await draw();
    expect(drawn.status).toBe(200);
    const forms = regionForms(drawn.body);
    const keys = forms.map((form) => form.inputs.get('key')?.get('value') ?? '');
    expect(keys.filter((key) => key !== '')).toEqual(['west', 'east', 'americas']);
    const text = textOf(drawn.body);
    const west = text.indexOf('Example West');
    const east = text.indexOf('Example East');
    const americas = text.indexOf('Example Americas');
    expect(west).toBeGreaterThan(-1);
    expect(west).toBeLessThan(east);
    expect(east).toBeLessThan(americas);
    for (const region of REGIONS) {
      const form = formOfKey(drawn.body, region.key);
      expect(form.attributes.get('method')?.toLowerCase()).toBe('post');
      expect(form.attributes.get('action') ?? PATH).toBe(PATH);
      expect(form.inputs.get('name.en')?.get('value')).toBe(region.name.en);
      expect(form.inputs.get('name.ro')?.get('value') ?? '').toBe(region.name.ro ?? '');
      expect(form.inputs.get('name.es')?.get('value') ?? '').toBe(region.name.es ?? '');
      expect(form.inputs.get('position')?.get('value')).toBe(String(region.position));
      const countries = (form.inputs.get('countries')?.get('value') ?? '')
        .split(/[\s,]+/)
        .filter((code) => code !== '');
      expect(countries.sort()).toEqual([...region.countries].sort());
    }
  });

  test("24. names each region's countries in the page's language", async () => {
    const english = textOf((await draw()).body);
    expect(english).toContain('Moldova');
    expect(english).toContain('Portugal');
    const spanish = textOf((await draw({ path: `${PATH}?lang=es` })).body);
    expect(spanish).toContain('España');
  });

  test('24. gives every control of a form a label, and the new form every field of region.save', async () => {
    const drawn = await draw();
    const form = newForm(drawn.body);
    // The number that keeps the order and the countries already there are carried, not typed.
    for (const name of ['position', 'countries']) {
      expect(form.inputs.get(name)?.get('type'), name).toBe('hidden');
    }
    expect(form.markup).toMatch(/<select\b[^>]*\bname="country"/);
    for (const name of ['key', 'name.en', 'name.ro', 'name.es']) {
      const input = form.inputs.get(name);
      expect(input, name).toBeDefined();
      const id = input?.get('id') ?? '';
      expect(id, `${name} has an id`).not.toBe('');
      expect(labelOf(drawn.body, id), `${name} has a label`).not.toBe('');
    }
    expect(form.inputs.get('key')?.get('value') ?? '').toBe('');
  });

  test('24. reads the regions in one transaction under the context of seasons.manage', async () => {
    await draw();
    expect(listRegions).toHaveBeenCalledTimes(1);
    expect(contexts).toHaveLength(1);
    const [context] = contexts as {
      actor?: { person: string; purpose: string; permissions: string[] };
    }[];
    expect(context?.actor?.person).toBe(ACTOR.person);
    expect(context?.actor?.purpose).toBe('seasons.manage');
    expect(context?.actor?.permissions).toContain('seasons.manage');
  });

  test('24. is marked not to be stored or indexed, carries no script, and is drawn in the asked language', async () => {
    const drawn = await draw({ path: `${PATH}?lang=ro` });
    expect(drawn.headers.get('cache-control')).toContain('no-store');
    expect(drawn.headers.get('x-robots-tag')).toContain('noindex');
    expect(ownScripts(drawn.body)).toEqual([]);
    expect(drawn.body).toMatch(/<html\b[^>]*lang="ro"/);
    const ro = translator('ro');
    const headings = [...drawn.body.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)].map((match) =>
      textOf(match[1] ?? ''),
    );
    expect(headings).toEqual([ro('region.title')]);
  });

  test('26. ?done=region.save says so in a status region; an unknown done shows nothing', async () => {
    const done = await draw({ path: `${PATH}?done=region.save` });
    expect(roleText(done.body, 'status')).toContain(t('season.done.region.save'));
    const unknown = await draw({ path: `${PATH}?done=season.drop` });
    expect(roleText(unknown.body, 'status')).toBe('');
    expect(textOf(unknown.body)).not.toContain('season.drop');
    const plain = await draw();
    expect(roleText(plain.body, 'status')).toBe('');
  });
});

describe('ruling 24. the regions screen, a save', () => {
  test('24, 41. adds the posted region through addRegion and leaves ?done=region.save for the 303', async () => {
    const page = await draw();
    const drawn = await draw({ body: postOf(page.body, NEW_REGION) });
    expect(addRegion).toHaveBeenCalledTimes(1);
    expect(saveRegion).not.toHaveBeenCalled();
    const [client, input] = vi.mocked(addRegion).mock.calls[0] ?? [];
    expect(client).toBe(standIn.client);
    expect(input).toEqual({
      key: 'example-north',
      name: { en: 'Example North', ro: 'Nordul Exemplu', es: 'Norte Ejemplo' },
      position: 7,
      countries: ['NO', 'SE'],
    });
    expect(drawn.seeOther).toBe(`${PATH}?done=region.save`);
    const purposes = (contexts as { actor?: { purpose: string } }[]).map(
      (context) => context.actor?.purpose,
    );
    expect(purposes.every((purpose) => purpose === 'seasons.manage')).toBe(true);
  });

  test('24. a refusal invalid of a field is 422: no redirect, the field marked beside it, the values kept', async () => {
    vi.mocked(addRegion).mockRejectedValue(new SeasonError('invalid', { fields: ['name'] }));
    const page = await draw();
    const drawn = await draw({ body: postOf(page.body, NEW_REGION) });
    expect(drawn.status).toBe(422);
    expect(drawn.seeOther).toBeUndefined();
    expect(roleText(drawn.body, 'alert')).toContain(t('season.refused.invalid'));
    expect(roleText(drawn.body, 'alert')).toContain(t('season.field.name'));
    const form = newForm(drawn.body);
    // The fault of the name, which has three controls, is beside their group: an element of the form that
    // describes the group or a control of it and says what is wrong.
    const groups: Map<string, string>[] = [
      ...tags(form.markup, 'fieldset').map((fieldset) => fieldset.attributes),
      ...['name.en', 'name.ro', 'name.es'].map(
        (name) => form.inputs.get(name) ?? new Map<string, string>(),
      ),
    ];
    const described = groups
      .flatMap((attributes) => (attributes.get('aria-describedby') ?? '').split(/\s+/))
      .filter((id) => id !== '');
    const faults = described.map((id) => {
      const match = new RegExp(`<(\\w+)\\b[^>]*id="${id}"[^>]*>([\\s\\S]*?)</\\1>`).exec(
        form.markup,
      );
      return textOf(match?.[2] ?? '');
    });
    expect(faults.join(' | ')).toContain(t('season.fault.invalid'));
    expect(form.inputs.get('name.en')?.get('value')).toBe('Example North');
    expect(form.inputs.get('key')?.get('value')).toBe('example-north');
    expect(form.inputs.get('countries')?.get('value')).toBe('NO SE');
    expect(form.inputs.get('position')?.get('value')).toBe('7');
  });

  test('24. a key out of form is refused 422 with the key marked before the store is asked to save', async () => {
    const page = await draw();
    const drawn = await draw({ body: postOf(page.body, { ...NEW_REGION, key: 'Example North' }) });
    expect(drawn.status).toBe(422);
    expect(drawn.seeOther).toBeUndefined();
    const form = newForm(drawn.body);
    expect(form.inputs.get('key')?.get('aria-invalid')).toBe('true');
    expect(form.inputs.get('key')?.get('value')).toBe('Example North');
    expect(roleText(drawn.body, 'alert')).toContain(t('season.field.key'));
    expect(saveRegion).not.toHaveBeenCalled();
    expect(addRegion).not.toHaveBeenCalled();
  });

  test('26. not_allowed is 403 and not_found is 404, each drawn without a redirect', async () => {
    for (const [code, status] of [
      ['not_allowed', 403],
      ['not_found', 404],
    ] as const) {
      vi.mocked(addRegion).mockRejectedValueOnce(new SeasonError(code));
      const page = await draw();
      const drawn = await draw({ body: postOf(page.body, NEW_REGION) });
      expect(drawn.status, code).toBe(status);
      expect(drawn.seeOther, code).toBeUndefined();
    }
  });

  test("26. any other failure is 500 with the frame's sentence and nothing of the failure's message", async () => {
    vi.mocked(addRegion).mockRejectedValue(new Error('example failure at db.example.org'));
    const page = await draw();
    const lines: string[] = [];
    const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
      lines.push(String(chunk));
      return true;
    });
    let drawn: Drawn;
    try {
      drawn = await draw({ body: postOf(page.body, NEW_REGION) });
    } finally {
      write.mockRestore();
    }
    // The failure is logged by its name, and its message, which can name a host or a value, is not.
    const logged = lines.join('');
    expect(logged).toContain('"error":"Error"');
    expect(logged).not.toContain('example failure');
    expect(drawn.status).toBe(500);
    expect(drawn.seeOther).toBeUndefined();
    expect(drawn.body).not.toContain('example failure');
    expect(drawn.body).not.toContain('db.example.org');
  });

  test('25. a body above 64 KiB is 413, one without Content-Length 413, one of another type 415: nothing saved', async () => {
    const page = await draw();
    const large = postOf(page.body, { ...NEW_REGION, countries: 'NO '.repeat(25_000) });
    expect((await draw({ body: large })).status).toBe(413);
    const declared = await draw({
      body: postOf(page.body, NEW_REGION),
      headers: { 'content-length': '70000' },
    });
    expect(declared.status).toBe(413);
    const unmeasured = await draw({ body: postOf(page.body, NEW_REGION), unmeasured: true });
    expect(unmeasured.status).toBe(413);
    const json = await draw({
      body: JSON.stringify({ action: 'region.save', key: 'example-north' }),
      headers: { 'content-type': 'application/json' },
    });
    expect(json.status).toBe(415);
    expect(saveRegion).not.toHaveBeenCalled();
    expect(addRegion).not.toHaveBeenCalled();
  });
});

/** The body the form of the region `key` posts with `values` over what it holds. */
function ownPostOf(
  markup: string,
  key: string,
  values: Record<string, string> = {},
): URLSearchParams {
  const form = formOfKey(markup, key);
  const body = new URLSearchParams();
  for (const [name, attributes] of form.inputs) body.set(name, attributes.get('value') ?? '');
  for (const [name, value] of Object.entries(values)) body.set(name, value);
  return body;
}

/** The form that adds a region, by its hidden `form`, whatever key it was drawn with. */
function addForm(markup: string): Form {
  const form = regionForms(markup).find((each) => each.inputs.get('form')?.get('value') === '_new');
  if (form === undefined) throw new Error('No form adds a region');
  return form;
}

/** The text of the element `id` of `markup`. */
function textOfId(markup: string, id: string): string {
  const match = new RegExp(`<(\\w+)\\b[^>]*id="${id}"[^>]*>([\\s\\S]*?)</\\1>`).exec(markup);
  return textOf(match?.[2] ?? '');
}

/** The texts that describe the control `name` of `form`. */
function describedTexts(markup: string, form: Form, name: string): string[] {
  return (form.inputs.get(name)?.get('aria-describedby') ?? '')
    .split(/\s+/)
    .filter((id) => id !== '')
    .map((id) => textOfId(markup, id));
}

describe("ruling 41. the add form adds, a region's own form edits its own region", () => {
  test('41. a key taken, as addRegion refuses it, is 422 with the fault taken beside the key, the values kept', async () => {
    vi.mocked(addRegion).mockRejectedValue(new SeasonError('taken', { fields: ['key'] }));
    const page = await draw();
    const drawn = await draw({ body: postOf(page.body, { ...NEW_REGION, key: 'east' }) });
    expect(drawn.status).toBe(422);
    expect(drawn.seeOther).toBeUndefined();
    expect(roleText(drawn.body, 'alert')).toContain(t('season.refused.invalid'));
    expect(roleText(drawn.body, 'alert')).toContain(t('season.fault.taken'));
    const form = addForm(drawn.body);
    expect(form.inputs.get('key')?.get('aria-invalid')).toBe('true');
    expect(form.inputs.get('key')?.get('value')).toBe('east');
    expect(describedTexts(drawn.body, form, 'key').join(' | ')).toContain(t('season.fault.taken'));
    expect(form.inputs.get('name.en')?.get('value')).toBe('Example North');
    // The region's own form is drawn as stored, without the fault.
    const east = formOfKey(drawn.body, 'east');
    expect(east.inputs.get('key')?.get('aria-invalid')).toBeUndefined();
    expect(east.inputs.get('name.en')?.get('value')).toBe('Example East');
    expect(saveRegion).not.toHaveBeenCalled();
  });

  test("41. a region's own form saves the region its form names through saveRegion", async () => {
    const page = await draw();
    const drawn = await draw({
      body: ownPostOf(page.body, 'east', { 'name.en': 'Example Far East' }),
    });
    expect(drawn.seeOther).toBe(`${PATH}?done=region.save`);
    expect(addRegion).not.toHaveBeenCalled();
    expect(saveRegion).toHaveBeenCalledTimes(1);
    const [, input] = vi.mocked(saveRegion).mock.calls[0] ?? [];
    expect(input).toEqual({
      key: 'east',
      name: { en: 'Example Far East', ro: 'Estul Exemplu', es: '' },
      position: 1,
      countries: ['MD', 'RO'],
    });
  });

  test("41. a region's own form with a key in its body that differs is 422 on the key, nothing saved", async () => {
    const page = await draw();
    const drawn = await draw({ body: ownPostOf(page.body, 'east', { key: 'west' }) });
    expect(drawn.status).toBe(422);
    expect(drawn.seeOther).toBeUndefined();
    expect(roleText(drawn.body, 'alert')).toContain(t('season.field.key'));
    const east = formOfKey(drawn.body, 'east');
    expect(east.inputs.get('key')?.get('aria-invalid')).toBe('true');
    expect(describedTexts(drawn.body, east, 'key').join(' | ')).toContain(
      t('season.fault.invalid'),
    );
    expect(formOfKey(drawn.body, 'west').inputs.get('key')?.get('aria-invalid')).toBeUndefined();
    expect(saveRegion).not.toHaveBeenCalled();
    expect(addRegion).not.toHaveBeenCalled();
  });

  test('41. a form that names no region is 404, nothing saved', async () => {
    const page = await draw();
    const drawn = await draw({
      body: ownPostOf(page.body, 'east', { form: 'example-none', key: 'example-none' }),
    });
    expect(drawn.status).toBe(404);
    expect(drawn.seeOther).toBeUndefined();
    expect(saveRegion).not.toHaveBeenCalled();
    expect(addRegion).not.toHaveBeenCalled();
  });

  test('41. a post that names no form is 400, nothing saved', async () => {
    const page = await draw();
    const body = postOf(page.body, NEW_REGION);
    body.delete('form');
    const drawn = await draw({ body });
    expect(drawn.status).toBe(400);
    expect(saveRegion).not.toHaveBeenCalled();
    expect(addRegion).not.toHaveBeenCalled();
  });
});

describe('ruling 48. one primary button on the regions screen', () => {
  test("48. the add form's button is the one primary; each region's own save is secondary", async () => {
    const drawn = await draw();
    const primary = (form: Form): boolean[] =>
      tags(form.markup, 'button').map((button) =>
        (button.attributes.get('class') ?? '').split(/\s+/).includes('rw-btn--primary'),
      );
    expect(primary(addForm(drawn.body))).toEqual([true]);
    for (const region of REGIONS) {
      expect(primary(formOfKey(drawn.body, region.key)), region.key).not.toContain(true);
    }
    expect(drawn.body.match(/\bclass="[^"]*\brw-btn--primary\b/g) ?? []).toHaveLength(1);
  });
});

/** Every language draws the screen's title from its messages. */
describe('ruling 24. the screen in each language', () => {
  for (const locale of ['en', 'ro', 'es'] satisfies Locale[]) {
    test(`draws the title of region.title in ${locale}`, async () => {
      const drawn = await draw({ path: `${PATH}?lang=${locale}` });
      expect(textOf(drawn.body)).toContain(translator(locale)('region.title'));
    });
  }
});

// ---------------------------------------------------------------------------------------------------------
// A season's page and its state page (rulings 46, 47 and 48), with stand-ins of the store's reads and writes
// ---------------------------------------------------------------------------------------------------------

const SEASON_ID = '5eed0006-0000-4000-8000-0000000000b1';
const HERO_ID = '5eed0006-0000-4000-8000-0000000000c1';
const RESOURCE_TITLED = '5eed0006-0000-4000-8000-0000000000d1';
const RESOURCE_UNTITLED = '5eed0006-0000-4000-8000-0000000000d2';
const BLOCK_TITLED = 'bexamplefac';
const BLOCK_UNTITLED = 'bexamplesto';
const SEASON_PATH = `/admin/seasons/${SEASON_ID}`;
const STATE_PATH = `${SEASON_PATH}/state`;

/** A draft with a hero whose alternative text is not yet written. */
function exampleSeason(overrides: Partial<Season> = {}): Season {
  return {
    id: SEASON_ID,
    slug: 'example-summer',
    name: { en: 'Example Summer', ro: 'Vară Exemplu', es: 'Verano Ejemplo' },
    place: null,
    kind: 'mission',
    timeZone: 'Europe/Madrid',
    featured: false,
    state: 'draft',
    autoAdvance: false,
    version: 7,
    registrationOpensOn: '2031-01-10',
    registrationClosesOn: '2031-05-01',
    trainingDay: null,
    startsOn: '2031-07-01',
    endsOn: '2031-07-14',
    evaluationDay: null,
    answersOn: null,
    contributionDueOn: null,
    travelDueOn: null,
    statedAge: null,
    startHour: null,
    trainingVenue: null,
    trainingAddress: null,
    trainingHour: null,
    startsAt: null,
    hero: { asset: HERO_ID, alt: null },
    createdAt: new Date('2030-11-01T10:00:00Z'),
    updatedAt: new Date('2030-11-02T10:00:00Z'),
    ...overrides,
  };
}

/** The hero's asset: 1600 by 1000, ready, with WebP variants of 640 and 1280 and an AVIF one. */
const HERO: MediaAsset = {
  id: HERO_ID,
  kind: 'image',
  contentType: 'image/jpeg',
  hash: 'a'.repeat(64),
  byteSize: 250_000,
  name: null,
  width: 1600,
  height: 1000,
  state: 'ready',
  failure: null,
  variants: [
    { format: 'avif', width: 640, height: 400, bytes: 20_000 },
    { format: 'webp', width: 1280, height: 800, bytes: 60_000 },
    { format: 'webp', width: 640, height: 400, bytes: 30_000 },
  ],
  publicName: null,
  visibility: 'private',
  uploadedBy: ACTOR.person,
  createdAt: new Date('2030-11-01T10:00:00Z'),
  processedAt: new Date('2030-11-01T10:01:00Z'),
  publishedAt: null,
};

/** The warnings before announcing: two codes of two items each, and one of four. */
const WARNINGS: ReadinessItem[] = [
  { code: 'name_untranslated', weight: 'warning', field: 'name', locale: 'ro' },
  {
    code: 'block_untranslated',
    weight: 'warning',
    page: 'home',
    block: BLOCK_TITLED,
    locale: 'ro',
  },
  { code: 'resource_untagged', weight: 'warning', resource: RESOURCE_TITLED },
  { code: 'name_untranslated', weight: 'warning', field: 'name', locale: 'es' },
  {
    code: 'block_untranslated',
    weight: 'warning',
    page: 'home',
    block: BLOCK_UNTITLED,
    locale: 'es',
  },
  { code: 'resource_untagged', weight: 'warning', resource: RESOURCE_UNTITLED },
];

/** The published revision of `home`: a facts block with a heading, a story block without one. */
const HOME_REVISION: Revision = {
  id: '5eed0006-0000-4000-8000-0000000000e1',
  pageKey: 'home',
  number: 3,
  status: 'published',
  version: 1,
  blocks: [
    {
      key: BLOCK_TITLED,
      type: 'facts',
      heading: { en: 'Example facts', ro: 'Fapte exemplu' },
      items: [],
    },
    { key: BLOCK_UNTITLED, type: 'story', scenes: [] },
  ],
  leftOut: [],
  createdAt: new Date('2030-10-01T10:00:00Z'),
  updatedAt: new Date('2030-10-01T10:00:00Z'),
  publishedAt: new Date('2030-10-01T10:00:00Z'),
};

beforeEach(() => {
  vi.mocked(getSeason).mockResolvedValue(exampleSeason());
  vi.mocked(listCosts).mockResolvedValue([]);
  vi.mocked(listContacts).mockResolvedValue([]);
  vi.mocked(listWords).mockResolvedValue([]);
  vi.mocked(contactCandidates).mockResolvedValue([
    { person: '5eed0006-0000-4000-8000-0000000000f1', name: 'Eva Example' },
  ]);
  vi.mocked(getAsset).mockResolvedValue(HERO);
  vi.mocked(setWords).mockResolvedValue(undefined as never);
  vi.mocked(setHeroAsset).mockResolvedValue(undefined as never);
  vi.mocked(readLowestAge).mockResolvedValue(null);
  vi.mocked(setAges).mockResolvedValue(undefined as never);
  vi.mocked(history).mockResolvedValue([]);
  vi.mocked(readiness).mockImplementation((_client, _season, target) =>
    Promise.resolve(target === 'announced' ? WARNINGS.map((item) => ({ ...item })) : []),
  );
  vi.mocked(currentRevision).mockImplementation((_client, key) =>
    Promise.resolve(key === 'home' ? HOME_REVISION : null),
  );
});

/** The answer of `page` (the season's page or its state page) to a read of `path`, or a post there. */
async function drawAt(
  page: typeof SeasonPage,
  options: { path: string; body?: URLSearchParams },
): Promise<Drawn> {
  const url = new URL(options.path, APP_ORIGIN);
  const headers = new Headers();
  let init: RequestInit = { method: 'GET', headers };
  if (options.body !== undefined) {
    const text = options.body.toString();
    headers.set('content-type', 'application/x-www-form-urlencoded');
    headers.set('content-length', String(Buffer.byteLength(text, 'utf8')));
    headers.set('origin', APP_ORIGIN);
    init = { method: 'POST', headers, body: text };
  }
  const locals: App.Locals = {
    settings: loadSettings(FULL),
    requestId: 'example-request-id',
    access: ACCESS,
    services: () => ({ pool: standIn.pool }) as unknown as AppServices,
  };
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(page, {
    request: new Request(url, init),
    params: { season: SEASON_ID },
    locals,
    partial: false,
  });
  return {
    status: response.status,
    headers: response.headers,
    body: await response.text(),
    seeOther: locals.seeOther,
  };
}

/** The forms of a page that post `action`. */
function formsPosting(markup: string, action: string): Form[] {
  return formsOf(markup).filter((form) => form.inputs.get('action')?.get('value') === action);
}

function onlyForm(markup: string, action: string, where?: (form: Form) => boolean): Form {
  const [form, ...others] = formsPosting(markup, action).filter((each) => where?.(each) ?? true);
  if (form === undefined || others.length > 0) {
    throw new Error(`Not exactly one form posts ${action}`);
  }
  return form;
}

/** The text areas of a stretch of markup, by name: their attributes and what they hold. */
function textAreas(markup: string): Map<string, { attributes: Map<string, string>; text: string }> {
  const found = new Map<string, { attributes: Map<string, string>; text: string }>();
  for (const match of markup.matchAll(
    new RegExp(`<textarea\\b${ATTRIBUTES}>([\\s\\S]*?)</textarea>`, 'gi'),
  )) {
    const attributes = attributesOf(match[1] ?? '');
    const name = attributes.get('name');
    if (name !== undefined) {
      found.set(name, { attributes, text: decoded((match[2] ?? '').replace(/^\r?\n/, '')) });
    }
  }
  return found;
}

/** The texts of the faults that describe a control, through its `aria-describedby`. */
function describedBy(markup: string, attributes: Map<string, string> | undefined): string[] {
  return (attributes?.get('aria-describedby') ?? '')
    .split(/\s+/)
    .filter((id) => id !== '')
    .map((id) => textOfId(markup, id));
}

/** The buttons of a stretch of markup, each with whether it is drawn as the primary and its label. */
function buttonsOf(markup: string): { primary: boolean; label: string }[] {
  return [
    ...markup.matchAll(new RegExp(`<(button|a)\\b${ATTRIBUTES}>([\\s\\S]*?)</\\1>`, 'gi')),
  ].flatMap((match) => {
    const attributes = attributesOf(match[2] ?? '');
    const classes = (attributes.get('class') ?? '').split(/\s+/);
    if (match[1]?.toLowerCase() === 'a' && !classes.includes('se-button')) return [];
    return [{ primary: classes.includes('rw-btn--primary'), label: textOf(match[3] ?? '') }];
  });
}

describe('ruling 46. the alternative text and the decorative mark are one choice', () => {
  test('46. hero.alt with the box ticked and a text filled is 422, the fault both beside the box, the texts kept, nothing saved', async () => {
    const body = new URLSearchParams({
      action: 'hero.alt',
      expected: '7',
      decorative: 'yes',
      'hero_alt.en': 'Example children playing in a field',
      'hero_alt.ro': '',
      'hero_alt.es': 'Niños de ejemplo jugando',
    });
    const drawn = await drawAt(SeasonPage, { path: SEASON_PATH, body });
    expect(drawn.status).toBe(422);
    expect(drawn.seeOther).toBeUndefined();
    expect(setHeroAsset).not.toHaveBeenCalled();
    const form = onlyForm(drawn.body, 'hero.alt');
    const box = form.inputs.get('decorative');
    expect(box?.has('checked'), 'the box stays ticked, as posted').toBe(true);
    expect(box?.get('aria-invalid')).toBe('true');
    expect(describedBy(drawn.body, box)).toContain(t('season.fault.both'));
    const areas = textAreas(form.markup);
    expect(areas.get('hero_alt.en')?.text).toBe('Example children playing in a field');
    expect(areas.get('hero_alt.es')?.text).toBe('Niños de ejemplo jugando');
    expect(roleText(drawn.body, 'alert')).toContain(t('season.fault.both'));
    const id = box?.get('id') ?? '';
    expect(id).not.toBe('');
    expect(drawn.body).toContain(`href="#${id}"`);
  });

  test('46. hero.alt with the box ticked and only blank texts saves the picture as decorative', async () => {
    const body = new URLSearchParams({
      action: 'hero.alt',
      expected: '7',
      decorative: 'yes',
      'hero_alt.en': '  ',
      'hero_alt.ro': '',
      'hero_alt.es': '',
    });
    const drawn = await drawAt(SeasonPage, { path: SEASON_PATH, body });
    expect(drawn.seeOther).toBe(`${SEASON_PATH}?done=hero.alt`);
    expect(vi.mocked(setHeroAsset).mock.calls[0]?.[1]).toMatchObject({ asset: HERO_ID, alt: null });
  });

  test('46. hero.alt with the box not ticked and a text saves the text', async () => {
    const body = new URLSearchParams({
      action: 'hero.alt',
      expected: '7',
      'hero_alt.en': 'Example children playing in a field',
      'hero_alt.ro': '',
      'hero_alt.es': '',
    });
    const drawn = await drawAt(SeasonPage, { path: SEASON_PATH, body });
    expect(drawn.seeOther).toBe(`${SEASON_PATH}?done=hero.alt`);
    expect(vi.mocked(setHeroAsset).mock.calls[0]?.[1]).toMatchObject({
      alt: { en: 'Example children playing in a field' },
    });
  });
});

describe('ruling 47. a one-line text drawn in a text area', () => {
  test('47. the sentences of a state and the alternative text are text areas; the headline is a line', async () => {
    const drawn = await drawAt(SeasonPage, { path: SEASON_PATH });
    expect(drawn.status).toBe(200);
    const words = formsPosting(drawn.body, 'words.set');
    expect(words.length).toBeGreaterThan(0);
    for (const form of words) {
      const areas = textAreas(form.markup);
      for (const language of ['en', 'ro', 'es']) {
        expect(areas.has(`sentence.${language}`), `sentence.${language}`).toBe(true);
        expect(form.inputs.has(`headline.${language}`), `headline.${language}`).toBe(true);
      }
    }
    const alt = textAreas(onlyForm(drawn.body, 'hero.alt').markup);
    for (const language of ['en', 'ro', 'es']) {
      expect(alt.has(`hero_alt.${language}`), `hero_alt.${language}`).toBe(true);
    }
  });

  test('47. each line break of a sentence becomes one space before the check, and the sentence is saved', async () => {
    const body = new URLSearchParams({
      action: 'words.set',
      expected: '7',
      state: 'announced',
      'headline.en': 'Example camps are coming',
      'headline.ro': '',
      'headline.es': '',
      'sentence.en': 'Registration opens soon.\r\nBring a friend.\nCome\rearly.',
      'sentence.ro': '',
      'sentence.es': 'Pronto.\n\nVen.',
    });
    const drawn = await drawAt(SeasonPage, { path: SEASON_PATH, body });
    expect(drawn.status, roleText(drawn.body, 'alert')).toBe(200);
    expect(drawn.seeOther).toBe(`${SEASON_PATH}?done=words.set`);
    expect(vi.mocked(setWords).mock.calls[0]?.[1]).toMatchObject({
      state: 'announced',
      sentence: { en: 'Registration opens soon. Bring a friend. Come early.', es: 'Pronto.  Ven.' },
    });
  });

  test('47. each line break of the alternative text becomes one space, and the text is saved', async () => {
    const body = new URLSearchParams({
      action: 'hero.alt',
      expected: '7',
      'hero_alt.en': 'Example children\r\nplaying in a field',
      'hero_alt.ro': 'Copii exemplu\rjucându-se',
      'hero_alt.es': '',
    });
    const drawn = await drawAt(SeasonPage, { path: SEASON_PATH, body });
    expect(drawn.seeOther).toBe(`${SEASON_PATH}?done=hero.alt`);
    expect(vi.mocked(setHeroAsset).mock.calls[0]?.[1]).toMatchObject({
      alt: { en: 'Example children playing in a field', ro: 'Copii exemplu jucându-se' },
    });
  });

  test('47. any other control character is still refused: 422 beside the field, the text kept, nothing saved', async () => {
    const body = new URLSearchParams({
      action: 'words.set',
      expected: '7',
      state: 'announced',
      'headline.en': 'Example camps are coming',
      'headline.ro': '',
      'headline.es': '',
      'sentence.en': 'Registration\topens soon.',
      'sentence.ro': '',
      'sentence.es': '',
    });
    const drawn = await drawAt(SeasonPage, { path: SEASON_PATH, body });
    expect(drawn.status).toBe(422);
    expect(setWords).not.toHaveBeenCalled();
    const form = onlyForm(
      drawn.body,
      'words.set',
      (each) => each.inputs.get('state')?.get('value') === 'announced',
    );
    const sentence = textAreas(form.markup).get('sentence.en');
    expect(sentence?.text).toBe('Registration\topens soon.');
    expect(sentence?.attributes.get('aria-invalid')).toBe('true');
    expect(describedBy(drawn.body, sentence?.attributes)).toContain(
      t('season.fault.control_character'),
    );
  });
});

// docs/slices/P1-22.md, P-297. The ages are made up for the tests.
describe('what a season promises, and its ages', () => {
  const STATED = 40;
  const LOWEST = 38;
  const agesForm = (markup: string): Form => onlyForm(markup, 'ages.set');
  const post = (ages: Record<string, string>): Promise<Drawn> =>
    drawAt(SeasonPage, {
      path: SEASON_PATH,
      body: new URLSearchParams({ action: 'ages.set', expected: '7', ...ages }),
    });

  test('the three days are fields of the dates, empty for a season that promises none', async () => {
    const empty = onlyForm((await drawAt(SeasonPage, { path: SEASON_PATH })).body, 'save');
    vi.mocked(getSeason).mockResolvedValue(
      exampleSeason({
        answersOn: '2031-05-20',
        contributionDueOn: '2031-06-01',
        travelDueOn: '2031-06-10',
      }),
    );
    const drawn = await drawAt(SeasonPage, { path: SEASON_PATH });
    const form = onlyForm(drawn.body, 'save');
    for (const [name, day] of [
      ['answers_on', '2031-05-20'],
      ['contribution_due_on', '2031-06-01'],
      ['travel_due_on', '2031-06-10'],
    ] as const) {
      expect(empty.inputs.get(name)?.get('value') ?? '', name).toBe('');
      expect(form.inputs.get(name)?.get('type'), name).toBe('date');
      expect(form.inputs.get(name)?.get('value'), name).toBe(day);
    }
    expect(textOf(form.markup)).toContain(t('season.hint.promises'));
  });

  // docs/slices/P1-24.md, section 2: the morning after the first day stands for the press of a person, never for the office.
  test('beside the first day stands that an earlier one can open the teams, once the season is no draft', async () => {
    const drawn = async (state: 'draft' | 'preparation'): Promise<Form> => {
      vi.mocked(getSeason).mockResolvedValue(exampleSeason({ state }));
      return onlyForm((await drawAt(SeasonPage, { path: SEASON_PATH })).body, 'save');
    };
    const later = await drawn('preparation');
    expect(describedBy(later.markup, later.inputs.get('starts_on'))).toContain(
      t('season.hint.starts_on'),
    );
    expect(textOf((await drawn('draft')).markup)).not.toContain(t('season.hint.starts_on'));
  });

  test('the closed row says the stated age; the lowest stands in the value of its field and nowhere else', async () => {
    vi.mocked(getSeason).mockResolvedValue(exampleSeason({ statedAge: STATED }));
    vi.mocked(readLowestAge).mockResolvedValue(LOWEST);
    const drawn = await drawAt(SeasonPage, { path: SEASON_PATH });
    const part = drawn.body.slice(drawn.body.indexOf('id="ages"'));
    const row = textOf(part.slice(part.indexOf('<summary'), part.indexOf('</summary>')));
    expect(row).toContain(t('season.section.ages'));
    expect(row).toContain('From 40 years');
    expect(row).not.toContain(String(LOWEST));
    const { inputs } = agesForm(drawn.body);
    expect(inputs.get('stated_age')?.get('value')).toBe(String(STATED));
    expect(inputs.get('lowest_age')?.get('value')).toBe(String(LOWEST));
    expect(describedBy(drawn.body, inputs.get('lowest_age'))).toContain(
      t('season.hint.lowest_age'),
    );
    expect(drawn.body.split(`"${String(LOWEST)}"`)).toHaveLength(2);
    expect(textOf(drawn.body)).not.toMatch(new RegExp(`\\b${String(LOWEST)}\\b`));
  });

  test('a season that says no age says so in its row', async () => {
    const drawn = await drawAt(SeasonPage, { path: SEASON_PATH });
    expect(textOf(drawn.body)).toContain(t('season.ages.none'));
    expect(agesForm(drawn.body).inputs.get('stated_age')?.get('value') ?? '').toBe('');
  });

  test('a post is written against the version it was drawn with, and says it was saved', async () => {
    const drawn = await post({ stated_age: String(STATED), lowest_age: String(LOWEST) });
    expect(drawn.seeOther).toBe(`${SEASON_PATH}?done=ages.set`);
    expect(setAges).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      id: SEASON_ID,
      input: { statedAge: String(STATED), lowestAge: String(LOWEST) },
      expected: 7,
    });
    // The address the browser is sent to, which its history and a log keep, names no age.
    expect(drawn.seeOther).not.toMatch(/=\d/);
    const after = await drawAt(SeasonPage, { path: `${SEASON_PATH}?done=ages.set` });
    expect(textOf(after.body)).toContain(t('season.done.ages.set'));
  });

  test('a refused post opens the part, says what is wrong beside the field and keeps what was typed', async () => {
    const cases = [
      [{ stated_age: '', lowest_age: '38' }, 'stated_age', 'season.fault.blank'],
      [{ stated_age: '40', lowest_age: '41' }, 'lowest_age', 'season.fault.above'],
      [{ stated_age: '4x', lowest_age: '' }, 'stated_age', 'season.fault.range'],
    ] as const;
    for (const [ages, field, sentence] of cases) {
      const drawn = await post(ages);
      expect(drawn.status).toBe(422);
      expect(setAges).not.toHaveBeenCalled();
      expect(drawn.body).toMatch(/<details\b[^>]*id="ages"[^>]*\bopen\b/);
      const { inputs } = agesForm(drawn.body);
      expect(inputs.get(field)?.get('aria-invalid'), sentence).toBe('true');
      expect(describedBy(drawn.body, inputs.get(field)), sentence).toContain(t(sentence));
      expect(inputs.get('lowest_age')?.get('value') ?? '').toBe(ages.lowest_age);
      expect(drawn.body).toContain(`href="#ages-${field}"`);
    }
  });
});

describe("ruling 48. the screen rules on a season's page", () => {
  test('48. the season page has one primary button, Save season; every other button is secondary', async () => {
    vi.mocked(listCosts).mockResolvedValue([
      {
        region: 'west',
        regionName: { en: 'Example West' },
        amountMinor: 15_000,
        currency: 'EUR',
        note: null,
        updatedAt: new Date('2030-11-02T10:00:00Z'),
      },
    ]);
    const drawn = await drawAt(SeasonPage, { path: SEASON_PATH });
    expect(drawn.status).toBe(200);
    const buttons = buttonsOf(drawn.body);
    expect(buttons.length).toBeGreaterThan(5);
    expect(buttons.filter((button) => button.primary).map((button) => button.label)).toEqual([
      t('season.button.save'),
    ]);
    expect(drawn.body.match(/\bclass="[^"]*\brw-btn--primary\b/g) ?? []).toHaveLength(1);
  });

  test("48. the card of name, dates and training has its own heading, and its fieldsets keep their fields' names", async () => {
    const drawn = await drawAt(SeasonPage, { path: SEASON_PATH });
    const form = onlyForm(drawn.body, 'save');
    const start = drawn.body.lastIndexOf('<section', drawn.body.indexOf(form.markup));
    const section = drawn.body.slice(start, drawn.body.indexOf('</section>', start));
    const labelled = attributesOf(/<section\b([^>]*)>/.exec(section)?.[1] ?? '').get(
      'aria-labelledby',
    );
    const heading = textOfId(section, labelled ?? '');
    expect(heading).not.toBe('');
    const legends = [...section.matchAll(/<legend\b[^>]*>([\s\S]*?)<\/legend>/g)].map((match) =>
      textOf(match[1] ?? ''),
    );
    expect(legends).toContain(t('season.section.identity'));
    expect(legends).toContain(t('season.section.dates'));
    expect(legends).toContain(t('season.section.training'));
    expect(legends).not.toContain(heading);
  });

  test('48. the preview of the hero carries the width and height of the variant it shows', async () => {
    const drawn = await drawAt(SeasonPage, { path: SEASON_PATH });
    const [picture] = tags(drawn.body, 'img').filter((img) =>
      (img.attributes.get('src') ?? '').includes(`/files/${HERO_ID}/`),
    );
    expect(picture?.attributes.get('src')).toContain('/640.webp');
    expect(picture?.attributes.get('width')).toBe('640');
    expect(picture?.attributes.get('height')).toBe('400');
  });
});

describe('the parts of a season are closed rows that say what they hold (components/makers/Part.astro)', () => {
  /** Whether the row `id` is drawn open. */
  const isOpen = (markup: string, id: string): boolean => {
    const row = tags(markup, 'details').find((each) => each.attributes.get('id') === id);
    if (row === undefined) throw new Error(`No row ${id}`);
    return row.attributes.has('open');
  };
  const PARTS = ['identity', 'costs', 'contacts', 'words', 'hero', 'advance'];

  test('read, every part is closed; ?open= opens the one it names', async () => {
    const drawn = await drawAt(SeasonPage, { path: SEASON_PATH });
    for (const part of PARTS) expect(isOpen(drawn.body, part), part).toBe(false);
    const asked = await drawAt(SeasonPage, { path: `${SEASON_PATH}?open=costs` });
    for (const part of PARTS) expect(isOpen(asked.body, part), part).toBe(part === 'costs');
  });

  test('a refused post opens its own part and its own row with what was typed, and no other', async () => {
    const body = new URLSearchParams({
      action: 'cost.set',
      expected: '7',
      region: 'west',
      amount_minor: 'a lot',
      currency: 'EUR',
      'note.en': '',
      'note.ro': '',
      'note.es': '',
    });
    const drawn = await drawAt(SeasonPage, { path: SEASON_PATH, body });
    expect(drawn.status).toBe(422);
    for (const part of PARTS) expect(isOpen(drawn.body, part), part).toBe(part === 'costs');
    for (const region of REGIONS) {
      expect(isOpen(drawn.body, `region-${region.key}-cost`), region.key).toBe(
        region.key === 'west',
      );
    }
    const form = onlyForm(
      drawn.body,
      'cost.set',
      (each) => each.inputs.get('region')?.get('value') === 'west',
    );
    expect(form.inputs.get('amount_minor')?.get('value')).toBe('a lot');
    expect(form.inputs.get('amount_minor')?.get('aria-invalid')).toBe('true');
  });
});

/** The part of the state page under the heading of the step into `target`. */
function stepOf(markup: string, target: string): string {
  const start = markup.indexOf(`id="step-${target}"`);
  if (start < 0) throw new Error(`The state page has no step into ${target}`);
  const rest = markup.slice(start);
  const ends = [rest.indexOf('id="step-', 1), rest.indexOf('</section>')].filter((at) => at > 0);
  return rest.slice(0, Math.min(...ends));
}

/** The groups of items of a stretch of markup: each heading of level `level` and the items under it. */
function groupsOf(markup: string, level: number): { heading: string; items: string[] }[] {
  const pattern = new RegExp(`<h${String(level)}\\b[^>]*>([\\s\\S]*?)</h${String(level)}>`, 'g');
  const found = [...markup.matchAll(pattern)];
  return found.map((match, index) => {
    const from = match.index + match[0].length;
    const to = found[index + 1]?.index ?? markup.length;
    const stretch = markup.slice(from, to);
    return {
      heading: textOf(match[1] ?? ''),
      items: [...stretch.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g)].map((item) =>
        textOf(item[1] ?? ''),
      ),
    };
  });
}

describe('ruling 48. the screen rules on the state page', () => {
  test('48. the items are grouped by code, each group a list under one heading, in the order of their first item', async () => {
    const drawn = await drawAt(StatePage, { path: STATE_PATH });
    expect(drawn.status).toBe(200);
    const groups = groupsOf(stepOf(drawn.body, 'announced'), 5);
    expect(groups.map((group) => group.heading)).toEqual([
      t('season.item.name_untranslated'),
      t('season.item.block_untranslated'),
      t('season.item.resource_untagged'),
    ]);
    // A line for each thing its items are about: the name, the page of the two blocks, the two resources.
    expect(groups.map((group) => group.items.length)).toEqual([1, 1, 2]);
    expect(groups[0]?.items[0]).toContain(languageName(t, 'ro'));
    expect(groups[0]?.items[0]).toContain(languageName(t, 'es'));
    expect(textOf(drawn.body).split(t('season.item.name_untranslated')).length - 1).toBe(1);
  });

  test('48. a block and a resource are named by their title where the store gives one; a block without one by its kind, a resource by its id', async () => {
    const query = vi.spyOn(standIn.client, 'query').mockImplementation(((text: string) =>
      Promise.resolve(
        /\bfrom resource\b/.test(text)
          ? {
              rows: [{ id: RESOURCE_TITLED, title: { en: 'Example packing list' } }],
              rowCount: 1,
            }
          : { rows: [], rowCount: 0 },
      )) as unknown as typeof standIn.client.query);
    try {
      const drawn = await drawAt(StatePage, { path: STATE_PATH });
      const groups = groupsOf(stepOf(drawn.body, 'announced'), 5);
      const blocks = groups.find((group) => group.heading === t('season.item.block_untranslated'));
      expect(blocks?.items[0]).toContain('Example facts');
      expect(blocks?.items[0]).not.toContain(BLOCK_TITLED);
      expect(blocks?.items[0]).toContain(t('content.type.story'));
      expect(blocks?.items[0]).not.toContain(BLOCK_UNTITLED);
      const resources = groups.find(
        (group) => group.heading === t('season.item.resource_untagged'),
      );
      expect(resources?.items[0]).toContain('Example packing list');
      expect(resources?.items[0]).not.toContain(RESOURCE_TITLED);
      expect(resources?.items[1]).toContain(RESOURCE_UNTITLED);

      const romanian = await drawAt(StatePage, { path: `${STATE_PATH}?lang=ro` });
      expect(textOf(romanian.body)).toContain('Fapte exemplu');
    } finally {
      query.mockRestore();
    }
  });

  test('48. the step forward is the one primary button; archiving is secondary', async () => {
    const drawn = await drawAt(StatePage, { path: STATE_PATH });
    expect(buttonsOf(stepOf(drawn.body, 'announced'))).toEqual([
      { primary: true, label: t('season.button.announced') },
    ]);
    expect(buttonsOf(stepOf(drawn.body, 'archived'))).toEqual([
      { primary: false, label: t('season.button.archived') },
    ]);
    expect(drawn.body.match(/\bclass="[^"]*\brw-btn--primary\b/g) ?? []).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------------------
// The list of seasons (decision 8; rulings 26 and 36), the markers of a missing translation (ruling 29), the
// decorative box as stored (ruling 46), the key of a region's own form (ruling 41), and the frame's sentence
// of a page answered 500 (ruling 26)
// ---------------------------------------------------------------------------------------------------------

const LIST_PATH = '/admin/seasons';
/** An announced season whose dates give registration_open, with auto-advance on and nothing blocking. */
const PENDING_ID = '5eed0006-0000-4000-8000-0000000000b2';
/** An announced season whose dates give registration_open, with auto-advance off. */
const OFF_ID = '5eed0006-0000-4000-8000-0000000000b3';
/** A season open for registration whose dates give preparation, held by a blocking item. */
const HELD_ID = '5eed0006-0000-4000-8000-0000000000b4';
/** A featured season open for registration, where its dates put it. */
const CURRENT_ID = '5eed0006-0000-4000-8000-0000000000b5';

/** The blocking item that holds the held season: the region west has no cost. */
const HOLDING: ReadinessItem[] = [{ code: 'cost_missing', weight: 'blocking', region: 'west' }];

/** The seasons of the list: a draft, and four public seasons, each with its own version. */
function listedSeasons(): Season[] {
  return [
    exampleSeason(),
    exampleSeason({
      id: PENDING_ID,
      slug: 'example-pending',
      name: { en: 'Example Pending' },
      state: 'announced',
      autoAdvance: true,
      version: 11,
    }),
    exampleSeason({
      id: OFF_ID,
      slug: 'example-off',
      name: { en: 'Example Off' },
      state: 'announced',
      autoAdvance: false,
      version: 12,
    }),
    exampleSeason({
      id: HELD_ID,
      slug: 'example-held',
      name: { en: 'Example Held' },
      state: 'registration_open',
      autoAdvance: true,
      version: 13,
    }),
    exampleSeason({
      id: CURRENT_ID,
      slug: 'example-current',
      name: { en: 'Example Current' },
      state: 'registration_open',
      autoAdvance: true,
      featured: true,
      version: 14,
    }),
  ];
}

/** The due state the database gives each listed season, by its id. */
const DUE_STATES: Readonly<Record<string, string>> = {
  [SEASON_ID]: 'draft',
  [PENDING_ID]: 'registration_open',
  [OFF_ID]: 'registration_open',
  [HELD_ID]: 'preparation',
  [CURRENT_ID]: 'registration_open',
};

/**
 * Draws the list at `path` with the listed seasons, the database's due states answered by the stand-in
 * connection, and the readiness check holding the held season by `HOLDING`.
 */
async function drawList(path = LIST_PATH): Promise<Drawn> {
  vi.mocked(listSeasons).mockResolvedValue(listedSeasons());
  vi.mocked(readiness).mockImplementation((_client, season) =>
    Promise.resolve(season.id === HELD_ID ? HOLDING.map((item) => ({ ...item })) : []),
  );
  const query = vi.spyOn(standIn.client, 'query').mockImplementation(((text: string) =>
    Promise.resolve(
      /\bseason_due_state\b/.test(text)
        ? {
            rows: Object.entries(DUE_STATES).map(([id, due]) => ({ id, due })),
            rowCount: Object.keys(DUE_STATES).length,
          }
        : { rows: [], rowCount: 0 },
    )) as unknown as typeof standIn.client.query);
  try {
    return await drawAt(ListPage, { path });
  } finally {
    query.mockRestore();
  }
}

/** The row of the list of the season `id`: the stretch of markup of the `<tr>` its heading is in. */
function rowOf(markup: string, id: string): string {
  const heading = markup.indexOf(`id="season-${id}"`);
  if (heading < 0) throw new Error(`The list has no row of ${id}`);
  const start = markup.lastIndexOf('<tr', heading);
  return markup.slice(start, markup.indexOf('</tr>', heading));
}

/** The text of the cell of a row whose `data-label` is `label`. */
function cellText(row: string, label: string): string {
  for (const match of row.matchAll(new RegExp(`<td\\b${ATTRIBUTES}>([\\s\\S]*?)</td>`, 'gi'))) {
    if (attributesOf(match[1] ?? '').get('data-label') === label) return textOf(match[2] ?? '');
  }
  throw new Error(`The row has no cell ${label}`);
}

describe('decision 8. the list says where each season stands against its dates', () => {
  test('8. a season whose dates are ahead of its state is drawn pending, off, or held with its items', async () => {
    const drawn = await drawList();
    expect(drawn.status).toBe(200);
    const due = t('season.list.due');
    const ahead = (state: Parameters<typeof stateName>[1]): string =>
      t('season.due.ahead', { state: stateName(t, state) });
    const lines = [t('season.due.pending'), t('season.due.off'), t('season.due.held')];
    const others = (kept: string): string[] => lines.filter((line) => line !== kept);

    const pending = cellText(rowOf(drawn.body, PENDING_ID), due);
    expect(pending).toContain(ahead('registration_open'));
    expect(pending).toContain(t('season.due.pending'));
    for (const line of others(t('season.due.pending'))) expect(pending).not.toContain(line);

    const off = cellText(rowOf(drawn.body, OFF_ID), due);
    expect(off).toContain(ahead('registration_open'));
    expect(off).toContain(t('season.due.off'));
    for (const line of others(t('season.due.off'))) expect(off).not.toContain(line);

    const held = cellText(rowOf(drawn.body, HELD_ID), due);
    expect(held).toContain(ahead('preparation'));
    expect(held).toContain(t('season.due.held'));
    expect(held).toContain(t('season.item.cost_missing'));
    expect(held, 'the region of the item, by its name').toContain('Example West');
    for (const line of others(t('season.due.held'))) expect(held).not.toContain(line);

    const current = cellText(rowOf(drawn.body, CURRENT_ID), due);
    expect(current).toContain(t('season.due.current'));
    for (const line of lines) expect(current).not.toContain(line);
    expect(cellText(rowOf(drawn.body, SEASON_ID), due)).toContain(t('season.due.draft'));
  });
});

describe("ruling 26. the list's forms of the feature carry the version they were drawn with", () => {
  test('26. the feature form of each public season carries expected with the season’s version', async () => {
    const drawn = await drawList();
    const forms = formsOf(drawn.body).filter((form) =>
      (form.attributes.get('action') ?? '').endsWith('/feature'),
    );
    const seasons = listedSeasons().filter((season) => season.state !== 'draft');
    expect(forms).toHaveLength(seasons.length);
    for (const season of seasons) {
      const form = forms.find((each) => each.inputs.get('season')?.get('value') === season.id);
      expect(form, season.slug).toBeDefined();
      expect(form?.attributes.get('action')).toBe(`${LIST_PATH}/${season.id}/feature`);
      expect(form?.inputs.get('expected')?.get('value'), season.slug).toBe(String(season.version));
      expect(form?.inputs.get('featured')?.get('value'), season.slug).toBe(
        season.featured ? 'false' : 'true',
      );
    }
    expect(rowOf(drawn.body, SEASON_ID)).not.toContain('<form');
  });

  test('26, 36. ?done=feature and ?error=feature.stale are each said in a status region', async () => {
    const done = await drawList(`${LIST_PATH}?done=feature`);
    expect(roleText(done.body, 'status')).toContain(t('season.done.feature'));
    const stale = await drawList(`${LIST_PATH}?error=feature.stale`);
    expect(roleText(stale.body, 'status')).toContain(t('season.error.stale'));
    expect(roleText((await drawList()).body, 'status')).toBe('');
  });
});

describe('ruling 29. a missing Romanian or Spanish text carries a marker that says so', () => {
  test('29. the marker is drawn for a missing translation and not for a written one', async () => {
    const drawn = await draw();
    const marker = (language: 'ro' | 'es'): string =>
      t('season.marker.missing', { language: languageName(t, language) });
    // East has its English and Romanian names and no Spanish one.
    expect(labelOf(drawn.body, 'region-east-name-es')).toContain(marker('es'));
    expect(labelOf(drawn.body, 'region-east-name-ro')).not.toContain(marker('ro'));
    // West has all three; the add form has none, which is an absent text, not an untranslated one.
    for (const language of ['ro', 'es'] as const) {
      expect(labelOf(drawn.body, `region-west-name-${language}`)).not.toContain(marker(language));
      expect(labelOf(drawn.body, `region-_new-name-${language}`)).not.toContain(marker(language));
      expect(labelOf(drawn.body, `region-americas-name-${language}`)).toContain(marker(language));
    }
  });
});

describe('ruling 46. the decorative box is drawn as the alternative text is stored', () => {
  test('46. a stored hero_alt of null is drawn with the box ticked and the texts empty', async () => {
    const drawn = await drawAt(SeasonPage, { path: SEASON_PATH });
    expect(drawn.status).toBe(200);
    const form = onlyForm(drawn.body, 'hero.alt');
    expect(form.inputs.get('decorative')?.has('checked')).toBe(true);
    const areas = textAreas(form.markup);
    for (const language of ['en', 'ro', 'es']) {
      expect(areas.get(`hero_alt.${language}`)?.text, language).toBe('');
    }
  });

  test('46. a stored text is drawn with the box not ticked and the texts filled', async () => {
    vi.mocked(getSeason).mockResolvedValue(
      exampleSeason({
        hero: {
          asset: HERO_ID,
          alt: { en: 'Example children by a lake', ro: 'Copii exemplu lângă un lac' },
        },
      }),
    );
    const drawn = await drawAt(SeasonPage, { path: SEASON_PATH });
    expect(drawn.status).toBe(200);
    const form = onlyForm(drawn.body, 'hero.alt');
    expect(form.inputs.get('decorative')?.has('checked')).toBe(false);
    const areas = textAreas(form.markup);
    expect(areas.get('hero_alt.en')?.text).toBe('Example children by a lake');
    expect(areas.get('hero_alt.ro')?.text).toBe('Copii exemplu lângă un lac');
    expect(areas.get('hero_alt.es')?.text).toBe('');
  });
});

describe("ruling 41. the key of a region's own form cannot be changed in the markup", () => {
  test("41. the key of a region's own form is posted and not a field to write in; the add form's is", async () => {
    const drawn = await draw();
    for (const region of REGIONS) {
      expect(formOfKey(drawn.body, region.key).inputs.get('key')?.get('type'), region.key).toBe(
        'hidden',
      );
    }
    // Drawn only when it was refused, and then read-only.
    const refused = await draw({ body: ownPostOf(drawn.body, 'east', { key: 'west' }) });
    expect(formOfKey(refused.body, 'east').inputs.get('key')?.has('readonly')).toBe(true);
    expect(addForm(drawn.body).inputs.get('key')?.get('type')).toBe('text');
    expect(addForm(drawn.body).inputs.get('key')?.has('readonly')).toBe(false);
  });
});

describe("ruling 26. a page answered 500 draws the frame's sentence in the page's language", () => {
  test("26. the regions screen whose read fails is 500 with the frame's sentence in Romanian", async () => {
    vi.mocked(listRegions).mockRejectedValue(new Error('example failure at db.example.org'));
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    let drawn: Drawn;
    try {
      drawn = await draw({ path: `${PATH}?lang=ro` });
    } finally {
      write.mockRestore();
    }
    expect(drawn.status).toBe(500);
    const ro = translator('ro');
    const text = textOf(drawn.body);
    expect(text).toContain(ro('error.server.title'));
    expect(text).toContain(ro('error.server.text'));
    expect(text).not.toContain(t('error.server.text'));
    expect(text).not.toContain('example failure');
  });

  test("26. the list whose read fails is 500 with the frame's sentence in Spanish", async () => {
    vi.mocked(listSeasons).mockRejectedValue(new Error('example failure at db.example.org'));
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    let drawn: Drawn;
    try {
      drawn = await drawAt(ListPage, { path: `${LIST_PATH}?lang=es` });
    } finally {
      write.mockRestore();
    }
    expect(drawn.status).toBe(500);
    const es = translator('es');
    const text = textOf(drawn.body);
    expect(text).toContain(es('error.server.title'));
    expect(text).toContain(es('error.server.text'));
    expect(text).not.toContain(t('error.server.text'));
    expect(text).not.toContain('example failure');
  });
});

describe("ruling 27. a public season's page offers hero.use only for this person's own ready image", () => {
  const MINE = '5eed0006-0000-4000-8000-0000000000c2';
  const OTHERS = '5eed0006-0000-4000-8000-0000000000c3';
  const PENDING = '5eed0006-0000-4000-8000-0000000000c4';
  const PDF = '5eed0006-0000-4000-8000-0000000000c5';
  const ASSETS: Readonly<Record<string, MediaAsset>> = {
    [HERO_ID]: HERO,
    [MINE]: { ...HERO, id: MINE },
    [OTHERS]: { ...HERO, id: OTHERS, uploadedBy: '5eed0006-0000-4000-8000-0000000000f2' },
    [PENDING]: { ...HERO, id: PENDING, state: 'pending', variants: [], processedAt: null },
    [PDF]: {
      ...HERO,
      id: PDF,
      kind: 'pdf',
      contentType: 'application/pdf',
      width: null,
      height: null,
      variants: [],
    },
  };

  /** The forms of the season's page opened with `?asset=<asset>` that post `use` with that asset. */
  async function offered(asset: string): Promise<Form[]> {
    vi.mocked(getAsset).mockImplementation((_client, id) => Promise.resolve(ASSETS[id] ?? null));
    const drawn = await drawAt(SeasonPage, { path: `${SEASON_PATH}?asset=${asset}` });
    expect(drawn.status).toBe(200);
    return formsPosting(drawn.body, 'use').filter(
      (form) => form.inputs.get('asset')?.get('value') === asset,
    );
  }

  test('27. the season page offers hero.use only for an image this person uploaded, once ready, on a public season', async () => {
    vi.mocked(getSeason).mockResolvedValue(exampleSeason({ state: 'registration_open' }));
    const [form, ...others] = await offered(MINE);
    expect(others).toEqual([]);
    expect(form?.attributes.get('action')).toBe(`${SEASON_PATH}/hero`);
    expect(form?.inputs.get('expected')?.get('value')).toBe('7');
    expect(await offered(OTHERS), "another person's picture").toEqual([]);
    expect(await offered(PENDING), 'a picture not ready').toEqual([]);
    expect(await offered(PDF), 'a file that is no image').toEqual([]);
    expect(await offered(HERO_ID), 'the hero it already has').toEqual([]);

    vi.mocked(getSeason).mockResolvedValue(exampleSeason());
    expect(await offered(MINE), 'a draft, whose upload sets the hero at once').toEqual([]);
  });
});

describe("P1-21. the season's place and the part of its pictures", () => {
  const saved = (changes: Record<string, string> = {}): URLSearchParams =>
    new URLSearchParams({
      action: 'save',
      expected: '7',
      slug: 'example-summer',
      'name.en': 'Example Summer',
      'name.ro': '',
      'name.es': '',
      time_zone: 'Europe/Madrid',
      ...changes,
    });

  test('the place is drawn between the name and the address, with its words in each language', async () => {
    vi.mocked(getSeason).mockResolvedValue(
      exampleSeason({ place: { en: 'Example Valley', ro: 'Valea Exemplu' } }),
    );
    const drawn = await drawAt(SeasonPage, { path: SEASON_PATH });
    const { markup } = onlyForm(drawn.body, 'save');
    const at = (name: string): number => markup.indexOf(`name="${name}"`);
    expect(at('name.en')).toBeGreaterThan(-1);
    expect(at('place.en')).toBeGreaterThan(at('name.en'));
    expect(at('slug')).toBeGreaterThan(at('place.en'));
    const value = (name: string): string | undefined =>
      tags(markup, 'input')
        .find((input) => input.attributes.get('name') === name)
        ?.attributes.get('value');
    expect(['place.en', 'place.ro'].map(value)).toEqual(['Example Valley', 'Valea Exemplu']);
    expect(value('place.es') ?? '').toBe('');
    // The hint asks for no address: children are there.
    expect(textOf(markup)).toContain(t('season.hint.place'));
  });

  test('a place refused marks its own language alone, with what was typed', async () => {
    const long = 'ă'.repeat(61);
    const drawn = await drawAt(SeasonPage, {
      path: SEASON_PATH,
      body: saved({ 'place.en': 'Example Valley', 'place.ro': long, 'place.es': '' }),
    });
    expect(drawn.status).toBe(422);
    const inputs = tags(onlyForm(drawn.body, 'save').markup, 'input');
    const marked = inputs
      .filter((input) => input.attributes.get('aria-invalid') === 'true')
      .map((input) => [input.attributes.get('name'), input.attributes.get('value')]);
    expect(marked).toContainEqual(['place.ro', long]);
    expect(marked.map(([name]) => name)).not.toContain('place.en');
    // The summary at the head leads to the field.
    expect(drawn.body).toContain('href="#season-place-ro"');
  });

  test('"Pictures to share" stands under the hero picture, closed', async () => {
    const drawn = await drawAt(SeasonPage, { path: SEASON_PATH });
    const order = ['hero-title', 'pictures-title', 'advance-title'].map((id) =>
      drawn.body.indexOf(`id="${id}"`),
    );
    expect(order.every((place) => place > -1)).toBe(true);
    expect([...order].sort((one, other) => one - other)).toEqual(order);
    expect(drawn.body).toContain(`href="${SEASON_PATH}?open=pictures#pictures"`);
  });
});
