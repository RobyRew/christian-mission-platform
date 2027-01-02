// docs/slices/P1-01.md, part 2, ruling 24 (the regions) with rulings 25 and 26 (how a staff page acts and answers), as
// docs/slices/P1-23.md, sections 4 and 5, have them: the regions are the first list of `/settings/churches`, drawn with
// the container API, and are posted at `/admin/regions`, the address their page had, with stand-ins of packages/season's
// `listRegions`, `addRegion` and `saveRegion` and of the transaction under a context. The list has the regions in the
// order the store gives them, each a row with its countries that opens on a form of its own; it acts in one transaction
// under the context of `seasons.manage`; a save answers by leaving the path with `?done=` for the middleware's 303, and a
// refusal draws the list again with its status (422 with the field marked and the values kept, 403, 404, 500). Ruling
// 41: the add form adds through `addRegion`, under a key and a place in the order that nobody is asked for, and a
// region's own form saves the region its hidden `form` names through `saveRegion`. The integration test
// (season-editor.integration.test.ts) runs the same list over HTTP against the database. The settings of a season are
// drawn in season-settings.render.test.ts, the churches in settings-lists.render.test.ts.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { withContext } from '@platform/db/context';
import { type Locale, translator } from '@platform/i18n';
import { SeasonError } from '@platform/season/errors';
import { addRegion, listCosts, listRegions, type Region, saveRegion } from '@platform/season/store';

import type { Access, Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import RegionsPage from '../src/pages/admin/regions.astro';
import ChurchesPage from '../src/pages/settings/churches/index.astro';
import type * as WaitingModule from '../src/panel/waiting.ts';
import { loadSettings } from '../src/settings.ts';
import { type Form, formsOf, labelOf, tags, textOf, textOfId } from './support/markup.ts';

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
    listCosts: vi.fn(),
    listRegions: vi.fn(),
    addRegion: vi.fn(),
    saveRegion: vi.fn(),
  };
});

const APP_ORIGIN = 'https://app.example.org';
const PATH = '/settings/churches';
/** Where the regions are posted: the address their page had. */
const POST = '/admin/regions';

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
  vi.mocked(listCosts).mockResolvedValue([]);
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

