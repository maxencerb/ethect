import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Abi, Contract, Erc20, Erc721, Tx } from "../../../src/index.ts";
import { Token, Vault } from "../../contract/definitions.ts";
import * as CompiledNft from "../../fixtures/contracts/Nft.ts";
import * as CompiledToken from "../../fixtures/contracts/Token.ts";
import * as CompiledVault from "../../fixtures/contracts/Vault.ts";
import { anvil } from "../../harness/anvil.ts";
import * as Counting from "../../harness/counting.ts";
import { deploy } from "../../harness/deploy.ts";
import { alice, bob, made, send } from "./kit.ts";

// What somebody else may take once the calls are done, and could not before.

const Nft = Contract.extend(Erc721, Abi.parse(["function mint(address to, uint256 tokenId)"]));
const MAX = 2n ** 256n - 1n;
const spender = made(1);

anvil("Tx.preview: approvals", (it) => {
  it.effect("an approval alone: who may take what, in one request", () =>
    Effect.gen(function* () {
      const asset = yield* deploy(CompiledToken);
      for (const amount of [100n, MAX]) {
        const counting = Counting.make();
        const { approvals, changes, unread } = yield* counting.provide(
          Tx.preview(Erc20(asset).approve(spender, amount), { from: alice, metadata: true }),
        );
        assert.deepStrictEqual(approvals, [
          { _tag: "Token", token: asset, spender, amount, symbol: "TEST", decimals: 18 },
        ]);
        assert.deepStrictEqual([changes, unread], [[], []]);
        assert.strictEqual(counting.count("eth_simulateV1"), 1);
      }
      // it is the account that allows, and nobody else
      const { approvals } = yield* Tx.preview(Erc20(asset).approve(spender, 1n), {
        from: alice,
        account: bob,
      });
      assert.deepStrictEqual(approvals, []);
    }),
  );

  it.effect("only what is more than before: lowered, repeated or taken back, it is not one", () =>
    Effect.gen(function* () {
      const asset = yield* deploy(CompiledToken);
      yield* send(alice, Erc20(asset).approve(spender, 50n));
      const given = (...amounts: ReadonlyArray<bigint>) =>
        Tx.preview(
          amounts.map((amount) => Erc20(asset).approve(spender, amount)),
          { from: alice },
        ).pipe(Effect.map(({ approvals }) => approvals));
      assert.deepStrictEqual(yield* given(49n), []);
      assert.deepStrictEqual(yield* given(50n), []);
      assert.deepStrictEqual(yield* given(MAX, 0n), []);
      // the whole of what may be taken, and not what is added
      assert.deepStrictEqual(yield* given(0n, 80n), [
        { _tag: "Token", token: asset, spender, amount: 80n },
      ]);
    }),
  );

  it.effect("what a deposit uses up is none, and what it leaves is one", () =>
    Effect.gen(function* () {
      const asset = yield* deploy(CompiledToken);
      const vault = yield* deploy(CompiledVault, asset, 500n);
      yield* send(alice, { to: asset, data: Token.mint(alice, 1_000n) });
      const depositing = (allowed: bigint) =>
        Tx.preview(
          [Erc20(asset).approve(vault, allowed), { to: vault, data: Vault.deposit(100n, alice) }],
          { from: alice },
        );
      const exact = yield* depositing(100n);
      assert.deepStrictEqual(exact.approvals, []);
      assert.strictEqual(exact.changes.length, 2);
      const more = yield* depositing(500n);
      assert.deepStrictEqual(more.approvals, [
        { _tag: "Token", token: asset, spender: vault, amount: 400n },
      ]);
    }),
  );

  it.effect("NFTs: one of them, or all of them", () =>
    Effect.gen(function* () {
      const art = yield* deploy(CompiledNft);
      yield* send(alice, Nft(art).mint(alice, 7n));
      const one = yield* Tx.preview(Nft(art).approve(spender, 7n), { from: alice });
      assert.deepStrictEqual(one.approvals, [{ _tag: "Nft", token: art, spender, id: 7n }]);
      assert.deepStrictEqual([one.changes, one.unread], [[], []]);
      const all = yield* Tx.preview(Nft(art).setApprovalForAll(spender, true), {
        from: alice,
        metadata: true,
      });
      assert.deepStrictEqual(all.approvals, [
        { _tag: "Nfts", token: art, spender, symbol: "TNFT" },
      ]);
      // one that did not exist, one that is given away after, and a right taken back
      const { approvals, unread } = yield* Tx.preview(
        [
          Nft(art).mint(alice, 8n),
          Nft(art).approve(spender, 8n),
          Nft(art).approve(spender, 7n),
          Nft(art).transferFrom(alice, bob, 7n),
          Nft(art).setApprovalForAll(spender, true),
          Nft(art).setApprovalForAll(spender, false),
        ],
        { from: alice },
      );
      assert.deepStrictEqual(approvals, [{ _tag: "Nft", token: art, spender, id: 8n }]);
      assert.deepStrictEqual(unread, []);
    }),
  );
});
