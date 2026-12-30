import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Stream } from "effect";
import { TestClock } from "effect/testing";
import { Block, Eip1193, Ev, type Hash, Transport, Tx } from "../../src/index.ts";
import { Transfer } from "../contract/definitions.ts";
import { told } from "../events/kit.ts";
import * as MockNode from "../events/mockNode.ts";
import { noting } from "../events/unit.ts";
import { silent } from "../harness/taking.ts";
import { settled, turn } from "../harness/waits.ts";
import * as WalletProvider from "../harness/walletProvider.ts";
import { Alice, bob, pay } from "../signer/local/kit.ts";
import * as Ledger from "../signer/local/ledger.ts";

// Some wallets answer `eth_subscribe` with an id, and emit no `message` under it: it is the same as a
// node that takes the subscription and stays silent.

/** The transport of a wallet over the node of the test, which emits nothing. */
const wallet = Effect.flatMap(WalletProvider.make.pipe(silent), (provider) =>
  Layer.build(Eip1193.layer(provider)),
);

/** Twelve seconds, with what is asked of the wallet meanwhile. */
const slot = Effect.andThen(TestClock.adjust("12 seconds"), Effect.andThen(turn, settled));

describe("the provider of a wallet that takes eth_subscribe and emits no message", () => {
  it.effect("gives each block, once and in order", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 100 });
      const Wallet = yield* wallet.pipe(Effect.provideService(Transport.Transport, node.transport));
      const { seen } = yield* noting(Stream.map(Block.watch, ({ number }) => number)).pipe(
        Effect.provide(Wallet),
      );
      yield* turn;
      for (let block = 0; block < 10; block++) {
        node.emit(0);
        yield* slot;
      }
      assert.deepStrictEqual(
        seen,
        Array.from({ length: 11 }, (_, i) => 99n + BigInt(i)),
      );
    }),
  );

  it.effect("gives each event, once and in order", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 100 });
      const Wallet = yield* wallet.pipe(Effect.provideService(Transport.Transport, node.transport));
      const { seen } = yield* noting(
        Ev.watch(Transfer, { address: MockNode.token }).pipe(Stream.map(told)),
      ).pipe(Effect.provide(Wallet));
      yield* turn;
      for (let block = 0; block < 100; block++) {
        node.emit(block % 10 === 0 ? 1 : 0);
        yield* slot;
      }
      assert.deepStrictEqual(
        seen,
        Array.from({ length: 10 }, (_, i) => `+${i + 1}@${100 + 10 * i}`),
      );
    }),
  );

  it.effect("ends a wait for three confirmations", () =>
    Effect.gen(function* () {
      const node = Ledger.make();
      const pending = yield* Tx.submit(pay(bob.address, 7n)).pipe(
        Effect.provide(Alice),
        node.provide,
      );
      const [hash] = (pending as Tx.Transactions).hashes as readonly [Hash.Hash];
      const Wallet = yield* wallet.pipe(node.provide);
      const waiting = yield* Tx.wait(hash, { confirmations: 3 }).pipe(
        Effect.provide(Wallet),
        Effect.forkChild,
      );
      yield* turn;
      for (let block = 0; block < 3; block++) {
        assert.isUndefined(waiting.pollUnsafe());
        node.mine();
        yield* slot;
      }
      assert.strictEqual((yield* Fiber.join(waiting)).transactionHash, hash);
    }).pipe(Effect.timeout("5 minutes")),
  );
});
