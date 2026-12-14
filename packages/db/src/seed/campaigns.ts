/**
 * The invented campaigns, announcements and newsletter subscribers of the seed (docs/slices/P2-08.md, choice
 * 11): a welcome campaign sent to the twelve people of the teams of the featured season, a final logistics one
 * scheduled for the summer with its twelve recipients waiting, a draft for the West region, the newsletter's
 * notice of the season's announcement sent to the three subscribers of October, and the notice of the East's
 * regional meeting sent to the four of December (docs/slices/P4-07.md); two announcements of
 * the featured season, one of them emailed; four subscribers of the newsletter, one who left and one from the
 * box who has not confirmed (docs/slices/P1-S3.md). Everyone is
 * named Example, every address is at example.org.
 *
 * The ids of the season, its regions, its Coordinator Sam and the twelve are the ones data.ts and teams.ts give
 * them; this module repeats them as text so that it imports neither. The rows carry fixed moments of December
 * 2026 and of the summer of 2027.
 */
import type {
  announcement,
  campaign,
  campaignRecipient,
  newsletterSubscription,
} from '../schema.ts';

export type SeedSubscription = typeof newsletterSubscription.$inferInsert & { id: string };
export type SeedCampaign = typeof campaign.$inferInsert & { id: string };
export type SeedCampaignRecipient = typeof campaignRecipient.$inferInsert & { id: string };
export type SeedAnnouncement = typeof announcement.$inferInsert & { id: string };

/** What the campaigns of the seed add, in the order `seed.ts` writes it. */
export interface SeedCampaigns {
  subscriptions: readonly SeedSubscription[];
  campaigns: readonly SeedCampaign[];
  recipients: readonly SeedCampaignRecipient[];
  announcements: readonly SeedAnnouncement[];
}

/** The featured season, its regions and Sam its Coordinator, as data.ts has them. */
const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const WEST = '5eed0006-0000-4000-8000-000000000002';
const SAM = '5eed0001-0000-4000-8000-000000000004';

/** An id of this module: `5eed0208` (the slice), the kind of row, and its number. */
function id(kind: string, number: number): string {
  return `5eed0208-${kind}-4000-8000-${String(number).padStart(12, '0')}`;
}

/** The twelve people of the teams (teams.ts): their number, given name, language and region key. */
const TWELVE: readonly (readonly [number, string, 'en' | 'ro' | 'es', string])[] = [
  [1, 'Nadia', 'ro', 'east'],
  [2, 'Iris', 'ro', 'east'],
  [3, 'Tomas', 'es', 'west'],
  [4, 'Vera', 'es', 'west'],
  [5, 'Petru', 'ro', 'east'],
  [6, 'Radu', 'ro', 'east'],
  [7, 'Sara', 'en', 'americas'],
  [8, 'Tudor', 'ro', 'east'],
  [9, 'Ilinca', 'ro', 'east'],
  [10, 'Victor', 'ro', 'east'],
  [11, 'Carmen', 'es', 'west'],
  [12, 'Lina', 'en', 'americas'],
];

function teamPerson(number: number): string {
  return `5eed0203-0001-4000-8000-${String(number).padStart(12, '0')}`;
}

const WELCOME = id('0002', 1);
const LOGISTICS = id('0002', 2);
const WEST_DRAFT = id('0002', 3);
const NOTICE = id('0002', 4);
const NOTICE_AT = new Date('2026-10-15T09:00:00.000Z');
// The notice of the East's regional meeting (docs/slices/P4-07.md, choice 9), asked from the event's page.
const EVENT_NOTICE = id('0002', 5);
const EVENT_NOTICE_AT = new Date('2026-12-10T09:00:00.000Z');
const REGIONAL_MEETING = '5eed0207-0001-4000-8000-000000000003';

const CREATED_AT = new Date('2026-12-01T09:00:00.000Z');
const SENT_AT = new Date('2026-12-03T08:00:00.000Z');
const LOGISTICS_AT = new Date('2027-07-01T07:00:00.000Z');

