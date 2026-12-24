/**
 * Every port of a run moves by `E2E_PORT_OFFSET` (a whole number, 0 when unset), and the database of the
 * fifth instance takes the name `E2E_HOME_DATABASE` when it is set: two runs on one machine and one local
 * server, each started with its own values (and its own `TMPDIR`, under which the file stores lie), share
 * neither a port nor a database. Every service and stand-in reads its origin from here.
 */
const PORT_OFFSET = Number(process.env['E2E_PORT_OFFSET'] ?? '0');
if (!Number.isInteger(PORT_OFFSET) || PORT_OFFSET < 0 || PORT_OFFSET > 50_000) {
  throw new RangeError('E2E_PORT_OFFSET is a whole number from 0 to 50000');
}

/** The origin of a local port of the run, moved by the offset. */
function local(port: number): string {
  return `http://127.0.0.1:${String(port + PORT_OFFSET)}`;
}

/** Origins of the services a test run starts (see playwright.config.ts). */
export const WEB_ORIGIN = local(4401);
export const APP_ORIGIN = local(4402);
/** The stand-in identity provider (see fake-idp.ts). */
export const IDP_ORIGIN = local(4403);

/**
 * A second instance of the public site, set up as a deployment that search engines may index and that
 * counts its visits. The first one is set up as a deployment under test: hidden, counting nothing, and
 * answering the preview pages.
 */
export const WEB_LIVE_ORIGIN = local(4404);

/**
 * A third instance: indexed like the second and answering the preview pages like the first. Until the site
 * has a page of its own, the preview page is the only page that is not an error page, and what an indexed
 * deployment writes in such a page is read here.
 */
export const WEB_INDEXED_ORIGIN = local(4406);

/**
 * A fourth instance, started with nothing a deployment may leave out: no preview pages, no donate action,
 * no statistics. What an answer names only when a setting asks for it is read here as absent.
 */
export const WEB_PLAIN_ORIGIN = local(4407);

/**
 * A fifth instance, the only one with a database: `HOME_DATABASE`, which the home fixture creates,
 * migrates, seeds and fills with generated pictures before the first test (home-fixture.ts), with a public
 * file store of its own that holds their copies. Every test that reads the seeded database reads it here:
 * the home page's (docs/slices/P1-06.md, "Shared files"), the six content pages' (P1-07), the public
 * resources' (P1-08) and the contact forms' (P1-09). It is also the only instance started with the
 * settings of the forms: the bot check's stand-in (`BOT_CHECK`), the form secret (`FORM_SECRET`) and the
 * loopback address as a trusted proxy (`TRUSTED_PROXY`).
 */
export const WEB_HOME_ORIGIN = local(4408);

/**
 * A sixth instance, whose database cannot be reached: `DATABASE_WEB_URL` names a port of the local machine
 * where nothing listens (`UNREACHABLE_DATABASE_URL`), so each read fails at once with `ECONNREFUSED`. What
 * a page answers when its database is down (docs/slices/P1-07.md, acceptance test 21) is read here.
 */
export const WEB_DOWN_ORIGIN = local(4410);

/** The database address of the sixth instance: an invented password, a port nothing listens on. */
export const UNREACHABLE_DATABASE_URL = 'postgres://web_ro:not-a-real-password@127.0.0.1:1/nowhere';

/**
 * The stand-in of the bot check (bot-check.ts; docs/slices/P1-09.md, decision 10): the fifth instance is
 * started with this origin as `TURNSTILE_ORIGIN`, so its form pages load the widget's script from here,
 * their policy names this origin, and the server asks here whether a token passes.
 */
export const BOT_CHECK_ORIGIN = local(4409);

/**
 * What the fifth instance and the stand-in are started with. The keys are the vendor's published test
 * values, as `infra/.env.example` gives them: a site key for an invisible widget and a secret, neither of
 * them secret. Since the secret is a test secret, the server does not compare the answer's `action` and
 * `hostname` with its own (decision 10).
 */
export const BOT_CHECK = {
  siteKey: '1x00000000000000000000BB',
  secret: '1x0000000000000000000000000000000AA',
  /** The one token the stand-in's verification passes; its script writes it unless a test sets another. */
  passToken: 'pass',
  /**
   * A token the verification answers only after `slowAnswerMs`, past the 5 seconds the server waits for
   * the vendor (decision 8, step 8), and then refuses.
   */
  slowToken: 'slow',
  slowAnswerMs: 6_000,
  /**
   * The property of `window` the stand-in's script reads its token from when a test set it to a string
   * before the page's scripts ran (`page.addInitScript`); without it the script writes `passToken`.
   */
  tokenGlobal: '__botCheckToken',
  /** The field the script writes the token into, inside the widget's element: the vendor's default name. */
  responseField: 'cf-turnstile-response',
} as const;

/**
 * The form secret of the fifth instance (`WEB_FORM_SECRET`): 32 bytes in base64, made for these tests (the
 * bytes spell `e2e-form-secret-not-for-use-0001`). A test may sign a form token with it.
 */
