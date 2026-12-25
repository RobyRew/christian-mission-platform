// The way on from the page of the second sign-in step (apps/app/src/pages/account/second-factor.astro;
// docs/slices/P1-02.md, decision 20): once the roles that waited are active the page leads to the page that sent
// the person there, and with none named to what those roles open (components/portal/step.ts), where it ended at the
// news of the roles before. The page is drawn with the container API; the roles, their activation and the
// provider's answer are stand-ins. Every name is invented.
import { LOGTO_ACR } from '@robyrew/astro-logto';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { translator } from '@platform/i18n';

import { activateOwn, type OwnRole, waitingRoles } from '../src/activation.ts';
import type { Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import SecondFactorPage from '../src/pages/account/second-factor.astro';
import { portalActor } from '../src/portal/actor.ts';
import { loadSettings } from '../src/settings.ts';

vi.mock('../src/activation.ts', () => ({
  activateOwn: vi.fn(),
  announceActive: vi.fn(() => Promise.resolve()),
  lacksAddress: vi.fn(() => Promise.resolve(false)),
  recordOwnAddress: vi.fn(() => Promise.resolve()),
  waitingRoles: vi.fn(),
}));
vi.mock('../src/portal/actor.ts', () => ({ portalActor: vi.fn() }));

const APP_ORIGIN = 'https://app.example.org';
const PAGE = '/account/second-factor';
const t = translator('en');

const settings = loadSettings({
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
});

function persona(name: string): Actor {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no actor named ${name}`);
  return actor;
}

const ACTOR = persona('account without a role');

const SESSION: Session = {
  sub: 'user-example',
  signedInAt: Date.now(),
  handle: 'example_reader',
  verifiedEmail: undefined,
  authenticatedAt: Date.now(),
  acr: undefined,
  amr: [],
};

const LEADS: OwnRole = {
  id: 'role-leads',
  role: 'team_leader',
  scope: { type: 'team', name: { en: 'Example Village' }, season: { en: 'Example Summer' } },
};
const EDITS: OwnRole = { id: 'role-edits', role: 'editor', scope: { type: 'org' } };

/** A session the step made just now (src/step-up.ts, `isRecentSignIn`). */
const STEPPED: Session = { ...SESSION, acr: LOGTO_ACR.mfa, amr: ['mfa'] };

/** The page opened by a person whose `waiting` roles become active when the provider answers `true`. */
async function open(
  address: string,
  waiting: OwnRole[],
  answer: boolean | 'unknown' = true,
  session: Session = SESSION,
) {
  vi.mocked(waitingRoles).mockResolvedValue(waiting);
  vi.mocked(activateOwn).mockResolvedValue(waiting);
  const factors = { hasSecondFactor: () => Promise.resolve(answer) };
  const locals: App.Locals = {
    settings,
    requestId: 'example-request-id',
    access: { session, person: ACTOR.person, actor: ACTOR, decision: undefined },
    services: () => ({ pool: {}, factors }) as unknown as AppServices,
  };
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(SecondFactorPage, {
    request: new Request(new URL(address, APP_ORIGIN)),
    locals,
    partial: false,
  });
  const html = await response.text();
  const way = [...html.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].find(
    ([, , words = '']) => words.replace(/<[^>]*>/g, '').trim() === t('account.secondFactor.goOn'),
  );
  return { status: response.status, html, onward: way?.[1]?.replaceAll('&amp;', '&') };
}

beforeEach(() => {
  vi.mocked(waitingRoles).mockReset();
  vi.mocked(activateOwn).mockReset();
  vi.mocked(portalActor).mockReset();
  vi.mocked(portalActor).mockResolvedValue(undefined);
});

describe('the page of the second step, once the roles are active', () => {
  test('leads to the page that sent the person there', async () => {
    const page = await open(`${PAGE}?lang=en&returnTo=%2Fportal%2Ftasks%3Flang%3Den`, [LEADS]);
    expect(page.html).toContain(t('account.secondFactor.activated.title'));
    expect(page.onward).toBe('/portal/tasks?lang=en');
  });

  test('with no page named, leads a team’s leader to the team’s money and any other role to the start of the app', async () => {
    expect((await open(`${PAGE}?lang=en`, [LEADS])).onward).toBe('/portal/money?lang=en');
    expect((await open(`${PAGE}?lang=en`, [EDITS])).onward).toBe('/?lang=en');
    expect((await open(`${PAGE}?lang=en`, [LEADS, EDITS])).onward).toBe('/?lang=en');
  });

  test('leads nowhere for a role that has not begun, which opens nothing yet', async () => {
    const later = { ...LEADS, begins: new Date('2099-01-01T00:00:00Z') };
    expect((await open(`${PAGE}?lang=en`, [later])).onward).toBeUndefined();
  });

  test('leads on also when the provider’s event had made the roles active before the person came back', async () => {
    vi.mocked(portalActor).mockResolvedValue(persona('team leader of team A'));
    const back = await open(`${PAGE}?lang=en`, [], true, STEPPED);
    expect(back.html).not.toContain(t('account.secondFactor.activated.title'));
    expect(back.onward).toBe('/portal/money?lang=en');
    // The page a person named goes before what the roles open.
    const named = await open(`${PAGE}?returnTo=%2Fportal%2Ftasks`, [], true, STEPPED);
    expect(named.onward).toBe('/portal/tasks');

    vi.mocked(portalActor).mockResolvedValue(persona('coordinator of season A'));
    expect((await open(PAGE, [], true, STEPPED)).onward).toBe('/');
    // Read later, from the account's page, the state is all it says.
    expect((await open(PAGE, [])).onward).toBeUndefined();
    // Somebody who holds no staff role is led nowhere.
    vi.mocked(portalActor).mockResolvedValue(persona('missionary of season A'));
    expect((await open(PAGE, [], true, STEPPED)).onward).toBeUndefined();
  });

  test('offers no way on while the roles still wait', async () => {
    for (const answer of [false, 'unknown'] as const) {
      const page = await open(`${PAGE}?lang=en&returnTo=%2Fportal%2Ftasks`, [LEADS], answer);
      expect(page.onward).toBeUndefined();
      expect(page.html).toContain(t('account.secondFactor.waiting.title'));
      expect(activateOwn).not.toHaveBeenCalled();
    }
  });
});
