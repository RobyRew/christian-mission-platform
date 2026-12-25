/**
 * What the page of the application and its request side share (docs/slices/P1-19.md, "The contract between the
 * server and the page"): the data the page draws, the values, the answers of a post, and the names of the
 * fields a post carries. Types and constants alone: nothing here reads a request, a database or a setting, so
 * a script of the browser may import it. `loadOnePage` of `load.ts` makes an `OnePage`; `handleApply` of
 * `handle.ts` and `handleApplications` of `enter.ts` answer the two addresses with an `OneDrawn` or an `EnterDrawn`.
 *
 * How the page of `/apply/[season]` uses it:
 *
 *     const drawn = await handleApply(Astro);
 *     if (drawn.view === 'answer') return drawn.response;     // a post that asked for JSON
 *     if (drawn.view === 'away') Astro.locals.seeOther = drawn.path;
 *     else Astro.response.status = drawn.status;              // and Retry-After from drawn.retryAfter
 *     // drawn.view: 'form' (drawn.page is an OnePage), 'status', 'closed', 'missing', 'unavailable'
 */
import type { ConsentRefs } from '@platform/apply/application';
import type { ApplicantConsent } from '@platform/apply/consents';
import type { FieldError } from '@platform/apply/core';
import type { Definition } from '@platform/forms/definition';
import type { Locale } from '@platform/i18n';

import type { Choice } from './words.ts';

/** The values of the form by the name of each field, as posted or as stored; a field with none is absent. */
export type OneValues = ReadonlyMap<string, readonly string[]>;

/** One fault of one field, the field as it was posted (`birthDate`, `pastor.reach`, `dependents.0.age`, `q.key`). */
export type OneFault = FieldError;

// ---------------------------------------------------------------------------------------------------------
// The names of what a post carries beside the answers
// ---------------------------------------------------------------------------------------------------------

/** `action`: what the post asks for. */
export const ACTION = 'action';
/** Check, ask for the code, and with `code` send; a second name asks for another code. */
export const SEND = 'send';
export const CODE_AGAIN = 'code-again';
/** The address of someone without an account. */
export const EMAIL = 'email';
/** The six digits of the message. */
export const CODE = 'code';
/** The form's token (`OnePage.token`), in a hidden field. */
export const TOKEN = 'token';
/** The field a person leaves empty, out of view and out of the reading order. */
export const HONEYPOT = 'website';
/**
 * The token again, in the address a form with file questions posts to: a body of that size is read only from a
 * browser that proves, before the body, that the form was drawn for it.
 */
export const FORM_PARAMETER = 'form';
/** The references of the consents' texts the form was drawn with (`OnePage.consents.texts`), in a hidden field. */
export const TEXTS = 'texts';
/** The version of a sent application (`OnePage.editing.version`), in a hidden field; none for a new one. */
export const EXPECTED = 'expected';
/** The bot check's token, posted when `OnePage.botCheck` is there. */
export const CHALLENGE = 'challenge';
/** The birth date in its three fields; `birthDate` whole is taken too. A fault of any of them is `birthDate`. */
export const BIRTH_DAY = 'birthDate.day';
export const BIRTH_MONTH = 'birthDate.month';
export const BIRTH_YEAR = 'birthDate.year';
/** A phone or an email in one field. */
export const PASTOR_REACH = 'pastor.reach';
export const GUARDIAN_REACH = 'guardian.reach';
/** What the names of the season's questions start with, as `FormFields` writes them. */
export const QUESTIONS = 'q.';
/** The digits of a code. */
export const CODE_DIGITS = 6;
/** The action the bot check's widget is drawn with. */
export const BOT_CHECK_ACTION = 'apply';

/** What a post of `/applications` asks for: `action`. */
export const ENTER_CODE = 'code';
export const ENTER = 'enter';
/** Ends the pass of this browser. */
export const LEAVE_DEVICE = 'leave-device';
/** Ties the person of the pass to the account that is signed in. */
export const TIE_ACCOUNT = 'tie-account';

// ---------------------------------------------------------------------------------------------------------
// The answers of a post that asked for JSON
// ---------------------------------------------------------------------------------------------------------