export const SEED_SUBSCRIPTIONS: readonly SeedSubscription[] = [
  {
    id: id('0001', 1),
    email: 'friend.example@example.org',
    locale: 'en',
    source: 'box',
    consentRef: 'text:consent.newsletter.text@0000000000000001',
    confirmedAt: new Date('2026-11-20T10:00:00.000Z'),
    createdAt: new Date('2026-11-20T09:58:00.000Z'),
  },
  {
    id: id('0001', 2),
    email: 'maria.example@example.org',
    locale: 'ro',
    source: 'box',
    consentRef: 'text:consent.newsletter.text@0000000000000001',
    confirmedAt: new Date('2026-11-28T18:30:00.000Z'),
    createdAt: new Date('2026-11-28T18:27:00.000Z'),
  },
  {
    id: id('0001', 3),
    email: 'lucia.example@example.org',
    locale: 'es',
    source: 'box',
    consentRef: 'text:consent.newsletter.text@0000000000000001',
    confirmedAt: new Date('2026-12-02T07:15:00.000Z'),
    createdAt: new Date('2026-12-02T07:11:00.000Z'),
  },
  // Sara ticked the box when she applied (teams.ts): her verified address.
  {
    id: id('0001', 4),
    email: 'sara.example@example.org',
    locale: 'en',
    source: 'application',
    personId: teamPerson(7),
    consentRef: 'text:consent.newsletter.text@0000000000000001',
    confirmedAt: new Date('2026-11-15T10:00:00.000Z'),
    createdAt: new Date('2026-11-15T10:00:00.000Z'),
  },
  {
    id: id('0001', 5),
    email: 'former.example@example.org',
    locale: 'en',
    source: 'box',
    consentRef: 'text:consent.newsletter.text@0000000000000001',
    confirmedAt: new Date('2026-10-01T10:00:00.000Z'),
    unsubscribedAt: new Date('2026-11-10T10:00:00.000Z'),
    createdAt: new Date('2026-10-01T09:55:00.000Z'),
  },
  // docs/slices/P1-S3.md: an address from the box that has not pressed its link yet, which holds no link any
  // seed knows; it counts for nothing until it is confirmed.
  {
    id: id('0001', 6),
    email: 'waiting.example@example.org',
    locale: 'es',
    source: 'box',
    consentRef: 'text:newsletter.consent@1',
    requestedAt: new Date('2026-12-11T17:40:00.000Z'),
    createdAt: new Date('2026-12-11T17:40:00.000Z'),
  },
];

const WELCOME_SUBJECT = {
  en: 'Welcome to {season.name}',
  ro: 'Bun venit la {season.name}',
  es: 'Bienvenido a {season.name}',
};

const WELCOME_BODY = {
  en: 'Hello {name},\n\nWelcome to {season.name}! We are glad you will serve with us.\n\nTraining day: {season.training_day.weekday}, {season.training_day}, at {season.training_venue}.\n\nStart with the lessons at {link.lessons} and the songs at {link.songs}. Your portal is at {link.portal}.',
  ro: 'Salut, {name}!\n\nBun venit la {season.name}! Ne bucurăm că vei sluji alături de noi.\n\nZiua de instruire: {season.training_day.weekday}, {season.training_day}, la {season.training_venue}.\n\nÎncepe cu lecțiile de la {link.lessons} și cântecele de la {link.songs}. Portalul tău este la {link.portal}.',
  es: 'Hola, {name}:\n\n¡Bienvenido a {season.name}! Nos alegra que sirvas con nosotros.\n\nDía de formación: {season.training_day.weekday}, {season.training_day}, en {season.training_venue}.\n\nEmpieza por las lecciones en {link.lessons} y las canciones en {link.songs}. Tu portal está en {link.portal}.',
};

const LOGISTICS_SUBJECT = {
  en: '{season.name}: the last details before we leave',
  ro: '{season.name}: ultimele detalii înainte de plecare',
  es: '{season.name}: los últimos detalles antes de salir',
};

const LOGISTICS_BODY = {
  en: 'Hello {name},\n\n{season.name} starts on {season.start.weekday}, {season.start}, at {season.start_hour}.\n\nBring your Bible, the materials of your lessons ({link.lessons}) and the song sheets ({link.songs}). The packing list is at {link.rules}.\n\nContribution for your region: {cost}.',
  ro: 'Salut, {name}!\n\n{season.name} începe {season.start.weekday}, {season.start}, la ora {season.start_hour}.\n\nAdu Biblia, materialele lecțiilor tale ({link.lessons}) și foile cu cântece ({link.songs}). Lista de bagaj este la {link.rules}.\n\nContribuția pentru regiunea ta: {cost}.',
  es: 'Hola, {name}:\n\n{season.name} empieza el {season.start.weekday}, {season.start}, a las {season.start_hour}.\n\nTrae tu Biblia, los materiales de tus lecciones ({link.lessons}) y las hojas de canciones ({link.songs}). La lista de equipaje está en {link.rules}.\n\nContribución para tu región: {cost}.',
};

