/**
 * The sign-in experience of shared mode (P0-07, decision 14): what a run would write into a provider that
 * also serves the owner's other applications, field by field, for the owner to approve or not.
 *
 * Pure: no request, no setting. Field names are the provider's own, at the version the platform pins.
 */
import type { InstanceWideField } from './desired-state.ts';

// The type makes this list name each field of the desired sign-in experience but `branding` and `color`
// exactly once; the order is that object's order.
const FIELDS: Readonly<Record<InstanceWideField, true>> = {
  signInMode: true,
  signUp: true,
  signIn: true,
  socialSignInConnectorTargets: true,
  passkeySignIn: true,
  mfa: true,
  adaptiveMfa: true,
  captchaPolicy: true,
  sentinelPolicy: true,
  verificationCodePolicy: true,
  emailBlocklistPolicy: true,
  termsOfUseUrl: true,
  privacyPolicyUrl: true,
  agreeToTermsPolicy: true,
  languageInfo: true,
};

/** The top-level sign-in-experience fields shared mode compares, reports and, when approved, writes. */
export const INSTANCE_WIDE_FIELDS: readonly string[] = Object.freeze(Object.keys(FIELDS));

const EMAIL = 'email';

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isEmailEntry(value: unknown): value is Json {
  return isRecord(value) && value['identifier'] === EMAIL;
}

/**
 * The instance's sign-up form with an email collected and verified, where the instance lets that be added.
 *
 * - Email is the one identifier of sign-up: the form is given `verify: true`, and its secondary entries
 *   are completed as in the last case.
 * - Email is one of several identifiers of sign-up: the form is given back as the instance has it. The
 *   provider's form lets the visitor choose among them, so no entry is added and none is changed; an
 *   account that chose another identifier holds a session and nothing more (decision 16).
 * - Email is not an identifier of sign-up: the identifiers, password and verify stay as the instance has
 *   them. Email goes in as a secondary identifier that must be verified, unless a secondary email entry is
 *   there already; a secondary email entry that is not verified is made verified.
 */
function completeSignUp(current: unknown): Json {
  const held: Json = isRecord(current)
    ? current
    : { identifiers: [], password: false, verify: false, secondaryIdentifiers: [] };
  const identifiers: unknown[] = Array.isArray(held['identifiers']) ? held['identifiers'] : [];
  const secondary: unknown[] = Array.isArray(held['secondaryIdentifiers'])
    ? held['secondaryIdentifiers']
    : [];

  const asksEmail = identifiers.includes(EMAIL);
  if (asksEmail && identifiers.length > 1) return { ...held };
  const form: Json = asksEmail ? { ...held, verify: true } : { ...held };

  const completed = secondary.map((entry) =>
    isEmailEntry(entry) && entry['verify'] !== true ? { ...entry, verify: true } : entry,
  );
  if (!asksEmail && !secondary.some(isEmailEntry)) {
    completed.push({ identifier: EMAIL, verify: true });
  }

  const changed =
    completed.length !== secondary.length ||
    completed.some((entry, index) => entry !== secondary[index]);
  // A form without secondary identifiers that needs none is given back as it is: adding an empty list
  // would read as a difference on every run.
  if (!changed && !('secondaryIdentifiers' in held)) return form;
  return { ...form, secondaryIdentifiers: completed };
}

/**
 * The instance's sign-in methods with email and a verification code among them.
 *
 * Every method stays in its place. An email method is given the verification code and keeps its password
 * and whether the password comes first; without one, an email method by code alone is added at the end.
 */
function completeSignIn(current: unknown): Json {
  const held: Json = isRecord(current) ? current : { methods: [] };
  const methods: unknown[] = Array.isArray(held['methods']) ? held['methods'] : [];

  const completed = methods.map((method) =>
    isEmailEntry(method) && method['verificationCode'] !== true
      ? { ...method, verificationCode: true }
      : method,
  );
  if (!methods.some(isEmailEntry)) {
    completed.push({
      identifier: EMAIL,
      password: false,
      verificationCode: true,
      isPasswordPrimary: false,
    });
  }
  return { ...held, methods: completed };
}

/**
 * For each field in {@link INSTANCE_WIDE_FIELDS}, the value a run of shared mode would write if the owner
 * approved that field, in that list's order.
 *
 * `signUp` and `signIn` are completed from what the instance holds, never replaced. Every other field is
 * the value own mode wants (`desired`); a field `desired` does not hold is left out.
 */
export function sharedSignInExperience(
  current: Readonly<Record<string, unknown>>,
  desired: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const field of INSTANCE_WIDE_FIELDS) {
    if (field === 'signUp') result[field] = completeSignUp(current[field]);
    else if (field === 'signIn') result[field] = completeSignIn(current[field]);
    else if (desired[field] !== undefined) result[field] = desired[field];
  }
  return result;
}
