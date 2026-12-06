import { describe, expect, test } from 'vitest';

import { desiredState } from './desired-state.ts';
import { loadSettings } from './settings.ts';
import { INSTANCE_WIDE_FIELDS, sharedSignInExperience } from './shared.ts';

// P0-07 acceptance 8 (decision 14): the merge shared mode offers the owner, field by field.

const env = {
  IDP_ENDPOINT: 'https://auth.example.org',
  IDP_MANAGEMENT_APP_ID: 'management-app',
  IDP_MANAGEMENT_APP_SECRET: 'management-secret',
  APP_ORIGIN: 'https://app.example.org',
  WEB_ORIGIN: 'https://example.org',
  ORG_NAME: 'Example Missions',
  IDP_PRIMARY_COLOR: '#d9541e',
  IDP_SMTP_HOST: 'smtp.example.org',
  IDP_SMTP_PORT: '587',
  IDP_SMTP_USER: 'mailer',
  IDP_SMTP_PASSWORD: 'smtp-password',
  IDP_MAIL_FROM: 'missions@example.org',
  IDP_TURNSTILE_SITE_KEY: 'site-key',
  IDP_TURNSTILE_SECRET_KEY: 'turnstile-secret',
};

const desired: Readonly<Record<string, unknown>> = desiredState(loadSettings(env)).signInExperience;

interface SignUp {
  identifiers: string[];
  password: boolean;
  verify: boolean;
  secondaryIdentifiers?: { identifier: string; verify?: boolean }[];
}

interface Method {
  identifier: string;
  password: boolean;
  verificationCode: boolean;
  isPasswordPrimary: boolean;
}

const EMAIL_CODE: Method = {
  identifier: 'email',
  password: false,
  verificationCode: true,
  isPasswordPrimary: false,
};

const USERNAME_PASSWORD: Method = {
  identifier: 'username',
  password: true,
  verificationCode: false,
  isPasswordPrimary: true,
};

/** A shared instance that signs up and signs in by user name and password. */
function sharedInstance(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    signInMode: 'SignInAndRegister',
    signUp: { identifiers: ['username'], password: true, verify: false, secondaryIdentifiers: [] },
    signIn: { methods: [USERNAME_PASSWORD] },
    socialSignInConnectorTargets: ['github'],
    passkeySignIn: {},
    mfa: { factors: [], policy: 'UserControlled' },
    captchaPolicy: {},
    termsOfUseUrl: 'https://other.example.org/terms',
    privacyPolicyUrl: 'https://other.example.org/privacy',
    branding: { logoUrl: 'https://other.example.org/logo.svg' },
    color: { primaryColor: '#6139F6', isDarkModeEnabled: true, darkPrimaryColor: '#8768F8' },
    ...overrides,
  };
}

function signUpOf(result: Record<string, unknown>): SignUp {
  return result['signUp'] as SignUp;
}

function methodsOf(result: Record<string, unknown>): Method[] {
  return (result['signIn'] as { methods: Method[] }).methods;
}

describe('acceptance 8: the fields shared mode considers', () => {
  test('are the sign-in experience’s fields of own mode except branding and color, in their order', () => {
    expect(INSTANCE_WIDE_FIELDS).toEqual(
      Object.keys(desired).filter((name) => name !== 'branding' && name !== 'color'),
    );
    expect(INSTANCE_WIDE_FIELDS).toEqual([
      'signInMode',
      'signUp',
      'signIn',
      'socialSignInConnectorTargets',
      'passkeySignIn',
      'mfa',
      'adaptiveMfa',
      'captchaPolicy',
      'sentinelPolicy',
      'verificationCodePolicy',
      'emailBlocklistPolicy',
      'termsOfUseUrl',
      'privacyPolicyUrl',
      'agreeToTermsPolicy',
      'languageInfo',
    ]);
    expect(INSTANCE_WIDE_FIELDS).not.toContain('branding');
    expect(INSTANCE_WIDE_FIELDS).not.toContain('color');
  });

  test('the merge gives a value for each considered field and none for branding or color', () => {
    const result = sharedSignInExperience(sharedInstance(), desired);

    expect(Object.keys(result).toSorted()).toEqual([...INSTANCE_WIDE_FIELDS].toSorted());
    expect(result).not.toHaveProperty('branding');
    expect(result).not.toHaveProperty('color');
  });
});