export const SEED_CAMPAIGNS: readonly SeedCampaign[] = [
  {
    id: WELCOME,
    name: 'Welcome to the summer camps',
    seasonId: SUMMER_CAMPS,
    audience: { seasons: [SUMMER_CAMPS], statuses: ['accepted'] },
    subject: WELCOME_SUBJECT,
    body: WELCOME_BODY,
    fallbackLocale: 'en',
    starter: 'welcome',
    state: 'sent',
    scheduledAt: SENT_AT,
    scheduledBy: SAM,
    startedAt: SENT_AT,
    sentAt: new Date('2026-12-03T08:01:00.000Z'),
    recipients: TWELVE.length,
    tests: 2,
    createdBy: SAM,
    version: 4,
    createdAt: CREATED_AT,
    updatedAt: SENT_AT,
  },
  {
    id: LOGISTICS,
    name: 'Final logistics',
    seasonId: SUMMER_CAMPS,
    audience: { seasons: [SUMMER_CAMPS], statuses: ['accepted'] },
    subject: LOGISTICS_SUBJECT,
    body: LOGISTICS_BODY,
    fallbackLocale: 'en',
    starter: 'logistics',
    state: 'scheduled',
    scheduledAt: LOGISTICS_AT,
    scheduledBy: SAM,
    recipients: TWELVE.length,
    createdBy: SAM,
    version: 3,
    createdAt: new Date('2026-12-08T09:00:00.000Z'),
    updatedAt: new Date('2026-12-08T09:30:00.000Z'),
  },
  {
    id: WEST_DRAFT,
    name: 'West: travelling together',
    seasonId: SUMMER_CAMPS,
    regionId: WEST,
    audience: { seasons: [SUMMER_CAMPS], statuses: ['accepted'] },
    subject: {
      en: 'Travelling together to {season.name}',
      es: 'Viajamos juntos a {season.name}',
    },
    body: {
      en: 'Hello {name},\n\nThe people of the West region travel together on {season.start}. Reply in the portal ({link.portal}) if you need a seat.',
      es: 'Hola, {name}:\n\nLas personas de la región Oeste viajamos juntas el {season.start}. Responde en el portal ({link.portal}) si necesitas plaza.',
    },
    fallbackLocale: 'en',
    state: 'draft',
    createdBy: SAM,
    version: 2,
    createdAt: new Date('2026-12-10T09:00:00.000Z'),
    updatedAt: new Date('2026-12-10T09:20:00.000Z'),
  },
  // The notice Sam's move of the season to `announced` asked for (docs/slices/P2-08.md, choice 6).
  {
    id: NOTICE,
    kind: 'newsletter',
    name: 'announced',
    seasonId: SUMMER_CAMPS,
    notice: 'announced',
    state: 'sent',
    scheduledAt: NOTICE_AT,
    scheduledBy: SAM,
    startedAt: NOTICE_AT,
    sentAt: new Date('2026-10-15T09:01:00.000Z'),
    recipients: 3,
    createdBy: SAM,
    createdAt: NOTICE_AT,
    updatedAt: new Date('2026-10-15T09:01:00.000Z'),
  },
  {
    id: EVENT_NOTICE,
    kind: 'newsletter',
    name: 'event',
    notice: 'event',
    eventId: REGIONAL_MEETING,
    state: 'sent',
    scheduledAt: EVENT_NOTICE_AT,
    scheduledBy: SAM,
    startedAt: EVENT_NOTICE_AT,
    sentAt: new Date('2026-12-10T09:01:00.000Z'),
    recipients: 4,
    createdBy: SAM,
    createdAt: EVENT_NOTICE_AT,
    updatedAt: new Date('2026-12-10T09:01:00.000Z'),
  },
];

export const SEED_CAMPAIGN_RECIPIENTS: readonly SeedCampaignRecipient[] = [
  ...TWELVE.map(([number, given, locale, region]) => ({
    id: id('0003', number),
    campaignId: WELCOME,
    personId: teamPerson(number),
    email: `${given.toLowerCase()}.example@example.org`,
    locale,
    regionKey: region,
    givenName: given,
    state: 'queued',
    // The outbox's row is removed once sent (docs/slices/P0-08.md): the id stays, as the history's does.
    outboxId: id('0004', number),
    createdAt: SENT_AT,
    queuedAt: new Date('2026-12-03T08:01:00.000Z'),
  })),
  ...TWELVE.map(([number, given, locale, region]) => ({
    id: id('0003', 100 + number),
    campaignId: LOGISTICS,
    personId: teamPerson(number),
    email: `${given.toLowerCase()}.example@example.org`,
    locale,
    regionKey: region,
    givenName: given,
    state: 'waiting',
    createdAt: new Date('2026-12-08T09:30:00.000Z'),
  })),
];

