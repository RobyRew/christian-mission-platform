/**
 * The form in which PostgreSQL stores a password for SCRAM-SHA-256 (RFC 5802, RFC 7677). The bootstrap gives
 * a role its password in this form, so that the statement it sends holds the stored form and not the
 * password.
 *
 * The RFC asks for a password to be normalised first. For printable ASCII the normalisation changes
 * nothing, and it is not applied here: the bootstrap refuses any other password.
 */
import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';

const ITERATIONS = 4096;

export function scramVerifier(password: string, salt: Buffer = randomBytes(16)): string {
  const salted = pbkdf2Sync(password, salt, ITERATIONS, 32, 'sha256');
  const clientKey = createHmac('sha256', salted).update('Client Key').digest();
  const storedKey = createHash('sha256').update(clientKey).digest();
  const serverKey = createHmac('sha256', salted).update('Server Key').digest();
  return `SCRAM-SHA-256$${String(ITERATIONS)}:${salt.toString('base64')}$${storedKey.toString('base64')}:${serverKey.toString('base64')}`;
}
