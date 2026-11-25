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
