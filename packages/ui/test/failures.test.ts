/** Each failure from where it really comes: a wallet of the browser, a popup, a phone. */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Option, Schema, Stream } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { TestClock } from "effect/testing";
import { Connection, type Eip1193, type Signer, Wallets } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";
import { CoinbaseWallet } from "@ethect/core/coinbase";
import { MockProvider } from "@ethect/core/testing";
import { WalletConnect } from "../../walletconnect/src/index.ts";
import { Relay } from "../../walletconnect/src/relay.ts";
import * as LiveRelay from "../../walletconnect/test/harness/liveRelay.ts";
import { approving, scan } from "../../walletconnect/test/harness/wallet.ts";
import { wallet as coinbase } from "../../core/test/coinbase/app.ts";
import { Failure } from "../src/internal/data.ts";
import { failureOf, movingFailure } from "../src/internal/failures.ts";
import { listed } from "./app.ts";

const chains = [mainnet, base] as const;

/** Why the first wallet of the list does not connect. */
const refusal = Effect.gen(function* () {
  const [wallet] = yield* Wallets.get;
  return yield* Effect.flip(Connection.connect(wallet!));
});

/** The same, as the page says it. */
const failure = Effect.map(refusal, failureOf);

/** A connection over wallets. */
const over = <A, E, R>(wallets: Layer.Layer<Wallets.Wallets | A, E, R>) =>
  Connection.layer().pipe(Layer.provideMerge(wallets));

/** What an extension answers when it is asked for its accounts. */
const extension = (answer: Effect.Effect<unknown, unknown>) =>
  over(
    Wallets.of([
      listed("an.extension", {
        ...MockProvider.make([]),
        request: ({ method }) =>
          method === "eth_requestAccounts"
            ? Effect.runPromise(Effect.result(answer)).then((result) =>
                result._tag === "Success" ? result.success : Promise.reject(result.failure),
              )
            : Promise.resolve(null),
      }),
    ]),
  );

describe("why an extension did not connect", () => {
  // in the words of each wallet, as `core/src/signer/refusals.ts` has them from its source
  it.effect.each([
    ["the person said no", { code: 4001, message: "User rejected the request." }, "refused"],
    [
      "MetaMask has a window open",
      {
        code: -32002,
        message:
          "Request of type 'wallet_requestPermissions' already pending for origin https://example.com. Please wait.",
      },
      "pending",
    ],
    [
      "Rabby has a window open",
      { code: -32001, message: "Already processing connect. Please wait." },
      "pending",
    ],
    [
      "Rabby has another window open",
      { code: 4001, message: "please request after current approval resolve" },
      "pending",
    ],
    [
      "Rabby holds no account",
      { code: 4001, message: "background: Must has at least one account" },
      "noAccount",
    ],
    ["the page may not use one", { code: 4100, message: "Unauthorized" }, "noAccount"],
  ] as const)("%s", ([, error, reason]) =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* failure, { reason });
    }).pipe(Effect.provide(extension(Effect.fail(error)))),
  );

  it.effect("it answers with no account", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* failure, { reason: "noAccount" });
    }).pipe(Effect.provide(extension(Effect.succeed([])))),
  );

  it.effect.each([
    [{ code: -32603, message: " Une erreur est survenue " }, "Une erreur est survenue"],
    // of a wallet, and not of WalletConnect: nobody says that the person is offline
    [{ code: 4900, message: "Disconnected from all chains" }, "Disconnected from all chains"],
    [{ code: 4200, message: "No such method" }, "No such method"],
    [{ code: -32603, message: "Odd", data: { reason: { _tag: "ProjectId" } } }, "Odd"],
    [{ code: -32603, message: "" }, undefined],
  ] as const)("anything else has the words of the wallet: %o", ([error, words]) =>
    Effect.gen(function* () {
      const seen = yield* failure;
      assert.strictEqual(seen.reason, "unknown");
      if (words !== undefined) assert.strictEqual(seen.words, words);
    }).pipe(Effect.provide(extension(Effect.fail(error)))),
  );

  it.effect("an answer that cannot be read has no words: they would be ours", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* failure, { reason: "unknown" });
    }).pipe(Effect.provide(extension(Effect.succeed({ accounts: "alice" })))),
  );
});

describe("why a popup did not connect", () => {
  /** Coinbase Wallet, whose popup the browser blocks. Nobody shows its button. */
  it.live("the browser blocked it", () =>
    Effect.gen(function* () {
      const popup = yield* coinbase();
      yield* popup.block(true);
      const wallets = CoinbaseWallet.wallets.pipe(
        Layer.provideMerge(
          CoinbaseWallet.onPopup({ metadata: { name: "Test dapp" }, chains: [base, mainnet] }),
        ),
        Layer.provide(popup.layer),
        Layer.provide(KeyValueStore.layerMemory),
      );
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(yield* failure, { reason: "blocked" });
      }).pipe(Effect.provide(over(wallets)));
    }),
  );

  it.live("the person closed it", () =>
    Effect.gen(function* () {
      const popup = yield* coinbase({ silent: ["eth_requestAccounts", "wallet_connect"] });
      const wallets = CoinbaseWallet.wallets.pipe(
        Layer.provideMerge(
          CoinbaseWallet.onPopup({ metadata: { name: "Test dapp" }, chains: [base, mainnet] }),
        ),
        Layer.provide(popup.layer),
        Layer.provide(KeyValueStore.layerMemory),
      );
      yield* Effect.gen(function* () {
        const failed = yield* Effect.forkChild(failure);
        yield* Effect.repeat(Effect.delay(popup.opened, "5 millis"), {
          until: (opened) => opened === 1,
        });
        yield* popup.close;
        assert.deepStrictEqual(yield* Fiber.join(failed), { reason: "refused" });
      }).pipe(Effect.provide(over(wallets)));
    }),
  );
});

