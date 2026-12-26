/**
 * What the two halves of `/apply/[season]` share (docs/slices/P1-12.md, part 3, ruling 54; docs/slices/
 * P1-19.md): the form (`components/apply/`) and what was sent (`components/application/`). The page reads the
 * season and the person's application once, gives both halves the same context, and draws the view one of them
 * names.
 */
import type { OwnView } from '@platform/apply/application';
import type { StepKey } from '@platform/apply/steps';
import type { Logger } from '@platform/core/log';
import type { Definition } from '@platform/forms/definition';
import type pg from 'pg';

import type { ApplicantVisit, ApplyServices } from '../../applicant.ts';

import type { ApplySeason } from './season.ts';

/** One request to the pages of one season. */
export interface ApplyContext {
  request: ApplicantVisit;
  services: ApplyServices;
  pool: pg.Pool;
  season: ApplySeason;
  /** The address of the request, whose `?lang=` every link and redirect keeps. */
  url: URL;
  requestId: string;
  log: Logger;
}

/**
 * The person's application as one read gave it, with its questions: those of the version it answers, or for a
 * draft the season's current published ones when they are later, since the next save moves it there (decision
 * 12).
 */
export interface OwnPage {
  own: OwnView;
  definition: Definition;
  /** The groups it has, in order (`stepsFor`), as the page of what was sent lists them. */
  steps: readonly StepKey[];
  /** Whether the person has an application to another season too: then there is a list to go back to. */
  several: boolean;
}

/**
 * The actions on an application that was sent, each a post of the page with its own name in `action`: withdrawing it,
 * asking a parent or guardian again, and, once it is accepted, the travel details of the short second part
 * (docs/slices/P1-22.md, 3.10).
 */
export const OWN_ACTIONS = ['withdraw', 'ask', 'travel'] as const;
export type OwnAction = (typeof OWN_ACTIONS)[number];

export function isOwnAction(value: unknown): value is OwnAction {
  return typeof value === 'string' && (OWN_ACTIONS as readonly string[]).includes(value);
}

/**
 * What an action on the whole application answers: a path the browser is sent to, or a view drawn again with
 * the status of its refusal. `retryAfter` goes with 429.
 */
export type OwnOutcome =
  | { done: string }
  | {
      view: 'status';
      status: 200 | 400 | 403 | 404 | 409 | 422 | 429 | 500 | 503;
      refusal: OwnRefusal | undefined;
      /** The question before an action that cannot be undone. */
      asking?: 'withdraw';
      retryAfter?: number;
    };

/**
 * Why an action on the whole application was refused: the token's reasons and the limit (decision 16), and
 * those of `ApplyError` (`stale`, `limit`, `not-editable`). `ask-us`: the answers are changed by the office from now on;
 * the page says so to whoever asks to change them, and to nobody before (docs/slices/P1-24.md, 2.3, rule 10).
 */
export interface OwnRefusal {
  code: 'token' | 'fast' | 'old' | 'limit' | 'stale' | 'not-editable' | 'ask-us' | 'failed';
}
