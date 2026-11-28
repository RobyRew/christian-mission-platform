export type ShutdownSignal = 'SIGTERM' | 'SIGINT';

const SHUTDOWN_SIGNALS: readonly ShutdownSignal[] = ['SIGTERM', 'SIGINT'];

/** The part of `process` this module uses, so a test can pass an event emitter instead. */
export interface SignalSource {
  once(signal: ShutdownSignal, listener: () => void): unknown;
  off(signal: ShutdownSignal, listener: () => void): unknown;
}

/** The longest delay a Node timer accepts, in milliseconds. */
const MAX_TIMER_DELAY = 2 ** 31 - 1;

/**
 * Resolves with the first stop signal the process receives.
 *
 * A signal listener does not keep Node's event loop alive, so a timer holds the process open until the signal
 * arrives; without it a worker with no job in flight would exit at once.
 */
export function untilShutdownSignal(source: SignalSource = process): Promise<ShutdownSignal> {
  return new Promise((resolve) => {
    const keepAlive = setInterval(() => undefined, MAX_TIMER_DELAY);
    const listeners = new Map<ShutdownSignal, () => void>();

    for (const signal of SHUTDOWN_SIGNALS) {
      const listener = (): void => {
        clearInterval(keepAlive);
        for (const [other, registered] of listeners) source.off(other, registered);
        resolve(signal);
      };
      listeners.set(signal, listener);
      source.once(signal, listener);
    }
  });
}

/** How the worker's wait ends: a stop signal, or an attempt that outran its job's lease. */
export type Ending = ShutdownSignal | 'overrun';

/**
 * What `run` waits for once the worker has started (docs/slices/P0-09.md, "After the review" 3): the first
 * of a stop signal and the queue's `overrun`. After a signal it calls `stop` and waits for it, but no longer
 * than the overrun, since a handler past its lease may never end. Gives the signal when `stop` ends first,
 * and `'overrun'` when the overrun comes first, before the signal or during `stop`; `stop` is not called
 * after an overrun.
 */
export async function untilEnded(options: {
  signal: Promise<ShutdownSignal>;
  overrun: Promise<void>;
  stop: () => Promise<void>;
}): Promise<Ending> {
  const overrun = options.overrun.then((): Ending => 'overrun');
  const first = await Promise.race([options.signal, overrun]);
  if (first === 'overrun') return first;
  return Promise.race([options.stop().then((): Ending => first), overrun]);
}
