/**
 * The invented events of the seed (docs/slices/P2-07.md): one of each audience, so that the public calendar,
 * the portal's calendar of each person of the seed and the panel's list show something. Four are public:
 * an information evening already past, a gathering of December 2026 that was cancelled, a regional meeting
 * and an open training day; then a season's call, a regional prayer evening of the West, a team's meeting of
 * Example Village North and a briefing for the Team Leaders. Every place is invented.
 *
 * The ids of the season, the regions, the team and the people are the ones data.ts and teams.ts give them;
 * this module repeats them as text so that it imports nothing of either.
 */
import type { event } from '../schema.ts';

export type SeedEvent = typeof event.$inferInsert & { id: string };

const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const EAST = '5eed0006-0000-4000-8000-000000000001';
const WEST = '5eed0006-0000-4000-8000-000000000002';
const TEAM_NORTH = '5eed0203-0021-4000-8000-000000000001';
const SAM = '5eed0001-0000-4000-8000-000000000004';

/** An id of this module: `5eed0207` (the slice), the kind of row, and its number. */
function id(number: number): string {
  return `5eed0207-0001-4000-8000-${String(number).padStart(12, '0')}`;
}

const ZONE = 'Europe/Bucharest';

export const SEED_EVENTS: readonly SeedEvent[] = [
  {
    id: id(1),
    seasonId: SUMMER_CAMPS,
    kind: 'meeting',
    visibility: 'public',
    title: {
      en: 'Information evening',
      ro: 'Seară de informare',
      es: 'Tarde informativa',
    },
    description: {
      en: 'What a summer camp asks of a volunteer, and how to apply. Online.',
      ro: 'Ce cere o tabără de vară de la un voluntar și cum te înscrii. Online.',
      es: 'Lo que un campamento de verano pide a un voluntario y cómo inscribirse. En línea.',
    },
    place: 'Online',
    startsAt: new Date('2026-11-20T17:00:00.000Z'),
    endsAt: new Date('2026-11-20T18:30:00.000Z'),
    timeZone: ZONE,
    createdBy: SAM,
  },
  {
    id: id(2),
    seasonId: SUMMER_CAMPS,
    kind: 'meeting',
    visibility: 'public',
    regionId: EAST,
    title: { en: 'Christmas gathering', ro: 'Întâlnire de Crăciun', es: 'Encuentro de Navidad' },
    place: 'Example Church Hall, Example City',
    startsAt: new Date('2026-12-19T16:00:00.000Z'),
    endsAt: new Date('2026-12-19T19:00:00.000Z'),
    timeZone: ZONE,
    cancelled: true,
    createdBy: SAM,
  },
  {
    id: id(3),
    seasonId: SUMMER_CAMPS,
    kind: 'meeting',
    visibility: 'public',
    regionId: EAST,
    title: {
      en: 'Regional meeting: East',
      ro: 'Întâlnire regională: Est',
      es: 'Reunión regional: Este',
    },
    description: {
      en: 'Meet the coordinators of the East and the people you may serve with.',
      ro: 'Cunoaște coordonatorii din Est și oamenii cu care vei sluji.',
    },
    place: 'Example Church Hall, Example City',
    startsAt: new Date('2027-01-16T08:00:00.000Z'),
    endsAt: new Date('2027-01-16T11:00:00.000Z'),
    timeZone: ZONE,
    createdBy: SAM,
  },
  {
    id: id(4),
    seasonId: SUMMER_CAMPS,
    kind: 'training',
    visibility: 'public',
    title: {
      en: 'Open training day',
      ro: 'Zi de instruire deschisă',
      es: 'Día de formación abierto',
    },
    place: 'Example Youth Centre, Example Town',
    // All day on 13 March 2027 in Bucharest: midnight to midnight, two hours ahead of UTC.
    startsAt: new Date('2027-03-12T22:00:00.000Z'),
    endsAt: new Date('2027-03-13T22:00:00.000Z'),
    allDay: true,
    timeZone: ZONE,
    createdBy: SAM,
  },
  {
    id: id(5),
    seasonId: SUMMER_CAMPS,
    kind: 'meeting',
    visibility: 'season',
    title: {
      en: 'Call for this summer’s missionaries',
      ro: 'Apel pentru misionarii din această vară',
      es: 'Llamada para los misioneros de este verano',
    },
    place: 'Online',
    startsAt: new Date('2027-06-05T16:00:00.000Z'),
    endsAt: new Date('2027-06-05T17:30:00.000Z'),
    timeZone: ZONE,
    createdBy: SAM,
  },
  {
    id: id(6),
    seasonId: SUMMER_CAMPS,
    kind: 'meeting',
    visibility: 'region',
    regionId: WEST,
    title: {
      en: 'Prayer evening: West',
      ro: 'Seară de rugăciune: Vest',
      es: 'Tarde de oración: Oeste',
    },
    place: 'Example Chapel, Example Town',
    startsAt: new Date('2027-04-10T17:00:00.000Z'),
    endsAt: new Date('2027-04-10T19:00:00.000Z'),
    timeZone: 'Europe/Madrid',
    createdBy: SAM,
  },
  {
    id: id(7),
    seasonId: SUMMER_CAMPS,
    kind: 'meeting',
    visibility: 'team',
    teamId: TEAM_NORTH,
    title: {
      en: 'Team meeting: Example Village North',
      ro: 'Întâlnirea echipei: Example Village North',
      es: 'Reunión del equipo: Example Village North',
    },
    place: 'Online',
    startsAt: new Date('2027-06-20T15:00:00.000Z'),
    endsAt: new Date('2027-06-20T16:30:00.000Z'),
    timeZone: ZONE,
    createdBy: SAM,
  },
  {
    id: id(8),
    seasonId: SUMMER_CAMPS,
    kind: 'training',
    visibility: 'role',
    role: 'team_leader',
    title: {
      en: 'Briefing for team leaders',
      ro: 'Instruire pentru liderii de echipă',
      es: 'Sesión para los líderes de equipo',
    },
    place: 'Example Youth Centre, Example Town',
    startsAt: new Date('2027-06-12T07:00:00.000Z'),
    endsAt: new Date('2027-06-12T09:00:00.000Z'),
    timeZone: ZONE,
    createdBy: SAM,
  },
];
