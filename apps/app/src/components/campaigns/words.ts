/**
 * The words of the pages of campaigns, announcements and the newsletter (docs/slices/P2-08.md): a state, a
 * kind, a reason a reader was skipped, a refusal and the line after an action, each a message key of
 * `@platform/i18n`.
 */
import type { AudienceRole, Campaign, CampaignState } from '@platform/email/campaigns/campaigns';
import type { CampaignErrorCode } from '@platform/email/campaigns/errors';
import type { MessageKey, Translate } from '@platform/i18n';

/** A campaign's state in words, and the tone of its badge. */
const STATES: Readonly<Record<CampaignState, MessageKey>> = {
  draft: 'campaign.state.draft',
  scheduled: 'campaign.state.scheduled',
  sending: 'campaign.state.sending',
  sent: 'campaign.state.sent',
};

export function stateText(t: Translate, state: CampaignState): string {
  return t(STATES[state]);
}

export function stateTone(state: CampaignState): 'neutral' | 'info' | 'warn' | 'ok' {
  switch (state) {
    case 'draft':
      return 'neutral';
    case 'scheduled':
      return 'info';
    case 'sending':
      return 'warn';
    case 'sent':
      return 'ok';
  }
}

/** A campaign's name as a list shows it: a notice of the newsletter is named by its kind of notice. */
export function campaignTitle(t: Translate, campaign: Campaign): string {
  if (campaign.notice === 'announced') return t('campaign.notice.announced');
  if (campaign.notice === 'registration_open') return t('campaign.notice.registration_open');
  if (campaign.notice === 'event') return t('campaign.notice.event');
  return campaign.name;
}

/** A role an audience may name, in words. */
export function roleText(t: Translate, role: AudienceRole): string {
  return t(`roles.role.${role}`);
}

/** The sentence of each refusal; `form` is a post the page did not read, `failed` anything else. */
const REFUSALS: Readonly<Record<CampaignErrorCode | 'form' | 'failed', MessageKey>> = {
  not_found: 'campaign.refused.not_found',
  invalid: 'campaign.refused.invalid',
  unknown_variable: 'campaign.refused.unknown_variable',
  stale: 'campaign.refused.stale',
  not_draft: 'campaign.refused.not_draft',
  not_scheduled: 'campaign.refused.not_scheduled',
  incomplete: 'campaign.refused.incomplete',
  no_audience: 'campaign.refused.no_audience',
  secret_team: 'campaign.refused.secret_team',
  out_of_reach: 'campaign.refused.out_of_reach',
  no_address: 'campaign.refused.no_address',
  too_many_tests: 'campaign.refused.too_many_tests',
  archived: 'campaign.refused.archived',
  not_state: 'campaign.refused.not_state',
  form: 'campaign.refused.form',
  failed: 'error.server.text',
};

export function refusalText(t: Translate, code: CampaignErrorCode | 'form' | 'failed'): string {
  return t(REFUSALS[code]);
}

/** The name of each field a refusal may name; a text of one language is named by its field. */
const FIELDS: Readonly<Record<string, MessageKey>> = {
  name: 'campaign.field.name',
  season: 'campaign.field.season',
  region: 'campaign.field.region',
  starter: 'campaign.field.starter',
  fallback: 'campaign.field.fallback',
  subject: 'campaign.field.subject',
  body: 'campaign.field.body',
  title: 'announcement.field.title',
  seasons: 'campaign.audience.seasons',
  statuses: 'campaign.audience.statuses',
  teams: 'campaign.audience.teams',
  regions: 'campaign.audience.regions',
  roles: 'campaign.audience.roles',
  people: 'campaign.audience.people',
  at: 'campaign.field.at',
  locale: 'campaign.field.locale',
  expected: 'campaign.field.expected',
};

/** A field of a refusal in words with what is wrong with it, or its name alone. */
export function fieldText(t: Translate, field: string): string {
  const name = field.split('.')[0] ?? field;
  const key = FIELDS[name];
  const label = key === undefined ? field : t(key);
  return name === 'at' ? `${label}: ${t('campaign.fault.at')}` : label;
}

/** The fields of a refusal in words, each once, the unknown ones left out. */
export function fieldsText(t: Translate, fields: readonly string[]): string {
  const keys = fields
    .map((field) => FIELDS[field.split('.')[0] ?? field])
    .filter((key): key is MessageKey => key !== undefined);
  return [...new Set(keys)].map((key) => t(key)).join(', ');
}

/** What each action did, as the line `?done=` shows. */
const DONE: Readonly<Record<string, MessageKey>> = {
  create: 'campaign.done.create',
  save: 'campaign.done.save',
  remove: 'campaign.done.remove',
  schedule: 'campaign.done.schedule',
  send: 'campaign.done.send',
  unschedule: 'campaign.done.unschedule',
  test: 'campaign.done.test',
  write: 'announcement.done.write',
  'write.emailed': 'announcement.done.emailed',
  'announcement.remove': 'announcement.done.remove',
  'subscriber.remove': 'newsletter.done.remove',
};

/** The line of `?done=`, or nothing for a value that names no action. */
export function doneText(t: Translate, value: string | null): string | undefined {
  if (value === null || !Object.hasOwn(DONE, value)) return undefined;
  const key = DONE[value];
  return key === undefined ? undefined : t(key);
}
