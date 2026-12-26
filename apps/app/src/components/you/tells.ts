/**
 * What the platform tells a person, as the rows of their settings (docs/slices/P1-23.md, section 5.1; the picture
 * 20-your-settings): a subject, and whether it is told by email and in the app. A cell is a switch, "Always" where
 * nothing turns it off, or empty where nothing is told that way.
 *
 * A row holds every kind of notice about its subject, so a press on it sets them together
 * (components/notifications/actions.ts and notices.ts keep one row of the database for each kind, as before). It reads
 * as on while one of its kinds is on: what is off is told by nothing.
 *
 * What is emailed always is what somebody has to read: the answer to an application, the team, a survey sent, an
 * announcement the office chose to email, a role given or taken.
 */
import type { MessageKey } from '@platform/i18n';

import type { SettingsPage } from '../notifications/load.ts';
import type { NotifyKind } from '@platform/email/notify/kinds';
import type { NoticeChoice, NoticesPage, SeasonName } from '../notifications/notices.ts';

/** The fields a switch posts to the page of the notifications. */
export type Fields = readonly (readonly [name: string, value: string])[];

export type Cell = 'always' | 'none' | { on: boolean; fields: Fields };

export const TELL_ROWS = [
  'applications',
  'inbox',
  'own',
  'announcements',
  'season',
  'tasks',
  'surveys',
  'account',
] as const;
export type TellName = (typeof TELL_ROWS)[number];

export interface TellRow {
  name: TellName;
  label: MessageKey;
  email: Cell;
  app: Cell;
  /** The seasons whose daily summary comes with it, each with a switch of its own. */
  seasons: { id: string; name: SeasonName; email: Cell }[];
}

const LABEL: Readonly<Record<TellName, MessageKey>> = {
  applications: 'you.tell.applications',
  inbox: 'you.tell.inbox',
  own: 'you.tell.own',
  announcements: 'panel.page.announcements',
  season: 'you.tell.season',
  tasks: 'you.tell.tasks',
  surveys: 'survey.own.title',
  account: 'account.title',
};

/** The kinds of the app each row holds; every kind something writes stands in one of them. */
export const APP_KINDS: Readonly<Partial<Record<TellName, readonly NotifyKind[]>>> = {
  own: ['application_status', 'team_ready'],
  announcements: ['announcement'],
  tasks: ['task_assigned', 'task_due', 'event_reminder', 'event_changed'],
  surveys: ['survey_open', 'survey_reminder'],
};

/** The row a notice of the app or an email stands in, for the way back after a post. */
export function rowOf(kind: string): TellName | undefined {
  const inApp = TELL_ROWS.find((name) => APP_KINDS[name]?.some((one) => one === kind));
  return inApp ?? EMAIL_ROW[kind];
}

const EMAIL_ROW: Readonly<Record<string, TellName | undefined>> = {
  application_digest: 'applications',
  contact_alert: 'inbox',
  campaigns: 'season',
  trip_reminder: 'tasks',
};

/** The id of a row on the page, where a post comes back. */
export function tellId(name: TellName): string {
  return `tell-${name}`;
}

/** The row of an email that was switched, or the one of the season its daily summary is of. */
export function noticeRow({ kind, season }: Pick<NoticeChoice, 'kind' | 'season'>): string {
  if (season !== undefined) return seasonRow(season);
  const row = rowOf(kind);
  return row === undefined ? 'notifications' : tellId(row);
}

/** The id of the row of one season's daily summary. */
export function seasonRow(season: string): string {
  return `tell-season-${season}`;
}

/** A switch of one email; empty for whoever does not receive it. */
function emailCell(kind: string, enabled: boolean | undefined): Cell {
  if (enabled === undefined) return 'none';
  return {
    on: enabled,
    fields: [
      ['action', 'notice'],
      ['kind', kind],
      ['enabled', String(!enabled)],
    ],
  };
}

function appCell(name: TellName, kinds: SettingsPage['kinds']): Cell {
  const held = kinds.filter(({ kind }) => APP_KINDS[name]?.includes(kind));
  if (held.length === 0) return 'none';
  const on = held.some(({ muted }) => !muted);
  return {
    on,
    fields: [
      ['action', 'mute'],
      ...held.map(({ kind }) => ['kind', kind] as const),
      ['muted', String(on)],
    ],
  };
}

/**
 * The rows of a person. The two of the office are drawn for whoever receives them, and "Your application and team" for
 * whoever has a part in a season beside a role of the office (`goes`).
 */
export function tellRows(
  settings: Pick<SettingsPage, 'kinds'>,
  notices: NoticesPage,
  { goes }: { goes: boolean },
): TellRow[] {
  const byRole = (kind: string): boolean | undefined =>
    notices.kinds.find((one) => one.kind === kind)?.enabled;
  const emails: Readonly<Record<TellName, Cell>> = {
    applications: emailCell('application_digest', byRole('application_digest')),
    inbox: emailCell('contact_alert', byRole('contact_alert')),
    own: 'always',
    announcements: 'always',
    season: emailCell('campaigns', notices.campaigns),
    tasks: emailCell('trip_reminder', notices.reminders),
    surveys: 'always',
    account: 'always',
  };
  const digest = emails.applications;
  // One season has the switch of the row; a season switched off is drawn all the same, so that it can come back.
  const seasons =
    typeof digest === 'object' &&
    digest.on &&
    (notices.seasons.length > 1 || notices.seasons.some((season) => !season.enabled))
      ? notices.seasons
      : [];
  return TELL_ROWS.flatMap((name): TellRow[] => {
    const row: TellRow = {
      name,
      label: LABEL[name],
      email: emails[name],
      app: appCell(name, settings.kinds),
      seasons:
        name === 'applications'
          ? seasons.map(({ id, name: called, enabled }) => ({
              id,
              name: called,
              email: {
                on: enabled,
                fields: [
                  ['action', 'notice'],
                  ['kind', 'application_digest'],
                  ['season', id],
                  ['enabled', String(!enabled)],
                ],
              },
            }))
          : [],
    };
    const empty = row.email === 'none' && row.app === 'none';
    return empty || (name === 'own' && !goes) ? [] : [row];
  });
}

/** Which of the two ways tells something that can be turned off, for the line of the folded row. */
export function toldBy(rows: readonly TellRow[]): MessageKey {
  const some = (way: 'email' | 'app'): boolean =>
    rows.some((row) => typeof row[way] === 'object' && row[way].on);
  const [email, app] = [some('email'), some('app')];
  if (email && app) return 'you.tell.both';
  if (email) return 'you.tell.email';
  return app ? 'you.tell.app' : 'settings.notifications.off';
}
