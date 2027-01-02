import { describe, expect, test } from 'vitest';

import {
  holesOf,
  isLocale,
  LOCALE_NAMES,
  LOCALES,
  MESSAGES,
  plural,
  translate,
  translator,
  type Locale,
  type MessageKey,
} from '../src/index.ts';

const KEYS = Object.keys(MESSAGES.en) as MessageKey[];

/**
 * Labels drawn as a button: 18 characters at most in every language (docs/plan/05-design.md §5; ruling 26
 * of docs/slices/P1-15.md). Every label drawn inside the `Button` component, as a button with the theme's
 * button classes, or as a capsule link (`rounded-full` with `min-h-target`) in the sources of apps/web
 * and of the packages, found by reading the components.
 */
const BUTTON_LABELS: MessageKey[] = [
  // The frame: the apply pill, the donate action, the way into the app, the page's editor, the settings, the menu
  // button and the sheet's close button.
  'shell.apply',
  'shell.donate',
  'shell.signIn',
  'shell.openApp',
  'shell.editPage',
  'shell.settings',
  'shell.menu',
  'shell.close',
  // The bar's links beside "Donate" (BAR_LINK of apps/web/src/components/looks.ts).
  'nav.rules',
  'pages.about.title',
  // The names of the pages that lead on, which nothing draws in the bar any more (docs/slices/P1-22.md, section 2).
  'nav.mission',
  'nav.about',
  'nav.resources',
  'nav.getInvolved',
  'nav.contact',
  'nav.calendar',
  // A page that is missing or failed (ErrorMessage.astro, ContentPage.astro).
  'error.home',
  // The home hero's main action of the season's state (HomeHero.astro).
  'home.action.signIn',
  'home.action.notify',
  'home.action.look',
  'home.action.applyFor',
  // The two forms of "Write to us": the send buttons, the thanks' way back and the added field.
  'contact.send',
  'proposal.send',
  'contact.thanks.again',
  'proposal.thanks.again',
  'proposal.phone.add',
  // The calendar's rows: the place on a map.
  'events.public.map',
  // The resources' filter capsules, the way to every season and a card's link capsule.
  'resources.public.allSeasons',
  'resources.public.allKinds',
  'resources.public.kind.lesson',
  'resources.public.kind.song',
  'resources.public.kind.planning',
  'resources.public.kind.game',
  'resources.public.kind.support_letter',
  'resources.public.toAllSeasons',
  'resources.public.link',
  'resources.public.open',
  'resources.public.download',
  // The season editor and the regions screen of app (docs/slices/P1-01.md, part 2, ruling 31).
  'season.button.new',
  'season.button.create',
  'season.button.save',
  'season.button.feature',
  'season.button.unfeature',
  'season.button.advanceOn',
  'season.button.advanceOff',
  'season.button.saveCost',
  'season.button.removeCost',
  'season.button.saveContact',
  'season.button.removeContact',
  'season.button.announced',
  'season.button.registration_open',
  'season.button.preparation',
  'season.button.in_mission',
  'season.button.thanks',
  'season.button.archived',
  'region.button.save',
  // docs/slices/P1-04.md, part 2 (ruling 38): the page editor's buttons.
  'content.button.save',
  'content.button.up',
  'content.button.down',
  'content.button.remove',
  'content.button.publish',
  'content.button.upload',
  // docs/slices/P1-23.md, section 4, and docs/slices/P1-22.md, 3.8: the place Website.
  'website.addPart',
  'website.add.card',
  'website.add.fact',
  'website.add.figure',
  'website.add.person',
  'website.add.question',
  'website.add.rule',
  'website.add.scene',
  'website.add.step',
  'website.again',
  'website.clash.keepTheirs',
  'website.clash.keepYours',
  'website.discard.button',
  'website.opening.remove',
  'website.opening.save',
  'website.opening.use',
  'website.opening.useNow',
  'website.opening.write',
  'website.restore.button',
  'website.restore.do',
  'website.restore.keep',
  'website.see',
  'website.toFields',
  'website.toPage',
  'website.unschedule',
  // docs/slices/P1-23.md, section 5: Access, with the role editor and whoever stands in.
  'access.give',
  'access.saveDay',
  'access.takeBack',
  'access.standsIn.end',
  'access.lone.add',
  'access.seasonSettings',
  'roles.button.cancelInvitation',
  'roles.button.resendInvitation',
  'roleDefs.button.add',
  'roleDefs.button.save',
  'roleDefs.stale.link',
  'delegations.button.delegate',
  // The question of the second step, and the campaign's button with the one of its question.
  'secondStep.go',
  'campaign.button.send',
  'account.secondFactor.action',
  'account.secondFactor.failed.signIn',
  // docs/slices/P1-23.md, section 4: Materials for the office.
  'materials.add',
  'materials.allYears',
  'materials.thisSeason',
  'materials.print',
  'materials.showAll',
  'materials.putIn',
  'materials.useLink',
  'materials.useFile',
  'materials.addFile',
  'materials.addLink',
  'materials.replace',
  'materials.change',
  'materials.write',
  'materials.save',
  'materials.kept',
  'materials.everySeason',
  'materials.back',
  'resources.admin.button.up',
  'resources.admin.button.down',
  'resources.setlist.remove',
  'resources.admin.button.link',
  'resources.admin.button.upload',
  'resources.admin.button.removePdf',
  'resources.admin.button.removeLink',
  'resources.admin.button.publish',
  'resources.admin.button.unpublish',
  'resources.admin.button.delete',
  'resources.admin.button.lyrics',
  'resources.admin.button.removeLyrics',
  'resources.admin.button.uploadAudio',
  'resources.admin.button.removeAudio',
  'resources.admin.button.video',
  'inbox.button.close',
  'inbox.button.reopen',
  'inbox.button.spam',
  'inbox.button.notSpam',
  'inbox.button.reply',
  'inbox.button.replyClose',
  'questions.button.open-draft',
  'questions.button.choose',
  'questions.button.add',
  'questions.button.save',
  'questions.button.up',
  'questions.button.down',
  'questions.button.remove',
  'questions.button.discard',
  'questions.button.publish',
  'questions.button.check',
  'applyPage.seasons',
  'applicationPage.own',
  'applicationPage.own.apply',
  'applicationPage.site',
  'applyOne.send',
  'applyOne.code.confirm',
  'applyOne.enter.send',
  'door.continue',
  'door.step.act',
  'applyOne.account.title',
  'applyOne.edit',
  'applicationPage.title',
  'applicationPage.continue',
  'applicationPage.guardian.ask',
  'applicationPage.guardian.fill',
  'applicationPage.guardian.change',
  'applicationPage.dates.calendar',
  'applicationPage.withdraw',
  'applicationPage.withdraw.confirm',
  'applicationPage.withdraw.keep',
  'refusedPage.home',
  'refusedPage.account',
  'refusedPage.secondFactor.link',
  'refusedPage.recent.link',
  'applyPage.button.save',
  'applyPage.button.cancel',
  'applyFile.page.back',
  // docs/slices/P1-23.md, section 5: the acts of a row of a list (components/lists), and the buttons that add one.
  'lists.add',
  'lists.archive',
  'lists.restore',
  'lists.remove',
  'lists.up',
  'lists.down',
  'places.add',
  'subjects.add',
  'kinds.add',
  'kinds.hide',
  'kinds.show',
  // docs/slices/P1-21.md: the Share button, and the two buttons of the season's photographs.
  'share.action',
  'season.pictures.use',
  'season.pictures.remove',
  // docs/slices/P1-22.md: the way back in the line of what was done (DoneLine.astro).
  'panel.undo',
  // docs/slices/P1-22.md, 3.7: a survey, its strip and its sheets, and the page of whoever answers it.
  'survey.list.new',
  'survey.list.open',
  'survey.button.create',
  'survey.button.save',
  'survey.button.close',
  'survey.button.remove',
  'survey.button.change',
  'survey.button.add',
  'survey.button.undo',
  'survey.button.see',
  'survey.button.send.other',
  'survey.button.remindAll.other',
  'survey.button.move',
  'survey.button.closeNow',
  'survey.button.removeDraft',
  'survey.own.save',
  'survey.own.send',
  // Not listed, on purpose (P-243): a card's file capsule, `resources.public.pdf`. It names the kind of
  // file and two values, a language and a size, and runs to about 23 characters at its widest
  // ("PDF in Romanian, 999 kB"); it wraps inside the card rather than being cut.
];

