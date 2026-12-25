// The card of the Receipt button (apps/app/src/components/portal/ReceiptCamera.astro; docs/slices/P1-22.md, 3.11):
// one team's card is a form that takes the photograph, several teams' the way to choose one, and the cash is said only
// when there is some. Drawn with the container API; every id is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import { translator } from '@platform/i18n';
import type { Cash } from '@platform/season/finance/summary';

import ReceiptCamera from '../src/components/portal/ReceiptCamera.astro';

const t = translator('en');

async function drawn(props: Record<string, unknown>): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(ReceiptCamera, {
    props: { locale: 'en', ...props },
    request: new Request('https://app.example.org/home?lang=en'),
  });
}
const cash = (
  handedMinor: number,
  leftMinor: number,
  currency: Cash['currency'] = 'EUR',
): Cash => ({
  currency,
  handedMinor,
  leftMinor,
  spentMinor: handedMinor - leftMinor,
  acceptedMinor: 0,
});

describe('the card of the Receipt button', () => {
  test('of one team takes the photograph itself, and hands it to the page of the new expense', async () => {
    const html = await drawn({ teams: ['team-a'] });
    expect(html).toContain('data-hand="/portal/money/team-a/new?lang=en"');
    // Without a script the form is posted as it is, where the photograph of a receipt is posted from the Money page.
    expect(html).toMatch(
      /<form[^>]*method="post"[^>]*action="\/portal\/money\/team-a\/receipts\?lang=en"[^>]*enctype="multipart\/form-data"/,
    );
    const [field, ...others] = html.match(/<input[^>]*type="file"[^>]*>/g) ?? [];
    expect(others).toEqual([]);
    expect(field).toContain('name="photo"');
    expect(field).toContain('capture="environment"');
    expect(html).toContain(t('finance.receipt.read'));
  });

  test('of several teams leads to the list of them, since a receipt belongs to one', async () => {
    const html = await drawn({ teams: ['team-a', 'team-b'] });
    expect(html).toContain('href="/portal/money?lang=en"');
    expect(html).not.toContain('type="file"');
    expect(html).not.toContain('team-a');
  });

  test('says the cash the person holds, each currency by itself', async () => {
    const html = await drawn({
      teams: ['team-a'],
      held: [cash(50000, 21900), cash(9000, 0, 'MDL')],
    });
    expect(html).toContain(t('portal.today.hold'));
    expect(html).toContain('€219.00');
    expect(html).toContain('0.00');
  });

  test('says nothing of cash nobody confirmed, nor of more paid than was handed over', async () => {
    for (const held of [[], [cash(0, 0)], [cash(10000, -2500)]]) {
      expect(await drawn({ teams: ['team-a'], held })).not.toContain(t('portal.today.hold'));
    }
  });
});
