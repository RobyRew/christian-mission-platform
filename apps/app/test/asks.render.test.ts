/**
 * The sheets of docs/slices/P1-22.md, 3.1, that ask before a season is shown on the website or taken off it, before a
 * campaign is sent, and for the second step: what each says, to how many people, what is missing, and what its button
 * posts. The question over a whole page, for a state and an announcement, is in panel-question.render.test.ts; the
 * second step over HTTP in step-up.integration.test.ts.
 */
import type { Locale } from '@platform/i18n';
import { translator } from '@platform/i18n';
import { CampaignError } from '@platform/email/campaigns/errors';
import type { SecretName } from '@platform/season/teams/secret';
import type { AudienceMember, Campaign } from '@platform/email/campaigns/campaigns';
import { checkSchedule, saveCampaign, scheduleCampaign } from '@platform/email/campaigns/campaigns';
import type { Season } from '@platform/season/store';
import { LOGTO_ACR } from '@robyrew/astro-logto';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { performCampaignAction } from '../src/components/campaigns/actions.ts';
import SendStep from '../src/components/campaigns/SendStep.astro';
import WebsiteAsk from '../src/components/season-editor/WebsiteAsk.astro';
import SecondStep from '../src/components/step-up/SecondStep.astro';
import StepDone from '../src/components/step-up/StepDone.astro';
import type { HeldForm } from '../src/held-form.ts';

vi.mock('@platform/email/campaigns/campaigns', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  checkSchedule: vi.fn(),
  saveCampaign: vi.fn(),
  scheduleCampaign: vi.fn(),
}));

const t = translator('en');

/** The words of a piece of markup, as a reader has them. */
function wordsOf(markup: string): string {
  return markup
    .replace(/<script\b[\s\S]*?<\/script>/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The sheet of a piece of markup: its words, where its form posts, and the hidden fields it posts. */
function sheetOf(markup: string): {
  words: string;
  action: string;
  fields: [string, string][];
  /** The way back, when it is a link. */
  back: string;
} {
  const sheet = /<dialog\b[\s\S]*?<\/dialog>/.exec(markup)?.[0] ?? '';
  const attribute = (tag: string, name: string): string =>
    (new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? '').replace(/&amp;/g, '&');
  return {
    words: wordsOf(sheet),
    action: attribute(/<form\b[^>]*>/.exec(sheet)?.[0] ?? '', 'action'),
    fields: [...sheet.matchAll(/<input type="hidden"[^>]*>/g)].map(([tag]) => [
      attribute(tag, 'name'),
      attribute(tag, 'value'),
    ]),
    back: attribute(/<a\b[^>]*>/.exec(sheet)?.[0] ?? '', 'href'),
  };
}

async function draw(
  component: unknown,
  props: Record<string, unknown>,
  options: { path?: string; locals?: Record<string, unknown> } = {},
): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(component as never, {
    props,
    request: new Request(`https://app.example.org${options.path ?? '/admin/seasons'}`),
    locals: (options.locals ?? {}) as never,
  });
}

// ---------------------------------------------------------------------------------------------------------
// The website
// ---------------------------------------------------------------------------------------------------------

describe('showing a season on the website, and taking it off', () => {
  const season = {
    id: '5eed0002-0000-4000-8000-0000000000a1',
    name: { en: 'Example Autumn', ro: 'Toamnă Exemplu' },
    state: 'announced',
    featured: false,
    version: 4,
    startsOn: '2027-10-01',
    hero: null,
  } as unknown as Season;
  const shown = {
    ...season,
    id: 'other',
    name: { en: 'Example Summer' },
    featured: true,
  } as Season;

  test('says which season leaves the home page, that nobody gets an email and what is missing', async () => {
    const markup = await draw(WebsiteAsk, { season, shown, locale: 'en' });
    const sheet = sheetOf(markup);
    expect(sheet.words).toContain('Show Example Autumn on the website?');
    expect(sheet.words).toContain(t('season.ask.after.instead', { other: 'Example Summer' }));
    expect(sheet.words).toContain(t('panel.question.nobody'));
    expect(sheet.words).toContain(t('season.item.hero_missing'));
    expect(sheet.words).toContain('The name is not translated (Spanish).');
    expect(sheet.words).not.toContain(t('season.item.date_missing').replace('.', ''));
    // The button of the line opens the sheet and posts nothing.
    const opens = /<button\b[^>]*popovertarget="[^"]*"[^>]*>/.exec(markup)?.[0];
    expect(opens).toContain('type="button"');
    expect(sheet.action).toBe(`/admin/seasons/${season.id}/feature`);
    expect(sheet.fields).toEqual([
      ['season', season.id],
      ['featured', 'true'],
      ['expected', '4'],
      ['instead', 'other'],
    ]);
  });

  test('with no season on the home page it takes the place of none, and says so to the act', async () => {
    const { words, fields } = sheetOf(
      await draw(WebsiteAsk, { season, shown: undefined, locale: 'en' }),
    );
    expect(words).toContain(t('season.ask.after.show'));
    expect(fields).toContainEqual(['instead', '']);
  });

  test('taking it off says that the home page shows none, and that registration is reached by its link', async () => {
    const open = { ...season, featured: true, state: 'registration_open' } as Season;
    const { words, fields } = sheetOf(
      await draw(WebsiteAsk, { season: open, shown: open, locale: 'en' }),
    );
    expect(words).toContain(t('season.ask.after.hide'));
    expect(words).toContain(t('season.ask.after.hideOpen'));
    expect(words).toContain(t('panel.question.nobody'));
    expect(fields).toContainEqual(['featured', 'false']);
    const closed = { ...open, state: 'preparation' } as Season;
    const later = sheetOf(await draw(WebsiteAsk, { season: closed, shown: closed, locale: 'en' }));
    expect(later.words).not.toContain(t('season.ask.after.hideOpen'));
  });
});

