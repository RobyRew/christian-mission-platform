/**
 * The words of the page of the server (docs/slices/P1-23.md, section 5): what is wrong as a title, what it means and
 * what to do about it, how each part stands in a few words, and the names of the queue's work and of the emails'
 * families, which the database names by code. Every sentence is a message `server.*` of packages/i18n.
 */
import { organisationDay } from '@platform/core/season/time';
import type { MailFigures } from '@platform/db/reports/system';
import { type Locale, plural, type Translate } from '@platform/i18n';

import type { ChatPanel } from '../chat/load.ts';
import { bytesText, longDayText, numberText, shareText } from '../reports/words.ts';
import { DEFAULT_TIME_ZONE } from '../season-editor/values.ts';
import { isMessageKey, whenText } from '../staff/words.ts';

import { usedShare } from './disk.ts';
import type { ServerPage } from './load.ts';
import type { Fault, Part } from './verdict.ts';

/** A size whose number and unit stay on one line. */
export function sizeText(locale: Locale, bytes: number): string {
  return bytesText(locale, bytes).replace(' ', '\u00a0');
}

/** A moment inside a sentence: "today, 03:10" where it stands alone as "Today, 03:10". */
function whenIn(locale: Locale, at: Date, now: Date): string {
  const text = whenText(locale, at, DEFAULT_TIME_ZONE, now);
  return `${text.charAt(0).toLocaleLowerCase(locale)}${text.slice(1)}`;
}

/** Whether `at` was in the night before `now`: within a day, between eight in the evening and eight in the morning. */
export function lastNight(at: Date, now: Date, zone: string = DEFAULT_TIME_ZONE): boolean {
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: zone }).format(
      at,
    ),
  );
  return now.getTime() - at.getTime() < 86_400_000 && (hour >= 20 || hour < 8);
}

function hoursText(locale: Locale, seconds: number): string {
  return new Intl.NumberFormat(locale, { style: 'unit', unit: 'hour', unitDisplay: 'long' }).format(
    Math.floor(seconds / 3600),
  );
}

/** What is wrong: its title, the sentences of what it means and of what to do about it. */
export interface FaultWords {
  title: string;
  means: string[];
  toDo: string[];
}

export function faultWords(t: Translate, locale: Locale, fault: Fault, now: Date): FaultWords {
  const count = (value: number): string => numberText(locale, value);
  switch (fault.kind) {
    case 'site.down':
      return {
        title: t(plural(locale, 'server.fault.site.down', fault.targets.length), {
          targets: new Intl.ListFormat(locale).format(fault.targets),
        }),
        means: [t('server.fault.site.down.text', { when: whenIn(locale, fault.at, now) })],
        toDo: [t('server.fault.site.down.do')],
      };
    case 'site.unseen':
      return {
        title: t('server.fault.site.unseen'),
        means: [t('server.fault.site.unseen.text', { when: whenIn(locale, fault.at, now) })],
        toDo: [t('server.fault.worker.do')],
      };
    case 'work.stopped':
      return {
        title: t('server.fault.work.stopped'),
        means: [t('server.fault.work.stopped.text', { time: hoursText(locale, fault.seconds) })],
        toDo: [t('server.fault.worker.do')],
      };
    case 'backup.none':
      return {
        title: t('server.fault.backup.none'),
        means: [t('server.fault.backup.none.text')],
        toDo: [t('server.fault.backup.log.do')],
      };
    case 'backup.failed':
      return {
        title: t(
          lastNight(fault.at, now) ? 'server.fault.backup.night' : 'server.fault.backup.failed',
        ),
        means: [t('server.fault.backup.text', { when: whenIn(locale, fault.good, now) })],
        toDo: [t(fault.again ? 'server.fault.backup.log.do' : 'server.fault.backup.failed.do')],
      };
    case 'backup.late':
      return {
        title: t('server.fault.backup.late'),
        means: [t('server.fault.backup.text', { when: whenIn(locale, fault.good, now) })],
        toDo: [t('server.fault.backup.log.do')],
      };
    case 'disk.full':
      return {
        title: t('server.fault.disk.full'),
        means: [
          t('server.fault.disk.full.text', {
            share: shareText(locale, usedShare(fault.disk)),
            size: sizeText(locale, fault.disk.size),
            free: sizeText(locale, fault.disk.free),
          }),
        ],
        toDo: [t('server.fault.disk.full.do')],
      };
    case 'certificate.unread':
    case 'certificate.refused':
      return {
        title: t(`server.fault.${fault.kind}`, { target: fault.target }),
        means: [t('server.fault.certificate.text')],
        toDo: [t('server.fault.certificate.do')],
      };
    case 'certificate.ends':
      return {
        title:
          fault.days === 0
            ? t('server.fault.certificate.over', { target: fault.target })
            : t(plural(locale, 'server.fault.certificate.ends', fault.days), {
                target: fault.target,
                count: count(fault.days),
              }),
        means: [t('server.fault.certificate.text')],
        toDo: [t('server.fault.certificate.do')],
      };
    case 'mail.lost': {
      const lost = fault.failed + fault.returned;
      return {
        title: t(plural(locale, 'server.fault.mail.lost', lost), { count: count(lost) }),
        means: [t('server.fault.mail.lost.text')],
        toDo: [
          ...(fault.failed > 0
            ? [t('server.fault.mail.failed.do', { count: count(fault.failed) })]
            : []),
          ...(fault.returned > 0
            ? [t('server.fault.mail.returned.do', { count: count(fault.returned) })]
            : []),
        ],
      };
    }
    case 'work.failed':
      return {
        title: t('server.fault.work.failed'),
        means: [],
        toDo: [t('server.fault.work.failed.do')],
      };
    case 'chat.untaken':
      return {
        title: t('server.fault.chat.untaken'),
        means: [],
        toDo: [t('server.fault.chat.untaken.do')],
      };
    case 'chat.givenUp':
      return {
        title: t(plural(locale, 'server.fault.chat.givenUp', fault.count), {
          count: count(fault.count),
        }),
        means: [],
        toDo: [t('server.fault.chat.givenUp.do')],
      };
  }
}

