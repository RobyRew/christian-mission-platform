/**
 * The moves of a message's status (docs/slices/P1-09.md, decision 16), each with the words of its button, read by the
 * card that handles a message and by the bar of a phone. The step that ends or reopens it stands last.
 */
import type { Status } from '@platform/contact/inbox';
import type { MessageKey } from '@platform/i18n';

export const MOVES: Readonly<Record<Status, readonly { to: Status; words: MessageKey }[]>> = {
  new: [
    { to: 'open', words: 'inbox.button.open' },
    { to: 'closed', words: 'inbox.button.close' },
  ],
  open: [{ to: 'closed', words: 'inbox.button.close' }],
  closed: [{ to: 'open', words: 'inbox.button.reopen' }],
};
