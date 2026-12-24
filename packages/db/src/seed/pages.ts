/**
 * The pages of the invented organisation, each with one published revision: `home` and `about`
 * (docs/slices/P1-04.md, "The seed"); `mission`, `rules`, `get-involved`, `privacy` and `terms`
 * (docs/slices/P1-07.md, decision 16); `contact` (docs/slices/P1-09.md, decision 20). The words are
 * invented, and every person named has the family name Example.
 *
 * The blocks are written as the block library stores them (packages/content/src/blocks.ts). This package
 * does not know the library, which is built on it: a test of the library reads these rows and checks them
 * as a publication would (packages/content/test/seed.test.ts). Every text has English; some have Romanian
 * and Spanish and some do not, so that the marks of a missing translation have something to show. No block
 * has a picture: the seed holds no file, so a people card shows its monogram.
 */
import { type page, type pageRevision } from '../schema.ts';

export type SeedPage = typeof page.$inferInsert & { id: string };
export type SeedPageRevision = typeof pageRevision.$inferInsert & { id: string };

const HOME = '5eed0004-0000-4000-8000-000000000001';
const ABOUT = '5eed0004-0000-4000-8000-000000000002';
const MISSION = '5eed0004-0000-4000-8000-000000000003';
const RULES = '5eed0004-0000-4000-8000-000000000004';
const GET_INVOLVED = '5eed0004-0000-4000-8000-000000000005';
const PRIVACY = '5eed0004-0000-4000-8000-000000000006';
const TERMS = '5eed0004-0000-4000-8000-000000000007';
const CONTACT = '5eed0004-0000-4000-8000-000000000008';

