/**
 * Where a person of the directory is opened (docs/slices/P1-23.md, section 4: "the record of a person is the same page
 * as the record of their application of the season in the frame"): at their application of that season when they sent
 * one, else at their own page. The query goes along, with what was just done to them in it.
 */
import { applicationIn } from '@platform/apply/staff/course';
import type { Actor } from '@platform/core/access/authorize';

import { placeOf } from '../../panel/nav.ts';
import { panelFrame } from '../../panel/season.ts';
import { asStaff } from '../../staff.ts';
import { applicationPath } from '../applications/paths.ts';
import { PERSON_PLACE } from './paths.ts';

/** The address of their record in the season of the frame; undefined for whoever is not in it. */
export async function recordInFrame(
  locals: App.Locals,
  actor: Actor,
  person: string,
  url: URL,
): Promise<string | undefined> {
  const { season } = await panelFrame(
    locals,
    actor,
    placeOf(PERSON_PLACE, url.pathname, { person }),
    url,
  );
  if (season === undefined) return undefined;
  const application = await asStaff(locals.services().pool, actor, 'applications.read', (client) =>
    applicationIn(client, person, season.id),
  );
  return application === null ? undefined : `${applicationPath(application)}${url.search}`;
}