/**
 * The texts a hole of a button label takes in a language: the label is measured with each hole filled by
 * the longest of them, as the page draws it at its widest.
 */
const HOLE_TEXTS: Readonly<Record<string, (locale: Locale) => string[]>> = {
  // How many people a survey is sent to, or are reminded of it (SurveyStrip.astro).
  count: () => ['999'],
  // The season's year, four digits (HomeHero.astro's apply action).
  year: () => ['2027'],
  // A resource item's language, named in the page's language (ResourceCard.astro).
  language: (locale) =>
    LOCALES.map((other) => MESSAGES[locale][`resources.public.language.${other}`] ?? ''),
};

/** The label of `key` in `locale` with each hole filled by the longest text it takes. */
function drawnLabel(locale: Locale, key: MessageKey): string {
  return (MESSAGES[locale][key] ?? '').replace(/\{(\w+)\}/g, (hole, name: string) => {
    const texts = HOLE_TEXTS[name]?.(locale);
    if (texts === undefined) throw new Error(`no texts for the hole ${hole} of ${key}`);
    return texts.reduce((longest, text) => (text.length > longest.length ? text : longest), '');
  });
}

/**
 * Keys whose text is the same word in English and in another language, each with the reason it is
 * (docs/slices/P1-15.md, decision 2). Any other text equal to English is a translation still owed.
 */
