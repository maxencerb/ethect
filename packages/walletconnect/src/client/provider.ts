/**
 * What an EIP-1193 provider is made of, whatever is behind it: the errors it rejects with, and
 * its listeners.
 */
import type * as Eip1193 from "@ethect/core/Eip1193";

/** The codes of EIP-1193, and of the wallets, that this provider answers with. */
export const codes = {
  rejected: 4001,
  unauthorized: 4100,
  unsupported: 4200,
  disconnected: 4900,
  unknownChain: 4902,
  invalidParams: -32602,
  internal: -32603,
} as const;

/** What a request is rejected with: an `Error` with the `code` EIP-1193 asks for. */
export class ProviderError extends Error {
  readonly code: number;
  readonly data?: unknown;
  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.code = code;
    if (data !== undefined) this.data = data;
  }
  override get name() {
    return "ProviderError";
  }
}

export interface Listeners extends Pick<Eip1193.Provider, "on" | "removeListener"> {
  readonly emit: (event: string, payload: unknown) => void;
}

export const listeners = (): Listeners => {
  const byEvent = new Map<string, Set<(payload: any) => void>>();
  return {
    on: (event, listener) => {
      byEvent.set(event, (byEvent.get(event) ?? new Set()).add(listener));
    },
    removeListener: (event, listener) => {
      byEvent.get(event)?.delete(listener);
    },
    // A listener may leave, or make another one leave, while it is called. One that throws keeps
    // nothing from the others: its error is the page's to see, as for any event of a browser.
    emit: (event, payload) => {
      const called = Array.from(byEvent.get(event) ?? []);
      for (const listener of called) {
        try {
          listener(payload);
        } catch (error) {
          queueMicrotask(() => {
            throw error;
          });
        }
      }
    },
  };
};
