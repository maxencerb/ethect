import { assert, layer } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { Erc20, Erc4626, Transport, Tx } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";
import { Addresses, Devnet, eventually, Local } from "@ethect/examples-devnet";
import { node } from "../src/node.ts";
import type { Source } from "../src/source.ts";
import { Store } from "../src/Store.ts";
import { ALICE, BOB, first, indexing, temporaryDatabase } from "./support.ts";

const fork = process.env["MAINNET_RPC_URL"];

/** A chain with a vault: ours, or the real one of a fork. */
const Vaults = Layer.effectDiscard(Devnet.setUp({ fork }).pipe(Transport.on(first))).pipe(
  Layer.provideMerge(Local.chains([first], { node, fork })),
);

layer(Vaults, { excludeTestServices: true, timeout: "60 seconds" })("a vault", (it) => {
  it.effect("has its deposits and withdrawals saved, beside the transfers of its shares", () =>
    Effect.gen(function* () {
      const vault: Source = {
        chainId: first.id,
        address: Addresses.STEAKHOUSE_USDC,
        fromBlock: (yield* Eth.blockNumber()) + 1n,
      };
      yield* Tx.send(Erc20(Addresses.USDC).approve(vault.address, 100_000_000n));
      yield* Tx.send(Erc4626(vault.address).deposit(100_000_000n, ALICE));
      yield* Tx.send(Erc4626(vault.address).withdraw(30_000_000n, BOB, ALICE));

      yield* Effect.gen(function* () {
        const store = yield* Store;
        const rows = yield* store
          .vaultEvents({ chainId: first.id, account: ALICE, limit: 10 })
          .pipe(eventually((found) => found.length === 2));
        assert.deepStrictEqual(
          rows.map(({ kind, assets }) => `${kind} ${assets}`),
          ["withdraw 30000000", "deposit 100000000"],
        );
        const [held] = yield* store.balances(ALICE);
        assert.strictEqual(held?.units, yield* Erc20(vault.address).balanceOf(ALICE));
      }).pipe(Effect.provide(indexing([vault], yield* temporaryDatabase)));
    }).pipe(Transport.on(first)),
  );
});
