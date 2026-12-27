/**
 * The addresses of the place Messages (docs/slices/P1-23.md, section 4), which its views share: the place itself opens
 * the inbox for whoever answers it, and "For me" for everybody else (pages/messages/index.astro).
 */

/** The place, and its first page for whoever opens it. */
export const MESSAGES_PATH = '/messages';

/** What the platform told a person, for whoever has the inbox at the address of the place. */
export const FOR_ME_PATH = `${MESSAGES_PATH}/for-me`;

/** The page a message to many people is written on (../../shell/make.ts names the same). */
export const NEW_MESSAGE_PATH = `${MESSAGES_PATH}/new`;
