/**
 * Where the teams of the person of a request stand, for a page that says it in one line and leads to the team's page
 * (./DoorLine.astro). Read once a request, in the person's own context. A page is drawn without the line when it cannot
 * be read: the failure is logged by its name.
 */
import { asOwn } from '../../applicant.ts';
import { failure } from '../staff/refusal.ts';
import { type OwnDoor, readDoors } from './load.ts';

const asked = new WeakMap<App.Locals, Promise<OwnDoor[]>>();

async function read(locals: App.Locals): Promise<OwnDoor[]> {
  const { person } = locals.access;
  if (person === undefined) return [];
  try {
    return await asOwn(locals.services().pool, person, (client) => readDoors(client));
  } catch (error) {
    failure(error, 'team doors not read', { requestId: locals.requestId, page: 'portal.doors' });
    return [];
  }
}

/** The door of the season `season`, by its id. */
export async function ownDoor(locals: App.Locals, season: string): Promise<OwnDoor | undefined> {
  const doors = asked.get(locals) ?? read(locals);
  asked.set(locals, doors);
  return (await doors).find((door) => door.id === season);
}