export type OneAnswer =
  /**
   * 422. `young` is the sentence of a birth date the season does not take, with the age the season says now: the
   * page may have been drawn while it said another.
   */
  | { state: 'faults'; errors: OneFault[]; young?: string }
  /** 200 */
  | { state: 'code'; email: string; minutes: number; again: number }
  /** 422 */
  | { state: 'code-fault'; code: 'wrong' | 'ended' }
  /** 200 */
  | { state: 'sent'; path: string }
  /** 409, after the code: this person has applied already */
  | { state: 'exists'; path: string }
  /** 409 */
  | { state: 'closed' }
  /** 429 */
  | { state: 'limited'; seconds: number }
  /** 503 */
  | { state: 'unavailable' }
  /**
   * 400 (the form is not of this browser, was drawn less than two seconds or more than a day ago, or the bot
   * check did not pass), 403 (a suspended person, told after the code) or 409 (another device saved since, the
   * questions or a consent's text changed, or the answers no longer change): the page is drawn again to go on.
   */
  | { state: 'refused'; reason: OneNotice };

// ---------------------------------------------------------------------------------------------------------
// The season's card and the lists
// ---------------------------------------------------------------------------------------------------------

/** The season as its card shows it, in the page's language. Days are `YYYY-MM-DD` in the season's own zone. */
export interface SeasonCard {
  slug: string;
  name: string;
  /** The first day; the person under 18 on it is a minor (`isMinor` of `@platform/apply/age`). */
  startsOn: string | null;
  endsOn: string | null;
  trainingDay: string | null;
  evaluationDay: string | null;
  /** The last day an application is taken. */
  closesOn: string | null;
  /** The age the season says, and the days it promises; null for what it does not say (P-297). */
  statedAge: number | null;
  answersOn: string | null;
  contributionDueOn: string | null;
  travelDueOn: string | null;
  /** Where the training is, the place a season has. */
  place: string | null;
  /** The cost of each region that has one, the amount already written in the page's language. */
  costs: readonly { region: string; amount: string | null; note: string | null }[];
  /** The season's picture from this service's own origin, or none. */
  photo: { src: string; width: number; height: number; alt: string } | null;
}

/** The choices of each list, with their words in the page's language, in the order they are drawn. */
export interface OneLists {
  languages: readonly Choice[];
  countries: readonly Choice[];
  /** The value is the country, `code` its calling code with the `+`. */
  phoneCountries: readonly (Choice & { code: string })[];
  helpDuring: readonly Choice[];
  helpBefore: readonly Choice[];
  tshirtSizes: readonly Choice[];
  tshirtFits: readonly Choice[];
  /** A child's T-shirt: the sizes by age, then the adult ones, each with the ages it is for (`sizesOfAge`). */
  childSizes: readonly (Choice & { from: number; to: number })[];
  experienceKinds: readonly Choice[];
  tripsBefore: readonly Choice[];
  /** Who the emergency contact is; the last is `other`, whose text is `emergency.relationshipOther`. */
  emergencyRelationships: readonly Choice[];
  /** Who the guardian is; the last is `other`, whose text is `guardian.relationshipOther`. */
  guardianRelationships: readonly Choice[];
  guardianLocales: readonly Choice[];
  /** The months by name, `1` to `12`. */
  months: readonly Choice[];
  /** The known churches, for the suggestions of the field `church`. */
  churches: readonly string[];
}

/** The most code points of each text, and the entries of each list: `LIMITS` of `@platform/apply/core`. */
export type OneLimits = Readonly<Record<string, number>>;

// ---------------------------------------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------------------------------------

/** A sentence above the form, each with its words under `applyOne.notice.<name>`. */
export type OneNotice =
  /** The form's token is not of this browser and season. */
  | 'foreign'
  /** Drawn less than two seconds ago. */
  | 'fast'
  /** Drawn more than a day ago. */
  | 'again'
  /** The body could not be read, or is too large. */
  | 'unreadable'
  /** The bot check did not pass. */
  | 'challenge'
  /** The limit; `retryAfter` says how long. */
  | 'limit'
  /** Another device saved since. */
  | 'stale'
  /** The text of a consent changed since the page was drawn. */
  | 'texts'
  /** The season's questions changed since the page was drawn. */
  | 'changed'
  /** The person is suspended; told only after the code. */
  | 'suspended'
  /** The address belongs to another person. */
  | 'held'
  /** The answers no longer change. */
  | 'not-editable'
  /** The server could not finish; nothing was sent. */
  | 'failed';