/** The answer to a read of the list at `path`, or to a post of `body` at the address that takes it. */
async function draw(
  options: {
    path?: string;
    body?: URLSearchParams | string;
    headers?: Record<string, string>;
    /** Sends the body without `Content-Length`. */
    unmeasured?: boolean;
  } = {},
): Promise<Drawn> {
  const url = new URL(options.path ?? (options.body === undefined ? PATH : POST), APP_ORIGIN);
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
  const response = await container.renderToResponse(
    url.pathname === POST ? RegionsPage : ChurchesPage,
    {
      request: new Request(url, init),
      locals,
      partial: false,
    },
  );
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

/** The form that adds a region, by its hidden `form`. */
function newForm(markup: string): Form {
  const form = regionForms(markup).find((each) => each.inputs.get('form')?.get('value') === '_new');
  if (form === undefined) throw new Error('No form adds a region');
  return form;
}

/** The body the new region's form posts with `values` over what it holds. */
function postOf(markup: string, values: Record<string, string>): URLSearchParams {
  const form = newForm(markup);
  const body = new URLSearchParams();
  for (const [name, attributes] of form.inputs) body.set(name, attributes.get('value') ?? '');
  for (const [name, value] of Object.entries(values)) body.set(name, value);
  return body;
}

/** What the line over the list says was done (components/panel/DoneLine.astro), if anything. */
function doneLine(markup: string): string | undefined {
  const words = /<p\b[^>]*class="pk-done-words"[^>]*>([\s\S]*?)<\/p>/.exec(markup)?.[1];
  return words === undefined ? undefined : textOf(words);
}

/** What stands over the list of a refusal no field says (components/panel/Notice.astro). */
function notice(markup: string): string | undefined {
  const words = /<div\b[^>]*role="alert"[^>]*>([\s\S]*?)<\/div>/.exec(markup)?.[1];
  return words === undefined ? undefined : textOf(words);
}

const NEW_REGION = {
  'name.en': 'Example North',
  'name.ro': 'Nordul Exemplu',
  'name.es': 'Norte Ejemplo',
  country: 'NO',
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
    expect(REGIONS.map(({ key }) => textOfId(drawn.body, `region-${key}-name`))).toEqual([
      'Example West',
      'Example East',
      'Example Americas',
    ]);
    for (const region of REGIONS) {
      const form = formOfKey(drawn.body, region.key);
      expect(form.attributes.get('method')?.toLowerCase()).toBe('post');
      expect(form.attributes.get('action')).toBe(POST);
      expect(form.inputs.get('name.en')?.get('value')).toBe(region.name.en);
      expect(form.inputs.get('name.ro')?.get('value') ?? '').toBe(region.name.ro ?? '');
      expect(form.inputs.get('name.es')?.get('value') ?? '').toBe(region.name.es ?? '');
      // Its place and its countries are the store's to say: an old page would bring them back as they were.
      expect([...form.inputs.keys()]).not.toContain('position');
      expect([...form.inputs.keys()]).not.toContain('countries');
    }
  });

  test("24. names each region's countries in the page's language", async () => {
    const english = textOf((await draw()).body);
    expect(english).toContain('Moldova');
    expect(english).toContain('Portugal');
    const spanish = textOf((await draw({ path: `${PATH}?lang=es` })).body);
    expect(spanish).toContain('España');
  });

  test('24. gives every control of a form a label, and asks a new region for its name and a country alone', async () => {
    const drawn = await draw();
    const form = newForm(drawn.body);
    const asked = [...form.inputs]
      .filter(([, attributes]) => attributes.get('type') !== 'hidden')
      .map(([name]) => name);
    // Its key and its place in the order are given to it (components/churches/regions.ts), and asked of nobody.
    expect(asked).toEqual(['name.en', 'name.ro', 'name.es']);
    expect([...form.inputs.keys()]).not.toContain('key');
    expect([...form.inputs.keys()]).not.toContain('position');
    for (const name of asked) {
      const id = form.inputs.get(name)?.get('id') ?? '';
      expect(id, `${name} has an id`).not.toBe('');
      expect(labelOf(drawn.body, id), `${name} has a label`).not.toBe('');
    }
    const [country] = tags(form.markup, 'select');
    expect(country?.attributes.get('name')).toBe('country');
    expect(labelOf(drawn.body, country?.attributes.get('id') ?? '')).toBe(t('region.countryAdd'));
  });

  test('24. says of a country in the list of another region where it is now', async () => {
    const drawn = await draw();
    // A country has one region: the one it leaves is said before it is taken.
    expect(formOfKey(drawn.body, 'west').markup).toMatch(/Moldova \(Example East\)/);
    expect(formOfKey(drawn.body, 'east').markup).not.toMatch(/Moldova \(/);
  });

  test('24. reads the regions in one transaction under the context of seasons.manage', async () => {
    await draw();
    expect(listRegions).toHaveBeenCalledTimes(1);
    // The churches of the same page are read under the same permission, each reading in its own transaction.
    const context = contexts.at(0) as
      { actor?: { person: string; purpose: string; permissions: string[] } } | undefined;
    expect(context?.actor?.person).toBe(ACTOR.person);
    expect(context?.actor?.purpose).toBe('seasons.manage');
    expect(context?.actor?.permissions).toContain('seasons.manage');
  });

  test('24. is marked not to be stored or indexed, and is drawn in the asked language', async () => {
    const drawn = await draw({ path: `${PATH}?lang=ro` });
    expect(drawn.headers.get('cache-control')).toContain('no-store');
    expect(drawn.headers.get('x-robots-tag')).toContain('noindex');
    expect(drawn.body).toMatch(/<html\b[^>]*lang="ro"/);
    const ro = translator('ro');
    const headings = [...drawn.body.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)].map((match) =>
      textOf(match[1] ?? ''),
    );
    expect(headings).toEqual([ro('panel.section.churches')]);
  });

  test('26. ?done= says what was saved of which region; an unknown done shows nothing', async () => {
    const done = await draw({ path: `${PATH}?done=region.save&region=east` });
    expect(doneLine(done.body)).toBe(t('lists.done.save', { name: 'Example East' }));
    const added = await draw({ path: `${PATH}?done=region.add&region=west` });
    expect(doneLine(added.body)).toBe(t('lists.done.add', { name: 'Example West' }));
    for (const query of ['done=season.drop&region=east', 'done=region.save&region=none', '']) {
      const drawn = await draw({ path: `${PATH}?${query}` });
      expect(doneLine(drawn.body), query).toBeUndefined();
      expect(textOf(drawn.body), query).not.toContain('season.drop');
    }
  });

  test('24. the row of a region that was moved or given a country stands open again, and no other', async () => {
    const open = async (query: string): Promise<string[]> =>
      tags((await draw({ path: `${PATH}${query}` })).body, 'details')
        .filter(({ attributes }) => attributes.has('open'))
        .map(({ attributes }) => attributes.get('id') ?? '')
        .filter((id) => id.startsWith('region'));
    expect(await open('?done=region.save&region=east&open=1')).toEqual(['region-east']);
    expect(await open('?done=region.save&region=east')).toEqual([]);
  });

  test('P1-23, 4. the address the page had leads on with what it said', async () => {
    const drawn = await draw({ path: `${POST}?lang=ro&done=region.save&region=east` });
    expect(drawn.seeOther).toBe(`${PATH}?done=region.save&region=east&lang=ro`);
    expect(listRegions).not.toHaveBeenCalled();
  });
});

