/**
 * `SITE_COOKIE_DOMAIN` (docs/slices/P1-23.md, section 2, "How the site knows"): the domain the app and the public site
 * share, for which the app sets the one word the site's header reads (./site-word.ts). It is read here, apart from the
 * other settings, because it is looked at twice: by the server as it starts (./server.ts), which ends with the
 * sentence below, and with the settings of every request (./settings.ts).
 *
 * A wrong domain would hand the cookie to hosts of other people, or to nobody, and a browser says nothing about it.
 */
import type { Environment } from '@platform/core/settings';

export const SITE_DOMAIN_SETTING = 'SITE_COOKIE_DOMAIN';

/** Names of letters, digits and hyphens, at least two of them, the last beginning with a letter: no address has one. */
const DOMAIN =
  /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** What is wrong with a domain, without its value or the hosts'. */
const WHY = {
  form:
    `${SITE_DOMAIN_SETTING} has to be a domain with at least one dot in it, such as example.org: ` +
    'no address, no scheme, no port and no dot before it.',
  hosts:
    `${SITE_DOMAIN_SETTING} has to be the end of both hosts, the one of APP_ORIGIN and the one of WEB_ORIGIN: ` +
    'a browser keeps the cookie of no other domain.',
} as const;

/** The host of an origin, or nothing for a text that is none: that setting is named by its own rule. */
function hostOf(origin: string | undefined): string | undefined {
  return origin !== undefined && URL.canParse(origin) ? new URL(origin).hostname : undefined;
}

/** The domain the environment names; nothing when it names none, an empty value included. */
export function siteDomainIn(env: Environment): string | undefined {
  const value = env[SITE_DOMAIN_SETTING]?.trim().toLowerCase();
  return value === undefined || value === '' ? undefined : value;
}

/** Why the domain of the environment is none the app can use, as a sentence; nothing when it can, or names none. */
export function siteDomainProblem(env: Environment): string | undefined {
  const domain = siteDomainIn(env);
  if (domain === undefined) return undefined;
  if (!DOMAIN.test(domain)) return WHY.form;
  for (const origin of [env['APP_ORIGIN'], env['WEB_ORIGIN']]) {
    const host = hostOf(origin);
    if (host !== undefined && host !== domain && !host.endsWith(`.${domain}`)) return WHY.hosts;
  }
  return undefined;
}
