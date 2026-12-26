/**
 * The weekly statistics email (docs/slices/P2-13.md; COM-10): for each season the reader reaches that takes
 * applications or prepares, its applications by status and by region; for a reader who holds
 * `statistics.visits`, the visits and the donate presses of the last seven days. Aggregates only: no name,
 * no address, no person (04 §4.9). The subject holds no figure.
 */
import type { Translated } from '@platform/forms/definition';
import { normaliseText } from '@platform/forms/text';
import type { Queryable } from '@platform/db/context';
import { seesVisits, statisticsReach } from '@platform/db/reports/prefs';
import {
  type ApplicationFigures,
  readApplicationFigures,
  readSiteFigures,
  SENT_STATUSES,
} from '@platform/db/reports/statistics';
import { type Locale, type MessageKey, translate } from '@platform/i18n';

import { renderLayout } from '../layout.ts';
import type { QueuedMessage } from '../message.ts';
import type { TemplateSettings } from '../settings.ts';
import { TEMPLATES, wordsOf } from '../templates/catalogue.ts';
import { numberText } from './format.ts';
import type { ReportRecipient } from './recipients.ts';

const KEY = 'notice.statistics_report';

/** The seasons the email counts: those past their draft and not archived. */
const COUNTED_STATES = ['announced', 'registration_open', 'preparation', 'in_mission', 'thanks'];

/** The most seasons a message lists. */
const MOST_SEASONS = 10;

export interface WeeklySeason {
  id: string;
  name: Translated;
  figures: ApplicationFigures;
}

export interface WeeklyFigures {
  seasons: WeeklySeason[];
  /** The regions' names by key. */
  regions: ReadonlyMap<string, Translated>;
  site: { visitors: number; views: number; donate: number };
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/**
 * The figures of the week up to `now`, read once under the reports' job's context: every counted season with
 * a sent application, the latest start first, and the site's last seven days.
 */
export async function readWeekly(client: Queryable, now: Date): Promise<WeeklyFigures> {
  const listed = rowsOf<{ id: string; name: Translated }>(
    await client.query(
      `select id::text as id, name from season where state = any($1::text[])
        order by starts_on desc nulls last, id`,
      [COUNTED_STATES],
    ),
  );
  const seasons: WeeklySeason[] = [];
  for (const season of listed) {
    const figures = await readApplicationFigures(client, season.id);
    if (figures.total > 0) seasons.push({ ...season, figures });
  }
  const regions = rowsOf<{ key: string; name: Translated }>(
    await client.query(`select key, name from region order by position, key`),
  );
  const site = await readSiteFigures(client, 7, now);
  return {
    seasons,
    regions: new Map(regions.map((region) => [region.key, region.name])),
    site: { visitors: site.visits.visitors, views: site.visits.views, donate: site.donate.total },
  };
}

/** A name in the locale, else in English, on one line; a name refused by both is left as an empty text. */
function nameIn(name: Translated, locale: Locale): string {
  for (const text of [name[locale], name.en]) {
    if (text === undefined) continue;
    const result = normaliseText(text, false);
    if ('text' in result && result.text !== '') return result.text;
  }
  return '';
}

/** Figures, a view of People, where they stand in full (docs/slices/P1-23.md, section 4). */
export function statisticsLink(settings: TemplateSettings): string {
  return `${settings.appOrigin}/people/figures`;
}

/**
 * The lines of the figures one recipient reaches, in their language; nothing when they reach no season with
 * applications and see no visits.
 */
export function weeklyLines(recipient: ReportRecipient, figures: WeeklyFigures): string[] {
  const { locale } = recipient;
  const say = (key: MessageKey, values?: Readonly<Record<string, string>>): string =>
    translate(locale, key, values);
  const count = (value: number): string => numberText(locale, value);
  const reach = statisticsReach(recipient.actor);
  const seasons = figures.seasons
    .filter((season) => reach === 'all' || reach?.includes(season.id) === true)
    .slice(0, MOST_SEASONS);
  const lines: string[] = [];
  for (const season of seasons) {
    const name = nameIn(season.name, locale);
    lines.push(
      say('email.report.statistics.season', {
        season: name,
        total: count(season.figures.total),
        statuses: SENT_STATUSES.map(
          (status) =>
            `${say(`applications.status.${status}`)} ${count(season.figures.status[status])}`,
        ).join(', '),
      }),
      say('email.report.statistics.regions', {
        season: name,
        regions: season.figures.regions
          .map((region) => {
            const name =
              region.key === ''
                ? say('statistics.region.none')
                : nameIn(figures.regions.get(region.key) ?? { en: region.key }, locale);
            return `${name} ${count(region.count)}`;
          })
          .join(', '),
      }),
    );
  }
  if (seesVisits(recipient.actor)) {
    lines.push(
      say('email.report.statistics.visits', {
        visitors: count(figures.site.visitors),
        views: count(figures.site.views),
      }),
      say('email.report.statistics.donate', { count: count(figures.site.donate) }),
    );
  }
  return lines;
}

/** The weekly statistics email for one recipient, or nothing when it would hold no figure. */
export function weeklyMessage(
  recipient: ReportRecipient,
  figures: WeeklyFigures,
  settings: TemplateSettings,
): QueuedMessage | undefined {
  const lines = weeklyLines(recipient, figures);
  if (lines.length === 0) return undefined;
  const { locale } = recipient;
  const words = wordsOf(KEY);
  const say = (key: MessageKey): string => translate(locale, key);
  const { html, text } = renderLayout({
    locale,
    orgName: settings.orgName,
    preheader: say(words.preheader),
    heading: say(words.heading),
    paragraphs: [...words.paragraphs.map((key) => say(key)), ...lines],
    // The catalogue marks the action as required, so its words carry a label.
    action: {
      label: words.action === undefined ? '' : say(words.action),
      href: statisticsLink(settings),
    },
    footerLink: { label: say('email.report.footerLink'), href: statisticsLink(settings) },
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
