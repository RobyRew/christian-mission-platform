/**
 * The line that says what was just done to a message (`?done=<action>` after its post; docs/slices/P1-22.md, 3.7), in
 * the words of what the message is now: an address opened again later says nothing that is not so any more, and an
 * answer is said to be on its way only while the last one of the thread is the reader's own.
 */
import type { Translate } from '@platform/i18n';

import type { MessagePage } from './load.ts';
import { personText } from './words.ts';

export function doneText(
  t: Translate,
  url: URL,
  { message, names }: Pick<MessagePage, 'message' | 'names'>,
  me: string,
): { done: string; then?: string } | undefined {
  const closed = message.status === 'closed';
  switch (url.searchParams.get('done')) {
    case 'reply':
    case 'reply-close':
      return message.replies.at(-1)?.author !== me
        ? undefined
        : {
            done: t('inbox.done.reply', { name: message.name }),
            ...(closed ? { then: t('inbox.done.closed') } : {}),
          };
    case 'status':
      return { done: t(closed ? 'inbox.done.closed' : 'inbox.done.reopened') };
    case 'spam':
      return { done: t(message.spam ? 'inbox.done.spam' : 'inbox.done.notSpam') };
    case 'assign':
      return {
        done:
          message.assignee === null
            ? t('inbox.done.nobody')
            : message.assignee === me
              ? t('inbox.done.mine')
              : t('inbox.done.given', { name: personText(t, names, message.assignee) }),
      };
    case 'place':
      return message.proposal === null ? undefined : { done: t('inbox.done.place') };
    default:
      return undefined;
  }
}
