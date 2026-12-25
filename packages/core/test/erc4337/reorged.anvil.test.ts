/**
 * A reorganization can put an operation in another bundle, beside those of others: another
 * transaction, which the wait knows from the signer alone.
 */
import { assert } from "@effect/vitest";
import { Effect, Fiber, Schedule } from "effect";
import { Bundler } from "../../src/erc4337.ts";
import { type Hash, Transport, Tx } from "../../src/index.ts";
import { TestBundler } from "../../src/testing.ts";
import { Token } from "../contract/definitions.ts";
import { hurriedAnvil as anvil } from "../harness/anvil.ts";
import { aheadOfTime, eventually, TWO_MINUTES } from "../tx/kit.ts";
import { between, betweenNode, bob, bundled, funded, giving, Mine, setup } from "./kit.ts";

anvil("A wait for an operation that a reorganization put in another bundle", (it) => {
  for (const [name, keeps] of [
    ["still has the first bundle in its mempool", true],
    ["forgot the first bundle", false],
  ] as const) {
    it.effect(
      `gives the receipt of that one, on a node that ${name}`,
      () =>
        Effect.gen(function* () {
          const { token } = yield* setup;
          const node = yield* Transport.Transport;
          const mine = (blocks: number) => node.request("anvil_mine", [`0x${blocks.toString(16)}`]);

          let last: ReadonlyArray<unknown> | undefined;
          const recording = between((request) => (method, params) => {
            if (method === "eth_sendUserOperation") last = params as ReadonlyArray<unknown>;
            return request(method, params);
          });
          let followed: Hash.Hash | undefined;
          let looks = 0;
          let isFollowing = false;
          let waiting: unknown;
          const remembering = betweenNode((request) => (method, params) => {
            const [asked] = (params ?? []) as ReadonlyArray<unknown>;
            // the signer read the receipt, and the wait asks how deep that is
            if (method === "eth_blockNumber" && looks > 0) isFollowing = true;
            // counted once answered: the wait has it before the clock moves
            if (method === "eth_getTransactionReceipt" && asked === followed)
              return Effect.tap(request(method, params), () =>
                Effect.sync(() => void (looks += 1)),
              );
            return method === "eth_getTransactionByHash" &&
              asked === followed &&
              waiting !== undefined
              ? Effect.succeed(waiting)
              : request(method, params);
          });

          // somebody else, whose account is there
          const Other = Mine(1);
          yield* Effect.gen(function* () {
            const theirs = yield* Tx.submit(Token(token).mint(yield* funded, 1n));
            yield* TestBundler.bundle;
            yield* Tx.wait(theirs);
          }).pipe(Effect.provide(Other));

          yield* Effect.gen(function* () {
            const first = yield* Tx.submit(giving(token, yield* funded, 0n));
            yield* TestBundler.bundle;
            yield* Tx.wait(first);
            yield* mine(5);

            const pending = yield* Tx.submit(Token(token).transfer(bob, 1n));
            const operation = last;
            followed = yield* bundled;
            const known = yield* node.request("eth_getTransactionByHash", [followed!]);
            const clock = aheadOfTime();
            const wait = yield* Effect.forkChild(
              clock.provide(Tx.wait(pending, { confirmations: 3 })),
              { startImmediately: true },
            );
            // the signer said which transaction it is in, and the wait follows that one
            yield* Effect.sleep("50 millis").pipe(Effect.repeat({ until: () => isFollowing }));

            const before = looks;
            yield* node.request("anvil_rollback", [1]);
            if (keeps) {
              const nowhere = { blockNumber: null, blockHash: null, transactionIndex: null };
              waiting = { ...(known as object), ...nowhere };
            }
            // the bundler sends it again, after the operation of somebody else
            yield* Tx.submit(Token(token).mint(bob, 0n)).pipe(Effect.provide(Other));
            const { transport } = yield* Bundler.Bundler;
            yield* transport.request("eth_sendUserOperation", operation as never);
            const second = yield* TestBundler.bundle;
            assert.notStrictEqual(second, followed);

            const blocks = yield* Effect.forkChild(
              Effect.repeat(Effect.andThen(Effect.sleep(300), mine(1)), Schedule.recurs(60)),
            );
            // a node that has nothing of a transaction is believed two minutes after the first look
            yield* eventually(() => looks > before + 1);
            yield* clock.skip(TWO_MINUTES);
            const [receipt] = yield* Fiber.join(wait);
            yield* Fiber.interrupt(blocks);
            assert.strictEqual(receipt!.transactionHash, second);
            // its own logs: the transfer, and the event of the operation
            assert.strictEqual(receipt!.logs.length, 2);
          }).pipe(Effect.provide(Mine()), recording, remembering);
          assert.strictEqual(yield* Token(token).balanceOf(bob), 1n);
        }).pipe(Effect.provide(TestBundler.layer({ manual: true }))),
      { timeout: 30_000 },
    );
  }
});
