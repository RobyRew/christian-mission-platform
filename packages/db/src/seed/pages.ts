/**
 * The pages of the invented organisation (docs/slices/P1-04.md, "The seed"): `home` and `about`, each with
 * one published revision. The words are invented, and every person named has the family name Example.
 *
 * The blocks are written as the block library stores them (packages/content/src/blocks.ts). This package
 * does not know the library, which is built on it: a test of the library reads these rows and checks them
 * as a publication would (packages/content/test/seed.test.ts). Every text has English; some have Romanian
 * and Spanish and some do not, so that the marks of a missing translation have something to show. No block
 * has a picture: the seed holds no file.
 */
import { type page, type pageRevision } from '../schema.ts';

export type SeedPage = typeof page.$inferInsert & { id: string };
export type SeedPageRevision = typeof pageRevision.$inferInsert & { id: string };

const HOME = '5eed0004-0000-4000-8000-000000000001';
const ABOUT = '5eed0004-0000-4000-8000-000000000002';

export const SEED_PAGES: readonly SeedPage[] = [
  { id: HOME, key: 'home' },
  { id: ABOUT, key: 'about' },
];

/** When the pages of the seed were published: the day the seeded season opened its registration. */
const PUBLISHED_AT = new Date('2026-11-01T09:00:00.000Z');

const HOME_BLOCKS: readonly unknown[] = [
  {
    key: 'bseedhero01',
    type: 'hero',
    headline: {
      en: 'A summer that stays with you.',
      ro: 'O vară care rămâne cu tine.',
      es: 'Un verano que se queda contigo.',
    },
    sentence: {
      en: 'Ten days of games, songs and stories with the children of a village, in a team that becomes family.',
      ro: 'Zece zile de jocuri, cântece și povești cu cei mici dintr-un sat, într-o echipă care devine familie.',
    },
    link: {
      label: { en: 'See the mission', ro: 'Vezi misiunea', es: 'Ver la misión' },
      href: '/mission',
    },
  },
  {
    key: 'bseedfacts1',
    type: 'facts',
    heading: { en: 'The mission', ro: 'Misiunea', es: 'La misión' },
    // Nothing here follows the season: its dates are the season's own (decision 3), not words of a block.
    items: [
      {
        label: { en: 'Where', ro: 'Unde', es: 'Dónde' },
        value: { en: 'Five villages', ro: 'Cinci sate', es: 'Cinco pueblos' },
      },
      {
        label: { en: 'Who can come', ro: 'Cine poate veni' },
        value: { en: 'Anyone over 16', ro: 'Oricine peste 16 ani' },
      },
      {
        label: { en: 'Teams' },
        value: { en: 'Eight to twelve people' },
      },
      {
        label: { en: 'Language' },
        value: { en: 'English or Romanian' },
      },
    ],
  },
  {
    key: 'bseedsteps1',
    type: 'steps',
    heading: { en: 'How it works', ro: 'Cum funcționează', es: 'Cómo funciona' },
    items: [
      {
        label: { en: 'Apply', ro: 'Înscrie-te', es: 'Inscríbete' },
        text: {
          en: 'One form, in about ten minutes.',
          ro: 'Un formular, în aproximativ zece minute.',
        },
      },
      {
        label: { en: 'Hear back' },
        text: { en: 'A coordinator writes to you within a week.' },
      },
      {
        label: { en: 'Training day', ro: 'Ziua de instruire' },
        text: { en: 'A Saturday of preparation with your team.' },
      },
      {
        label: { en: 'The mission', ro: 'Misiunea', es: 'La misión' },
      },
    ],
  },
  {
    key: 'bseedquest1',
    type: 'questions',
    heading: { en: 'Questions', ro: 'Întrebări', es: 'Preguntas' },
    items: [
      {
        question: {
          en: 'Do I need to speak Romanian?',
          ro: 'Trebuie să vorbesc românește?',
          es: '¿Necesito hablar rumano?',
        },
        answer: {
          en: 'No. Every team has someone who does, and the children teach the rest quickly.',
          ro: 'Nu. Fiecare echipă are pe cineva care vorbește românește, iar cei mici îi învață repede pe ceilalți.',
        },
      },
      {
        question: { en: 'Where do we sleep?' },
        answer: { en: 'With families of the village, two to a room.' },
      },
    ],
  },
  {
    key: 'bseedcall01',
    type: 'call_to_action',
    line: { en: 'Ready to come along?', ro: 'Vii cu noi?', es: '¿Vienes con nosotros?' },
    action: { kind: 'apply' },
  },
];

const ABOUT_BLOCKS: readonly unknown[] = [
  {
    key: 'bseedtext01',
    type: 'rich_text',
    body: {
      en:
        '## Who we are\n\n' +
        'An invented organisation, written for a demonstration. **Nobody named here is a real person.**\n\n' +
        '### What we do\n\n' +
        '- Summer camps for the children of a village\n' +
        '- A training day for every team\n\n' +
        'Read the [rules](/rules) before you apply.',
      ro:
        '## Cine suntem\n\n' +
        'O organizație inventată, scrisă pentru o demonstrație. **Nimeni dintre cei numiți aici nu este o persoană reală.**\n\n' +
        '### Ce facem\n\n' +
        '- Tabere de vară pentru cei mici dintr-un sat\n' +
        '- O zi de instruire pentru fiecare echipă\n\n' +
        'Citește [regulile](/rules) înainte de a te înscrie.',
    },
  },
  {
    key: 'bseedteam01',
    type: 'people',
    heading: { en: 'The team', ro: 'Echipa', es: 'El equipo' },
    people: [
      { name: 'Dan Example', role: { en: 'Director', ro: 'Director', es: 'Director' } },
      {
        name: 'Sam Example',
        role: { en: 'Coordinator', ro: 'Coordonator' },
        region: { en: 'North', ro: 'Nord' },
      },
      { name: 'Mara Example', role: { en: 'Children’s programme' } },
    ],
  },
];

/**
 * The published revisions of the seed's pages, written and published by `author`, a person of the seed.
 * A revision is published from its first write: the seed writes rows, it publishes nothing.
 */
export function seedPageRevisions(author: string): SeedPageRevision[] {
  return [
    [HOME, '5eed0005-0000-4000-8000-000000000001', HOME_BLOCKS] as const,
    [ABOUT, '5eed0005-0000-4000-8000-000000000002', ABOUT_BLOCKS] as const,
  ].map(([pageId, id, blocks]) => ({
    id,
    pageId,
    number: 1,
    status: 'published',
    blocks: [...blocks],
    createdBy: author,
    publishedAt: PUBLISHED_AT,
    publishedBy: author,
  }));
}