// ---------------------------------------------------------------------------------------------------------
// A campaign
// ---------------------------------------------------------------------------------------------------------

describe('sending a campaign', () => {
  const campaign = {
    id: '5eed0208-0002-4000-8000-0000000000a1',
    state: 'draft',
    version: 3,
    timeZone: 'Europe/Bucharest',
    subject: { en: 'What to bring', ro: 'Ce iei cu tine' },
    body: { en: 'Bring boots.', ro: 'Ia cizme.' },
  } as unknown as Campaign;
  const PATH = `/admin/campaigns/${campaign.id}`;
  const member = (locale: Locale, email: string | null, optedOut = false): AudienceMember =>
    ({ person: `person-${locale}-${email ?? 'none'}`, locale, email, optedOut }) as AudienceMember;
  const members = [
    member('en', 'a@example.org'),
    member('ro', 'b@example.org'),
    member('es', 'c@example.org'),
    member('es', 'd@example.org'),
    member('ro', 'e@example.org', true),
    member('ro', null),
  ];
  const props = {
    campaign,
    path: PATH,
    members,
    secrets: { team: false, names: [] as SecretName[] },
    locale: 'en',
    subject: 'What to bring',
  };

  test('says first that its words name a village still a secret, and goes back to change them', async () => {
    const names: SecretName[] = [
      { kind: 'place', name: 'Livada Veche', written: ['Livada Veche'] },
      { kind: 'leader', name: 'Radu Exemplu', written: ['Radu Exemplu'] },
    ];
    const sheet = sheetOf(
      await draw(
        SendStep,
        { ...props, secrets: { team: false, names } },
        { path: `${PATH}?ask=send` },
      ),
    );
    expect(sheet.words).toContain(
      `${t('secretWords.title.place', { names: 'Livada Veche' })}. ` +
        `${t('secretWords.title.leader', { names: 'Radu Exemplu' })}.`,
    );
    expect(sheet.words).toContain(t('campaign.send.yes'));
    expect(sheet.words).toContain(t('secretWords.change'));
  });

  test('for a team that is still a secret says why it does not go, and offers no send', async () => {
    const markup = await draw(
      SendStep,
      { ...props, members: [], secrets: { team: true, names: [] } },
      { path: `${PATH}?ask=send` },
    );
    expect(markup).toContain(t('campaign.refused.secret_team'));
    expect(markup).not.toContain('<dialog');
    expect(markup).not.toContain('<button');
  });

  test('asks once it is asked for, with how many get it, in which language, and who gets none', async () => {
    expect(await draw(SendStep, props, { path: PATH })).not.toContain('<dialog');
    const sheet = sheetOf(await draw(SendStep, props, { path: `${PATH}?ask=send` }));
    expect(sheet.words).toContain('Send “What to bring” to 4 people?');
    expect(sheet.words).toContain('Not translated (Spanish): 2 people get it in another language.');
    expect(sheet.words).not.toContain('(Romanian)');
    expect(sheet.words).toContain(t('panel.question.unreached', { who: '1' }));
    expect(sheet.words).toContain(t('campaign.send.stopped', { who: '1' }));
    expect(sheet.words).toContain(t('panel.question.sent'));
    expect(sheet.words).toContain(t('campaign.send.yes'));
    expect(sheet.fields).toEqual([
      ['action', 'schedule'],
      ['expected', '3'],
      ['at', ''],
      ['reaches', '4'],
    ]);
  });

  test('at a moment asks too: when it goes, that it can be taken back, and nothing it cannot say yet', async () => {
    const path = `${PATH}?ask=schedule&at=2027-06-01T09:00`;
    const markup = await draw(SendStep, props, { path });
    const sheet = sheetOf(markup);
    expect(sheet.words).toContain('Send “What to bring” to 4 people?');
    // The hour of the field, which is in the campaign's own zone.
    expect(sheet.words).toContain('It goes out at 1 Jun 2027, 09:00.');
    expect(sheet.words).toContain(t('campaign.button.schedule'));
    expect(sheet.words).not.toContain(t('campaign.send.yes'));
    expect(sheet.words).not.toContain(t('panel.question.sent'));
    expect(sheet.fields).toContainEqual(['at', '2027-06-01T09:00']);
    // Behind the question, and after "Not now", the field holds the moment that was chosen.
    expect(markup).toMatch(/<input[^>]*type="datetime-local"[^>]*value="2027-06-01T09:00"/);
    expect(sheet.back).toBe(`${PATH}?at=2027-06-01T09%3A00#send`);
  });

  test('an address that names no moment asks nothing', async () => {
    for (const at of ['', '&at=', '&at=tomorrow', '&at=2027-13-41T09:00', '&at=2027-06-01']) {
      const markup = await draw(SendStep, props, { path: `${PATH}?ask=schedule${at}` });
      expect(markup, at).not.toContain('<dialog');
    }
  });

  test('names a language inside the sentence as that language writes it', async () => {
    const { words } = sheetOf(
      await draw(SendStep, { ...props, locale: 'ro' }, { path: `${PATH}?ask=send` }),
    );
    expect(words).toContain('Fără traducere (spaniolă): 2 persoane îl primesc în altă limbă.');
  });

  test('of a message not written yet asks nothing: the sentence stands where the question would', async () => {
    const markup = await draw(
      SendStep,
      { ...props, subject: undefined },
      { path: `${PATH}?ask=send` },
    );
    expect(markup).not.toContain('<dialog');
    expect(markup).toMatch(/<p[^>]*role="alert"[^>]*id="question"/);
    expect(wordsOf(markup)).toContain(t('campaign.refused.incomplete'));
  });

  describe('goes out by the answer of the question alone', () => {
    const post = (form: Record<string, string>, path?: string): Promise<unknown> =>
      performCampaignAction(
        { query: () => Promise.reject(new Error('nothing is asked of the database')) },
        {
          id: campaign.id,
          form: new URLSearchParams({ action: 'schedule', expected: '3', ...form }),
          settings: {} as never,
          ...(path === undefined ? {} : { path }),
        },
      );
    beforeEach(() => {
      vi.resetAllMocks();
      vi.mocked(scheduleCampaign).mockResolvedValue({ recipients: 6, reachable: 4 });
      vi.mocked(checkSchedule).mockResolvedValue({ recipients: 6, reachable: 4 });
    });

    test('a post without a moment and without the answer is refused, and nothing is sent', async () => {
      for (const form of [{ at: '' }, {}, { at: '', confirm: 'no' }, { at: '', confirm: 'on' }]) {
        await expect(post(form as Record<string, string>)).rejects.toBeInstanceOf(CampaignError);
      }
      expect(scheduleCampaign).not.toHaveBeenCalled();
    });

    test('the answer sends it now, or at its moment', async () => {
      const yes = { confirm: 'yes', reaches: '4' };
      expect(await post({ at: '', ...yes })).toMatchObject({ done: 'send' });
      expect(vi.mocked(scheduleCampaign).mock.calls[0]?.[1]).toMatchObject({ at: null });
      expect(await post({ at: '2027-06-01T09:00', ...yes })).toMatchObject({ done: 'schedule' });
      expect(vi.mocked(scheduleCampaign).mock.calls[1]?.[1]).toMatchObject({
        at: '2027-06-01T09:00',
      });
    });

    test('a moment without the answer is checked as the act would be, and leads to the question', async () => {
      const at = '2027-06-01T09:00';
      const asks = { path: PATH, query: { ask: 'schedule', at }, fragment: 'question' };
      expect(await post({ at })).toEqual(asks);
      // On the page it was posted from.
      expect(await post({ at }, `${PATH}/preview`)).toEqual({ ...asks, path: `${PATH}/preview` });
      expect(vi.mocked(checkSchedule).mock.calls[0]?.[1]).toEqual({
        id: campaign.id,
        expected: 3,
        at,
      });
      vi.mocked(checkSchedule).mockRejectedValue(new CampaignError('invalid', ['at']));
      await expect(post({ at })).rejects.toBeInstanceOf(CampaignError);
      expect(scheduleCampaign).not.toHaveBeenCalled();
    });

    test('a draft sent from its own form is saved, checked and asked about, never sent', async () => {
      const at = '2027-06-01T09:00';
      const typed = { name: 'Boots', fallback: 'en' };
      expect(await post({ ...typed, action: 'save.schedule', at })).toEqual({
        done: 'save',
        path: PATH,
        query: { ask: 'schedule', at },
        fragment: 'question',
      });
      expect(saveCampaign).toHaveBeenCalledTimes(1);
      // At the version the save left.
      expect(vi.mocked(checkSchedule).mock.calls[0]?.[1]).toMatchObject({ expected: 4, at });
      expect(await post({ ...typed, action: 'save.send' })).toMatchObject({
        done: 'save',
        query: { ask: 'send' },
      });
      expect(scheduleCampaign).not.toHaveBeenCalled();
    });

    test('one that would reach another number than the question named is refused', async () => {
      for (const reaches of ['3', '5', '']) {
        await expect(post({ at: '', confirm: 'yes', reaches })).rejects.toMatchObject({
          code: 'stale',
        });
      }
      await expect(post({ at: '', confirm: 'yes' })).rejects.toMatchObject({ code: 'stale' });
    });
  });
});