/** The three who subscribed by the middle of October: the box's first two and the one who left later. */
const OCTOBER: readonly (readonly [number, string, 'en' | 'ro' | 'es'])[] = [
  [1, 'friend.example@example.org', 'en'],
  [2, 'maria.example@example.org', 'ro'],
  [5, 'former.example@example.org', 'en'],
];

export const SEED_NOTICE_RECIPIENTS: readonly SeedCampaignRecipient[] = OCTOBER.map(
  ([number, email, locale]) => ({
    id: id('0003', 200 + number),
    campaignId: NOTICE,
    subscriptionId: id('0001', number),
    email,
    locale,
    state: 'queued',
    outboxId: id('0004', 200 + number),
    createdAt: NOTICE_AT,
    queuedAt: new Date('2026-10-15T09:01:00.000Z'),
  }),
);

/** The four confirmed subscribers who had not left by the tenth of December. */
const DECEMBER: readonly (readonly [number, string, 'en' | 'ro' | 'es'])[] = [
  [1, 'friend.example@example.org', 'en'],
  [2, 'maria.example@example.org', 'ro'],
  [3, 'lucia.example@example.org', 'es'],
  [4, 'sara.example@example.org', 'en'],
];

export const SEED_EVENT_NOTICE_RECIPIENTS: readonly SeedCampaignRecipient[] = DECEMBER.map(
  ([number, email, locale]) => ({
    id: id('0003', 300 + number),
    campaignId: EVENT_NOTICE,
    subscriptionId: id('0001', number),
    email,
    locale,
    state: 'queued',
    outboxId: id('0004', 300 + number),
    createdAt: EVENT_NOTICE_AT,
    queuedAt: new Date('2026-12-10T09:01:00.000Z'),
  }),
);

export const SEED_ANNOUNCEMENTS: readonly SeedAnnouncement[] = [
  {
    id: id('0005', 1),
    seasonId: SUMMER_CAMPS,
    title: {
      en: 'The training day has a place',
      ro: 'Ziua de instruire are un loc',
      es: 'El día de formación ya tiene lugar',
    },
    body: {
      en: 'We meet at the Example Community Church hall. Bring a notebook and your Bible.\n\nThe teams meet each other there for the first time.',
      ro: 'Ne întâlnim în sala Bisericii Example Community. Adu un caiet și Biblia.\n\nAcolo se întâlnesc echipele prima dată.',
      es: 'Nos vemos en el salón de la iglesia Example Community. Trae un cuaderno y tu Biblia.\n\nAllí los equipos se conocen por primera vez.',
    },
    emailed: true,
    authorId: SAM,
    createdAt: new Date('2026-12-04T10:00:00.000Z'),
  },
  {
    id: id('0005', 2),
    seasonId: SUMMER_CAMPS,
    title: {
      en: 'The packing list is updated',
      ro: 'Lista de bagaj a fost actualizată',
      es: 'La lista de equipaje está actualizada',
    },
    body: {
      en: 'We added a hat and sun cream. The list is on the rules page.',
      ro: 'Am adăugat o pălărie și cremă de soare. Lista e pe pagina regulilor.',
      es: 'Hemos añadido un sombrero y crema solar. La lista está en la página de normas.',
    },
    emailed: false,
    authorId: SAM,
    createdAt: new Date('2026-12-09T16:00:00.000Z'),
  },
];

export const SEED_CAMPAIGN_ROWS: SeedCampaigns = {
  subscriptions: SEED_SUBSCRIPTIONS,
  campaigns: SEED_CAMPAIGNS,
  recipients: [
    ...SEED_CAMPAIGN_RECIPIENTS,
    ...SEED_NOTICE_RECIPIENTS,
    ...SEED_EVENT_NOTICE_RECIPIENTS,
  ],
  announcements: SEED_ANNOUNCEMENTS,
};

/** No campaigns, announcements or subscribers: for a seed of other rows. */
export const NO_CAMPAIGNS: SeedCampaigns = {
  subscriptions: [],
  campaigns: [],
  recipients: [],
  announcements: [],
};