/** The people the chat serves, over all its seasons. */
export function chatPeople(chat: ChatPanel): number {
  return chat.rosters.reduce((sum, roster) => sum + (roster.counts?.people ?? 0), 0);
}

export function undeliveredOf({ states }: Pick<MailFigures, 'states'>): number {
  return states.failed + states.bounced + states.complained;
}

/** The day the first of the certificates ends, `YYYY-MM-DD`; none when none was read. */
function firstEnd(page: ServerPage): string | undefined {
  const ends = page.probes.flatMap((probe) =>
    probe.kind === 'certificate' && probe.latestValue !== null
      ? [probe.latestAt.getTime() + probe.latestValue * 86_400_000]
      : [],
  );
  return ends.length === 0 ? undefined : organisationDay(new Date(Math.min(...ends)));
}

/** How a part stands, in the few words at the end of its line. */
export function stateOf(
  t: Translate,
  locale: Locale,
  part: Part,
  page: ServerPage,
  { chats }: { chats: boolean },
): string {
  if (page.verdict.unmeasured.includes(part)) return t('system.notMeasured');
  const count = (value: number): string => numberText(locale, value);
  switch (part) {
    case 'site': {
      const { missed, faults } = page.verdict;
      if (faults.some((fault) => fault.kind === 'site.unseen')) return t('system.notMeasured');
      const sites = page.probes.filter((probe) => probe.kind === 'uptime');
      const answering = sites.filter((probe) => probe.latestOk).length;
      if (answering < sites.length) {
        return t('system.uptime.answering', {
          count: count(answering),
          total: count(sites.length),
        });
      }
      if (missed !== undefined) {
        return t('server.site.missed', { share: shareText(locale, missed.share) });
      }
      return sites.length === 1
        ? t('server.site.single')
        : sites.length === 2
          ? t('server.site.both')
          : t('server.site.all', { count: count(sites.length) });
    }
    case 'certificates': {
      const end = firstEnd(page);
      return end === undefined
        ? t('system.certificate.unread')
        : t('server.certificates.until', { day: longDayText(locale, end) });
    }
    case 'backup':
      return page.backup?.good === undefined
        ? t('system.backup.noneGood')
        : whenText(locale, page.backup.good.at, DEFAULT_TIME_ZONE, page.now);
    case 'mail': {
      const lost = undeliveredOf(page.mail);
      if (page.mail.total === 0) return t('server.mail.none');
      return lost === 0
        ? t('server.mail.sent', { count: count(page.mail.total) })
        : t('server.mail.lost', { count: count(page.mail.total), lost: count(lost) });
    }
    case 'work': {
      const waiting = page.jobs.kinds.reduce((sum, kind) => sum + kind.pending + kind.running, 0);
      return waiting === 0
        ? t('server.work.idle')
        : t(plural(locale, 'server.work.waits', waiting), { count: count(waiting) });
    }
    case 'disk':
      return page.disk === undefined
        ? t('system.notMeasured')
        : t('server.disk.used', { share: shareText(locale, usedShare(page.disk)) });
    case 'files':
      return sizeText(
        locale,
        page.storage.reduce((sum, row) => sum + row.bytes, 0),
      );
    case 'accounts': {
      const active = page.accounts.reduce((sum, row) => sum + row.accounts, 0);
      return t(plural(locale, 'server.accounts.active', active), { count: count(active) });
    }
    case 'chat': {
      if (!chats || page.chat === undefined) return t('server.chat.off');
      const people = chatPeople(page.chat);
      return people === 0
        ? t('server.chat.nobody')
        : t(plural(locale, 'server.chat.people', people), { count: count(people) });
    }
    case 'versions': {
      const at = page.versions?.appliedAt;
      return at === undefined || at === null
        ? t('system.notMeasured')
        : t('server.versions.from', { day: longDayText(locale, organisationDay(at)) });
    }
  }
}

/** The name of a kind of work of the queue; one without a name is called by its code. */
export function workName(t: Translate, kind: string): string {
  const key = `server.job.${kind}`;
  return isMessageKey(key) ? t(key) : kind;
}

/** The name of a family of emails, the first word of their kind; one without a name is called by it. */
export function familyName(t: Translate, family: string): string {
  const key = `server.mail.family.${family}`;
  return isMessageKey(key) ? t(key) : family;
}