describe('acceptance 8: sign-up is completed, never replaced', () => {
  test('an instance that signs up by user name with a password gains the email as a verified secondary identifier', () => {
    const result = sharedSignInExperience(sharedInstance(), desired);

    expect(signUpOf(result)).toEqual({
      identifiers: ['username'],
      password: true,
      verify: false,
      secondaryIdentifiers: [{ identifier: 'email', verify: true }],
    });
  });

  test('a sign-up without secondary identifiers gains the email as the only one', () => {
    const result = sharedSignInExperience(
      sharedInstance({ signUp: { identifiers: ['username'], password: true, verify: false } }),
      desired,
    );

    expect(signUpOf(result)).toEqual({
      identifiers: ['username'],
      password: true,
      verify: false,
      secondaryIdentifiers: [{ identifier: 'email', verify: true }],
    });
  });

  test('other secondary identifiers stay in place and the email comes after them', () => {
    const result = sharedSignInExperience(
      sharedInstance({
        signUp: {
          identifiers: ['username'],
          password: true,
          verify: false,
          secondaryIdentifiers: [{ identifier: 'phone', verify: false }],
        },
      }),
      desired,
    );

    expect(signUpOf(result).secondaryIdentifiers).toEqual([
      { identifier: 'phone', verify: false },
      { identifier: 'email', verify: true },
    ]);
  });

  test('an instance that already has the email as identifier gains nothing', () => {
    const signUp = {
      identifiers: ['username', 'email'],
      password: true,
      verify: true,
      secondaryIdentifiers: [],
    };

    const result = sharedSignInExperience(sharedInstance({ signUp }), desired);

    expect(signUpOf(result)).toEqual(signUp);
  });

  test.each([
    ['without verify', { identifier: 'email' }],
    ['with verify false', { identifier: 'email', verify: false }],
  ])('an email entry %s gets verify true and keeps its place', (_label, entry) => {
    const result = sharedSignInExperience(
      sharedInstance({
        signUp: {
          identifiers: ['username'],
          password: true,
          verify: false,
          secondaryIdentifiers: [entry, { identifier: 'phone', verify: false }],
        },
      }),
      desired,
    );

    expect(signUpOf(result)).toEqual({
      identifiers: ['username'],
      password: true,
      verify: false,
      secondaryIdentifiers: [
        { identifier: 'email', verify: true },
        { identifier: 'phone', verify: false },
      ],
    });
  });
});

// Ruling 17 of "After the review: part 1": sign-up is completed where the email is already asked for.
describe('ruling 17: a sign-up that already asks for the email', () => {
  test.each([
    ['without a password', false],
    ['with a password', true],
  ])('the email as the one identifier, not verified, %s, is made verified', (_label, password) => {
    const signUp = { identifiers: ['email'], password, verify: false, secondaryIdentifiers: [] };

    const result = sharedSignInExperience(sharedInstance({ signUp }), desired);

    expect(signUpOf(result)).toEqual({ ...signUp, verify: true });
  });

  test('the email as the one identifier, verified, stays as it is', () => {
    const signUp = { identifiers: ['email'], password: false, verify: true };

    const result = sharedSignInExperience(sharedInstance({ signUp }), desired);

    expect(signUpOf(result)).toEqual(signUp);
  });

  test.each([
    [
      'email and user name, unverified',
      {
        identifiers: ['email', 'username'],
        password: true,
        verify: false,
        secondaryIdentifiers: [],
      },
    ],
    [
      'user name and email, with other secondary entries',
      {
        identifiers: ['username', 'email'],
        password: true,
        verify: false,
        secondaryIdentifiers: [
          { identifier: 'phone', verify: false },
          { identifier: 'email', verify: false },
        ],
      },
    ],
    [
      'email and phone, verified',
      { identifiers: ['email', 'phone'], password: false, verify: true },
    ],
  ])(
    'several identifiers of which the email is one (%s) are left as the instance has them',
    (_label, signUp) => {
      const result = sharedSignInExperience(sharedInstance({ signUp }), desired);

      expect(signUpOf(result)).toEqual(signUp);
    },
  );

  test('several identifiers without the email gain the email as a verified secondary identifier', () => {
    const signUp = { identifiers: ['username', 'phone'], password: true, verify: false };

    const result = sharedSignInExperience(sharedInstance({ signUp }), desired);

    expect(signUpOf(result)).toEqual({
      ...signUp,
      secondaryIdentifiers: [{ identifier: 'email', verify: true }],
    });
  });
});

