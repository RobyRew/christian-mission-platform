/**
 * What the post of the saved lists does (docs/slices/P1-S4.md): save the list it was drawn over under a name,
 * rename or share one of the person's own, remove one. Each post names its action; each runs in one
 * transaction under `applications.read`, where the database lets a person write their own views alone. A
 * refusal is a `ViewError` of `@platform/apply/staff/views`, or `UnknownAction` for a post that names none.
 */
import {
  changeView,
  removeView,
  saveView,
  ViewError,
  type ViewErrorReason,
} from '@platform/apply/staff/views';
import { viewOf } from '@platform/apply/staff/view';
import type { Actor } from '@platform/core/access/authorize';
import type pg from 'pg';

import { asStaff } from '../../staff.ts';
import { UnknownAction } from '../staff/form.ts';
import { type Failure, failure, type FormStatus, formRefusalOf } from '../staff/refusal.ts';

/** What was done, as `?done=` names it. */
export type ViewsDone = 'save' | 'change' | 'remove';

/** The field of the save form that carries the view, as the page's own address wrote it. */
export const VIEW_FIELD = 'view';

/**
 * Does what `form` asks for `actor`. A box ticked posts `on`. The view to save is read from the address the
 * page was opened with, through `viewOf`, so that a value out of form is left out as the table leaves it out.
 */
export async function performViewAction(
  pool: pg.Pool,
  actor: Actor,
  form: URLSearchParams,
): Promise<ViewsDone> {
  const action = form.get('action');
  const shared = form.get('shared') === 'on';
  return asStaff(pool, actor, 'applications.read', async (client) => {
    switch (action) {
      case 'save':
        await saveView(client, {
          name: form.get('name') ?? '',
          view: viewOf(new URLSearchParams(form.get(VIEW_FIELD) ?? '')),
          shared,
        });
        return 'save';
      case 'change':
        await changeView(client, {
          id: form.get('id') ?? '',
          name: form.get('name') ?? '',
          shared,
        });
        return 'change';
      case 'remove':
        await removeView(client, form.get('id') ?? '');
        return 'remove';
      default:
        throw new UnknownAction();
    }
  });
}

/** What a refused post typed, drawn again in its form (SavedLists.astro). */
export interface ViewsPosted {
  action: 'save' | 'change';
  id: string | undefined;
  name: string;
  shared: boolean;
}

export function postedOf(form: URLSearchParams | undefined): ViewsPosted | undefined {
  const action = form?.get('action');
  if (form === undefined || (action !== 'save' && action !== 'change')) return undefined;
  return {
    action,
    id: form.get('id') ?? undefined,
    name: form.get('name') ?? '',
    shared: form.has('shared'),
  };
}

/** Whether `value` is what `performViewAction` gives, as read back from `?done=`. */
export function isViewsDone(value: string | null): value is ViewsDone {
  return value === 'save' || value === 'change' || value === 'remove';
}

/** A post the page is drawn again for, with its status. */
export type ViewsRefusal =
  { kind: 'refused'; reason: ViewErrorReason; status: 404 | 409 | 422 } | FormStatus | Failure;

/** The status of each refusal: a view not there 404, a name taken or a full list 409, the rest 422. */
const STATUS: Readonly<Record<ViewErrorReason, 404 | 409 | 422>> = {
  name: 422,
  query: 422,
  taken: 409,
  limit: 409,
  not_found: 404,
};

/** The refusal of a post: a `ViewError` by its reason, a form not read, or a failure logged and 500. */
export function viewsRefusalOf(
  error: unknown,
  where: { requestId: string; page: string },
): ViewsRefusal {
  if (error instanceof ViewError) {
    return { kind: 'refused', reason: error.reason, status: STATUS[error.reason] };
  }
  return formRefusalOf(error) ?? failure(error, 'saved views failed', where);
}