export const SEED_PAGES: readonly SeedPage[] = [
  { id: HOME, key: 'home' },
  { id: ABOUT, key: 'about' },
  { id: MISSION, key: 'mission' },
  { id: RULES, key: 'rules' },
  { id: GET_INVOLVED, key: 'get-involved' },
  { id: PRIVACY, key: 'privacy' },
  { id: TERMS, key: 'terms' },
  { id: CONTACT, key: 'contact' },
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
        date: {
          en: 'Until {season.registration_closes}',
          ro: 'Până pe {season.registration_closes}',
          es: 'Hasta el {season.registration_closes}',
        },
        text: {
          en: 'One form, in about ten minutes.',
          ro: 'Un formular, în aproximativ zece minute.',
        },
      },
      {
        label: { en: 'Hear back' },
        date: {
          en: 'Within two weeks',
          ro: 'În cel mult două săptămâni',
          es: 'En menos de dos semanas',
        },
        text: { en: 'A coordinator writes to you.' },
      },
      {
        label: { en: 'Training day', ro: 'Ziua de instruire' },
        date: {
          en: '{season.training_day}',
          ro: '{season.training_day}',
          es: '{season.training_day}',
        },
        text: { en: 'A Saturday of preparation with your team.' },
      },
      {
        label: { en: 'The mission', ro: 'Misiunea', es: 'La misión' },
        date: { en: '{season.start}', ro: '{season.start}', es: '{season.start}' },
      },
    ],
  },
  // docs/slices/P2-15.md: the blocks the site fills from what is published. The seed has no picture, so the
  // gallery stays hidden until six are published.
  {
    key: 'bseedvoice1',
    type: 'testimonials',
    heading: { en: 'Voices from the camps', ro: 'Voci din tabere', es: 'Voces de los campamentos' },
  },
  {
    key: 'bseedevent1',
    type: 'events_teaser',
    heading: { en: 'Coming events', ro: 'Evenimente care urmează' },
  },
  {
    key: 'bseedreso01',
    type: 'resources_teaser',
    heading: { en: 'Prepare with us', ro: 'Pregătește-te cu noi', es: 'Prepárate con nosotros' },
  },
  {
    key: 'bseedgalry1',
    type: 'gallery',
    heading: { en: 'From the camps', ro: 'Din tabere', es: 'Desde los campamentos' },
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
        'Înainte de a te înscrie, citește [regulile](/rules).',
    },
  },
  {
    key: 'bseedteam01',
    type: 'people',
    heading: { en: 'The team', ro: 'Echipa', es: 'El equipo' },
    people: [
      {
        name: 'Dan Example',
        role: { en: 'Director', ro: 'Director', es: 'Director' },
        contact: 'director',
      },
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
 * Mission (P1-07 decision 16): how to take part and questions, with texts that name the featured season's
 * start and the close of its registration. One step has a day of its own, an invented one, as the editor
 * writes a day that is not the season's. The season's own section is drawn from the season, not from
 * blocks (decision 7).
 */
const MISSION_BLOCKS: readonly unknown[] = [
  {
    key: 'bseedmstep1',
    type: 'steps',
    heading: { en: 'How to take part', ro: 'Cum participi', es: 'Cómo participar' },
    items: [
      {
        label: { en: 'Apply', ro: 'Înscrie-te', es: 'Inscríbete' },
        date: {
          en: 'Until {season.registration_closes}',
          ro: 'Până pe {season.registration_closes}',
          es: 'Hasta el {season.registration_closes}',
        },
        text: {
          en: 'One form, in about ten minutes.',
          ro: 'Un formular, în aproximativ zece minute.',
        },
      },
      {
        label: { en: 'Meet your team' },
        date: { en: '19 June 2027', ro: '19 iunie 2027', es: '19 de junio de 2027' },
        text: { en: 'A coordinator calls you and introduces the people you will travel with.' },
      },
      {
        label: { en: 'Training day', ro: 'Ziua de instruire' },
        date: {
          en: '{season.training_day}',
          ro: '{season.training_day}',
          es: '{season.training_day}',
        },
        text: { en: 'A day of preparation together, a few weeks before the camps.' },
      },
      {
        label: { en: 'The camps', ro: 'Taberele', es: 'Los campamentos' },
        date: { en: '{season.start}', ro: '{season.start}', es: '{season.start}' },
        text: { en: 'Your team travels together and sleeps in the village.' },
      },
    ],
  },
  {
    key: 'bseedmques1',
    type: 'questions',
    heading: { en: 'Questions', ro: 'Întrebări', es: 'Preguntas' },
    items: [
      {
        question: { en: 'When do applications close?', ro: 'Când se închid înscrierile?' },
        answer: {
          en: 'On {season.registration_closes}. Apply early: each team has few places.',
          ro: 'Pe {season.registration_closes}. Înscrie-te din timp: fiecare echipă are puține locuri.',
        },
      },
      {
        question: { en: 'How long does the mission last?' },
        answer: { en: 'Ten days from {season.start}, with a training day before it.' },
      },
      {
        question: { en: 'Do I pay for the trip?', es: '¿Pago yo el viaje?' },
        answer: {
          en: 'The contribution of each region is listed above. Write to us if it stands in your way.',
          es: 'La aportación de cada región aparece arriba. Escríbenos si te supone un obstáculo.',
        },
      },
    ],
  },
];

/**
 * Rules (P1-07 decision 16): a rich text that names the training day, and one `rule_cards` block with a
 * card of each tone; its `bring` card is the packing list Get involved shows (decision 10).
 */
const RULES_BLOCKS: readonly unknown[] = [
  {
    key: 'bseedrtext1',
    type: 'rich_text',
    body: {
      en:
        '## Before you come\n\n' +
        'Every volunteer comes to the training day on {season.training_day}. ' +
        'Read these rules before it: we go through them together there.',
      ro:
        '## Înainte să vii\n\n' +
        'Fiecare voluntar vine la ziua de instruire din {season.training_day}. ' +
        'Citește regulile înainte: le parcurgem împreună acolo.',
    },
  },
  {
    key: 'bseedrcard1',
    type: 'rule_cards',
    heading: { en: 'The rules', ro: 'Regulile', es: 'Las normas' },
    cards: [
      {
        tone: 'do',
        title: { en: 'We do', ro: 'Facem', es: 'Hacemos' },
        items: [
          {
            key: 'iseeddo0001',
            text: {
              en: 'Arrive on time for every activity.',
              ro: 'Ajungem la timp la fiecare activitate.',
            },
          },
          { key: 'iseeddo0002', text: { en: 'Stay with your team whenever you leave the camp.' } },
          { key: 'iseeddo0003', text: { en: 'Ask a team leader when you are unsure.' } },
        ],
      },
      {
        tone: 'dont',
        title: { en: 'We do not', ro: 'Nu facem', es: 'No hacemos' },
        items: [
          {
            key: 'iseedno0001',
            text: {
              en: 'Post photos of the little ones online.',
              ro: 'Publicăm fotografii cu cei mici pe internet.',
            },
          },
          { key: 'iseedno0002', text: { en: 'Go anywhere alone with a child.' } },
          { key: 'iseedno0003', text: { en: 'Smoke or drink alcohol during the mission.' } },
        ],
      },
      {
        tone: 'bring',
        title: { en: 'What to bring', ro: 'Ce aduci', es: 'En la maleta' },
        items: [
          {
            key: 'iseedbr0001',
            text: {
              en: 'A sleeping bag and a pillow',
              ro: 'Un sac de dormit și o pernă',
              es: 'Un saco de dormir y una almohada',
            },
          },
          { key: 'iseedbr0002', text: { en: 'Comfortable shoes for games outdoors' } },
          { key: 'iseedbr0003', text: { en: 'Your identity card or passport' } },
          { key: 'iseedbr0004', text: { en: 'A water bottle', ro: 'O sticlă de apă' } },
        ],
      },
      {
        tone: 'note',
        title: { en: 'Dress', ro: 'Ținuta' },
        items: [
          {
            key: 'iseednt0001',
            text: { en: 'Clothes you can play in, covering shoulders and knees.' },
          },
          { key: 'iseednt0002', text: { en: 'A warm layer for the evenings.' } },
        ],
      },
    ],
  },
];

/**
 * Get involved (P1-07 decision 16): the donate band whose link names the "other ways to give" block of the
 * same page by its key, that block, and a call to apply. The ways to take part are the cards the page draws
 * itself (apps/web/src/components/WaysIn.astro), which a block of steps repeated.
 */
const GET_INVOLVED_BLOCKS: readonly unknown[] = [
  {
    key: 'bseedgdona1',
    type: 'donate',
    sentence: {
      en: 'Every camp is paid for by people who give.',
      ro: 'Fiecare tabără este plătită de oameni care dăruiesc.',
    },
    link: {
      label: { en: 'Other ways to give', ro: 'Dăruiește altfel', es: 'Dona de otra forma' },
      href: '/get-involved#bseedggive1',
    },
  },
  {
    key: 'bseedggive1',
    type: 'rich_text',
    body: {
      en:
        '## Other ways to give\n\n' +
        'A bank transfer, materials for the camps, or an hour of your time in the office. ' +
        'Write to us through the [contact page](/contact) and we answer by email.',
      es:
        '## Otras formas de dar\n\n' +
        'Una transferencia, materiales para los campamentos o una hora de tu tiempo en la oficina. ' +
        'Escríbenos desde la [página de contacto](/contact) y respondemos por correo electrónico.',
    },
  },
  {
    key: 'bseedgcall1',
    type: 'call_to_action',
    line: { en: 'Come with us this summer', es: 'Ven con nosotros este verano' },
    action: { kind: 'apply' },
  },
];

/**
 * Privacy and Terms (P1-07 decisions 14 and 16): short invented placeholders whose first line says they are
 * a draft. They are not the drafts of docs/legal, and they hold no variable, so that no section of a legal
 * page is left out for a season (decision 6).
 */
const PRIVACY_BLOCKS: readonly unknown[] = [
  {
    key: 'bseedptext1',
    type: 'rich_text',
    body: {
      en:
        '## Draft: an invented example\n\n' +
        'This page was written for a demonstration. It is not the privacy notice of any organisation.',
      ro:
        '## Ciornă: un exemplu inventat\n\n' +
        'Această pagină a fost scrisă pentru o demonstrație. Nu este politica de confidențialitate a vreunei organizații.',
      es:
        '## Borrador: un ejemplo inventado\n\n' +
        'Esta página se escribió para una demostración. No es la política de privacidad de ninguna organización.',
    },
  },
  {
    key: 'bseedptext2',
    type: 'rich_text',
    body: {
      en:
        '## What an application keeps\n\n' +
        'In this example, an application keeps a name, an address and the answers of the form. ' +
        'The organisation writes the real text of this section.',
    },
  },
];

const TERMS_BLOCKS: readonly unknown[] = [
  {
    key: 'bseedttext1',
    type: 'rich_text',
    body: {
      en:
        '## Draft: an invented example\n\n' +
        'These terms were written for a demonstration. They bind no one and belong to no organisation.',
      ro:
        '## Ciornă: un exemplu inventat\n\n' +
        'Acești termeni au fost scriși pentru o demonstrație. Nu obligă pe nimeni și nu aparțin vreunei organizații.',
      es:
        '## Borrador: un ejemplo inventado\n\n' +
        'Estos términos se escribieron para una demostración. No obligan a nadie ni pertenecen a ninguna organización.',
    },
  },
  {
    key: 'bseedttext2',
    type: 'rich_text',
    body: {
      en:
        '## Using the site\n\n' +
        'In this example, the site is read freely and an application is sent once per season. ' +
        'The organisation writes the real text of this section.',
    },
  },
];

/**
 * Contact (P1-09 decision 20): a hero without a picture, whose headline is the page's name and whose
 * sentence is the introduction, drawn as the page's lead under its `h1` as /contact/location draws its own;
 * a people grid of two invented names without pictures, so that each card shows a monogram, the first with a
 * button that opens the form, the second without; then a rich text with its own heading on how a message is
 * answered. The form and the location proposal's button are drawn by the page, not from blocks.
 */
const CONTACT_BLOCKS: readonly unknown[] = [
  {
    key: 'bseedchero1',
    type: 'hero',
    headline: { en: 'Contact', ro: 'Contact', es: 'Contacto' },
    sentence: {
      en: 'Write to us with a question about the camps, or propose a village where a camp could be held.',
      ro: 'Scrie-ne cu o întrebare despre tabere sau propune un sat unde ar putea avea loc o tabără.',
    },
  },
  {
    key: 'bseedcteam1',
    type: 'people',
    heading: { en: 'Who answers', ro: 'Cine răspunde', es: 'Quién responde' },
    people: [
      { name: 'Ana Example', role: { en: 'Office', es: 'Oficina' }, contact: 'general' },
      {
        name: 'Sam Example',
        role: { en: 'Coordinator', ro: 'Coordonator' },
        region: { en: 'East', ro: 'Est', es: 'Este' },
      },
    ],
  },
  {
    key: 'bseedctext1',
    type: 'rich_text',
    body: {
      en: '## How we answer\n\nWe read every message and answer by email, most often within a week.',
      ro:
        '## Cum răspundem\n\n' +
        'Citim fiecare mesaj și răspundem prin email, de cele mai multe ori într-o săptămână.',
    },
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
    [MISSION, '5eed0005-0000-4000-8000-000000000003', MISSION_BLOCKS] as const,
    [RULES, '5eed0005-0000-4000-8000-000000000004', RULES_BLOCKS] as const,
    [GET_INVOLVED, '5eed0005-0000-4000-8000-000000000005', GET_INVOLVED_BLOCKS] as const,
    [PRIVACY, '5eed0005-0000-4000-8000-000000000006', PRIVACY_BLOCKS] as const,
    [TERMS, '5eed0005-0000-4000-8000-000000000007', TERMS_BLOCKS] as const,
    [CONTACT, '5eed0005-0000-4000-8000-000000000008', CONTACT_BLOCKS] as const,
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
