import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";
import { type Hash, Signer, Transport, Tx } from "../../src/index.ts";
import { Runs } from "../../src/internal/runs.ts";
import { Eth } from "../../src/rpc.ts";
import * as MockPool from "../harness/mockPool.ts";
import { Alice, alice, ANVIL, bob, pay } from "../signer/local/kit.ts";
import { scripted } from "./kit.ts";
import { cut } from "../harness/cut.ts";
import { table } from "./table.ts";

// What seldom happens to a payment under a key, each on a node that a test writes. Whatever it is, the
// payment is made once, and what is under the key says where it stands.

const key = "invoice-7";
const payment = pay(bob.address);
const hash = `0x${"c0".repeat(32)}` as Hash.Hash;
const other = `0x${"c1".repeat(32)}` as Hash.Hash;
const from = alice.address;
const pending = { _tag: "Transactions", hashes: [hash], from, chainId: ANVIL } as const;
const handle = { _tag: "Handle", kind: "safe", id: other, from, chainId: ANVIL } as const;

type Service = Signer.Sender["Service"];

/** A program over a table: a payment that is made once, by a signer that a test writes. */
const program = (signer: Partial<Service>) => {
  const node = MockPool.make();
  const { rows, Table } = table();
  const server = Layer.succeedContext(Effect.runSync(Effect.scoped(Layer.build(Table))));
  const { asked, service } = scripted({ account: from, ...signer });
  const send = Tx.sendOnce(payment, { key }).pipe(
    Effect.provideService(Signer.Sender, { ...service, ...signer, submit: service.submit }),
    Effect.provide(server),
    node.provide,
  );
  /** The payment, with blocks until it is over. */
  const ended = Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(Effect.exit(send));
    yield* node.until(fiber);
    return yield* Effect.flatten(Fiber.join(fiber));
  });
  return { node, rows, asked, send, ended };
};

/** What is under the key once a payment was made as `sent`. */
const keptOf = (sent: Tx.Pending) =>
  Effect.gen(function* () {
    const { node, rows, ended } = program({
      submit: () => Effect.sync(() => (node.include(hash), sent)),
      status: () => Effect.succeed({ _tag: "Included", hashes: [hash] }),
    });
    yield* ended;
    return JSON.parse(rows.get(key)!) as Record<string, unknown>;
  });