export interface OnePage {
  locale: Locale;
  season: SeasonCard;
  lists: OneLists;
  limits: OneLimits;

  /**
   * Who fills it in: `new`, someone the server does not know, who proves the address with a code; `pass`, the
   * holder of an applicant's pass; `session`, someone signed in.
   */
  who: 'new' | 'pass' | 'session';
  /** The address and whether it is fixed (proven already), drawn as text then and not asked. */
  email: { value: string; fixed: boolean };
  /** Whether Send leads to a code: false with a pass, or a session whose provider holds the address verified. */
  asksCode: boolean;
  /**
   * The editing of what was sent, with the version for the hidden field `expected`; none for a new
   * application. With it the button saves, and nothing asks for a code.
   */
  editing: { version: number; path: string } | undefined;

  /** What was typed after a refusal, otherwise what is known. The birth date is in its three fields. */
  values: OneValues;
  /** The sealed groups given already: drawn empty with a line that says so; left empty they stay as they are. */
  given: { pastor: boolean; guardian: boolean };
  /** Whether the birth date of `values` makes the person a minor on the season's first day. */
  minor: boolean;

  /** The season's questions; none when it asks nothing. */
  questions:
    | {
        definition: Definition;
        /** The answers by the question's key, without the prefix. */
        answers: Readonly<Record<string, unknown>>;
        /** The files given already, by the question's key. A file posted takes its place. */
        files: Readonly<Record<string, { name: string; href: string }>>;
      }
    | undefined;

  consents: {
    /** The addresses of the two pages on the public site. */
    privacy: string;
    rules: string;
    /** The value of the hidden field `texts`. */
    texts: string;
    refs: ConsentRefs;
    /** The consents answered under another text than the one drawn: their boxes are empty. */
    renewed: readonly ApplicantConsent[];
  };

  /** The value of the hidden field `token`. */
  token: string;
  /** The bot check's widget, when the deployment has its keys; its action is `BOT_CHECK_ACTION`. */
  botCheck: { siteKey: string; script: string } | undefined;

  /** The code's part, drawn where Send is, when one is asked for. */
  code:
    | { email: string; minutes: number; again: number; fault: 'wrong' | 'ended' | undefined }
    | undefined;
  errors: readonly OneFault[];
  notice: OneNotice | undefined;
}

// ---------------------------------------------------------------------------------------------------------
// Coming back: /applications
// ---------------------------------------------------------------------------------------------------------

/** One application of the list; its page is `path`. */
export interface EnterRow {
  season: string;
  status:
    'draft' | 'submitted' | 'in_review' | 'accepted' | 'waitlisted' | 'declined' | 'withdrawn';
  path: string;
}

/**
 * The account of the person whose applications are drawn:
 * - `none`: they have one, or it is not to be offered.
 * - `open`: they came by a code: `href` leads to the sign-in and back here ("Open your account").
 * - `tie`: this browser also holds a fresh sign-in, of `handle`: the button posts `TIE_ACCOUNT`.
 */
export type AccountPart =
  { state: 'none' } | { state: 'open'; href: string } | { state: 'tie'; handle: string };

/** What `/applications` draws. */
export type EnterDrawn = { retryAfter?: number; locale: Locale } & (
  | { view: 'answer'; response: Response }
  | { view: 'away'; path: string }
  | {
      /** The address, then its code. */
      view: 'enter';
      status: number;
      email: string;
      code: { minutes: number; again: number; fault: 'wrong' | 'ended' | undefined } | undefined;
      /** A fault of the address. */
      errors: readonly OneFault[];
      notice: OneNotice | undefined;
      token: string;
      botCheck: OnePage['botCheck'];
    }
  | {
      view: 'list';
      status: number;
      applications: readonly EnterRow[];
      /** Whether the browser holds a pass: "Leave this device" then posts `LEAVE_DEVICE`. */
      pass: boolean;
      account: AccountPart;
      /**
       * Someone signed in asked for the application of a season their person has none for, as one does who applied
       * with another address than their account's and follows the email.
       */
      elsewhere: boolean;
      /** The tie was refused: the person has an account, or the account another person with records. */
      refusedTie: boolean;
      token: string;
    }
  | { view: 'unavailable'; status: number }
);
