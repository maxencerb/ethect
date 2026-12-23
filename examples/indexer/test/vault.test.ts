import { NodeServices } from "@effect/platform-node";
import { assert, describe, layer } from "@effect/vitest";
import { Address, Block, Erc20, Erc4626, Transport, Tx } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { Anvil, Eth } from "@ethect/core/rpc";
import { AnvilNode, TestSigner } from "@ethect/core/testing";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { deployVault } from "../contracts/deploy.ts";
import { node } from "../src/node.ts";
import type { Source } from "../src/source.ts";
import { Store } from "../src/Store.ts";
import {
  ALICE,
  BOB,
  eventually,
  first,
  indexing,
  mint,
  temporaryDatabase,
  token,
  TwoChains,
} from "./support.ts";

/** Alice, who has the asset, deposits and withdraws: the indexer has both, and what she holds. */
const depositAndWithdraw = Effect.fnUntraced(function* (vault: Source, asset: Address.Address) {
  yield* Erc20(asset).approve(vault.address, 100_000_000n).pipe(Tx.send);
  yield* Erc4626(vault.address).deposit(100_000_000n, ALICE).pipe(Tx.send);
  yield* Erc4626(vault.address).withdraw(30_000_000n, BOB, ALICE).pipe(Tx.send);

  yield* Effect.gen(function* () {
    const store = yield* Store;
    const rows = yield* store
      .vaultEvents({ chainId: vault.chainId, account: ALICE, limit: 10 })
      .pipe(eventually((found) => found.length === 2));
    assert.deepStrictEqual(
      rows.map(({ kind, assets }) => `${kind} ${assets}`),
      ["withdraw 30000000", "deposit 100000000"],
    );
    const [held] = yield* store.balances(ALICE);
    assert.strictEqual(held?.units, yield* Erc20(vault.address).balanceOf(ALICE));
  }).pipe(Effect.provide(indexing([vault], yield* temporaryDatabase)));
});

layer(TwoChains, { excludeTestServices: true })("a vault", (it) => {
  it.effect("has its deposits and withdrawals saved, beside the transfers of its shares", () =>
    Effect.gen(function* () {
      const usdc = yield* token;
      const vault = yield* deployVault(usdc.address, "USDC Vault", "vUSDC");
      yield* mint(usdc, ALICE, 100_000_000n);
      yield* depositAndWithdraw({ chainId: first.id, ...vault }, usdc.address);
    }).pipe(Transport.on(first)),
  );
});

const forkUrl = process.env["MAINNET_RPC_URL"];

const Fork = Effect.gen(function* () {
  const { httpUrl } = yield* AnvilNode.make({
    args: ["--fork-url", forkUrl!],
    startTimeout: "30 seconds",
  });
  return Transport.chains([node(mainnet, httpUrl)]);
}).pipe(
  Layer.unwrap,
  Layer.merge(TestSigner.layer({ unattended: true })),
  Layer.provide([NodeServices.layer, FetchHttpClient.layer]),
  Layer.provideMerge(Layer.succeed(Block.Interval)("100 millis")),
);

describe.skipIf(!forkUrl)("on a fork of mainnet", () => {
  layer(Fork, { excludeTestServices: true, timeout: "60 seconds" })((it) => {
    it.effect(
      "a real vault is followed the same way",
      () =>
        Effect.gen(function* () {
          const vault = Address.makeUnsafe("0xBEEF01735c132Ada46AA9aA4c54623cAA92A64CB");
          const usdc = yield* Erc4626(vault).asset();
          yield* Anvil.dealERC20(ALICE, usdc, 100_000_000n);
          const fromBlock = (yield* Eth.blockNumber()) + 1n;
          yield* depositAndWithdraw({ chainId: mainnet.id, address: vault, fromBlock }, usdc);
        }).pipe(Transport.on(mainnet)),
      120_000,
    );
  });
});