describe('acceptance 8: sign-in methods are completed, never replaced', () => {
  test('a missing email method is appended after the instance’s methods', () => {
    const result = sharedSignInExperience(sharedInstance(), desired);

    expect(methodsOf(result)).toEqual([USERNAME_PASSWORD, EMAIL_CODE]);
  });

  test('the email method gains the code, keeps its password, and every method keeps its place', () => {
    const phone: Method = {
      identifier: 'phone',
      password: false,
      verificationCode: true,
      isPasswordPrimary: false,
    };
    const email: Method = {
      identifier: 'email',
      password: true,
      verificationCode: false,
      isPasswordPrimary: true,
    };

    const result = sharedSignInExperience(
      sharedInstance({ signIn: { methods: [USERNAME_PASSWORD, email, phone] } }),
      desired,
    );

    expect(methodsOf(result)).toEqual([
      USERNAME_PASSWORD,
      { identifier: 'email', password: true, verificationCode: true, isPasswordPrimary: true },
      phone,
    ]);
  });

  test('an email method that already has the code is kept as it is', () => {
    const email: Method = {
      identifier: 'email',
      password: true,
      verificationCode: true,
      isPasswordPrimary: false,
    };

    const result = sharedSignInExperience(
      sharedInstance({ signIn: { methods: [email, USERNAME_PASSWORD] } }),
      desired,
    );

    expect(methodsOf(result)).toEqual([email, USERNAME_PASSWORD]);
  });
});

describe('acceptance 8: a current value of another shape', () => {
  test.each([
    ['missing', {}],
    ['not an object', { signUp: 'username', signIn: null }],
    ['an array', { signUp: ['username'], signIn: [USERNAME_PASSWORD] }],
  ])('%s is taken as the provider’s empty form', (_label, current) => {
    const result = sharedSignInExperience(current, desired);

    expect(signUpOf(result).identifiers).toEqual([]);
    expect(signUpOf(result).secondaryIdentifiers).toEqual([{ identifier: 'email', verify: true }]);
    expect(methodsOf(result)).toEqual([EMAIL_CODE]);
  });
});

describe('acceptance 8: every other considered field', () => {
  test('is the desired value of own mode, whatever the instance holds', () => {
    const result = sharedSignInExperience(sharedInstance(), desired);

    const others = INSTANCE_WIDE_FIELDS.filter((name) => name !== 'signUp' && name !== 'signIn');
    expect(others.length).toBeGreaterThan(10);
    for (const name of others) expect(result[name]).toEqual(desired[name]);
    expect(result['socialSignInConnectorTargets']).toEqual([]);
    expect(result['termsOfUseUrl']).toBe('https://example.org/terms');
    expect(result['captchaPolicy']).toEqual({ enabled: true });
  });
});

describe('acceptance 8: the arguments', () => {
  test('are changed by the merge in no way', () => {
    const current = sharedInstance({
      signUp: {
        identifiers: ['username'],
        password: true,
        verify: false,
        secondaryIdentifiers: [{ identifier: 'email' }],
      },
      signIn: {
        methods: [
          USERNAME_PASSWORD,
          {
            identifier: 'email',
            password: true,
            verificationCode: false,
            isPasswordPrimary: false,
          },
        ],
      },
    });
    const desiredCopy = structuredClone(desired);
    const currentCopy = structuredClone(current);

    const result = sharedSignInExperience(current, desired);
    const missing = sharedSignInExperience(sharedInstance(), desired);

    expect(current).toEqual(currentCopy);
    expect(desired).toEqual(desiredCopy);
    expect(signUpOf(result).secondaryIdentifiers).toEqual([{ identifier: 'email', verify: true }]);
    expect(methodsOf(missing)).toHaveLength(2);
    expect(methodsOf(sharedInstance())).toEqual([USERNAME_PASSWORD]);
    expect(desired['signUp']).toEqual({ identifiers: ['email'], password: false, verify: true });
  });
});