export const FORM_SECRET = 'ZTJlLWZvcm0tc2VjcmV0LW5vdC1mb3ItdXNlLTAwMDE=';

/**
 * The three secrets `app` needs to take an application (docs/slices/P1-12.md, ruling 53): 32 bytes each in
 * base64, made for these tests and used nowhere else. Without them the pages of an application answer 503.
 */
export const APPLY_SECRETS = {
  APP_FORM_SECRET: 'ZTJlLWFwcGx5LWZvcm0tbm90LWZvci11c2UtMDAwMDE=',
  RATE_COUNTER_SECRET: 'ZTJlLWFwcGx5LWNvdW50ZXItbm90LWZvci11c2UtMDE=',
  MAIL_ADDRESS_SECRET: 'ZTJlLWFwcGx5LWFkZHJlc3Mtbm90LWZvci11c2UtMDE=',
} as const;

/**
 * The proxy the fifth instance trusts (`WEB_TRUSTED_PROXIES`): the loopback address every test connects
 * from. The forms allow five posts an hour per client address, in one bucket that empties only when the
 * instance restarts, so a test that posts a form names a client of its own in `X-Forwarded-For`
 * (`clientHeaders`), as a deployment's reverse proxy names each visitor.
 */
export const TRUSTED_PROXY = '127.0.0.1';

/**
 * The headers that make a test's posts count as one client's: `X-Forwarded-For` with an address of the
 * documentation range 203.0.113.0/24 (RFC 5737), the last part chosen by `client` (1 to 254). Tests that
 * should share a limit pass the same number; a test that needs a fresh limit passes one no other test uses.
 */
export function clientHeaders(client: number): Record<string, string> {
  if (!Number.isInteger(client) || client < 1 || client > 254) {
    throw new RangeError('A test client is a whole number from 1 to 254');
  }
  return { 'X-Forwarded-For': `203.0.113.${String(client)}` };
}

/**
 * The database of the fifth instance, on the local server whose addresses the environment gives. One name
 * for every run unless `E2E_HOME_DATABASE` gives another: the fixture drops what a run that ended early left
 * under it before it creates it again, so two runs on one server each name their own.
 */
export const HOME_DATABASE = process.env['E2E_HOME_DATABASE'] ?? 'e2e_home';
if (!/^e2e_[a-z0-9_]{1,40}$/.test(HOME_DATABASE)) {
  throw new RangeError('E2E_HOME_DATABASE is e2e_ followed by lower-case letters, digits or _');
}

/**
 * The tag of every test that reads the fifth instance (docs/slices/P1-06.md, ruling 3, and the lead's
 * ruling for P1-07, P1-08 and P1-09): the home page's, the content pages', the resources' and the contact
 * forms'. They change its one database, and the contact forms' posts share one limit per address there, so
 * they run in an invocation of their own with one worker, after the other tests, which keep their parallel
 * workers: the scripts of package.json select them by this tag (`--grep @home`) and the others by its
 * absence (`--grep-invert @home`). Each spec puts the state it reads in place in a `beforeAll`, whatever an
 * earlier spec left.
 */
export const HOME_TAG = '@home';

/** The donate button the second and the fifth instances are started with: an invented id. */
export const DONATE_BUTTON_ID = 'TESTBUTTON0001';

/** An invented organisation: the name the public site is started with. */
export const ORGANISATION = 'Harvest Road Mission';

/** The statistics script the second instance is told to load. Nothing listens there: a test answers it. */
export const ANALYTICS = {
  script: `${local(4405)}/script.js`,
  websiteId: '0b5b4d0e-6a56-4d1c-9a55-2f7f3a2f9d10',
} as const;

/**
 * The stand-in of the provider's list of an account's second factors (fake-factors.ts; docs/slices/
 * P0-02c.md, decision 29): the helper's stand-in answers nothing of second factors, so `app` is started with
 * this origin as `IDP_MANAGEMENT_ENDPOINT` and asks here for the reader's token and an account's entries.
 */
export const FACTORS_ORIGIN = local(4411);

/**
 * The stand-in of the chat service (fake-chat.ts; docs/slices/P2-14.md, "The wire"): an `app` started with
 * `CHAT_ORIGIN` at this origin and `CHAT_SERVICE_SECRET` set to `secret` draws its Chat tab around it, and a
 * worker started with both sends it rosters, resets and asks it for unread totals. The secret is invented
 * and used nowhere else.
 */
export const CHAT_STAND_IN = {
  origin: local(4412),
  secret: 'e2e-chat-service-secret-not-for-use-0001',
} as const;

export const LOCAL_ORIGINS: readonly string[] = [
  WEB_ORIGIN,
  APP_ORIGIN,
  IDP_ORIGIN,
  WEB_LIVE_ORIGIN,
  WEB_INDEXED_ORIGIN,
  WEB_PLAIN_ORIGIN,
  WEB_HOME_ORIGIN,
  WEB_DOWN_ORIGIN,
  BOT_CHECK_ORIGIN,
  FACTORS_ORIGIN,
  new URL(ANALYTICS.script).origin,
];