const SAME_AS_ENGLISH: Partial<Record<'ro' | 'es', Partial<Record<MessageKey, string>>>> = {
  ro: {
    'rates.unit': 'The text is a sum in figures, with the codes of its currencies.',
    'rates.from': 'The text holds only its holes, where a rate comes from and its day.',
    'nav.contact': 'Romanian names the contact page "Contact", the same word as English.',
    'home.countdown.minutesShort': 'Romanian shortens minutes to "min", as English does.',
    'home.countdown.secondsShort': 'Romanian shortens seconds to "sec", as English does.',
    'applications.export.xlsx':
      'The name of a program and of a file format, the same in every language.',
    'applications.export.csv': 'The name of a file format, CSV, is the same in every language.',
    'finance.export.format.csv': 'The name of a file format, CSV, is the same in every language.',
    'finance.export.format.xlsx':
      'The name of a program and of a file format, the same in every language.',
    'panel.page.resource': 'Romanian says "Material", as English does.',
    'portal.page.resource': 'Romanian says "Material", as English does.',
    'finance.board.total': 'The word for a sum of sums is "total" in every language.',
    'home.evergreen.headline':
      "The evergreen headline is the organisation's name in every language (P1-06, decision 25).",
    'footer.instagram':
      "The footer's link is named by the network's own name (P1-15, decision 16).",
    'footer.facebook': "The footer's link is named by the network's own name (P1-15, decision 16).",
    'content.page.contact': 'Romanian names the contact page "Contact", as nav.contact does.',
    'content.field.text': 'The Romanian word for a text is "Text", as in English.',
    'content.field.body':
      'The body of a rich text is named "Text" in Romanian, the word English uses.',
    'content.field.link': 'Romanian names a link "Link", as resources.public.link does.',
    'content.left.block': 'The text holds only its holes, the type and the key of a block.',
    'account.secondFactor.item': 'The text holds only its holes, a role and its place.',
    'roles.role.director': 'The Romanian name of the role is "Director", as in English.',
    'inbox.status.spam': 'Romanian names unwanted mail "Spam", as in English.',
    'panel.page.export': 'Romanian says "Export", as English does.',
    'panel.page.moneyExport': 'Romanian says "Export", as English does.',
    'panel.tab.calendar': 'Romanian says "Calendar", as English does.',
    'access.area.calendar': 'Romanian says "Calendar", as English does.',
    'access.area.short.calendar': 'Romanian says "calendar", as English does.',
    'access.part.calendar': 'Romanian says "calendar", as English does.',
    'access.area.short.server': 'Romanian says "server", as English does.',
    'access.part.server': 'Romanian says "server", as English does.',
    'invite.email': 'Romanian says "Email", as English does.',
    'you.tell.email': 'Romanian says "Email", as English does.',
    'inbox.message.spamBy': 'The text holds only its holes, a name and a time.',
    'message.sent.whenAlone': 'The text holds only its holes, a time and a way.',
    'applicationPage.dates.event': 'The text holds only its holes, a season and one of its dates.',
    'applyOne.field.email':
      'Romanian names an email address "Email", as the rest of the form does.',
    'trip.tshirts.total': 'The Romanian word for a sum of counts is "Total", as in English.',
    'campaign.field.body': 'The Romanian word for a text is "Text", as in English.',
    'announcement.field.body': 'The Romanian word for a text is "Text", as in English.',
    'email.season.announcement.heading': "The heading is the announcement's own title, a hole.",
    'newsletter.notice.announced.heading': "The heading is the season's name, a variable.",
    'events.online': 'Romanian writes a meeting held on line "Online".',
    'events.time': 'The text holds only its holes, an hour and its zone.',
    'events.link.app': 'The Romanian name of the program is "Calendar", as in English.',
    'events.link.google': 'A calendar is named by its own name (P1-24, section 6).',
    'events.link.outlook': 'A calendar is named by its own name (P1-24, section 6).',
    'events.link.table.apple': 'The devices are named by their own names (P1-24, section 6).',
    'events.link.table.others': 'The calendars are named by their own names (P1-24, section 6).',
    'content.type.rich_text': 'Romanian has the same word for a text.',
    'questions.card.heading': 'The text holds only its holes, a place and a type of question.',
    'season.tab.title': 'The text holds only its holes, a season and one of its pages.',
    'everyone.invite.left': 'The text holds only its holes, a name and why no email goes to it.',
    'season.settings.line': 'The text holds only its holes, a state and how many are coming.',
    'resources.admin.item.pdf': 'The name of a file format, PDF, is the same in every language.',
    'materials.count.document.one': 'Romanian has the same word for one document.',
    'notifications.service.mozilla': 'A browser is named by its own name (P2-12).',
    'showcase.source.instagram': 'A network is named by its own name (P2-09).',
    'showcase.source.facebook': 'A network is named by its own name (P2-09).',

    'showcase.consent.online': 'Romanian says "online", as English does.',
    'portal.tab.chat': 'Romanian names the chat "Chat", as English does (P2-14).',
    'chat.portal.title': 'Romanian names the chat "Chat", as English does (P2-14).',
    'panel.page.chat': 'Romanian names the chat "Chat", as English does (P2-14).',
    'server.part.chat': 'Romanian names the chat "Chat", as English does (P2-14).',
    'panel.section.server': 'Romanian says "Server", as English does.',
    'server.accounts.active.few':
      'The Romanian word for accounts in use is "active", as in English.',
    'server.accounts.active.other':
      'The Romanian word for accounts in use is "active", as in English.',
    'templates.editor.nav.key': 'Romanian says "Email", as English does.',
    'templates.editor.level.default': 'Romanian says "Standard", as English does.',
    'templates.editor.missing.texts.one': 'The Romanian word for a text is "Text", as in English.',
    'email.survey.invitation.heading': "The heading is the survey's own title, a hole (P3-07).",
    'email.survey.reminder.heading': "The heading is the survey's own title, a hole (P3-07).",
    'survey.results.question': 'The text holds only its holes, a number and a question (P3-07).',
    'teams.team.speak': 'The text holds only its holes, a language and a number (P1-23).',
    'share.format.link': 'Romanian names a link "Link", as resources.public.link does (P1-21).',
    'share.format.story': 'Romanian names a story "Story", as the networks do (P1-21).',
  },
  es: {
    'rates.unit': 'The text is a sum in figures, with the codes of its currencies.',
    'rates.from': 'The text holds only its holes, where a rate comes from and its day.',
    'home.countdown.minutesShort': 'Spanish shortens minutos to "min", as English does.',
    'home.evergreen.headline':
      "The evergreen headline is the organisation's name in every language (P1-06, decision 25).",
    'forms.no': 'The Spanish answer "No" is written as the English one.',
    'applications.export.xlsx':
      'The name of a program and of a file format, the same in every language.',
    'applications.export.csv': 'The name of a file format, CSV, is the same in every language.',
    'finance.export.format.csv': 'The name of a file format, CSV, is the same in every language.',
    'finance.export.format.xlsx':
      'The name of a program and of a file format, the same in every language.',
    'panel.page.resource': 'Spanish says "Material", as English does.',
    'portal.page.resource': 'Spanish says "Material", as English does.',
    'finance.board.total': 'The word for a sum of sums is "total" in every language.',
    'finance.conversion.provisional': 'The Spanish word is "Provisional", as in English.',
    'content.left.block': 'The text holds only its holes, the type and the key of a block.',
    'account.secondFactor.item': 'The text holds only its holes, a role and its place.',
    'roles.role.director': 'The Spanish name of the role is "Director", as in English.',
    'inbox.status.spam': 'Spanish names unwanted mail "Spam", as in English.',
    'applications.group.pastor': 'Spanish says "Pastor", as English does.',
    'inbox.message.spamBy': 'The text holds only its holes, a name and a time.',
    'message.sent.whenAlone': 'The text holds only its holes, a time and a way.',
    'applicationPage.dates.event': 'The text holds only its holes, a season and one of its dates.',
    'subjects.roles': 'The Spanish word for roles is "Roles", as in English.',
    'roles.title': 'The Spanish word for roles is "Roles", as in English.',
    'access.cell.no': 'Spanish says "No", as English does.',
    'footer.instagram':
      "The footer's link is named by the network's own name (P1-15, decision 16).",
    'footer.facebook': "The footer's link is named by the network's own name (P1-15, decision 16).",
    'trip.tshirts.total': 'The Spanish word for a sum of counts is "Total", as in English.',
    'campaign.audience.roles': 'The Spanish word for roles is "Roles", as in English.',
    'email.season.announcement.heading': "The heading is the announcement's own title, a hole.",
    'newsletter.notice.announced.heading': "The heading is the season's name, a variable.",
    'events.time': 'The text holds only its holes, an hour and its zone.',
    'events.link.google': 'A calendar is named by its own name (P1-24, section 6).',
    'events.link.outlook': 'A calendar is named by its own name (P1-24, section 6).',
    'events.link.table.apple': 'The devices are named by their own names (P1-24, section 6).',
    'events.link.table.others': 'The calendars are named by their own names (P1-24, section 6).',
    'questions.card.heading': 'The text holds only its holes, a place and a type of question.',
    'season.tab.title': 'The text holds only its holes, a season and one of its pages.',
    'everyone.invite.left': 'The text holds only its holes, a name and why no email goes to it.',
    'season.settings.line': 'The text holds only its holes, a state and how many are coming.',
    'resources.admin.item.pdf': 'The name of a file format, PDF, is the same in every language.',
    'notifications.service.mozilla': 'A browser is named by its own name (P2-12).',
    'showcase.source.instagram': 'A network is named by its own name (P2-09).',
    'showcase.source.facebook': 'A network is named by its own name (P2-09).',

    'portal.tab.chat': 'Spanish names the chat "Chat", as English does (P2-14).',
    'chat.portal.title': 'Spanish names the chat "Chat", as English does (P2-14).',
    'panel.page.chat': 'Spanish names the chat "Chat", as English does (P2-14).',
    'server.part.chat': 'Spanish names the chat "Chat", as English does (P2-14).',
    'email.survey.invitation.heading': "The heading is the survey's own title, a hole (P3-07).",
    'email.survey.reminder.heading': "The heading is the survey's own title, a hole (P3-07).",
    'survey.results.question': 'The text holds only its holes, a number and a question (P3-07).',
    'teams.team.speak': 'The text holds only its holes, a language and a number (P1-23).',
  },
};