// ---------------------------------------------------------------------------------------------------------
// The second step
// ---------------------------------------------------------------------------------------------------------

describe('the second step', () => {
  const held = (over: Partial<HeldForm> = {}): HeldForm => ({
    fields: new URLSearchParams({ action: 'grant', email: 'tia@example.org' }),
    asks: true,
    kept: true,
    ...over,
  });
  const NOW = Date.now();
  const locals = (form: HeldForm | undefined, recent = false): Record<string, unknown> => ({
    held: form,
    access: {
      session: {
        sub: 'user-example',
        signedInAt: NOW,
        ...(recent ? { authenticatedAt: NOW, acr: LOGTO_ACR.mfa, amr: ['mfa'] } : {}),
      },
    },
  });
  const asked = async (form: HeldForm | undefined): Promise<string> =>
    draw(
      SecondStep,
      { back: '/admin/roles?lang=en#grant', locale: 'en' },
      { locals: locals(form) },
    );

  test('asks with one button that leads to the step and back to the form, and holds no field for a code', async () => {
    const markup = await asked(held());
    const sheet = sheetOf(markup);
    expect(sheet.words).toContain(t('secondStep.title'));
    expect(sheet.words).toContain(t('secondStep.kept'));
    expect(sheet.words).toContain(t('secondStep.go'));
    expect(sheet.action).toBe(
      `/auth/step-up?returnTo=${encodeURIComponent('/admin/roles?lang=en#grant')}`,
    );
    // Nothing of the form is in the question: it is held on the server.
    expect(sheet.fields).toEqual([]);
    expect(markup).not.toContain('tia@example.org');
    expect(markup).not.toContain('<input');
    // "Not now" goes back to the form, which is drawn as it was typed.
    expect(markup).toMatch(/<a\b[^>]*href="\/admin\/roles\?lang=en#grant"/);
  });

  test('promises the text only when it is held, and says nothing of it when nothing was typed', async () => {
    const lost = wordsOf(await asked(held({ kept: false })));
    expect(lost).toContain(t('secondStep.notKept'));
    expect(lost).not.toContain(t('secondStep.kept'));
    const bare = wordsOf(
      await asked(held({ fields: new URLSearchParams({ action: 'revoke', id: 'one' }) })),
    );
    expect(bare).toContain(t('secondStep.title'));
    expect(bare).not.toContain(t('secondStep.kept'));
    expect(bare).not.toContain(t('secondStep.notKept'));
  });

  test('is not drawn on the way back, nor on any other request', async () => {
    expect(await asked(undefined)).not.toContain('<dialog');
    expect(await asked(held({ asks: false }))).not.toContain('<dialog');
  });

  test('after it the form says that nothing is saved yet; after "Not now" it says nothing', async () => {
    const line = async (form: HeldForm | undefined, recent: boolean): Promise<string> =>
      wordsOf(await draw(StepDone, { locale: 'en' }, { locals: locals(form, recent) }));
    const back = await line(held({ asks: false }), true);
    expect(back).toContain(t('secondStep.back'));
    expect(back).toContain(t('secondStep.again'));
    const bare = held({
      asks: false,
      fields: new URLSearchParams({ action: 'revoke', id: 'one' }),
    });
    expect(await line(bare, true)).toContain(t('secondStep.press'));
    expect(await line(held({ asks: false }), false)).toBe('');
    expect(await line(held(), true)).toBe('');
    expect(await line(undefined, true)).toBe('');
  });
});