describe("Tx.sendOnce, what seldom happens", () => {
  it.effect("another server pays while the Safe is asked: that one is waited for", () =>
    Effect.gen(function* () {
      const paid = JSON.stringify(yield* keptOf(pending));
      const { mined: _, ...sent } = yield* keptOf(handle);
      const { node, rows, asked, ended } = program({
        submit: () => Effect.die("It signs"),
        // the transaction that reverted can never run. Meanwhile the other one has signed anew
        status: () =>
          Effect.gen(function* () {
            (yield* Runs)?.(handle.id, "never");
            rows.set(key, paid);
            return { _tag: "Dropped" } as const;
          }),
      });
      node.include(hash);
      rows.set(key, JSON.stringify({ ...sent, _tag: "Reverted" }));
      const receipt = yield* ended;
      assert.strictEqual(receipt.transactionHash, hash);
      assert.lengthOf(asked.submits, 0);
      assert.strictEqual(rows.get(key), paid);
    }),
  );

  it.effect("a wallet takes over from a key that stopped before signing, and does not answer", () =>
    Effect.gen(function* () {
      const { calls } = yield* keptOf(pending);
      const { rows, asked, ended } = program({
        submit: () => Effect.fail(new Tx.Lost({ reason: { _tag: "Unanswered" }, receipts: [] })),
      });
      rows.set(key, JSON.stringify({ _tag: "Unsigned", id: other, calls }));
      assert.strictEqual((yield* Effect.flip(ended))._tag, "TxLost");
      assert.strictEqual((yield* Effect.flip(ended))._tag, "TxLost");
      assert.lengthOf(asked.submits, 1);
      assert.strictEqual(JSON.parse(rows.get(key)!)._tag, "Asked");
    }),
  );

  it.effect("the account that said it signs here is the one asked to sign", () =>
    Effect.gen(function* () {
      let first = true;
      const { asked, ended } = program({
        accounts: Effect.sync(() => [first ? from : bob.address]),
        signsHere: (account) =>
          Effect.sync(() => {
            first = false;
            return account === from;
          }),
        submit: () => Effect.fail(new Signer.Rejected({ message: "No" })),
      });
      yield* Effect.exit(ended);
      assert.deepStrictEqual(
        asked.submits.map(({ from }) => from),
        [from],
      );
    }),
  );

  it.effect("a signer that cannot say whether it signs here is asked as a wallet is", () =>
    Effect.gen(function* () {
      const seen: Array<string | undefined> = [];
      const locked = new Signer.Error({ reason: { _tag: "Unauthorized" }, message: "Locked" });
      const { node, rows, ended } = program({
        signsHere: () => Effect.fail(locked),
        submit: () =>
          Effect.sync(() => {
            seen.push(JSON.parse(rows.get(key)!)._tag);
            node.include(hash);
            return pending;
          }),
      });
      yield* ended;
      // "Unsigned" would let the next program sign, while this one may have been sent
      assert.deepStrictEqual(seen, ["Asked"]);
    }),
  );

  it.effect(
    "a visitor left in the middle of a signature that nothing stops: the next one hears it",
    () =>
      Effect.gen(function* () {
        const { rows, asked, send } = program({
          submit: () => Effect.uninterruptible(Effect.never),
        });
        yield* cut(send);
        const text = rows.get(key);
        assert.strictEqual(JSON.parse(text!)._tag, "Asked");
        const next = yield* Effect.forkChild(Effect.flip(send));
        yield* TestClock.adjust("6 seconds");
        assert.isUndefined(next.pollUnsafe(), "the first one may only be slow");
        yield* TestClock.adjust("1 second");
        const error = yield* Fiber.join(next);
        assert(error._tag === "TxLost");
        // the first one may have been sent: the key stays, and nobody is asked again
        assert.deepStrictEqual(error.reason, { _tag: "Unanswered" });
        assert.strictEqual(rows.get(key), text);
        assert.lengthOf(asked.submits, 1);
      }),
  );

  it.effect("a node that has the receipt of what took the nonce, and not the transaction", () =>
    Effect.gen(function* () {
      const node = MockPool.make();
      const { rows, Table } = table();
      const fields = { gas: 21_000n, maxFeePerGas: 2n, maxPriorityFeePerGas: 1n };
      let looks = 0;
      const forgetful = Effect.updateService(Transport.Transport, ({ request }) =>
        Transport.Transport.of({
          request: (method, params) => {
            // the wait finds it by its nonce
            if (method === "eth_getTransactionBySenderAndNonce") {
              return request("eth_getTransactionByHash", [raised]);
            }
            const isRaised =
              method === "eth_getTransactionByHash" && (params as Array<unknown>).includes(raised);
            if (isRaised) looks += 1;
            return isRaised ? Effect.succeed(null) : request(method, params);
          },
        }),
      );
      let raised: Hash.Hash | undefined;
      const send = Tx.sendOnce(payment, { key, fields }).pipe(
        forgetful,
        Effect.provide([Alice, Table], { local: true }),
        node.provide,
      );
      const sending = yield* Effect.forkChild(Effect.flip(send));
      yield* TestClock.adjust("1 second");
      const kept = rows.get(key);
      const higher = { ...fields, nonce: 0, maxFeePerGas: 20n, maxPriorityFeePerGas: 10n };
      yield* Effect.gen(function* () {
        const signed = yield* Signer.signTransaction(payment, { fields: higher });
        raised = signed.hash;
        yield* Eth.sendRawTransaction(signed.raw);
      }).pipe(Effect.provide(Alice), node.provide);
      yield* node.until(sending);
      const error = yield* Fiber.join(sending);
      assert(error._tag === "TxLost");
      assert.deepStrictEqual(error.reason, { _tag: "Unanswered" });
      assert.include((error.cause as Error).message, raised!);
      assert.strictEqual(looks, 1);
      // it may be the payment itself, sped up: nothing is signed again
      assert.strictEqual(rows.get(key), kept);
    }),
  );

  it.effect("neither the wallet nor the node knows a batch that gave its receipts: it stays", () =>
    Effect.gen(function* () {
      const kept = yield* keptOf({ ...handle, kind: "eip5792" });
      assert.deepStrictEqual(kept["mined"], [hash]);
      const gone = new Signer.Error({ reason: { _tag: "UnknownBatch" }, message: "Who?" });
      const { rows, asked, ended } = program({
        submit: () => Effect.die("It signs"),
        status: () => Effect.fail(gone),
      });
      const text = JSON.stringify(kept);
      rows.set(key, text);
      const error = yield* Effect.flip(ended);
      assert(error._tag === "TxLost");
      assert.deepStrictEqual(error.reason, { _tag: "UnknownBatch" });
      assert.strictEqual(error.pending?._tag, "Handle");
      assert.strictEqual(rows.get(key), text);
      assert.lengthOf(asked.submits, 0);
    }),
  );
});