/** The plural forms a counted text has in every language (P1-06, decision 25). */
const PLURAL_FORMS = ['one', 'few', 'other'] as const;

describe('the languages', () => {
  test('are English, Romanian and Spanish, each with the name it calls itself', () => {
    expect([...LOCALES]).toEqual(['en', 'ro', 'es']);
    expect(LOCALE_NAMES).toEqual({ en: 'English', ro: 'Română', es: 'Español' });
  });

  test('are told from other values', () => {
    expect(isLocale('ro')).toBe(true);
    expect(isLocale('RO')).toBe(false);
    expect(isLocale('fr')).toBe(false);
    expect(isLocale('')).toBe(false);
    expect(isLocale(null)).toBe(false);
    expect(isLocale(['ro'])).toBe(false);
  });
});

describe('the messages', () => {
  test('have the same keys in the three languages', () => {
    for (const locale of LOCALES) {
      expect(Object.keys(MESSAGES[locale]).sort(), locale).toEqual([...KEYS].sort());
    }
  });

  test('have a text for every key, without space at either end', () => {
    for (const locale of LOCALES) {
      for (const key of KEYS) {
        const text = MESSAGES[locale][key] ?? '';
        expect(text.length, `${locale} ${key}`).toBeGreaterThan(0);
        expect(text, `${locale} ${key}`).toBe(text.trim());
      }
    }
  });

  test('have the same holes in the three languages', () => {
    for (const key of KEYS) {
      for (const locale of LOCALES) {
        expect(holesOf(MESSAGES[locale][key] ?? ''), `${locale} ${key}`).toEqual(
          holesOf(MESSAGES.en[key] ?? ''),
        );
      }
    }
  });

  test('keep a button label to 18 characters in every language', () => {
    const over: string[] = [];
    for (const locale of LOCALES) {
      for (const key of BUTTON_LABELS) {
        const label = drawnLabel(locale, key);
        if (label.length > 18) over.push(`${locale} ${key}: ${label}`);
      }
    }
    expect(over).toEqual([]);
  });

  test('are translated: a text equals the English one only where the word is the same', () => {
    for (const locale of ['ro', 'es'] as const) {
      const same = KEYS.filter((key) => MESSAGES[locale][key] === MESSAGES.en[key]).sort();
      expect(same, locale).toEqual(Object.keys(SAME_AS_ENGLISH[locale] ?? {}).sort());
    }
  });

  test('give each text kept equal to English a reason', () => {
    for (const locale of ['ro', 'es'] as const) {
      for (const [key, reason] of Object.entries(SAME_AS_ENGLISH[locale] ?? {})) {
        expect(reason.trim().length, `${locale} ${key}`).toBeGreaterThan(0);
      }
    }
  });

  test('have every plural form in every language for each counted text', () => {
    // The option "one" of a list of the application is an answer, not a count (docs/slices/P1-19.md).
    const bases = KEYS.filter(
      (key) => key.endsWith('.one') && !key.startsWith('apply.option.'),
    ).map((key) => key.slice(0, -4));
    expect(bases.length).toBeGreaterThan(0);
    for (const locale of LOCALES) {
      const keys = new Set(Object.keys(MESSAGES[locale]));
      for (const base of bases) {
        for (const form of PLURAL_FORMS) {
          expect(keys.has(`${base}.${form}`), `${locale} ${base}.${form}`).toBe(true);
        }
      }
    }
  });
});

