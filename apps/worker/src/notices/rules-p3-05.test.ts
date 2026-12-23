// The rule of P3-05 that lives in the worker (docs/hardening.md, "The rules their builders named", P3-05):
// the job `task-due` has a schedule of 900 seconds and a handler that is given with no settings at all.
import { TASK_DUE_JOB } from '@platform/db/queue';
import { describe, expect, test } from 'vitest';

import { handlersFor, schedulesFor } from '../queue/kinds.ts';
import { TASK_DUE_SCHEDULE } from './task-due.ts';

describe('task-due is registered every 900 seconds and needs no settings', () => {
  test('a worker given nothing but the database queues task-due every 900 seconds', () => {
    const handlers = handlersFor({ privateDir: undefined });
    expect(handlers.map((handler) => handler.kind.kind)).toContain(TASK_DUE_JOB.kind);
    const schedules = schedulesFor(handlers).filter((schedule) => schedule.name === 'task-due');
    expect(schedules).toHaveLength(1);
    expect(schedules[0]?.kind.kind).toBe(TASK_DUE_JOB.kind);
    expect(schedules[0]?.everySeconds).toBe(900);
    expect(TASK_DUE_SCHEDULE.everySeconds).toBe(900);
  });

  test('a handler list without the task-due handler queues no task-due schedule', () => {
    const others = handlersFor({ privateDir: undefined }).filter(
      (handler) => handler.kind.kind !== TASK_DUE_JOB.kind,
    );
    expect(schedulesFor(others).some((schedule) => schedule.name === 'task-due')).toBe(false);
  });
});