describe('ruling 24. the regions screen, a save', () => {
  test('24, 41. adds the posted region through addRegion, under a key and at a place of its own, and leaves ?done= for the 303', async () => {
    const page = await draw();
    contexts = [];
    const drawn = await draw({ body: postOf(page.body, NEW_REGION) });
    expect(addRegion).toHaveBeenCalledTimes(1);
    expect(saveRegion).not.toHaveBeenCalled();
    const [client, input] = vi.mocked(addRegion).mock.calls[0] ?? [];
    expect(client).toBe(standIn.client);
    expect(input).toEqual({
      key: 'example-north',
      name: { en: 'Example North', ro: 'Nordul Exemplu', es: 'Norte Ejemplo' },
      // After the last there is, with room for another between the two.
      position: 12,
      countries: ['NO'],
    });
    expect(drawn.seeOther).toBe(`${PATH}?done=region.add&region=example-north`);
    const purposes = (contexts as { actor?: { purpose: string } }[]).map(
      (context) => context.actor?.purpose,
    );
    expect(purposes).toEqual(['seasons.manage']);
  });

  test('24. a refusal invalid of a field is 422: no redirect, the field marked beside it, the values kept', async () => {
    vi.mocked(addRegion).mockRejectedValue(new SeasonError('invalid', { fields: ['name'] }));
    const page = await draw();
    const drawn = await draw({ body: postOf(page.body, NEW_REGION) });
    expect(drawn.status).toBe(422);
    expect(drawn.seeOther).toBeUndefined();
    // The store names the column; the fault stands beside the English name, which is asked for, and the page a refused
    // post draws begins there.
    expect(notice(drawn.body)).toBeUndefined();
    const form = newForm(drawn.body);
    expect(describedTexts(drawn.body, form, 'name.en')).toEqual([t('season.fault.invalid')]);
    expect(form.inputs.get('name.en')?.get('aria-invalid')).toBe('true');
    expect(form.inputs.get('name.en')?.has('autofocus')).toBe(true);
    expect(form.inputs.get('name.ro')?.has('autofocus')).toBe(false);
    expect(form.inputs.get('name.en')?.get('value')).toBe('Example North');
    expect(form.inputs.get('name.ro')?.get('value')).toBe('Nordul Exemplu');
    expect(form.markup).toMatch(/<option\b[^>]*value="NO"[^>]*\bselected/);
    const add = tags(drawn.body, 'details').find(
      ({ attributes }) => attributes.get('id') === 'regions-new',
    );
    expect(add?.attributes.has('open')).toBe(true);
  });

  test('24. a name left empty, too long or of a region there is is 422 beside it, before the store is asked to save', async () => {
    const page = await draw();
    for (const [typed, said] of [
      ['', 'season.fault.blank'],
      ['a'.repeat(61), 'season.fault.too_long'],
      // As people write it: capitals and accents make no other region.
      ['EXAMPLE éast', 'regions.taken'],
    ] as const) {
      const drawn = await draw({ body: postOf(page.body, { ...NEW_REGION, 'name.en': typed }) });
      expect(drawn.status, typed).toBe(422);
      expect(drawn.seeOther, typed).toBeUndefined();
      const form = newForm(drawn.body);
      expect(describedTexts(drawn.body, form, 'name.en'), typed).toEqual([t(said)]);
      expect(form.inputs.get('name.en')?.get('value'), typed).toBe(typed);
    }
    expect(saveRegion).not.toHaveBeenCalled();
    expect(addRegion).not.toHaveBeenCalled();
  });

  test('P1-23, 5. a name whose key is taken is given the next one, and the last place there is stands for every later one', async () => {
    vi.mocked(listRegions).mockResolvedValue(
      REGIONS.map((region) =>
        region.key === 'americas' ? { ...region, key: 'example-north', position: 999 } : region,
      ),
    );
    const page = await draw();
    await draw({ body: postOf(page.body, NEW_REGION) });
    const [, input] = vi.mocked(addRegion).mock.calls[0] ?? [];
    expect([input?.key, input?.position]).toEqual(['example-north-2', 999]);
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
    const large = postOf(page.body, { ...NEW_REGION, 'name.es': 'a '.repeat(40_000) });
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

/** The texts that describe the control `name` of `form`. */
function describedTexts(markup: string, form: Form, name: string): string[] {
  return (form.inputs.get(name)?.get('aria-describedby') ?? '')
    .split(/\s+/)
    .filter((id) => id !== '')
    .map((id) => textOfId(markup, id));
}

describe("ruling 41. the add form adds, a region's own form edits its own region", () => {
  test('41. a key taken in the meantime, as addRegion refuses it, is 422 said over the list, the values kept', async () => {
    vi.mocked(addRegion).mockRejectedValue(new SeasonError('taken', { fields: ['key'] }));
    const page = await draw();
    const drawn = await draw({ body: postOf(page.body, NEW_REGION) });
    expect(drawn.status).toBe(422);
    expect(drawn.seeOther).toBeUndefined();
    // Nobody was asked for the key, so no field is at fault.
    expect(notice(drawn.body)).toBe(t('churches.refused.state'));
    expect(newForm(drawn.body).inputs.get('name.en')?.get('value')).toBe('Example North');
    // The region's own form is drawn as stored, without the fault.
    const east = formOfKey(drawn.body, 'east');
    expect(east.markup).not.toContain('aria-invalid');
    expect(east.inputs.get('name.en')?.get('value')).toBe('Example East');
    expect(saveRegion).not.toHaveBeenCalled();
  });

  test("41. a region's own form saves the region its form names through saveRegion", async () => {
    const page = await draw();
    const drawn = await draw({
      body: ownPostOf(page.body, 'east', { 'name.en': 'Example Far East' }),
    });
    expect(drawn.seeOther).toBe(`${PATH}?done=region.save&region=east`);
    expect(addRegion).not.toHaveBeenCalled();
    expect(saveRegion).toHaveBeenCalledTimes(1);
    const [, input] = vi.mocked(saveRegion).mock.calls[0] ?? [];
    expect(input).toEqual({
      key: 'east',
      name: { en: 'Example Far East', ro: 'Estul Exemplu', es: '' },
      position: 1,
      countries: [],
    });
  });

  test('P1-23, 5. a region whose names somebody else changed in the meantime is 409, nothing saved, and its form is at the names it has now', async () => {
    const page = await draw();
    const body = ownPostOf(page.body, 'east', { 'name.en': 'Example Far East' });
    vi.mocked(listRegions).mockResolvedValue(
      REGIONS.map((region) =>
        region.key === 'east' ? { ...region, name: { en: 'Example Orient' } } : region,
      ),
    );
    const drawn = await draw({ body });
    expect(drawn.status).toBe(409);
    expect(drawn.seeOther).toBeUndefined();
    expect(notice(drawn.body)).toBe(t('churches.refused.state'));
    expect(saveRegion).not.toHaveBeenCalled();
    const again = ownPostOf(drawn.body, 'east');
    expect(again.get('name.en')).toBe('Example Far East');
    expect((await draw({ body: again })).seeOther).toBe(`${PATH}?done=region.save&region=east`);
    // A form that does not say what it was read at saves nothing either.
    again.delete('expected');
    expect((await draw({ body: again })).status).toBe(409);
  });

  test("41. a region's own form with a key in its body that differs is 422, nothing saved", async () => {
    const page = await draw();
    const drawn = await draw({ body: ownPostOf(page.body, 'east', { key: 'west' }) });
    expect(drawn.status).toBe(422);
    expect(drawn.seeOther).toBeUndefined();
    expect(notice(drawn.body)).toBe(t('churches.refused.state'));
    // The form is drawn again with the key of its region, whatever was posted.
    expect(regionForms(drawn.body).map((form) => form.inputs.get('key')?.get('value'))).toEqual([
      undefined,
      'west',
      'east',
      'americas',
    ]);
    expect(saveRegion).not.toHaveBeenCalled();
    expect(addRegion).not.toHaveBeenCalled();
  });

  test('24. a country chosen joins those of the region, and its row is asked for open again', async () => {
    const page = await draw();
    const body = ownPostOf(page.body, 'east', { country: 'NO', countries: 'ES PT', position: '7' });
    const drawn = await draw({ body });
    const [, input] = vi.mocked(saveRegion).mock.calls[0] ?? [];
    // Whatever else the form says of its countries and its place is not read.
    expect([input?.countries, input?.position]).toEqual([['NO'], 1]);
    expect(drawn.seeOther).toBe(`${PATH}?done=region.save&region=east&open=1`);
  });

  test('24. a region moved up trades places with the one before it, what was typed saved with it', async () => {
    const page = await draw();
    const body = ownPostOf(page.body, 'east', { 'name.en': 'Example Far East' });
    body.set('do', 'region.up');
    const drawn = await draw({ body });
    const saved = vi.mocked(saveRegion).mock.calls.map(([, input]) => input);
    expect(saved[0]).toMatchObject({ key: 'east', name: { en: 'Example Far East' } });
    expect(saved.slice(1).map(({ key, position }) => [key, position])).toEqual([
      ['east', 0],
      ['west', 1],
    ]);
    expect(drawn.seeOther).toBe(`${PATH}?done=region.save&region=east&open=1`);
    // The first is moved no further up, and the last no further down.
    expect(formOfKey(page.body, 'west').markup).not.toContain('region.up');
    expect(formOfKey(page.body, 'americas').markup).not.toContain('region.down');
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

describe('ruling 48. one primary button for the regions', () => {
  test("48. the add form's button is the one primary; a region's own form is saved from the bar of its changes", async () => {
    const drawn = await draw();
    const primary = (form: Form): boolean[] =>
      tags(form.markup, 'button').map((button) =>
        (button.attributes.get('class') ?? '').split(/\s+/).includes('rw-btn--primary'),
      );
    expect(primary(newForm(drawn.body))).toEqual([true]);
    for (const region of REGIONS) {
      const form = formOfKey(drawn.body, region.key);
      expect(primary(form), region.key).not.toContain(true);
      expect(form.markup, region.key).toContain('data-save=');
    }
  });
});

/** Every language draws the screen's title from its messages. */
describe('ruling 24. the screen in each language', () => {
  for (const locale of ['en', 'ro', 'es'] satisfies Locale[]) {
    test(`draws the heading of region.title in ${locale}`, async () => {
      const drawn = await draw({ path: `${PATH}?lang=${locale}` });
      expect(textOfId(drawn.body, 'regions-title')).toBe(translator(locale)('region.title'));
    });
  }
});

describe('ruling 29. a missing Romanian or Spanish text says what is read in its place', () => {
  test('29. the English name stands light in the field of a missing translation, and in no other', async () => {
    const drawn = await draw();
    const light = (key: string, language: 'en' | 'ro' | 'es'): string | undefined =>
      formOfKey(drawn.body, key).inputs.get(`name.${language}`)?.get('placeholder');
    // East has its English and Romanian names and no Spanish one; the Americas have the English alone.
    expect(light('east', 'es')).toBe('Example East');
    expect(light('americas', 'ro')).toBe('Example Americas');
    expect(light('americas', 'en')).toBeUndefined();
    // The add form has none, which is an absent text, not an untranslated one.
    expect(newForm(drawn.body).inputs.get('name.ro')?.get('placeholder')).toBeUndefined();
  });
});

describe("ruling 41. the key of a region's own form cannot be changed in the markup", () => {
  test("41. the key of a region's own form is posted and not a field to write in", async () => {
    const drawn = await draw();
    for (const region of REGIONS) {
      const key = formOfKey(drawn.body, region.key).inputs.get('key');
      expect(key?.get('type'), region.key).toBe('hidden');
    }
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
});