describe('translate', () => {
  test('gives the text of the language', () => {
    expect(translate('en', 'shell.menu')).toBe('Menu');
    expect(translate('ro', 'shell.menu')).toBe('Meniu');
    expect(translate('es', 'shell.menu')).toBe('Menú');
  });

  test('fills the holes of a text and leaves one without a value as written', () => {
    expect(translate('ro', 'shell.home', { organisation: 'Harvest Road' })).toBe(
      'Harvest Road, pagina principală',
    );
    expect(translate('en', 'shell.home')).toBe('{organisation}, home page');
  });

  test('does not read a value as a pattern', () => {
    expect(translate('en', 'shell.home', { organisation: '$& {x} $1' })).toBe(
      '$& {x} $1, home page',
    );
  });

  test('falls back to English for a key a language lacks', () => {
    const kept = MESSAGES.ro['shell.menu'];
    delete MESSAGES.ro['shell.menu'];
    try {
      expect(translate('ro', 'shell.menu')).toBe('Menu');
    } finally {
      if (kept !== undefined) MESSAGES.ro['shell.menu'] = kept;
    }
    expect(translate('ro', 'shell.menu')).toBe('Meniu');
  });

  test('the people without a team are counted by the forms of the language, one person among them', () => {
    const waiting = (count: number) =>
      translate('ro', plural('ro', 'teams.open.waiting', count), { count: String(count) });
    expect(waiting(1)).toBe('1 persoană nu are echipă');
    expect(waiting(5)).toBe('5 persoane nu au echipă');
    expect(waiting(38)).toBe('38 de persoane nu au echipă');
  });

  test('is bound to one language by translator', () => {
    const t = translator('es');
    expect(t('shell.close')).toBe('Cerrar');
    expect(t('shell.home', { organisation: 'Harvest Road' })).toBe(
      'Harvest Road, página principal',
    );
  });
});

describe('holesOf', () => {
  test('names the holes of a text in order of name', () => {
    expect(holesOf('{b} and {a}, then {a}')).toEqual(['a', 'a', 'b']);
    expect(holesOf('no holes { here }')).toEqual([]);
  });
});
