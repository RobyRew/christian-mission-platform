/**
 * The posts of a message's page (docs/slices/P1-09.md, decisions 16 and 17, rulings 26 and 27; docs/slices/P1-22.md,
 * 3.7), each a form with `action` and the message's version (`expected`): `status` with the status it moves to,
 * `assign` with a person or nobody, `spam` with `yes` or `no`, `reply` with the text, `reply-close` with the text of an
 * answer that ends the conversation, and `close`, the button beside a field that may hold a text not sent. A post is
 * read before a connection is taken; `performMessageAction` then acts inside the page's transaction through
 * `@platform/contact/inbox`, which refuses with an `InboxError` (./refusal.ts).
 */
import {
  assign,
  InboxError,
  markSpam,
  reply,
  REPLY_LONGEST,
  setStatus,
  type Status,
} from '@platform/contact/inbox';
import type { Queryable } from '@platform/db/context';

import { templateSettings } from '../../mail.ts';
import type { AppSettings } from '../../settings.ts';
import { FORM_MAX_BYTES } from '../../staff.ts';
import { FieldFaults, UnknownAction, versionOf } from '../staff/form.ts';

import { NOBODY, STATUSES } from './filter.ts';

/**
 * The largest post a message's page reads, in bytes. A code point is at most four bytes of UTF-8 and a form
 * writes a byte as at most three characters (`%C4`), so a reply at its limit in any script passes the staff
 * pages' 64 KiB; a post above the cap is refused unread (413), and the text typed goes with it.
 */
export const MESSAGE_FORM_MAX_BYTES = 12 * REPLY_LONGEST + FORM_MAX_BYTES;

/**
 * A post read into what the page does. `expected` is 0 for a form without a version, which no message has:
 * the store answers `stale`.
 */
export type MessageAction =
  | { action: 'status'; expected: number; status: Status }
  | { action: 'assign'; expected: number; assignee: string | null }
  | { action: 'spam'; expected: number; spam: boolean }
  | { action: 'reply'; expected: number; body: string }
  | { action: 'reply-close'; expected: number; body: string };

/** Whether a post sends an answer, whose text the page keeps when it is refused. */
export function isReply(action: string | null | undefined): boolean {
  return action === 'reply' || action === 'reply-close';
}

/**
 * The action a form posts. Throws `UnknownAction` for a post that names none of them, or a spam mark
 * that is neither `yes` nor `no`, which no form of the page sends; `transition` for a text that is no
 * status, as the store refuses one; and `FieldFaults` for an assignment without its field and for a message closed
 * with an answer in the field, which would be lost.
 */
export function parseMessageAction(form: URLSearchParams): MessageAction {
  const expected = versionOf(form) ?? 0;
  switch (form.get('action')) {
    case 'status': {
      const status = STATUSES.find((each) => each === form.get('status'));
      if (status === undefined) throw new InboxError('transition');
      return { action: 'status', expected, status };
    }
    case 'assign': {
      const assignee = form.get('assignee');
      if (assignee === null) throw new FieldFaults(new Map([['assignee', 'assignee']]));
      return {
        action: 'assign',
        expected,
        assignee: assignee === NOBODY || assignee === '' ? null : assignee,
      };
    }
    case 'spam': {
      const spam = form.get('spam');
      if (spam !== 'yes' && spam !== 'no') throw new UnknownAction();
      return { action: 'spam', expected, spam: spam === 'yes' };
    }
    case 'reply':
    case 'reply-close':
      return {
        action: form.get('action') === 'reply' ? 'reply' : 'reply-close',
        expected,
        body: form.get('body') ?? '',
      };
    case 'close':
      if ((form.get('body') ?? '').trim() !== '') {
        throw new FieldFaults(new Map([['body', 'unsentClose']]));
      }
      return { action: 'status', expected, status: 'closed' };
    default:
      throw new UnknownAction();
  }
}

/**
 * The name of whoever answers and of the organisation, the lines the page draws under the answer. A comma ends the first,
 * since the HTML part of an email writes the lines of one paragraph one after the other.
 */
export function signatureOf(
  name: { given: string; family: string } | undefined,
  settings: Pick<AppSettings, 'organisation'>,
): string[] {
  const whole = name === undefined ? '' : `${name.given} ${name.family}`.trim();
  return whole === '' ? [settings.organisation] : [`${whole},`, settings.organisation];
}

/**
 * An answer with its signature, the last of the eight paragraphs an email of an answer takes, so seven are left for the
 * text; a blank one stays blank, for the store to refuse.
 */
export function signed(body: string, signature: readonly string[]): string {
  return body.trim() === '' ? '' : `${body.trimEnd()}\n\n${signature.join('\n')}`;
}

/** Runs one action on the message `id`, inside the page's transaction: an answer and the end of it are one. */
export async function performMessageAction(
  client: Queryable,
  options: {
    id: string;
    action: MessageAction;
    settings: AppSettings;
    signature: readonly string[];
  },
): Promise<void> {
  const { id, action, settings, signature } = options;
  const { expected } = action;
  switch (action.action) {
    case 'status':
      await setStatus(client, { id, status: action.status, expected });
      return;
    case 'assign':
      await assign(client, { id, assignee: action.assignee, expected });
      return;
    case 'spam':
      await markSpam(client, { id, spam: action.spam, expected });
      return;
    case 'reply':
    case 'reply-close': {
      const body = signed(action.body, signature);
      const { version } = await reply(client, { id, body, expected }, templateSettings(settings));
      if (action.action === 'reply-close') {
        await setStatus(client, { id, status: 'closed', expected: version });
      }
      return;
    }
  }
}
