/**
 * The health email (docs/slices/P2-13.md; SYS-02): uptime, failed jobs, bounces, storage, backups,
 * certificates and sign-in anomalies of the last day or week, to a System Admin. Counts only: no address, no
 * message, no person (04 §4.9). The subject holds no figure. The figures are read once per run, under the
 * context of the reports' job, and written per recipient in their language.
 */
import type { Queryable } from '@platform/db/context';
import {
  type JobError,
  readJobs,
  readMail,
  readProbes,
  readStorage,
  readSuppressions,
  uptimeOf,
} from '@platform/db/reports/system';
import { type Locale, type MessageKey, translate } from '@platform/i18n';

import { renderLayout } from '../layout.ts';
import type { QueuedMessage } from '../message.ts';
import type { Recipient } from '../notices/recipients.ts';
import type { TemplateSettings } from '../settings.ts';
import { TEMPLATES, wordsOf } from '../templates/catalogue.ts';
import { bytesText, numberText, shareText } from './format.ts';

const KEY = 'notice.health_report';

/** How far back a report looks: a day for a daily reader, a week for a weekly one. */
export type HealthWindow = 'day' | 'week';

export const WINDOW_MS: Readonly<Record<HealthWindow, number>> = {
  day: 86_400_000,
  week: 7 * 86_400_000,
};

/** The most errors of jobs a report lists. */
const MOST_ERRORS = 5;

export interface HealthFigures {
  window: HealthWindow;
  uptime: { target: string; share: number | undefined; probes: number }[];
  certificates: { target: string; days: number | null; ok: boolean }[];
  backup: { at: Date; ok: boolean; bytes: number | null } | undefined;
  jobsDead: number;
  jobErrors: JobError[];
  mail: { total: number; sent: number; undelivered: number };
  suppressionsAdded: number;
  storage: { files: number; bytes: number };
}

/** The figures of the `window` up to `now`, read under the reports' job's context or `system.manage`. */
export async function readHealth(
  client: Queryable,
  now: Date,
  window: HealthWindow,
): Promise<HealthFigures> {
  const since = new Date(now.getTime() - WINDOW_MS[window]);
  const probes = await readProbes(client, since);
  const jobs = await readJobs(client, since);
  const mail = await readMail(client, since);
  const suppressions = await readSuppressions(client, since);
  const storage = await readStorage(client);
  const backups = probes
    .filter((probe) => probe.kind === 'backup')
    .sort((one, other) => other.latestAt.getTime() - one.latestAt.getTime());
  const latestBackup = backups[0];
  return {
    window,
    uptime: probes
      .filter((probe) => probe.kind === 'uptime')
      .map((probe) => ({ target: probe.target, share: uptimeOf(probe), probes: probe.probes })),
    certificates: probes
      .filter((probe) => probe.kind === 'certificate')
      .map((probe) => ({ target: probe.target, days: probe.latestValue, ok: probe.latestOk })),
    backup:
      latestBackup === undefined
        ? undefined
        : { at: latestBackup.latestAt, ok: latestBackup.latestOk, bytes: latestBackup.latestValue },
    jobsDead: jobs.dead,
    jobErrors: jobs.errors.slice(0, MOST_ERRORS),
    mail: {
      total: mail.total,
      sent: mail.states.sent,
      undelivered: mail.states.failed + mail.states.bounced + mail.states.complained,
    },
    suppressionsAdded: suppressions.reduce((sum, row) => sum + row.recent, 0),
    storage: storage.reduce(
      (sum, row) => ({ files: sum.files + row.files, bytes: sum.bytes + row.bytes }),
      { files: 0, bytes: 0 },
    ),
  };
}

/** The system page, where the figures stand in full. */
export function systemLink(settings: TemplateSettings): string {
  return `${settings.appOrigin}/admin/system`;
}

/** The lines of the figures in `locale`, in the order of SYS-02. */
export function healthLines(locale: Locale, figures: HealthFigures): string[] {
  const say = (key: MessageKey, values?: Readonly<Record<string, string>>): string =>
    translate(locale, key, values);
  const count = (value: number): string => numberText(locale, value);
  const lines: string[] = [
    say(figures.window === 'day' ? 'email.report.health.day' : 'email.report.health.week'),
  ];
  if (figures.uptime.length === 0) lines.push(say('email.report.health.noUptime'));
  for (const each of figures.uptime) {
    lines.push(
      each.share === undefined
        ? say('email.report.health.uptimeNone', { target: each.target })
        : say('email.report.health.uptime', {
            target: each.target,
            share: shareText(locale, each.share),
            probes: count(each.probes),
          }),
    );
  }
  lines.push(say('email.report.health.jobs', { count: count(figures.jobsDead) }));
  for (const error of figures.jobErrors) {
    lines.push(
      say('email.report.health.jobError', {
        kind: error.kind,
        code: error.code,
        count: count(error.count),
      }),
    );
  }
  lines.push(
    say('email.report.health.mail', {
      total: count(figures.mail.total),
      sent: count(figures.mail.sent),
      undelivered: count(figures.mail.undelivered),
    }),
    say('email.report.health.suppressed', { count: count(figures.suppressionsAdded) }),
    say('email.report.health.storage', {
      files: count(figures.storage.files),
      size: bytesText(locale, figures.storage.bytes),
    }),
  );
  if (figures.backup === undefined) {
    lines.push(say('email.report.health.noBackup'));
  } else {
    lines.push(
      say(figures.backup.ok ? 'email.report.health.backup' : 'email.report.health.backupFailed', {
        day: new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(
          figures.backup.at,
        ),
        size: figures.backup.bytes === null ? '' : bytesText(locale, figures.backup.bytes),
      }),
    );
  }
  if (figures.certificates.length === 0) lines.push(say('email.report.health.noCertificate'));
  for (const each of figures.certificates) {
    lines.push(
      each.days === null || !each.ok
        ? say('email.report.health.certificateBad', { target: each.target })
        : say('email.report.health.certificate', { target: each.target, days: count(each.days) }),
    );
  }
  lines.push(say('email.report.health.signIn'));
  return lines;
}

/** The health email for one recipient. */
export function healthMessage(
  recipient: Recipient,
  figures: HealthFigures,
  settings: TemplateSettings,
): QueuedMessage {
  const { locale } = recipient;
  const words = wordsOf(KEY);
  const say = (key: MessageKey): string => translate(locale, key);
  const { html, text } = renderLayout({
    locale,
    orgName: settings.orgName,
    preheader: say(words.preheader),
    heading: say(words.heading),
    paragraphs: [...words.paragraphs.map((key) => say(key)), ...healthLines(locale, figures)],
    // The catalogue marks the action as required, so its words carry a label.
    action: {
      label: words.action === undefined ? '' : say(words.action),
      href: systemLink(settings),
    },
    footerLink: { label: say('email.report.footerLink'), href: systemLink(settings) },
    allowedOrigins: settings.allowedOrigins,
  });
  return {
    priority: TEMPLATES[KEY].priority,
    kind: KEY,
    recipient: recipient.address,
    locale,
    subject: say(words.subject),
    text,
    html,
  };
}
