import { SYSTEM_CONTEXTS } from '@platform/db/context';
import {
  CONTACT_ALERTS_JOB,
  defineJob,
  JOB_KINDS,
  jobPayload,
  MEDIA_PROCESSING_JOB,
  SEASON_ADVANCE_JOB,
  SEASON_PICTURES_JOB,
} from '@platform/db/queue';
import type { TemplateSettings } from '@platform/email/settings';
import { describe, expect, test } from 'vitest';

import { type JobHandler, handlersFor, SCHEDULES, schedulesFor } from './kinds.ts';

/** What the two staff notices are written from (docs/slices/P1-14.md, decision 24). */
const NOTICES: TemplateSettings = {
  orgName: 'Example Mission',
  appOrigin: 'https://app.example.org',
  allowedOrigins: ['https://app.example.org', 'https://www.example.org'],
};

/** Every setting a handler of this worker asks for. */
// With the keys of web push too (docs/slices/P2-12.md): the handler keeps them and reads nothing else.
const PUSH = {
  publicKey: new Uint8Array(65),
  privateKey: new Uint8Array(32),
  subject: 'mailto:ops@example.org',
};
// With the chat service too (docs/slices/P2-14.md): the handler keeps it and asks nothing at its making.
const CHAT = {
  origin: 'https://chat.example.org',
  secret: 'a-chat-service-secret-of-the-tests-0001',
};
const EVERYTHING = {
  privateDir: '/srv/files/private',
  notices: NOTICES,
  push: PUSH,
  chat: CHAT,
  rates: { address: 'https://rates.example.org/list?date={date}' },
  // The pictures people share (docs/slices/P1-21.md): the handler opens its two stores and draws nothing yet.
  pictures: {
    privateDir: '/srv/files/private',
    publicDir: '/srv/files/public',
    organisation: 'Example Mission',
    origin: 'https://www.example.org',
  },
};

function handlerOfAnotherKind(): JobHandler<unknown> {
  const kind = defineJob({ kind: 'another-kind', runsAs: 'digest', payload: jobPayload({}) });
  const handler: JobHandler<Record<string, never>> = { kind, handle: () => Promise.resolve() };
  return handler;
}

describe('handlersFor', () => {
  test('gives the season-advance, page-schedule, task-due, retention and erasure handlers alone without a private directory', () => {
    const handlers = handlersFor({ privateDir: undefined });

    expect(handlers.map((handler) => handler.kind.kind)).toEqual([
      'season-advance',
      'page-schedule',
      'task-due',
      'event-reminders',
      'retention',
      'erasure',
    ]);
    expect(handlers[0]?.kind).toBe(SEASON_ADVANCE_JOB);
  });

  test('gives the media, social sync and season-advance handlers with a private directory', () => {
    const handlers = handlersFor({ privateDir: '/srv/files/private' });

    expect(handlers.map((handler) => handler.kind.kind)).toEqual([
      'media-processing',
      'social-sync',
      'season-advance',
      'page-schedule',
      'task-due',
      'event-reminders',
      'retention',
      'erasure',
      'money-pack',
      'money-pack-expiry',
    ]);
    expect(handlers[0]?.kind).toBe(MEDIA_PROCESSING_JOB);
    expect(handlers[2]?.kind).toBe(SEASON_ADVANCE_JOB);
  });

  test('gives the handlers of the two staff notices and of campaigns with their settings, and without them none', () => {
    const kinds = (notices?: TemplateSettings): string[] =>
      handlersFor({ privateDir: undefined, notices }).map((handler) => handler.kind.kind);

    expect(kinds(NOTICES)).toEqual([
      'season-advance',
      'page-schedule',
      'task-due',
      'event-reminders',
      'retention',
      'erasure',
      'application-digest',
      'contact-alerts',
      'campaign-delivery',
      'newsletter-confirm',
      'system-probe',
      'health-report',
      'statistics-report',
      'survey-reminders',
      'delegation-notices',
      'team-openings',
    ]);
    expect(kinds()).toEqual([
      'season-advance',
      'page-schedule',
      'task-due',
      'event-reminders',
      'retention',
      'erasure',
    ]);
  });

  test('gives the handler of the pictures with their settings, and without them none', () => {
    const { pictures } = EVERYTHING;
    const kinds = (options: Parameters<typeof handlersFor>[0]): string[] =>
      handlersFor(options).map((handler) => handler.kind.kind);

    expect(kinds({ privateDir: '/srv/files/private', pictures })).toContain('season-pictures');
    expect(kinds({ privateDir: '/srv/files/private' })).not.toContain('season-pictures');
  });

  test('has each kind once', () => {
    const kinds = handlersFor(EVERYTHING).map((handler) => handler.kind.kind);

    expect(new Set(kinds).size).toBe(kinds.length);
  });

  test('has a handler only for a kind of JOB_KINDS', () => {
    const known = JOB_KINDS.map((kind) => kind.kind);

    for (const handler of handlersFor(EVERYTHING)) {
      expect(known).toContain(handler.kind.kind);
    }
  });
});

