/** The events of an EIP-1193 provider: who listens, and telling them. */
export interface Emitter {
  readonly on: (event: string, listener: (payload: unknown) => void) => void;
  readonly removeListener: (event: string, listener: (payload: unknown) => void) => void;
  /**
   * Tells every listener. One that throws is the app's: the others are told all the same, and what
   * it threw is thrown again in a microtask, where the page sees it as an error of its own.
   */
  readonly emit: (event: string, payload: unknown) => void;
  /** How many listeners an event has. */
  readonly listenerCount: (event: string) => number;
}

export const make = (): Emitter => {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  return {
    on: (event, listener) => {
      listeners.set(event, (listeners.get(event) ?? new Set()).add(listener));
    },
    removeListener: (event, listener) => {
      listeners.get(event)?.delete(listener);
    },
    emit: (event, payload) => {
      // a copy: a listener may add one, or remove itself
      for (const listener of Array.from(listeners.get(event) ?? [])) {
        try {
          listener(payload);
        } catch (error) {
          queueMicrotask(() => {
            throw error;
          });
        }
      }
    },
    listenerCount: (event) => listeners.get(event)?.size ?? 0,
  };
};
