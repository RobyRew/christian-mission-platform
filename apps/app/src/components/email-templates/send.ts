/**
 * "Send me one" (docs/slices/P1-22.md, section 3.9): the email as it stands in the form, saved or not, sent to the
 * confirmed address of whoever pressed it, in the language they look at; where the words may not be changed, as it goes
 * now. The words are checked as a save checks them and rendered as the email itself is, with the invented people of the
 * letter beside the form.
 *
 * It is a message of its own kind, `template.test`, so that it is counted apart from the emails to people, and it is
 * recorded with the key and the season, never the words or the address.
 */
import { TokenBucket } from '@platform/core/http/rate-limit';
import { recordChange } from '@platform/db/records';
import { ownAddress } from '@platform/email/campaigns/campaigns';
import { renderLayout } from '@platform/email/layout';
import { enqueue } from '@platform/email/outbox';
import type { TemplateValues } from '@platform/email/templates/catalogue';
import { renderPreview, type TemplateSettings } from '@platform/email/templates/render';
import type { Locale } from '@platform/i18n';
import type pg from 'pg';

import { FieldFaults } from '../staff/form.ts';

import { entityOf, faultsOfTexts, postedTexts } from './actions.ts';
import { type EditorPage, promisedBy, sampleValues } from './load.ts';
import { NoAddress, TooManyTests } from './refusal.ts';

/**
 * How many emails to try one person is sent: ten at once and one more every three hours, eighteen in a day at most. An
 * address is sent twenty a day (`RECIPIENT_DAILY_LIMIT` of packages/email/src/outbox.ts) and what comes after them is
 * never sent, so without this the page said "Sent" of an email that was not, and the person's own emails of that day
 * were lost with it. It is counted in the memory of the process, by the id of the person, as the searches are.
 */
export const TEST_LIMIT = { capacity: 10, refillPerSecond: 1 / (3 * 3600), maxKeys: 500 } as const;

/** A bucket with these figures, on the clock `now` (milliseconds; the system clock by default). */
export function testBucket(now?: () => number): TokenBucket {
  return new TokenBucket({ ...TEST_LIMIT, ...(now === undefined ? {} : { now }) });
}

const BUCKET = testBucket();

/** Sends the email of `page`, with the words of `form` where they may be changed, and gives the address it goes to. */
export async function sendOne(
  client: pg.PoolClient,
  {
    page,
    form,
    language,
    settings,
    person,
    bucket = BUCKET,
  }: {
    page: EditorPage;
    form: URLSearchParams;
    language: Locale;
    settings: TemplateSettings;
    /** Whoever pressed it. */
    person: string;
    bucket?: TokenBucket;
  },
): Promise<string> {
  const { key, entry, season, sample } = page;
  const posted = page.editable ? postedTexts(entry, form) : undefined;
  if (posted !== undefined) {
    const faults = faultsOfTexts(key, posted, settings.allowedOrigins);
    if (faults.size > 0) throw new FieldFaults(faults);
  }
  const own = await ownAddress(client);
  if (own === null) throw new NoAddress();
  const taken = bucket.take(person);
  if (!taken.allowed) throw new TooManyTests(taken.retryAfterSeconds);
  const { message, layout } = renderPreview(
    key,
    language,
    sampleValues(entry, language, sample, settings.orgName) as unknown as TemplateValues<
      typeof key
    >,
    settings,
    posted === undefined
      ? page.applied
      : {
          key,
          seasonId: season?.id ?? null,
          ...posted.texts,
          paragraphs: [...posted.texts.paragraphs],
          updatedAt: new Date(),
        },
  );
  const { html, text } = renderLayout({
    ...layout,
    paragraphs: [...layout.paragraphs, ...promisedBy(sample, key, language)],
  });
  await enqueue(client, {
    priority: 'transactional',
    kind: 'template.test',
    recipient: own.email,
    locale: language,
    subject: message.subject,
    text,
    html,
  });
  await recordChange(client, {
    action: 'email_template.test',
    entity: entityOf(key),
    entityId: season?.id,
  });
  return own.email;
}
