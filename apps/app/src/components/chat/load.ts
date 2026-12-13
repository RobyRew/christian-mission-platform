/**
 * What the pages of the chat read (docs/slices/P2-14.md): the Chat tab of the portal (a fresh ticket in the
 * frame's address and the seasons that wait for a guardian's consent, in the person's own context), the
 * badge of the tab (the unread total), and the panel's page (the rosters sent, a search of the people the chat
 * serves, the reset requests, under `chat.reset_access`). The rules are in packages/season/src/chat.
 */
import type { Actor } from '@platform/core/access/authorize';
import type { Environment } from '@platform/core/settings';
import { type ChatService, chatServiceOf } from '@platform/season/chat/settings';
import {
  type ChatPerson,
  issueTicket,
  listResets,
  type OwnGate,
  ownGates,
  ownUnread,
  type ResetRow,
  rosterStates,
  type RosterState,
  searchPeople,
} from '@platform/season/chat/store';
import type pg from 'pg';

import { asOwn } from '../../applicant.ts';
import { asStaff } from '../../staff.ts';

/** The Chat tab's address. */
export const CHAT_PATH = '/chat';
/** The panel's page of the chat. */
export const CHAT_PANEL_PATH = '/admin/chat';

/**
 * The chat service this deployment speaks to: its origin from `app`'s settings, the secret from the
 * environment; nothing without either, and the chat is then not available.
 */
export function chatServiceFor(
  chatOrigin: string | undefined,
  env: Environment = process.env,
): ChatService | undefined {
  return chatServiceOf(chatOrigin, env);
}

/**
 * The frame's address: the service's root with the ticket and the language in the fragment, which no server
 * log and no `Referer` carries (choice 2).
 */
export function frameAddress(origin: string, ticket: string, locale: string): string {
  const fragment = new URLSearchParams({ ticket, lang: locale });
  return `${origin}/#${fragment.toString()}`;
}

/** What the Chat tab draws. */
export type ChatPage =
  | { kind: 'off' }
  | { kind: 'frame'; src: string; gates: OwnGate[] }
  /** An account without a person yet: the chat has nobody to sign in. */
  | { kind: 'nobody' };

/**
 * The Chat tab for a person: without the service, `off`; else a ticket issued in their own context and the
 * seasons whose chat waits for their guardian's consent.
 */
export async function loadChatPage(
  pool: pg.Pool,
  person: string | undefined,
  service: ChatService | undefined,
  locale: string,
): Promise<ChatPage> {
  if (service === undefined) return { kind: 'off' };
  if (person === undefined) return { kind: 'nobody' };
  return asOwn(pool, person, async (client) => {
    const gates = await ownGates(client);
    const ticket = await issueTicket(client, person);
    return { kind: 'frame', src: frameAddress(service.origin, ticket, locale), gates };
  });
}

/**
 * The unread total the Chat tab's badge draws, or nothing when it cannot be read: the layout draws it on every
 * page, and a page does not fail for it.
 */
export async function chatBadgeCount(
  pool: pg.Pool | undefined,
  person: string | undefined,
): Promise<number | undefined> {
  if (pool === undefined || person === undefined) return undefined;
  try {
    return await asOwn(pool, person, ownUnread);
  } catch {
    return undefined;
  }
}

/** What the panel's page draws. */
export interface ChatPanel {
  rosters: RosterState[];
  resets: ResetRow[];
  /** The query searched, trimmed, or nothing when the page was opened without one. */
  query: string | undefined;
  found: ChatPerson[];
}

/** The panel's page under `chat.reset_access`, with the people whose name holds `query` when one is given. */
export async function loadChatPanel(
  pool: pg.Pool,
  actor: Actor,
  query: string | null,
): Promise<ChatPanel> {
  return asStaff(pool, actor, 'chat.reset_access', async (client) => {
    const rosters = await rosterStates(client);
    const resets = await listResets(client);
    const asked = query?.trim();
    const found = asked === undefined || asked === '' ? [] : await searchPeople(client, asked);
    return { rosters, resets, query: asked === '' ? undefined : asked, found };
  });
}
