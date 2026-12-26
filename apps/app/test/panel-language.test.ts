// The language chosen in the menu of the panel's picture (src/pages/admin/settings/language.ts, src/panel/language.ts;
// docs/slices/P1-22.md, section 2): saved on the person who is signed in and nobody else, then back to the page it
// was chosen on, which is one of the panel or Today.
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { PortalError } from '@platform/apply/portal/errors';

import { saveLanguage } from '../src/components/portal/actions.ts';
import { POST } from '../src/pages/admin/settings/language.ts';
import { addressAgain, backInPanel, LANGUAGE_PATH } from '../src/panel/language.ts';
import { routeOf, STAFF } from '../src/routes.ts';

vi.mock('../src/components/portal/actions.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, saveLanguage: vi.fn() };
});
vi.mock('../src/applicant.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    asOwn: (_pool: unknown, person: string, work: (client: unknown) => unknown) => work({ person }),
  };
});

const PERSON = '5ca1e0ff-0000-4000-8000-000000000001';

/** The answer of the route to a posted form. */
async function post(body: string): Promise<Response> {
  const context = {
    request: new Request(`https://app.example.org${LANGUAGE_PATH}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'content-length': String(body.length),
      },
      body,
    }),
    locals: {
      requestId: 'example-request-id',
      access: { actor: { person: PERSON, secondFactor: true, assignments: [] } },
      services: () => ({ pool: {} }),
    },
  };
  return await POST(context as unknown as Parameters<typeof POST>[0]);
}

beforeEach(() => {
  vi.mocked(saveLanguage).mockReset();
  vi.mocked(saveLanguage).mockResolvedValue('ro');
});

describe(`POST ${LANGUAGE_PATH}`, () => {
  test('is for whoever the panel opens to, and answers no other method', () => {
    expect(routeOf(LANGUAGE_PATH)).toEqual({ methods: { POST: STAFF } });
  });

  test('saves the language in the person’s own context and leads back to the page', async () => {
    const next = encodeURIComponent('/admin/applications?status=accepted');
    const answer = await post(`locale=ro&next=${next}`);
    expect(answer.status).toBe(303);
    expect(answer.headers.get('location')).toBe('/admin/applications?status=accepted');
    const [client, person, form] = vi.mocked(saveLanguage).mock.calls[0] ?? [];
    expect(client).toEqual({ person: PERSON });
    expect(person).toBe(PERSON);
    expect(form?.get('locale')).toBe('ro');
  });

  test('a language the platform does not have is a 400', async () => {
    vi.mocked(saveLanguage).mockRejectedValue(new PortalError('invalid'));
    const answer = await post('locale=xx&next=/admin');
    expect(answer.status).toBe(400);
    expect(answer.headers.get('location')).toBeNull();
  });
});

describe('the page it comes back to', () => {
  test('is the one drawn, without the language its address names', () => {
    const url = new URL('https://app.example.org/admin/applications?lang=ro&status=accepted');
    expect(addressAgain(url, { pattern: '/admin/applications', params: {} })).toBe(
      '/admin/applications?status=accepted',
    );
    // A refused post drawn again at an action's address stands at the page of its record.
    const action = new URL('https://app.example.org/admin/applications/example/notes');
    expect(
      addressAgain(action, {
        pattern: '/admin/applications/[application]',
        params: { application: 'example' },
      }),
    ).toBe('/admin/applications/example');
  });

  test('does not say again what its address said of the last post', () => {
    const said = new URL(
      'https://app.example.org/admin/seasons/a/regions?done=region.save&season=a',
    );
    expect(addressAgain(said, { pattern: '/admin/seasons', params: {} })).toBe(
      '/admin/seasons?season=a',
    );
    const refused = new URL('https://app.example.org/admin/seasons?error=stale&changed=2');
    expect(addressAgain(refused, { pattern: '/admin/seasons', params: {} })).toBe('/admin/seasons');
  });

  test('is the short address where that leaves out what the pattern names', () => {
    const tasks = new URL('https://app.example.org/calendar/tasks?season=a&lang=ro');
    const again = addressAgain(tasks, { pattern: '/admin/seasons/[season]/tasks', params: {} });
    expect(again).toBe('/calendar/tasks?season=a');
    expect(backInPanel(again)).toBe(again);
  });

  test('is a page of the panel, else Today', () => {
    expect(backInPanel('/admin/money?season=a')).toBe('/admin/money?season=a');
    expect(backInPanel('/admin')).toBe('/admin');
    for (const short of ['/people?season=a', '/people/arrivals?day=b', '/calendar/tasks/c']) {
      expect(backInPanel(short)).toBe(short);
    }
    for (const other of [
      null,
      '',
      '/home',
      '/administration',
      '/calendar/tasksmith',
      '/admin/../home',
      '/people/%zz',
      'https://evil.example/admin',
      '//evil.example/admin',
      '/\\evil.example/admin',
      'javascript:alert(1)',
      'http://[',
    ]) {
      expect(backInPanel(other), String(other)).toBe('/admin');
    }
  });
});
