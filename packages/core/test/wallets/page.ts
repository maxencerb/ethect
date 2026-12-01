import { Effect, type Scope } from "effect";
import type { Eip1193 } from "../../src/index.ts";
import { MockProvider } from "../../src/testing.ts";

export const ANNOUNCE = "eip6963:announceProvider";
export const REQUEST = "eip6963:requestProvider";

/** What a wallet says of itself (EIP-6963). */
export interface Info {
  readonly uuid: string;
  readonly name: string;
  readonly icon: string;
  readonly rdns: string;
}

/** A provider, and what it announces itself with. */
export const extension = (rdns: string, name: string) => ({
  info: { uuid: `uuid-of-${rdns}`, name, icon: `data:image/svg+xml,${name}`, rdns },
  provider: MockProvider.make([]),
});

/** The part of a browser's `window` that wallets and `Wallets.browser` use. */
export class Page extends EventTarget {
  ethereum?: unknown;
  /** How many listeners each event has. */
  readonly listening = new Map<string, number>();

  override addEventListener(...args: Parameters<EventTarget["addEventListener"]>) {
    this.listening.set(args[0], this.listenerCount(args[0]) + 1);
    super.addEventListener(...args);
  }

  override removeEventListener(...args: Parameters<EventTarget["removeEventListener"]>) {
    this.listening.set(args[0], this.listenerCount(args[0]) - 1);
    super.removeEventListener(...args);
  }

  listenerCount(event: string) {
    return this.listening.get(event) ?? 0;
  }

  /** A wallet announces itself now. `detail` is whatever it dispatches. */
  announce(detail: unknown) {
    this.dispatchEvent(new CustomEvent(ANNOUNCE, { detail }));
  }

  /** Installs a wallet as an extension does: it announces itself now, and each time it is asked. */
  install(wallet: { readonly info: Info; readonly provider: Eip1193.Provider }) {
    const detail = Object.freeze({ info: Object.freeze(wallet.info), provider: wallet.provider });
    this.addEventListener(REQUEST, () => this.announce(detail));
    this.announce(detail);
  }
}

/** Puts `window` on `globalThis` for as long as the scope, as the page a test runs in. */
export const page: Effect.Effect<Page, never, Scope.Scope> = Effect.acquireRelease(
  Effect.sync(() => {
    const page = new Page();
    Object.assign(globalThis, { window: page });
    return page;
  }),
  () => Effect.sync(() => void Reflect.deleteProperty(globalThis, "window")),
);
