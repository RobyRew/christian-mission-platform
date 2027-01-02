/** What a post of the chat's side of the server left to be said over it (docs/slices/P2-14.md). */
import type { ChatErrorCode } from '@platform/season/chat/errors';

export interface ChatSaid {
  /** Why a reset was refused, or `form` for a form that could not be read. */
  refused?: ChatErrorCode | 'form' | undefined;
}
