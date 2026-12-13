/**
 * The invented rows of docs/slices/P4-01.md ("The seed"): the thank-you of the archived summer of 2025, which
 * its participants read on the season's page of the portal; a draft thank-you of the featured season, written
 * ahead, which only staff read until the season is in thanks; and the Alumni role of 2025 that Nadia
 * (`user-nadia`) holds, as the database gives it to everyone accepted when a season is archived. Her
 * application of 2025 is older than the seed's history and has no row.
 *
 * The ids of the seasons and of Nadia are the ones data.ts and teams.ts give them; this module repeats them
 * as text so that it imports nothing of either.
 */
import type { roleAssignment, seasonThanks } from '../schema.ts';

export type SeedAlumniRole = typeof roleAssignment.$inferInsert & { id: string };
export type SeedSeasonThanks = typeof seasonThanks.$inferInsert;

/** What this slice adds, in the order `seed.ts` writes it. */
export interface SeedAlumni {
  roles: readonly SeedAlumniRole[];
  thanks: readonly SeedSeasonThanks[];
}

const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const SUMMER_CAMPS_2025 = '5eed0002-0000-4000-8000-000000000002';
const NADIA = '5eed0203-0001-4000-8000-000000000001';

export const SEED_ALUMNI: SeedAlumni = {
  roles: [
    {
      id: '5eed0401-0001-4000-8000-000000000001',
      personId: NADIA,
      role: 'alumni',
      scopeType: 'season',
      seasonId: SUMMER_CAMPS_2025,
      active: true,
    },
  ],
  thanks: [
    {
      seasonId: SUMMER_CAMPS_2025,
      title: {
        en: 'Thank you for the summer of 2025',
        ro: 'Mulțumim pentru vara lui 2025',
        es: 'Gracias por el verano de 2025',
      },
      body: {
        en: 'Two weeks, five villages and more songs than we can count: thank you for every early morning and every game in the rain.\n\nThe lessons and songs of the season stay here for you to read again. Tell us what the summer meant to you in a testimonial.',
        ro: 'Două săptămâni, cinci sate și mai multe cântece decât putem număra: mulțumim pentru fiecare dimineață devreme și fiecare joc în ploaie.\n\nLecțiile și cântecele sezonului rămân aici, ca să le citești din nou. Spune-ne într-o mărturie ce a însemnat vara pentru tine.',
        es: 'Dos semanas, cinco pueblos y más canciones de las que podemos contar: gracias por cada madrugada y cada juego bajo la lluvia.\n\nLas lecciones y canciones de la temporada siguen aquí para que las vuelvas a leer. Cuéntanos en un testimonio lo que el verano significó para ti.',
      },
    },
    {
      seasonId: SUMMER_CAMPS,
      title: { en: 'Thank you for the summer of 2027' },
      body: {
        en: 'A draft, written ahead: the people who take part read it once the season says thank you.',
      },
    },
  ],
};

/** No rows: the data of a test that writes none of this slice's. */
export const NO_ALUMNI: SeedAlumni = { roles: [], thanks: [] };
