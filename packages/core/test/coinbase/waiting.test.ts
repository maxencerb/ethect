/** A popup that the browser refused, for a page that follows `Connection.waiting` and nothing else. */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Option } from "effect";
import { TestClock } from "effect/testing";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { base } from "../../src/chains.ts";
import { CoinbaseWallet } from "../../src/coinbase.ts";
import { Connection, Signer, Wallets } from "../../src/index.ts";
import type { TestCoinbase } from "../../src/testing.ts";
import { HASH, node, submission } from "../signer/wallet/scripted.ts";
import { followed } from "../wallets/app.ts";
import { ask, options, SIGNATURE, until, wallet } from "./app.ts";

const App = (coinbase: TestCoinbase.TestCoinbase) =>
  Signer.connected().pipe(
    Layer.provideMerge(Connection.layer()),
    Layer.provideMerge(CoinbaseWallet.wallets),
    Layer.provideMerge(CoinbaseWallet.onPopup(options)),
    Layer.provide([coinbase.layer, KeyValueStore.layerMemory]),
  );

const connect = Effect.flatMap(Wallets.get, ([passkey]) => Connection.connect(passkey!));
const pay = Effect.flatMap(Signer.Sender, (sender) =>
  sender.submit({ ...submission, chainId: base.id }),
);

/** What the page has to show now for what waits last: the button of a refused window. */
const button = (seen: ReadonlyArray<Connection.Waiting | undefined>) => {
  const shows = Option.getOrUndefined(seen.at(-1)?.shows ?? Option.none());
  return shows?._tag === "Window" ? shows : undefined;
};

/** Lets a request reach the browser, and its refusal come back. */
const turn = Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve))).pipe(
  Effect.repeat({ times: 20 }),
);

/** How long a request waits before it fails, in ms, and what it fails with. */
const failing = Effect.fnUntraced(function* <E extends { readonly message: string }, R>(
  request: Effect.Effect<unknown, E, R>,
) {
  const asking = yield* Effect.forkChild(Effect.flip(request));
  for (let waited = 0; ; waited += 500) {
    yield* turn;
    if (asking.pollUnsafe() !== undefined) {
      return [waited, (yield* Fiber.join(asking)).message] as const;
    }
    yield* TestClock.adjust(500);
  }
});

describe("CoinbaseWallet.wallets, with `Connection.waiting`", () => {
  it.effect("a refused popup waits for the click: to connect, to sign and to pay", () =>
    Effect.gen(function* () {
      const coinbase = yield* wallet();
      yield* Effect.gen(function* () {
        const seen = yield* followed;
        const requests: ReadonlyArray<
          readonly [Connection.Waiting["for"], Effect.Effect<unknown, unknown, any>, unknown]
        > = [
          ["Connect", Effect.map(connect, ({ _tag }) => _tag), "Connected"],
          ["Sign", Signer.signMessage("hello"), SIGNATURE],
          ["Send", Effect.map(pay, (sent) => sent._tag === "Transactions" && sent.hashes[0]), HASH],
        ];
        for (const [what, request, answer] of requests) {
          yield* coinbase.close;
          yield* coinbase.block(true);
          const asking = yield* Effect.forkChild(request);
          yield* until(() => button(seen) !== undefined);
          // with nobody who shows it, it has a second
          yield* TestClock.adjust("1 minute");
          assert.deepInclude(seen.at(-1), { wallet: CoinbaseWallet.id, for: what });
          yield* coinbase.block(false);
          yield* button(seen)!.open;
          assert.strictEqual(yield* Fiber.join(asking), answer);
          yield* until(() => seen.at(-1) === undefined);
        }
        assert.strictEqual(yield* coinbase.opened, requests.length);
      }).pipe(Effect.provide(App(coinbase)), node(base.id));
    }),
  );

  it.effect("given up by its button, it is a refusal", () =>
    Effect.gen(function* () {
      const coinbase = yield* wallet();
      yield* coinbase.block(true);
      yield* Effect.gen(function* () {
        const seen = yield* followed;
        const connecting = yield* Effect.forkChild(Effect.flip(connect));
        yield* until(() => button(seen) !== undefined);
        yield* button(seen)!.cancel;
        assert.strictEqual((yield* Fiber.join(connecting))._tag, "SignerRejected");
        yield* until(() => seen.at(-1) === undefined);
      }).pipe(Effect.provide(App(coinbase)));
    }),
  );

  it.effect("with nobody who follows, or for a request that nobody sees, it fails", () =>
    Effect.gen(function* () {
      const coinbase = yield* wallet();
      yield* coinbase.block(true);
      yield* Effect.gen(function* () {
        const alone = yield* failing(connect);
        // the page follows what waits, and this is asked beside the connection
        const seen = yield* followed;
        const { provider } = yield* CoinbaseWallet.CoinbaseWallet;
        const beside = yield* failing(ask(provider)("eth_requestAccounts"));
        for (const [waited, why] of [alone, beside]) {
          assert.strictEqual(waited, 1_000);
          assert.include(why, "The browser blocked the popup");
        }
        assert.deepStrictEqual(seen, [undefined]);
      }).pipe(Effect.provide(App(coinbase)));
    }),
  );
});
