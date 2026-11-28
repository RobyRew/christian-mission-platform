import { describe, expect, it } from 'vitest';
import { EmailError } from '../src/errors.ts';
import { classifySmtpError, transportOptions } from '../src/mailer.ts';

// Answers shaped like the errors Nodemailer raises: `code`, `responseCode`, `response`, `command`.
function smtpAnswer(
  code: string,
  responseCode: number | undefined,
  response: string,
  command: string,
): Error {
  return Object.assign(new Error(response), { code, responseCode, response, command });
}

function thrown(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe('transportOptions', () => {
  it('asks for no encryption towards the loopback address', () => {
    for (const host of ['127.0.0.1', 'localhost', '::1']) {
      const options = transportOptions({ host, port: 1025, secure: false });
      expect(options.requireTLS).toBeFalsy();
      expect(options.host).toBe(host);
      expect(options.port).toBe(1025);
    }
  });

  it('requires STARTTLS towards another host when secure is false', () => {
    const options = transportOptions({ host: 'smtp.example.org', port: 587, secure: false });
    expect(options.requireTLS).toBe(true);
    expect(options.secure).toBe(false);
  });

  it('does not add STARTTLS to an implicit TLS connection setting', () => {
    const options = transportOptions({ host: 'smtp.example.org', port: 465, secure: true });
    expect(options.secure).toBe(true);
  });

  it('never turns the certificate check off', () => {
    for (const host of ['127.0.0.1', 'smtp.example.org']) {
      const options = transportOptions({ host, port: 587, secure: false });
      expect(options.tls?.rejectUnauthorized).not.toBe(false);
    }
  });

  it('uses one pooled connection and timeouts of 15 seconds', () => {
    const options = transportOptions({ host: 'smtp.example.org', port: 587, secure: false });
    expect(options.pool).toBe(true);
    expect(options.maxConnections).toBe(1);
    expect(options.connectionTimeout).toBe(15_000);
    expect(options.greetingTimeout).toBe(15_000);
    expect(options.socketTimeout).toBe(15_000);
  });

  it('passes the account when both user and password are set', () => {
    const options = transportOptions({
      host: 'smtp.example.org',
      port: 587,
      secure: false,
      user: 'mailer@example.org',
      password: 'a-test-password',
    });
    expect(options.auth).toEqual({ user: 'mailer@example.org', pass: 'a-test-password' });
  });

  it('sets no account when neither user nor password is set', () => {
    const options = transportOptions({ host: 'smtp.example.org', port: 587, secure: false });
    expect(options.auth).toBeUndefined();
  });

  it('refuses a user without a password with a config error at smtp', () => {
    const error = thrown(() =>
      transportOptions({
        host: 'smtp.example.org',
        port: 587,
        secure: false,
        user: 'mailer@example.org',
      }),
    );
    expect(error).toBeInstanceOf(EmailError);
    expect((error as EmailError).code).toBe('config');
    expect((error as EmailError).message).toContain('smtp');
  });

  it('refuses a password without a user with a config error at smtp', () => {
    const error = thrown(() =>
      transportOptions({
        host: 'smtp.example.org',
        port: 587,
        secure: false,
        password: 'a-test-password',
      }),
    );
    expect(error).toBeInstanceOf(EmailError);
    expect((error as EmailError).code).toBe('config');
    expect((error as EmailError).message).not.toContain('a-test-password');
  });
});

describe('classifySmtpError', () => {
  it('classes a 550 to RCPT TO as a bounce with the code and the enhanced status', () => {
    const result = classifySmtpError(
      smtpAnswer(
        'EENVELOPE',
        550,
        '550 5.1.1 <ana@example.org>: Recipient address rejected',
        'RCPT TO',
      ),
    );
    expect(result).toEqual({ outcome: 'bounce', error: 'smtp 550 5.1.1' });
  });

  it('classes a 550 to RCPT TO without an enhanced status as a bounce with the code only', () => {
    const result = classifySmtpError(smtpAnswer('EENVELOPE', 550, '550 no such user', 'RCPT TO'));
    expect(result.outcome).toBe('bounce');
    if (result.outcome === 'bounce') {
      expect(result.error.startsWith('smtp 550')).toBe(true);
    }
  });

  it('classes another 5xx answer to RCPT TO as a bounce', () => {
    const result = classifySmtpError(
      smtpAnswer('EENVELOPE', 553, '553 5.1.3 bad address', 'RCPT TO'),
    );
    expect(result.outcome).toBe('bounce');
  });

  it('classes a 451 as transient', () => {
    const result = classifySmtpError(
      smtpAnswer('EENVELOPE', 451, '451 4.3.0 try later', 'RCPT TO'),
    );
    expect(result.outcome).toBe('transient');
    if (result.outcome === 'transient') {
      expect(result.error.startsWith('smtp 451')).toBe(true);
    }
  });

  it('classes a 5xx answer that is not to RCPT TO as transient', () => {
    const result = classifySmtpError(
      smtpAnswer('EMESSAGE', 554, '554 5.3.4 message too big', 'DATA'),
    );
    expect(result.outcome).toBe('transient');
  });

  it('classes a refused connection as transient', () => {
    const result = classifySmtpError(
      Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:1'), { code: 'ECONNECTION' }),
    );
    expect(result.outcome).toBe('transient');
  });

  it('classes a timeout as transient', () => {
    const result = classifySmtpError(
      Object.assign(new Error('Connection timeout'), { code: 'ETIMEDOUT' }),
    );
    expect(result.outcome).toBe('transient');
  });

  it('classes a 535 as transient', () => {
    const result = classifySmtpError(
      smtpAnswer('EAUTH', 535, '535 5.7.8 Authentication credentials invalid', 'AUTH PLAIN'),
    );
    expect(result.outcome).toBe('transient');
  });

  it('classes a value that is not an error as transient', () => {
    expect(classifySmtpError('boom').outcome).toBe('transient');
    expect(classifySmtpError(undefined).outcome).toBe('transient');
  });

  it('keeps every address out of the error text', () => {
    const answers = [
      smtpAnswer('EENVELOPE', 550, '550 5.1.1 <ana@example.org>: user unknown', 'RCPT TO'),
      smtpAnswer('EENVELOPE', 451, '451 4.2.0 <ana@example.org> mailbox busy', 'RCPT TO'),
      smtpAnswer('EAUTH', 535, '535 ana@example.org rejected', 'AUTH PLAIN'),
      Object.assign(new Error('connect to ana@example.org failed'), { code: 'ECONNECTION' }),
      Object.assign(new Error('timeout for ana@example.org'), { code: 'ETIMEDOUT' }),
    ];
    for (const answer of answers) {
      const result = classifySmtpError(answer);
      if (result.outcome === 'sent') {
        throw new Error('an error was classed as sent');
      }
      expect(result.error).not.toContain('@');
      expect(result.error).not.toContain('example.org');
    }
  });

  it('keeps a transient error to the short forms of the contract', () => {
    const forms = [/^smtp \d{3}( \d\.\d{1,3}\.\d{1,3})?$/, /^(connection|timeout|tls|other)$/];
    const answers = [
      smtpAnswer('EENVELOPE', 451, '451 4.3.0 try later', 'RCPT TO'),
      Object.assign(new Error('x'), { code: 'ECONNECTION' }),
      Object.assign(new Error('x'), { code: 'ETIMEDOUT' }),
    ];
    for (const answer of answers) {
      const result = classifySmtpError(answer);
      if (result.outcome === 'sent') {
        throw new Error('an error was classed as sent');
      }
      expect(forms.some((form) => form.test(result.error))).toBe(true);
    }
  });
});
