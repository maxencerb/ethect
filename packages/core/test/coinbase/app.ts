import { Context, Effect, Layer, Predicate } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { CoinbaseWallet, Popup } from "../../src/coinbase.ts";
import { base, mainnet } from "../../src/chains.ts";
import { type Address, Transport } from "../../src/index.ts";
import { TestCoinbase } from "../../src/testing.ts";
import { alice, HASH } from "../signer/wallet/scripted.ts";

export const options = {
  metadata: { name: "Test dapp", icons: ["https://example.com/icon.png"] },
  chains: [base, mainnet],
} as const;

export const SIGNATURE = `0x${"5a".repeat(65)}`;

/** A node that signs and sends whatever it is asked, for a wallet no test looks behind. */
const signing = (chainId: number) =>
  Transport.Transport.of({
    request: (method) => {
      if (method === "eth_chainId") return Effect.succeed(`0x${chainId.toString(16)}`);
      if (method === "eth_blockNumber") return Effect.succeed("0x10");
      if (method === "eth_estimateGas") return Effect.succeed("0x5208");
      if (method === "eth_sendTransaction") return Effect.succeed(HASH);
      if (method === "personal_sign" || method === "eth_signTypedData_v4") {
        return Effect.succeed(SIGNATURE);
      }
      return Effect.die(new Error(`The node was asked ${method}`));
    },
  });

/** A wallet of alice's, over a node that takes everything, on Base unless it is said. */
export const wallet = (
  more: Partial<TestCoinbase.Options> & { readonly accounts?: ReadonlyArray<Address.Address> } = {},
  chainId: number = base.id,
) =>
  Effect.provideService(
    TestCoinbase.make({ accounts: [alice], chains: options.chains, ...more }),
    Transport.Transport,
    signing(chainId),
  );

/** One window of a wallet. */
interface Seen {
  closed: boolean;
}

/**
 * The same wallet, with its windows in sight: each one that was opened, whether the page closed it,
 * and all that the page posted. `answered` runs right after an answer is given to the page, before
 * it is read.
 */
export const watched = (coinbase: TestCoinbase.TestCoinbase, answered: () => void = () => {}) => {
  const windows: Array<Seen> = [];
  const posted: Array<unknown> = [];
  const layer = Layer.effect(Popup.Popup)(
    Effect.map(Popup.Popup, (popup) => ({
      ...popup,
      open: (url, receive) =>
        Effect.gen(function* () {
          const page = yield* popup.open(url, (message) => {
            receive(message);
            if (Predicate.hasProperty(message, "requestId")) answered();
          });
          const seen: Seen = { closed: false };
          windows.push(seen);
          yield* Effect.addFinalizer(() => Effect.sync(() => void (seen.closed = true)));
          return {
            ...page,
            post: (message) => {
              posted.push(message);
              return page.post(message);
            },
          };
        }),
    })),
  ).pipe(Layer.provideMerge(coinbase.layer));
  return { ...coinbase, layer, posted, windows };
};

/**
 * A store in memory that a test looks into, and that keeps what a page left when it reloads. `read`
 * runs before each read of it.
 */
export const store = (read: Effect.Effect<void> = Effect.void) => {
  const values = new Map<string, string>();
  const layer = Layer.succeed(KeyValueStore.KeyValueStore)(
    KeyValueStore.makeStringOnly({
      get: (key) => Effect.map(read, () => values.get(key)),
      set: (key, value) => Effect.sync(() => void values.set(key, value)),
      remove: (key) => Effect.sync(() => void values.delete(key)),
      clear: Effect.sync(() => values.clear()),
      clearPrefix: () => Effect.void,
      size: Effect.sync(() => values.size),
      keys: Effect.sync(() => [...values.keys()]),
    }),
  );
  return { values, layer };
};

/** One page of the app, as it loads: the wallet over a popup and a store that outlive it. */
export const page = (
  coinbase: TestCoinbase.TestCoinbase,
  kept: Layer.Layer<KeyValueStore.KeyValueStore> = KeyValueStore.layerMemory,
  more: Partial<CoinbaseWallet.Options> = {},
) =>
  Effect.map(
    Layer.build(
      CoinbaseWallet.onPopup({ ...options, ...more }).pipe(Layer.provide([coinbase.layer, kept])),
    ),
    (context) => {
      const wallet = Context.get(context, CoinbaseWallet.CoinbaseWallet);
      const events: Array<readonly [string, unknown]> = [];
      for (const event of ["accountsChanged", "chainChanged"]) {
        wallet.provider.on(event, (payload) => events.push([event, payload]));
      }
      return { ...wallet, context, events, ask: ask(wallet.provider) };
    },
  );

/** What a provider answers a request with: the value, or the code and the message it rejects with. */
export const ask =
  (provider: CoinbaseWallet.CoinbaseWallet["Service"]["provider"]) =>
  (method: string, params?: unknown): Effect.Effect<unknown, Refusal> =>
    Effect.tryPromise({
      try: () => provider.request(params === undefined ? { method } : { method, params }),
      catch: (error) => {
        if (!(error instanceof Error) || !Predicate.hasProperty(error, "code")) throw error;
        return {
          code: error.code,
          message: error.message,
          data: "data" in error ? error.data : undefined,
        };
      },
    });

export interface Refusal {
  readonly code: unknown;
  readonly message: string;
  readonly data?: unknown;
}

/** The code a request is refused with. */
export const codeOf = <A>(asked: Effect.Effect<A, Refusal>) =>
  Effect.map(Effect.flip(asked), ({ code }) => code);

/** Lets timers and the cryptography of the platform run, until `condition` holds. */
export const until = (condition: () => boolean) =>
  Effect.promise(async () => {
    for (let turns = 0; !condition(); turns++) {
      if (turns > 2000) throw new Error("What the test waits for did not come");
      await new Promise((done) => setTimeout(done, 1));
    }
  });