/**
 * What the stand-in provider is started with, and the settings of `app` that go with it (docs/slices/
 * P0-02c.md, part 2, decisions 25, 29 and 32). Every value is invented: no real person has these names or
 * addresses, and no id, secret or key below is used outside these tests.
 *
 * Each account has a user name that passes the shared handle rule, which `app` shows as its handle. Ana
 * and Sam are linked to people of the seed (packages/db/src/seed/data.ts); Kit has no email and no person;
 * Lee is an account of the provider that `app`'s list of admitted accounts leaves out (decision 32).
 *
 * Ana's account has a second factor at the stand-in and skips it at an ordinary sign-in (the provider's
 * `skipMfaOnSignIn`): an ordinary sign-in reaches the class `1fa` as it did before she had one, so the guard
 * still asks the factor list for her, and only a step-up, which asks for `urn:logto:acr:mfa`, verifies the
 * factor and reaches `mfa` (docs/slices/P1-02.md, part 2, rulings 13 to 15; specs/roles.spec.ts).
 */
export const FAKE_IDP = {
  appId: 'app-under-test',
  appSecret: 'not-a-secret-outside-tests',
  users: [
    {
      id: 'user-ana',
      username: 'ana_example',
      name: 'Ana Example',
      primaryEmail: 'ana@example.org',
      secondFactor: true,
      skipMfaOnSignIn: true,
    },
    {
      id: 'user-sam',
      username: 'sam_example',
      name: 'Sam Example',
      primaryEmail: 'sam@example.org',
    },
    { id: 'user-kit', username: 'kit_example', name: 'Kit Example', primaryEmail: null },
    // The seed's applicant with a sent application (docs/slices/P2-02.md): a person who signs in to the portal.
    {
      id: 'user-elena',
      username: 'elena_example',
      name: 'Elena Example',
      primaryEmail: 'elena.example@example.org',
    },
    // The seed's leader of the first team (packages/db/src/seed/teams.ts): an accepted person with a team.
    // Her Team Leader role waits for a second factor (TEA-06); her account has one, skipped at an ordinary
    // sign-in as Ana's is, so a step-up reaches `mfa` and the second-factor page activates the role
    // (docs/slices/P2-15.md).
    {
      id: 'user-nadia',
      username: 'nadia_example',
      name: 'Nadia Example',
      primaryEmail: 'nadia.example@example.org',
      secondFactor: true,
      skipMfaOnSignIn: true,
    },
    // The seed's Treasurer (docs/slices/P4-06.md): a staff account with a second factor, skipped at an
    // ordinary sign-in as Ana's is, who reads the money screens.
    {
      id: 'user-teo',
      username: 'teo_example',
      name: 'Teo Example',
      primaryEmail: 'teo.example@example.org',
      secondFactor: true,
      skipMfaOnSignIn: true,
    },
    // An account that never signed in here, with no email the provider knows, as an account of a provider
    // that signs up with a user name holds none: the invitation's browser test sends its link to an address
    // of its own and signs in with this account to accept it (specs/invitation.spec.ts).
    { id: 'user-ines', username: 'ines_example', name: 'Ines Example', primaryEmail: null },
    {
      id: 'user-lee',
      username: 'lee_example',
      name: 'Lee Example',
      primaryEmail: 'lee@example.org',
    },
  ],
  /** The accounts `app` admits (`APP_SIGNIN_ALLOWED_SUBS`): every one above but Lee's. */
  admitted: [
    'user-ana',
    'user-sam',
    'user-kit',
    'user-elena',
    'user-nadia',
    'user-teo',
    'user-ines',
  ],
  /** The reader of the second factors (`IDP_READER_APP_ID`, `IDP_READER_APP_SECRET`). */
  reader: { appId: 'reader-under-test', appSecret: 'reader-secret-not-for-use' },
  /** The Management API's resource indicator `app` is started with (`IDP_MANAGEMENT_RESOURCE`). */
  managementResource: 'https://idp.example.org/api',
  /** The key the stand-in signs its webhook's events with (`IDP_WEBHOOK_SIGNING_KEY`). */
  webhookSigningKey: 'webhook-signing-key-not-for-use',
  /** The key `app` seals its session rows with (`APP_SESSION_SECRET`): 40 characters. */
  sessionSecret: 'e2e-session-secret-not-for-use-000000001',
  /**
   * The stand-in's machine-to-machine application: a test changes an account through the stand-in's
   * Management API with it, so that the stand-in sends its event to `app`'s receiver.
   */
  changer: { appId: 'changer-under-test', appSecret: 'changer-secret-not-for-use' },
} as const;

/** One account of the stand-in provider. */
export type FakeAccount = (typeof FAKE_IDP.users)[number];
