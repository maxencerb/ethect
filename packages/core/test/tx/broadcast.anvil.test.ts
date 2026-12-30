import { assert } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { type Hash, type Hex, RpcError, Transport, TransportError, Tx } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import * as Refusing from "../harness/refusing.ts";
import { Alice, alice, bob, mined, pay } from "../signer/local/kit.ts";
import { quickly } from "./kit.ts";

// A `Tx.Broadcast` of a program, whose node answers a send with its receipt, and all that node may
// answer instead. The receipt is passed on. The payment is made once.

const inOneRequest = (raw: Hex.Hex) =>
  Eth.sendRawTransactionSync(raw, 2_000).pipe(
    Effect.catchTag("RpcError", (error) => {
      switch (error.reason._tag) {
        case "TransactionNotMinedInTime":
          // it is in the pool, and `data` is its hash: the wait goes on
          return Effect.succeed(error.data as Hash.Hash);
        case "MethodNotFound":
        case "MethodNotSupported":
          // this node does not have the method: nothing was sent
          return Eth.sendRawTransaction(raw);
        default:
          return Effect.fail(error);
      }
    }),
  );

const SYNC = "eth_sendRawTransactionSync";
const provided = Effect.provideService(Tx.Broadcast, { send: inOneRequest });
const send = provided(Tx.send(pay(bob.address, 7n)));

/** The methods asked from the first transaction on. */
const sinceSent = (requests: ReturnType<typeof Counting.make>) => {
  const methods = requests.requests.map(({ method }) => method);
  return methods.slice(methods.findIndex((method) => method.startsWith("eth_sendRaw")));
};

/** A node whose first answer to the method is another one than it gave. */
const answering = (
  answer: (
    given: Effect.Effect<unknown, Transport.Error>,
  ) => Effect.Effect<unknown, Transport.Error>,
) =>
  Effect.updateService(Transport.Transport, (inner) => {
    let isFirst = true;
    return Transport.Transport.of({
      request: (method, params) =>
        Effect.suspend(() => {
          const given = inner.request(method, params);
          if (method !== SYNC || !isFirst) return given;
          isFirst = false;
          return answer(given);
        }),
    });
  });

anvil("Tx.Broadcast: the receipt in the same request", (it) => {
  it.effect("one request once it is signed, and the receipt", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const receipt = yield* send.pipe(requests.provide);
      assert.strictEqual(receipt.status, "success");
      // its block is asked for: some nodes give a receipt while the block is still being built
      assert.deepStrictEqual(sinceSent(requests), [SYNC, "eth_getBlockByNumber"]);
      assert.strictEqual(yield* mined(alice.address), 1);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a node without the method: sent once, the other way", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const receipt = yield* send.pipe(requests.provide, Refusing.over({ methods: [SYNC] }));
      assert.strictEqual(receipt.status, "success");
      assert.deepStrictEqual(sinceSent(requests).slice(0, 2), [SYNC, "eth_sendRawTransaction"]);
      assert.strictEqual(requests.count("eth_sendRawTransaction"), 1);
      assert.strictEqual(yield* mined(alice.address), 1);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("not mined in time: it is not sent again, and the wait ends on its receipt", () =>
    Effect.gen(function* () {
      yield* Chain.automine(false);
      const requests = Counting.make();
      const pending = yield* provided(Tx.submit(pay(bob.address, 7n))).pipe(requests.provide);
      assert.deepStrictEqual(sinceSent(requests), [SYNC]);
      const waiting = yield* Effect.forkChild(Tx.wait(pending));
      yield* Chain.mine(1);
      const [receipt] = yield* Fiber.join(waiting);
      assert.strictEqual(receipt?.status, "success");
      assert.strictEqual(yield* mined(alice.address), 1);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("the answer is lost, and the node has it: paid once", () =>
    Effect.gen(function* () {
      const gone = new TransportError.TransportError({
        reason: { _tag: "ConnectionLost" },
        message: "The connection was lost",
      });
      const losing = answering((given) => Effect.andThen(given, Effect.fail(gone)));
      const receipt = yield* send.pipe(losing);
      assert.strictEqual(receipt.status, "success");
      assert.strictEqual(yield* mined(alice.address), 1);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("it reverts: Tx.Reverted, with the receipt", () =>
    Effect.gen(function* () {
      const data = "0x60006000fd" as Hex.Hex; // a deployment that reverts
      const reverting = Tx.send({ data, value: 0n }, { fields: { gas: 100_000n } });
      const error = yield* Effect.flip(provided(reverting));
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual((error as Tx.Reverted).receipts[0]?.status, "reverted");
      assert.strictEqual(yield* mined(alice.address), 1);
    }).pipe(Effect.provide(Alice), quickly),
  );

  for (const [code, reason] of [
    [5, "TransactionNotReady"],
    [6, "NonceGap"],
  ] as const) {
    it.effect(`the code ${code}: nothing was sent, and the nonce is the next one's`, () =>
      Effect.gen(function* () {
        const refusing = answering(() =>
          Effect.fail(RpcError.fromWire({ code, message: "not added", data: "0x0" })),
        );
        const requests = Counting.make();
        const both = Effect.gen(function* () {
          const error = yield* Effect.flip(send);
          assert.instanceOf(error, RpcError.RpcError);
          assert.strictEqual((error as RpcError.RpcError).reason._tag, reason);
          assert.strictEqual(requests.count(SYNC), 1);
          return yield* send;
        });
        const receipt = yield* both.pipe(requests.provide, refusing);
        assert.strictEqual(receipt.status, "success");
        assert.strictEqual(yield* mined(alice.address), 1);
      }).pipe(Effect.provide(Alice), quickly),
    );
  }
});