const phone = (relay: Layer.Layer<Relay.Relay>, options: WalletConnect.ConnectOptions = {}) =>
  over(
    WalletConnect.wallets.pipe(
      Layer.provideMerge(
        WalletConnect.onRelay({
          metadata: { name: "Test dapp", description: "", url: "https://example.com", icons: [] },
          chains,
          ...options,
        }),
      ),
      Layer.provide(KeyValueStore.layerMemory),
      Layer.provideMerge(relay),
    ),
  );

/** The code that a phone scans, once it is there. */
const uri = WalletConnect.code.pipe(
  Stream.filter(Option.isSome),
  Stream.runHead,
  Effect.map((shown) => Option.getOrThrow(Option.getOrThrow(shown)).uri),
);

describe("why a phone did not connect", () => {
  it.effect("nobody approved the code in five minutes", () =>
    Effect.gen(function* () {
      const failed = yield* Effect.forkChild(failure);
      yield* uri;
      yield* TestClock.adjust("306 seconds");
      assert.deepStrictEqual(yield* Fiber.join(failed), { reason: "expired" });
    }).pipe(Effect.provide(phone(Relay.memory))),
  );

  it.effect("the person said no", () =>
    Effect.gen(function* () {
      const relay = yield* Relay.Relay;
      const failed = yield* Effect.forkChild(failure);
      const proposal = yield* scan(relay, yield* uri);
      yield* proposal.reject({ code: 5000, message: "User rejected." });
      assert.deepStrictEqual(yield* Fiber.join(failed), { reason: "refused" });
    }).pipe(Effect.provide(phone(Relay.memory))),
  );

  it.effect("it has none of the networks", () =>
    Effect.gen(function* () {
      const relay = yield* Relay.Relay;
      const failed = yield* Effect.forkChild(failure);
      const proposal = yield* scan(relay, yield* uri);
      yield* proposal.approve({ namespaces: approving([137]) });
      assert.deepStrictEqual(yield* Fiber.join(failed), { reason: "unsupported" });
    }).pipe(Effect.provide(phone(Relay.memory))),
  );

  /** The relay that every wallet is on, which does what a test says. */
  const live = (set: Partial<Pick<LiveRelay.LiveRelay, "refusal" | "unreachable">>) =>
    Layer.unwrap(
      Effect.map(LiveRelay.make, (relay) => {
        Object.assign(relay, set);
        return Relay.webSocket("wss://relay.example.com", { projectId: "an id" }).pipe(
          Layer.provide(relay.layer),
          Layer.provide(KeyValueStore.layerMemory),
        );
      }),
    );

  it.effect.each([
    ["they are offline", { unreachable: true }, "unreachable"],
    ["the app is not registered", { refusal: "Project not found" }, "notSetUp"],
    // it may be the clock of the machine: nobody says that they are offline, nor shows our words
    [
      "the relay refuses the page",
      { refusal: "JWT validation error: JWT Token is expired" },
      "unknown",
    ],
  ] as const)("%s", ([, set, reason]) =>
    Effect.gen(function* () {
      const failed = yield* Effect.forkChild(failure);
      yield* TestClock.adjust("1 minute");
      assert.deepStrictEqual(yield* Fiber.join(failed), { reason });
    }).pipe(Effect.provide(phone(live(set)))),
  );
});

describe("why a wallet did not go to a network", () => {
  /** A connected extension, that answers this when it is asked to switch. */
  const moving = (error: object, add: object = { code: 4200, message: "No such method" }) =>
    Effect.gen(function* () {
      const provider: Eip1193.Provider = {
        ...MockProvider.make([]),
        request: ({ method }) => {
          if (method === "eth_requestAccounts") {
            return Promise.resolve(["0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"]);
          }
          if (method === "eth_chainId") return Promise.resolve("0x1");
          return Promise.reject(method === "wallet_addEthereumChain" ? add : error);
        },
      };
      return yield* Effect.gen(function* () {
        yield* Connection.connect(listed("an.extension", provider));
        return movingFailure(yield* Effect.flip(Connection.switchChain(base)));
      }).pipe(Effect.provide(over(Wallets.of([]))));
    });

  it.effect.each([
    [{ code: 4001, message: "User rejected the request." }, "refused"],
    [
      { code: -32002, message: "Request of type 'wallet_switchEthereumChain' already pending" },
      "pending",
    ],
    // it does not know the network, and does not take it
    [{ code: 4902, message: "Unrecognized chain" }, "cannot"],
    [{ code: 4200, message: "No such method" }, "cannot"],
    [{ code: -32603, message: "Broken" }, "unknown"],
    // it may be there again in a moment
    [{ code: 4900, message: "Disconnected from all chains" }, "unknown"],
  ] as const)("%o", ([error, reason]) =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* moving(error), { reason });
    }),
  );

  it.effect("the phone approved others: asked again, it says the same", () =>
    Effect.gen(function* () {
      const relay = yield* Relay.Relay;
      const [wallet] = yield* Wallets.get;
      const connecting = yield* Effect.forkChild(Connection.connect(wallet!));
      const proposal = yield* scan(relay, yield* uri);
      yield* proposal.approve({ namespaces: approving([1]) });
      yield* Fiber.join(connecting);
      const failed = yield* Effect.flip(Connection.switchChain(base));
      assert.deepStrictEqual(movingFailure(failed), { reason: "cannot" });
    }).pipe(Effect.provide(phone(Relay.memory))),
  );
});

it("is plain data, which a Model can hold", () => {
  const reads = Schema.is(Failure);
  const error = { _tag: "SignerRejected", message: "no" } as Signer.Rejected;
  assert.isTrue(reads(failureOf(error)));
});
