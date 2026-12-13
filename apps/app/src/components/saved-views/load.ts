/**
 * What the page of saved views reads (docs/slices/P1-S4.md): the views of the table the person may open,
 * their own and the shared ones, in one transaction under `applications.read`, the table's own permission.
 * The database gives the rows: a person reads their own views and those shared under the permission.
 */
import { listViews, type SavedView } from '@platform/apply/staff/views';
import type { Actor } from '@platform/core/access/authorize';
import type pg from 'pg';

import { asStaff } from '../../staff.ts';

export interface ViewsPage {
  /** The person's own views, by name. */
  own: SavedView[];
  /** The views others shared, by name. */
  shared: SavedView[];
}

/** The views the person may open, split into their own and the shared ones of others. */
export async function loadViews(pool: pg.Pool, actor: Actor): Promise<ViewsPage> {
  const views = await asStaff(pool, actor, 'applications.read', (client) => listViews(client));
  return {
    own: views.filter((view) => view.own),
    shared: views.filter((view) => !view.own),
  };
}
