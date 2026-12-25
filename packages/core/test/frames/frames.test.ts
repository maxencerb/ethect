import { assert, describe, layer } from "@effect/vitest";
import { DateTime, Effect, Layer, Option, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { inject } from "vite-plus/test";
import { Frame, FrameSigner, FrameTx, Prover } from "../../src/experimental.ts";
import { Address, Hex, Signer, Transport, Tx } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { accounts, ok } from "../crypto/keys.ts";
import { alone } from "../harness/transports.ts";
import { names } from "./clients.ts";

const key = Redacted.make(accounts[0]!.hex);
const Deployer = Signer.privateKey(Redacted.make(accounts[1]!.hex));
const bob = Address.makeUnsafe(`0x${"b0".repeat(20)}`);

/** Code that is deployed as it is. */
const deploying = (code: string): Hex.Hex => {
  const length = code.length / 2;
  const byte = (value: number) => value.toString(16).padStart(2, "0");
  return `0x${byte(0x5f + length)}${code}5f5260${byte(length)}60${byte(32 - length)}f3`;
};
/** Writes 1 in the slot it is given: `sstore(calldataload(0), 1)`. */
const WRITES = deploying("60015f355500");
/** Reverts with what it is given. */
const REVERTS = deploying("365f5f37365ffd");
/** Writes three slots, and clears them: it needs their state, and uses none of it. */
const TAKES_BACK = deploying(
  [1, 0].flatMap((value) => [0, 1, 2].map((slot) => `600${value}600${slot}55`)).join(""),
);

const slot = (value: number) => Hex.fromBytes(Uint8Array.from({ length: 32 }, () => value));

/** An address nothing was ever sent to. */
const fresh = Effect.sync(() =>
  Address.makeUnsafe(Hex.fromBytes(crypto.getRandomValues(new Uint8Array(20)))),
);

/** A contract, deployed by an account that sends nothing else. */
const deployed = (data: Hex.Hex) =>
  Tx.send({ data }).pipe(
    Effect.map((receipt) => receipt.contractAddress!),
    Effect.provide(Deployer),
  );

const Alice = FrameSigner.privateKey(key, { expiresIn: "10 minutes" });

describe.each(names)("frame transactions on %s", (name) => {
  const Node = alone(Transport.http(inject("urls")[name])).pipe(
    Layer.provide(FetchHttpClient.layer),
  );

  layer(Layer.merge(Node, Alice), { excludeTestServices: true })((it) => {
    it.effect("two calls are one transaction, a new account and a new slot among them", () =>
      Effect.gen(function* () {
        const writes = yield* deployed(WRITES);
        const someone = yield* fresh;
        const receipts = yield* Tx.send([
          { to: someone, value: 7n },
          { to: writes, data: slot(3) },
        ]);
        assert.lengthOf(receipts, 1);
        assert.strictEqual(yield* Eth.getBalance(someone, "latest"), 7n);
        assert.strictEqual(BigInt(yield* Eth.getStorageAt(writes, slot(3), "latest")), 1n);
        const { frames, proofs } = Option.getOrThrow(
          yield* FrameTx.receipt(receipts[0]!.transactionHash),
        );
        assert.deepStrictEqual(
          [...proofs, ...frames].map(({ outcome }) => outcome),
          Array.from({ length: 5 }, () => "succeeded"),
        );
        // each call added something to the state, and what verifies nothing
        assert.deepStrictEqual(
          frames.map(({ gasUsed }) => gasUsed.state > 0n),
          [false, false, true, true],
        );
      }),
    );

    it.effect("a batch that fails leaves nothing, and says which call and why", () =>
      Effect.gen(function* () {
        const reverts = yield* deployed(REVERTS);
        const someone = yield* fresh;
        // with its gas set, nothing is run before it is sent
        const pending = yield* Tx.submit(
          [
            { to: someone, value: 7n },
            { to: reverts, data: "0xdeadbeef" },
            { to: someone, value: 7n },
          ],
          { fields: { gas: 300_000n } },
        );
        const error = yield* Effect.flip(Tx.wait(pending));
        assert.instanceOf(error, Tx.Reverted);
        assert.strictEqual(error.call, 1);
        assert.include(JSON.stringify(error.reason), "deadbeef");
        assert.strictEqual(yield* Eth.getBalance(someone, "latest"), 0n);
        const { frames } = Option.getOrThrow(
          yield* FrameTx.receipt(error.receipts[0]!.transactionHash),
        );
        assert.deepStrictEqual(
          frames.map(({ outcome }) => outcome),
          ["succeeded", "succeeded", "rolledBack", "failed", "skipped"],
        );
      }),
    );

    it.effect("a call that takes back the state it adds has room for it", () =>
      Effect.gen(function* () {
        const to = yield* deployed(TAKES_BACK);
        const [receipt] = yield* Tx.send([{ to }, { to }]);
        assert.strictEqual(receipt!.status, "success");
      }),
    );

    it.effect("a call that would revert is found before it is sent", () =>
      Effect.gen(function* () {
        const reverts = yield* deployed(REVERTS);
        const before = yield* Eth.getTransactionCount(yield* Signer.address, "latest");
        const error = yield* Effect.flip(
          Tx.send([
            { to: bob, value: 1n },
            { to: reverts, data: "0xdeadbeef" },
          ]),
        );
        assert.instanceOf(error, Tx.Reverted);
        assert.strictEqual(error.call, 1);
        assert.strictEqual(yield* Eth.getTransactionCount(yield* Signer.address, "latest"), before);
      }),
    );

    it.effect("one after the other: the second waits for the block of the first", () =>
      Effect.gen(function* () {
        const first = yield* Tx.submit({ to: bob, value: 1n });
        const second = yield* Tx.submit({ to: bob, value: 2n });
        const [[one], [two]] = yield* Effect.all([Tx.wait(first), Tx.wait(second)]);
        assert.isBelow(Number(one!.blockNumber), Number(two!.blockNumber));
      }),
    );

    it.effect("as many calls as one transaction takes", () =>
      Effect.gen(function* () {
        const calls = Array.from({ length: 61 }, () => ({ to: bob, value: 1n }));
        const receipts = yield* Tx.send(calls);
        assert.lengthOf(receipts, 1);
      }),
    );

    it.effect("written by hand, sent, and read back to the same bytes", () =>
      Effect.gen(function* () {
        const me = yield* Prover.privateKey(key);
        const reverts = yield* deployed(REVERTS);
        const transaction = yield* FrameTx.prepare({
          sender: me.address,
          proofs: [me],
          frames: [
            Frame.expiry(DateTime.add(yield* DateTime.now, { minutes: 5 })),
            Frame.verify(),
            ...(yield* Frame.batch([
              { to: bob, value: 1n },
              { to: bob, value: 2n },
            ])),
            yield* Frame.call(
              { to: reverts, data: "0x01" },
              { gas: { execution: 50_000n, state: 0n } },
            ),
            Frame.entryPoint({ target: bob }),
          ],
        });
        const signed = yield* FrameTx.sign(transaction);
        const hash = yield* FrameTx.submit(signed);
        // the receipt says one frame failed, and the wait is over: nothing else was undone
        const error = yield* Effect.flip(Tx.wait(hash));
        assert.instanceOf(error, Tx.Reverted);
        const read = Option.getOrThrow(yield* FrameTx.get(hash));
        assert.strictEqual(ok(FrameTx.serializeResult(read)), ok(FrameTx.serializeResult(signed)));
        const receipt = Option.getOrThrow(yield* FrameTx.receipt(hash));
        assert.strictEqual(receipt.payer, me.address);
        assert.deepStrictEqual(
          receipt.frames.map(({ outcome }) => outcome),
          ["succeeded", "succeeded", "succeeded", "succeeded", "failed", "succeeded"],
        );
        assert.isAtMost(Number(receipt.gasUsed), Number(FrameTx.maxGas(signed)));
      }),
    );

    it.effect("one whose time is over is refused", () =>
      Effect.gen(function* () {
        const me = yield* Prover.privateKey(key);
        const transaction = yield* FrameTx.prepare({
          sender: me.address,
          proofs: [me],
          frames: [
            Frame.expiry(DateTime.makeUnsafe("2020-01-01T00:00:00Z")),
            Frame.verify(),
            yield* Frame.call({ to: bob, value: 1n }),
          ],
        });
        const error = yield* FrameTx.sign(transaction).pipe(
          Effect.flatMap(FrameTx.submit),
          Effect.flip,
        );
        assert.strictEqual(error._tag, "RpcError");
      }),
    );
  });
});
