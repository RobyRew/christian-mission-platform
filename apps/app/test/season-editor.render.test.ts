// docs/slices/P1-01.md, part 2, ruling 24 (the regions screen) with rulings 25 and 26 (how a staff page acts
// and answers), drawn with the container API: `/admin/regions`, `GET` and `POST`, with stand-ins of
// packages/season's `listRegions`, `addRegion` and `saveRegion` and of the transaction under a context. The
// page lists the regions in the order the store gives them with their countries, each in a form of its own
// that posts `region.save`; it acts in one transaction under the context of `seasons.manage`; a save answers
// by leaving the path with `?done=region.save` for the middleware's 303, and a refusal draws the page again
// with its status (422 with the field marked and the values kept, 403, 404, 500). Ruling 41: the add form
// adds through `addRegion`, and a region's own form saves the region its hidden `form` names through
// `saveRegion`. Ruling 48: the add form's button is the screen's one primary. The integration test
// (season-editor.integration.test.ts) runs the same screen over HTTP against the database. The settings of a season are
// drawn in season-settings.render.test.ts.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { withContext } from '@platform/db/context';
import { type Locale, translator } from '@platform/i18n';
import { SeasonError } from '@platform/season/errors';
import { addRegion, listRegions, type Region, saveRegion } from '@platform/season/store';

import type { Access, Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import RegionsPage from '../src/pages/admin/regions.astro';
import { languageName } from '../src/components/season-editor/words.ts';
import type * as WaitingModule from '../src/panel/waiting.ts';
import { loadSettings } from '../src/settings.ts';
import { type Form, formsOf, labelOf, roleText, tags, textOf, textOfId } from './support/markup.ts';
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
  };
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
});
