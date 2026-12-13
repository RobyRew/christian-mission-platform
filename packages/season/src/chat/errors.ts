/**
 * The refusals of the platform's side of the chat (docs/slices/P2-14.md). A message names its code, never a
 * value a person typed.
 *
 * - `invalid`: the input does not pass (an id out of form, a ticket out of form).
 * - `outside_chat`: no person, or one in the roster of no season the chat serves now (choice 5).
 * - `waiting`: a request to reset the person's chat access is waiting to be sent already (choice 8).
 */

export type ChatErrorCode = 'invalid' | 'outside_chat' | 'waiting';

const MESSAGES: Readonly<Record<ChatErrorCode, string>> = {
  invalid: 'The input does not pass',
  outside_chat: 'The person is in no roster the chat serves',
  waiting: 'A reset of the person’s chat access is waiting to be sent',
};

export class ChatError extends Error {
  readonly code: ChatErrorCode;

  constructor(code: ChatErrorCode) {
    super(MESSAGES[code]);
    this.name = 'ChatError';
    this.code = code;
  }
}
