/**
 * A manifest that is not served: one entry for each kind of guard, so that the route matrix test runs the
 * guard of every kind the same way while the manifest of `app` holds only public routes
 * (docs/slices/P0-02c.md, decision 11).
 *
 * The permissions are chosen from the matrix of the plan so that on each route some persona passes and some
 * is refused. `/inbox` holds the condition under which a Treasurer and a Regional Coordinator reach the
 * contact inbox, a way that exists only under that condition; `/inbox-closed` is the same permission on a
 * route that holds nothing, where that way counts as closed.
 */
import { organisation, PUBLIC, type RouteEntry, SESSION, seasonTarget } from '../../src/routes.ts';

export const FIXTURE: Readonly<Record<string, RouteEntry>> = {
  '/status': { methods: { GET: PUBLIC } },
  '/hooks/ping': { methods: { POST: { kind: 'webhook' } } },
  '/account': { methods: { GET: SESSION }, page: true },
  '/admin/seasons': {
    methods: {
      GET: { kind: 'permission', permission: 'seasons.manage', target: organisation },
      POST: { kind: 'permission', permission: 'announcements.write', target: organisation },
    },
    page: true,
  },
  '/seasons/[season]/testimonials': {
    methods: {
      GET: {
        kind: 'permission',
        permission: 'testimonials.submit',
        target: seasonTarget('season'),
      },
      POST: {
        kind: 'permission',
        permission: 'testimonials.moderate',
        target: seasonTarget('season'),
      },
    },
  },
  '/inbox': {
    methods: {
      GET: {
        kind: 'permission',
        permission: 'inbox.manage',
        target: organisation,
        holds: ['addressed_to_actor'],
      },
    },
  },
  // A permission asked for anywhere: a Coordinator of one season and a Regional Coordinator pass beside those
  // who hold it for the organisation, and a Team Leader's way stays closed by its condition.
  '/applications-anywhere': {
    methods: {
      GET: {
        kind: 'permission',
        permission: 'applications.read',
        target: organisation,
        anywhere: true,
      },
    },
    page: true,
  },
  '/inbox-closed': {
    methods: {
      GET: { kind: 'permission', permission: 'inbox.manage', target: organisation },
    },
  },
};
