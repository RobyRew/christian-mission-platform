/**
 * The settings of templates and notices (docs/slices/P1-14.md, "src/settings.ts" and acceptance test 9).
 */
import { SettingsError } from '@platform/core/settings';
import { describe, expect, test } from 'vitest';

import { readTemplateSettings } from '../src/settings.ts';

const VALID = {
  ORG_NAME: 'Example Mission',
  APP_ORIGIN: 'https://app.example.org',
  WEB_ORIGIN: 'https://example.org',
};

function failure(env: Readonly<Record<string, string | undefined>>): SettingsError {
  try {
    readTemplateSettings(env);
  } catch (error) {
    expect(error).toBeInstanceOf(SettingsError);
    if (error instanceof SettingsError) return error;
  }
  throw new Error('readTemplateSettings did not throw');
}

describe('9. readTemplateSettings', () => {
  test('9. reads the organisation, the two origins and no reply-to', () => {
    const settings = readTemplateSettings(VALID);
    expect(settings.orgName).toBe('Example Mission');
    expect(settings.appOrigin).toBe('https://app.example.org');
    expect([...settings.allowedOrigins].sort()).toEqual(
      ['https://app.example.org', 'https://example.org'].sort(),
    );
    expect(settings.replyTo).toBeUndefined();
  });

  test('9. reads MAIL_REPLY_TO when it is an address', () => {
    const settings = readTemplateSettings({ ...VALID, MAIL_REPLY_TO: 'replies@example.org' });
    expect(settings.replyTo).toBe('replies@example.org');
  });

  test('9. names ORG_NAME, APP_ORIGIN and WEB_ORIGIN when absent, and not MAIL_REPLY_TO', () => {
    const error = failure({});
    expect(error.settings).toEqual(
      expect.arrayContaining(['ORG_NAME', 'APP_ORIGIN', 'WEB_ORIGIN']),
    );
    expect(error.settings).not.toContain('MAIL_REPLY_TO');
  });

  test.each(['ORG_NAME', 'APP_ORIGIN', 'WEB_ORIGIN'] as const)(
    '9. names %s alone when only it is absent',
    (name) => {
      const env: Record<string, string> = { ...VALID };
      Reflect.deleteProperty(env, name);
      expect(failure(env).settings).toEqual([name]);
    },
  );

  test('9. names each setting out of form, with no value in the message', () => {
    const env = {
      ORG_NAME: 'Example\u0007Quorvalin',
      APP_ORIGIN: 'app.quorvalin.example',
      WEB_ORIGIN: 'https://quorvalin.example/path',
      MAIL_REPLY_TO: 'not an address quorvalin',
    };
    const error = failure(env);
    expect([...error.settings].sort()).toEqual(
      ['APP_ORIGIN', 'MAIL_REPLY_TO', 'ORG_NAME', 'WEB_ORIGIN'].sort(),
    );
    expect(error.message).not.toMatch(/quorvalin/i);
  });

  test('9. names MAIL_REPLY_TO alone when only it is out of form', () => {
    const error = failure({ ...VALID, MAIL_REPLY_TO: 'Replies <replies@example.org>' });
    expect(error.settings).toEqual(['MAIL_REPLY_TO']);
    expect(error.message).not.toContain('replies@example.org');
  });

  test('9. refuses http://example.org as an origin', () => {
    expect(failure({ ...VALID, APP_ORIGIN: 'http://example.org' }).settings).toEqual([
      'APP_ORIGIN',
    ]);
    expect(failure({ ...VALID, WEB_ORIGIN: 'http://example.org' }).settings).toEqual([
      'WEB_ORIGIN',
    ]);
  });

  test('9. accepts http://127.0.0.1:4321 as an origin', () => {
    const settings = readTemplateSettings({
      ...VALID,
      APP_ORIGIN: 'http://127.0.0.1:4321',
      WEB_ORIGIN: 'http://127.0.0.1:4322',
    });
    expect(settings.appOrigin).toBe('http://127.0.0.1:4321');
    expect(settings.allowedOrigins).toContain('http://127.0.0.1:4321');
    expect(settings.allowedOrigins).toContain('http://127.0.0.1:4322');
  });
});
