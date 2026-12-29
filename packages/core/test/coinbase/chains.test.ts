/** An app that says its chains once, to `Transport.chains`, and gives the wallet none. */
import { assert, describe, it } from "@effect/vitest";
import { Context, Effect, Layer } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { base, mainnet, optimism } from "../../src/chains.ts";
import { CoinbaseWallet } from "../../src/coinbase.ts";
import { type Chain, Transport } from "../../src/index.ts";
import { wire } from "../signer/wallet/scripted.ts";
import { ask, SIGNATURE, wallet, watched } from "./app.ts";

/** A page of that app, with a node for each of its chains, which is asked nothing. */
const page = Effect.fnUntraced(function* (all: ReadonlyArray<Chain.Chain>) {
  const coinbase = watched(yield* wallet({}, mainnet.id));
  const node = Layer.succeed(Transport.Transport)({
    request: () => Effect.die("A node was asked"),
  });
  const context = yield* Layer.build(
    CoinbaseWallet.onPopup({ metadata: { name: "Test dapp" } }).pipe(
      Layer.provide([
        coinbase.layer,
        KeyValueStore.layerMemory,
        Transport.chains(all.map(Transport.fromLayer(node))),
      ]),
    ),
  );
  return { coinbase, ask: ask(Context.get(context, CoinbaseWallet.CoinbaseWallet).provider) };
});

/** The chains that the page said it has, once for each popup that loaded. */
const told = (posted: ReadonlyArray<any>) =>
  posted.flatMap(({ data }) => (data === undefined ? [] : [data.metadata.appChainIds]));

describe("CoinbaseWallet with no `chains`", () => {
  it.live("the wallet is told those of the app, in their order, and starts on the first", () =>
    Effect.gen(function* () {
      const { ask, coinbase } = yield* page([mainnet, optimism, base]);
      assert.strictEqual(yield* ask("eth_chainId"), "0x1");
      // the page answers for each of them before it knows those of the wallet
      yield* ask("wallet_switchEthereumChain", [{ chainId: "0xa" }]);
      yield* ask("wallet_switchEthereumChain", [{ chainId: "0x1" }]);
      assert.strictEqual(yield* coinbase.opened, 0);

      assert.deepStrictEqual(yield* ask("eth_requestAccounts"), [wire.alice]);
      assert.deepStrictEqual(told(coinbase.posted), [[1, 10, 8453]]);
      assert.strictEqual(yield* ask("eth_chainId"), "0x1");
    }),
  );

  it.live("an app that has none connects and signs all the same, on mainnet", () =>
    Effect.gen(function* () {
      const { ask, coinbase } = yield* page([]);
      assert.deepStrictEqual(yield* ask("eth_requestAccounts"), [wire.alice]);
      assert.deepStrictEqual(told(coinbase.posted), [[]]);
      assert.strictEqual(yield* ask("eth_chainId"), "0x1");
      assert.strictEqual(yield* ask("personal_sign", ["0x68656c6c6f", wire.alice]), SIGNATURE);
    }),
  );
});
