/**
 * The `system-probe` job (docs/slices/P2-13.md, choice 7): every five minutes, whether the application and
 * the public site answer `/healthz` and how fast, and how many days the certificate of each `https` origin
 * has left. The network is asked first, with a time limit, outside any transaction; then one transaction under
 * the job's context writes what was seen and removes the probes past 40 days, and the ends of copies past two
 * years but for the last good one, which the System page and the health email name whatever its age.
 */
import { connect } from 'node:tls';

import { withContext } from '@platform/db/context';
import { defineSchedule, type Schedule, SYSTEM_PROBE_JOB } from '@platform/db/queue';
import type { TemplateSettings } from '@platform/email/settings';

import type { JobHandler } from '../queue/kinds.ts';

/** Every five minutes. */
export const SYSTEM_PROBE_SCHEDULE: Schedule<Record<string, never>> = defineSchedule({
  name: 'system-probe',
  kind: SYSTEM_PROBE_JOB,
  everySeconds: 300,
});

/** How long a probe waits for an answer. */
const PROBE_TIMEOUT_MS = 10_000;
/** A certificate with fewer days left is reported as a fault. */
export const CERTIFICATE_DAYS = 14;
/** How long probes are kept. */
const KEPT_DAYS = 40;
/** How long the ends of copies are kept. */
const COPIES_KEPT_DAYS = 730;

export interface Probe {
  kind: 'uptime' | 'certificate';
  target: string;
  ok: boolean;
  value: number | null;
}

/** Whether `origin/healthz` answers 200 in time, and in how many milliseconds. */
export async function probeUptime(origin: string): Promise<Probe> {
  const target = new URL(origin).host;
  const started = performance.now();
  try {
    const answer = await fetch(`${origin}/healthz`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    await answer.body?.cancel();
    return {
      kind: 'uptime',
      target,
      ok: answer.status === 200,
      value: Math.round(performance.now() - started),
    };
  } catch {
    return { kind: 'uptime', target, ok: false, value: null };
  }
}

/**
 * The whole days the certificate of an `https` origin has left at `now`, and whether it was trusted and has
 * at least `CERTIFICATE_DAYS` left. Nothing for another scheme.
 */
export function probeCertificate(origin: string, now: Date): Promise<Probe | undefined> {
  const url = new URL(origin);
  if (url.protocol !== 'https:') return Promise.resolve(undefined);
  const target = url.host;
  return new Promise((resolve) => {
    const socket = connect({
      host: url.hostname,
      port: url.port === '' ? 443 : Number(url.port),
      servername: url.hostname,
      rejectUnauthorized: false,
      timeout: PROBE_TIMEOUT_MS,
    });
    const end = (probe: Probe): void => {
      socket.destroy();
      resolve(probe);
    };
    socket.once('secureConnect', () => {
      const certificate = socket.getPeerCertificate();
      const until = Date.parse(certificate.valid_to);
      if (Number.isNaN(until)) {
        end({ kind: 'certificate', target, ok: false, value: null });
        return;
      }
      const days = Math.max(0, Math.floor((until - now.getTime()) / 86_400_000));
      end({
        kind: 'certificate',
        target,
        ok: socket.authorized && days >= CERTIFICATE_DAYS,
        value: days,
      });
    });
    socket.once('timeout', () => {
      end({ kind: 'certificate', target, ok: false, value: null });
    });
    socket.once('error', () => {
      end({ kind: 'certificate', target, ok: false, value: null });
    });
  });
}

/** Probes each origin a link may point to: the application and the public site. */
export function probeHandler(settings: TemplateSettings): JobHandler<Record<string, never>> {
  return {
    kind: SYSTEM_PROBE_JOB,
    async handle(_job, { client, context, log }) {
      const now = new Date();
      const probes: Probe[] = [];
      for (const origin of settings.allowedOrigins) {
        probes.push(await probeUptime(origin));
        const certificate = await probeCertificate(origin, now);
        if (certificate !== undefined) probes.push(certificate);
      }
      await withContext(client, context, async (transaction) => {
        for (const probe of probes) {
          await transaction.query(
            `insert into system_probe (kind, target, ok, value) values ($1, $2, $3, $4::bigint)`,
            [probe.kind, probe.target, probe.ok, probe.value],
          );
        }
        await transaction.query(
          `delete from system_probe
            where kind <> 'backup' and observed_at < now() - make_interval(days => $1::integer)`,
          [KEPT_DAYS],
        );
        await transaction.query(
          `delete from system_probe p
            where p.kind = 'backup' and p.observed_at < now() - make_interval(days => $1::integer)
              and (not p.ok or exists (
                select from system_probe later
                 where later.kind = 'backup' and later.ok and later.observed_at > p.observed_at
              ))`,
          [COPIES_KEPT_DAYS],
        );
      });
      const faults = probes.filter((probe) => !probe.ok).length;
      if (faults > 0) log.warn('system probe', { probes: probes.length, faults });
    },
  };
}
