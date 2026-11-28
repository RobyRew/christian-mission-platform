/**
 * The actor of the person a job acts for (docs/slices/P0-02c.md, decision 14; docs/slices/P0-09.md,
 * decision 3), read from the database at the start of each attempt, so that a role taken from the person
 * while the job waited is not carried into it.
 *
 * A job has no session. In a job a staff role counts as it would in a session with a second factor: the
 * factor is asked of a session, and it was asked of the one whose route queued the job, which held the
 * kind's permission then. The role still has to be active, begun, not ended and not revoked now. A route
 * whose guard did not ask for the permission of the kind it queues is not covered by this: the route
 * matrix test keeps a route to its guard.
 */
import { loadActor } from '@platform/db/actor';

import type { ResolveActor } from './loop.ts';

export const resolveActor: ResolveActor = (person, client) =>
  loadActor(client, person, { secondFactor: true });