describe('SCHEDULES', () => {
  test('holds the media-processing schedule, every 30 seconds', () => {
    const media = SCHEDULES.find((schedule) => schedule.name === 'media-processing');

    expect(media?.kind.kind).toBe('media-processing');
    expect(media?.everySeconds).toBe(30);
    expect(media?.atUtc).toBeUndefined();
  });

  test('names a kind of JOB_KINDS that runs as a system context, for every schedule', () => {
    const known = JOB_KINDS.map((kind) => kind.kind);

    for (const schedule of SCHEDULES) {
      expect(known).toContain(schedule.kind.kind);
      expect(schedule.kind.runsAs).not.toBe('person');
      expect(SYSTEM_CONTEXTS as readonly string[]).toContain(schedule.kind.runsAs);
    }
  });

  // docs/slices/P1-21.md, "The job".
  test('queues the pictures every 30 seconds, a job that is tried once under a lease of 300', () => {
    const pictures = SCHEDULES.find((schedule) => schedule.name === 'season-pictures');

    expect(pictures?.kind).toBe(SEASON_PICTURES_JOB);
    expect(pictures?.everySeconds).toBe(30);
    expect(SEASON_PICTURES_JOB).toMatchObject({
      kind: 'season-pictures',
      runsAs: 'season-pictures',
      maxAttempts: 1,
      leaseSeconds: 300,
      transaction: 'own',
    });
  });

  // docs/slices/P1-14.md, decision 21: the next minute's job is the retry.
  test('queues an alerts job that is tried once', () => {
    const alerts = SCHEDULES.find((schedule) => schedule.name === 'contact-alerts');

    expect(alerts?.kind).toBe(CONTACT_ALERTS_JOB);
    expect(alerts?.kind.maxAttempts).toBe(1);
  });

  test('has no two schedules with one name', () => {
    const names = SCHEDULES.map((schedule) => schedule.name);

    expect(new Set(names).size).toBe(names.length);
  });
});

describe('schedulesFor', () => {
  test('keeps no schedule when there is no handler', () => {
    expect(schedulesFor([])).toEqual([]);
  });

  test('keeps the schedules of the staff notices and of campaigns only with their settings', () => {
    const names = (notices?: TemplateSettings): string[] =>
      schedulesFor(handlersFor({ privateDir: '/srv/files/private', notices })).map(
        (schedule) => schedule.name,
      );

    expect(names(NOTICES)).toEqual([
      'media-processing',
      'season-advance',
      'application-digest',
      'contact-alerts',
      'campaign-delivery',
      'page-schedule',
      'task-due',
      'event-reminders',
      'social-sync',
      'system-probe',
      'health-report',
      'statistics-report',
      'newsletter-confirm',
      'retention',
      'erasure',
      'survey-reminders',
      'delegation-notices',
      'team-openings',
      'money-pack-expiry',
    ]);
    expect(names()).toEqual([
      'media-processing',
      'season-advance',
      'page-schedule',
      'task-due',
      'event-reminders',
      'social-sync',
      'retention',
      'erasure',
      'money-pack-expiry',
    ]);
  });

  test('keeps the schedules whose kind has a handler', () => {
    const handlers = handlersFor({ privateDir: '/srv/files/private' });

    expect(schedulesFor(handlers)).toEqual(
      SCHEDULES.filter((schedule) =>
        handlers.some((handler) => handler.kind.kind === schedule.kind.kind),
      ),
    );
    expect(schedulesFor(handlers).map((schedule) => schedule.name)).toContain('media-processing');
  });

  test('leaves out a schedule whose kind has no handler', () => {
    expect(schedulesFor([handlerOfAnotherKind()])).toEqual([]);
  });

  test('keeps a schedule while another handler is present beside its own', () => {
    const handlers = [...handlersFor(EVERYTHING), handlerOfAnotherKind()];

    expect(schedulesFor(handlers).map((schedule) => schedule.name)).toEqual(
      SCHEDULES.map((schedule) => schedule.name),
    );
  });
});
