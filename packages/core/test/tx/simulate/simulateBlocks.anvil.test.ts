import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Erc20, Tx } from "../../../src/index.ts";
import { Eth } from "../../../src/rpc.ts";
import { Closed, Vault, Window } from "../../contract/definitions.ts";
import * as CompiledSilent from "../../fixtures/contracts/Silent.ts";
import * as CompiledWindow from "../../fixtures/contracts/Window.ts";
import { anvil } from "../../harness/anvil.ts";
import * as Counting from "../../harness/counting.ts";
import { deploy } from "../../harness/deploy.ts";
import { setup } from "../kit.ts";
import { alice, bob, holding, made } from "./kit.ts";

const MONTH = 2_592_000n;

const head = Effect.map(Eth.getBlockByNumber("latest", false), (block) => block!);

anvil("Tx.simulateBlocks", (it) => {
  it.effect("a deposit, and a month later what it gives back: nothing is sent", () =>
    Effect.gen(function* () {
      const { alice, token, vault } = yield* setup;
      const { timestamp } = yield* head;
      const counting = Counting.make();
      const [today, later] = yield* Tx.simulateBlocks(
        [
          { calls: [Erc20(token).approve(vault, 60n), Vault(vault).deposit(60n, alice)] },
          {
            blockOverride: { time: timestamp + MONTH },
            calls: [
              Vault(vault).withdraw(25n, alice, alice),
              Vault(vault).balanceOf(alice),
              Erc20(token).balanceOf(alice),
            ],
          },
        ],
        { from: alice },
      ).pipe(counting.provide);
      assert.deepStrictEqual(today.results, [true, 60n]);
      assert.deepStrictEqual(later.results, [25n, 35n, 965n]);
      assert.deepStrictEqual(
        counting.requests.map(({ method }) => method),
        ["eth_simulateV1"],
      );
      assert.strictEqual(yield* Vault(vault).balanceOf(alice), 0n);
    }),
  );

  it.effect("each block has its number and its time, one after the other", () =>
    Effect.gen(function* () {
      const at = yield* deploy(CompiledWindow);
      const { number, timestamp } = yield* head;
      const look = [Window(at).look()] as const;
      const [first, second, third] = yield* Tx.simulateBlocks(
        [
          { blockOverride: { time: timestamp + 100n }, calls: look },
          { blockOverride: { time: timestamp + 200n }, calls: look },
          { blockOverride: { number: number! + 6n, time: timestamp + 900n }, calls: look },
        ],
        { from: alice },
      );
      const seen = [first, second, third].map(({ results: [block] }) => block);
      assert.deepStrictEqual(seen, [
        { number: number! + 1n, time: timestamp + 100n },
        { number: number! + 2n, time: timestamp + 200n },
        { number: number! + 6n, time: timestamp + 900n },
      ]);
    }),
  );

  it.effect("a call that reverts by the time of its block says which it is, and why", () =>
    Effect.gen(function* () {
      const at = yield* deploy(CompiledWindow);
      const { timestamp } = yield* head;
      const closedAt = timestamp + 500n;
      const enter = [Window(at).enter(closedAt)] as const;
      const error = yield* Tx.simulateBlocks(
        [{ calls: enter }, { blockOverride: { time: closedAt }, calls: enter }],
        { from: alice },
      ).pipe(Effect.flip);
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual(error.call, 1);
      assert.instanceOf(error.reason, Closed);
      assert.strictEqual(error.reason.time, closedAt);
    }),
  );

  it.effect("state that a block pretends is there for the blocks after it", () =>
    Effect.gen(function* () {
      const token = made(9);
      const [, later] = yield* Tx.simulateBlocks(
        [
          { calls: [], stateOverride: { [token]: { code: CompiledSilent.runtime } } },
          { calls: [Erc20(token).approve(bob, 0n), Erc20(token).balanceOf(bob)] },
        ],
        { from: alice },
      );
      assert.deepStrictEqual(later.results, [true, 0n]);
    }),
  );

  it.effect("is from the first account of the signer when no `from` is given", () =>
    Effect.gen(function* () {
      const { alice, token } = yield* setup;
      const signer = holding(alice);
      const [, { results }] = yield* Tx.simulateBlocks([
        { calls: [Erc20(token).transfer(bob, 5n)] },
        { calls: [Erc20(token).balanceOf(alice)] },
      ]).pipe(signer.provide);
      assert.deepStrictEqual(results, [995n]);
      assert.strictEqual(signer.asked(), 1);
    }),
  );
});
