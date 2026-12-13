/**
 * The invented testimonials of the seed (docs/slices/P2-09.md, choice 8): three published, so that the
 * public page and the panel's list show cards (two of the archived summer, one of no season); one Nadia sent
 * for the featured season, waiting for moderation, with her own consent given online; and one Sofía sent,
 * declined. Every name is invented; none has a portrait, since the seed writes no file. No gallery item and
 * no social post: a picture needs a file in a store.
 *
 * The ids of the seasons and the people are the ones data.ts and teams.ts give them; this module repeats them
 * as text so that it imports nothing of either.
 */
import type { testimonial } from '../schema.ts';

export type SeedTestimonial = typeof testimonial.$inferInsert & { id: string };

const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const SUMMER_CAMPS_2025 = '5eed0002-0000-4000-8000-000000000002';
const ANA = '5eed0001-0000-4000-8000-000000000001';
const SAM = '5eed0001-0000-4000-8000-000000000004';
const SOFIA = '5eed0001-0000-4000-8000-00000000000a';
const NADIA = '5eed0203-0001-4000-8000-000000000001';

/** An id of this module: `5eed0209` (the slice), the kind of row, and its number. */
function id(number: number): string {
  return `5eed0209-0001-4000-8000-${String(number).padStart(12, '0')}`;
}

export const SEED_TESTIMONIALS: readonly SeedTestimonial[] = [
  {
    id: id(1),
    seasonId: SUMMER_CAMPS_2025,
    name: 'Maria',
    quote: {
      en: 'I came to teach songs and went home having learnt more than the children. Every morning started with laughter.',
      ro: 'Am venit să-i învăț cântece și am plecat acasă învățând mai mult decât ei. Fiecare dimineață începea cu râs.',
    },
    originalLocale: 'ro',
    place: { en: 'Example Village North', ro: 'Satul Exemplu Nord' },
    status: 'published',
    consentGivenBy: 'self',
    consentMeans: 'in_writing',
    consentRecordedBy: ANA,
    consentRecordedAt: new Date('2025-09-02T09:00:00.000Z'),
    publishedAt: new Date('2025-09-05T10:00:00.000Z'),
    publishedBy: ANA,
    createdBy: ANA,
    createdAt: new Date('2025-09-01T09:00:00.000Z'),
    updatedAt: new Date('2025-09-05T10:00:00.000Z'),
  },
  {
    id: id(2),
    seasonId: SUMMER_CAMPS_2025,
    name: 'Toma',
    quote: {
      en: 'Two weeks, one team, a field full of children. I did not know I could be this tired and this glad.',
      es: 'Dos semanas, un equipo, un campo lleno de niños. No sabía que podía estar tan cansado y tan contento.',
    },
    originalLocale: 'en',
    place: { en: 'Example Riverside' },
    status: 'published',
    consentGivenBy: 'self',
    consentMeans: 'spoken',
    consentRecordedBy: SAM,
    consentRecordedAt: new Date('2025-09-10T09:00:00.000Z'),
    publishedAt: new Date('2025-09-12T10:00:00.000Z'),
    publishedBy: SAM,
    createdBy: SAM,
    createdAt: new Date('2025-09-10T09:00:00.000Z'),
    updatedAt: new Date('2025-09-12T10:00:00.000Z'),
  },
  {
    id: id(3),
    name: 'Ruth',
    quote: {
      en: 'The training day answered every question I was afraid to ask. I felt ready before I left.',
      es: 'El día de formación respondió a todas las preguntas que no me atrevía a hacer. Me sentí lista antes de salir.',
    },
    originalLocale: 'es',
    status: 'published',
    consentGivenBy: 'self',
    consentMeans: 'in_writing',
    consentRecordedBy: ANA,
    consentRecordedAt: new Date('2026-03-02T09:00:00.000Z'),
    publishedAt: new Date('2026-03-03T10:00:00.000Z'),
    publishedBy: ANA,
    createdBy: ANA,
    createdAt: new Date('2026-03-02T09:00:00.000Z'),
    updatedAt: new Date('2026-03-03T10:00:00.000Z'),
  },
  {
    id: id(4),
    authorId: NADIA,
    seasonId: SUMMER_CAMPS,
    name: 'Nadia',
    quote: {
      en: 'Leading a team for the first time taught me to listen before I speak. I cannot wait for August.',
    },
    originalLocale: 'en',
    place: { en: 'Example Village North' },
    status: 'pending',
    consentGivenBy: 'self',
    consentMeans: 'online',
    consentRecordedBy: NADIA,
    consentRecordedAt: new Date('2026-12-01T18:00:00.000Z'),
    createdBy: NADIA,
    createdAt: new Date('2026-12-01T18:00:00.000Z'),
    updatedAt: new Date('2026-12-01T18:00:00.000Z'),
  },
  {
    id: id(5),
    authorId: SOFIA,
    seasonId: SUMMER_CAMPS,
    name: 'Sofía',
    quote: { es: 'Todavía no he ido, pero ya tengo ganas.' },
    originalLocale: 'es',
    status: 'declined',
    consentGivenBy: 'self',
    consentMeans: 'online',
    consentRecordedBy: SOFIA,
    consentRecordedAt: new Date('2026-11-20T18:00:00.000Z'),
    version: 2,
    createdBy: SOFIA,
    createdAt: new Date('2026-11-20T18:00:00.000Z'),
    updatedAt: new Date('2026-11-22T09:00:00.000Z'),
  },
];
