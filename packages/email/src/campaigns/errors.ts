/**
 * The refusals of campaigns, announcements and the newsletter (docs/slices/P2-08.md). A message names its code
 * and fields, never a value a person typed.
 *
 * - `not_found`: no such campaign, season, announcement or subscriber within reach.
 * - `invalid`: the input does not pass; `fields` says which.
 * - `unknown_variable`: a text names a variable the campaign cannot fill; `fields` says which text.
 * - `stale`: the campaign changed since the caller read it.
 * - `not_draft`: a campaign that is scheduled, sending or sent is not written or removed.
 * - `not_scheduled`: only a scheduled campaign goes back to a draft.
 * - `incomplete`: a campaign is scheduled with a subject and a text in its fallback language.
 * - `no_audience`: the audience reaches nobody with an address.
 * - `secret_team`: the audience names a team that is still a secret (docs/slices/P1-24.md, 2.3).
 * - `out_of_reach`: the season or region is not one the sender reaches.
 * - `no_address`: the sender has no verified address for a test.
 * - `too_many_tests`: a campaign takes 20 tests.
 * - `archived`: nothing is announced in an archived season.
 * - `not_state`: a newsletter notice is asked of a season not in its state.
 */

export type CampaignErrorCode =
  | 'not_found'
  | 'invalid'
  | 'unknown_variable'
  | 'stale'
  | 'not_draft'
  | 'not_scheduled'
  | 'incomplete'
  | 'no_audience'
  | 'secret_team'
  | 'out_of_reach'
  | 'no_address'
  | 'too_many_tests'
  | 'archived'
  | 'not_state';

const MESSAGES: Readonly<Record<CampaignErrorCode, string>> = {
  not_found: 'There is no such campaign, season, announcement or subscriber within reach',
  invalid: 'The input does not pass',
  unknown_variable: 'A text names a variable the campaign cannot fill',
  stale: 'The campaign has changed since it was read',
  not_draft: 'The campaign is no longer a draft',
  not_scheduled: 'The campaign is not scheduled',
  incomplete: 'The campaign has no subject or text in its fallback language',
  no_audience: 'The audience reaches nobody with an address',
  secret_team: 'A team of the audience is still a secret',
  out_of_reach: 'The season or the region is not within reach',
  no_address: 'The sender has no verified address',
  too_many_tests: 'The campaign has had its tests',
  archived: 'Nothing is announced in an archived season',
  not_state: 'The season is not in the state of the notice',
};

export class CampaignError extends Error {
  readonly code: CampaignErrorCode;
  readonly fields?: string[];

  constructor(code: CampaignErrorCode, fields?: string[]) {
    super(MESSAGES[code]);
    this.name = 'CampaignError';
    this.code = code;
    if (fields !== undefined) this.fields = fields;
  }
}

/** What the driver says of a refused statement: its SQLSTATE and the constraint it names. */
interface DatabaseRefusal {
  code?: unknown;
  constraint?: unknown;
}

/** The refusal each named check or guard of 0039_campaigns.sql, 0090 and 0099 stands for. */
const GUARDS: Readonly<Record<string, CampaignErrorCode>> = {
  campaign_guard: 'not_draft',
  campaign_draft: 'not_draft',
  campaign_state: 'not_draft',
  campaign_words: 'incomplete',
  team_audience_secret: 'secret_team',
  newsletter_notice_state: 'not_state',
  newsletter_subscription_guard: 'not_found',
};

/**
 * The refusal a database error stands for, or nothing for one this module does not name: a named guard, any
 * other check (`invalid`), a foreign key (`not_found`), a row that row security refuses (`out_of_reach`).
 */
export function campaignRefusalOf(error: unknown): CampaignError | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const { code, constraint } = error as DatabaseRefusal;
  const name = typeof constraint === 'string' ? constraint : '';
  switch (code) {
    case '23514':
      return new CampaignError(GUARDS[name] ?? 'invalid');
    case '23503':
      return new CampaignError('not_found');
    case '42501':
      return new CampaignError('out_of_reach');
    default:
      return typeof code === 'string' && code.startsWith('22')
        ? new CampaignError('invalid')
        : undefined;
  }
}

/**
 * Runs `work` and turns a refusal of the database into a `CampaignError`; anything else is thrown on as it
 * came. The caller's transaction is rolled back by whoever opened it.
 */
export async function refusing<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw campaignRefusalOf(error) ?? error;
  }
}
