import { SYSTEM_CONTEXTS } from '@platform/db/context';
import {
  defineJob,
  JOB_KINDS,
  jobPayload,
  MEDIA_PROCESSING_JOB,
  SEASON_ADVANCE_JOB,
} from '@platform/db/queue';
import { describe, expect, test } from 'vitest';

import { type JobHandler, handlersFor, SCHEDULES, schedulesFor } from './kinds.ts';

function handlerOfAnotherKind(): JobHandler<unknown> {
  const kind = defineJob({ kind: 'another-kind', runsAs: 'digest', payload: jobPayload({}) });
  const handler: JobHandler<Record<string, never>> = { kind, handle: () => Promise.resolve() };
  return handler;
}

describe('handlersFor', () => {
  test('gives the season-advance handler alone without a private directory', () => {
    const handlers = handlersFor({ privateDir: undefined });

    expect(handlers.map((handler) => handler.kind.kind)).toEqual(['season-advance']);
    expect(handlers[0]?.kind).toBe(SEASON_ADVANCE_JOB);
  });

  test('gives the media handler and the season-advance handler with a private directory', () => {
    const handlers = handlersFor({ privateDir: '/srv/files/private' });

    expect(handlers.map((handler) => handler.kind.kind)).toEqual([
      'media-processing',
      'season-advance',
    ]);
    expect(handlers[0]?.kind).toBe(MEDIA_PROCESSING_JOB);
    expect(handlers[1]?.kind).toBe(SEASON_ADVANCE_JOB);
  });

  test('has each kind once', () => {
    const kinds = handlersFor({ privateDir: '/srv/files/private' }).map(
      (handler) => handler.kind.kind,
    );

    expect(new Set(kinds).size).toBe(kinds.length);
  });

  test('has a handler only for a kind of JOB_KINDS', () => {
    const known = JOB_KINDS.map((kind) => kind.kind);

    for (const handler of handlersFor({ privateDir: '/srv/files/private' })) {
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

  test('has no two schedules with one name', () => {
    const names = SCHEDULES.map((schedule) => schedule.name);

    expect(new Set(names).size).toBe(names.length);
  });
});

describe('schedulesFor', () => {
  test('keeps no schedule when there is no handler', () => {
    expect(schedulesFor([])).toEqual([]);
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
    const handlers = [...handlersFor({ privateDir: '/srv/files/private' }), handlerOfAnotherKind()];

    expect(schedulesFor(handlers).map((schedule) => schedule.name)).toEqual(
      SCHEDULES.map((schedule) => schedule.name),
    );
  });
});
