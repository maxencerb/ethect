import { inspect } from "node:util";
import { assert, describe, it } from "@effect/vitest";
import { DateTime, Effect, Redacted } from "effect";
import { Frame, FrameSigner, FrameTx, Prover } from "../../src/experimental.ts";
import { Signer, Tx } from "../../src/index.ts";
import { marker, observed, written } from "../harness/leaks.ts";
import { alice, at, key } from "./node.ts";
import * as Node from "./node.ts";

const digits = alice.hex.slice(2);
/** The key in every way it could be written: its digits, either half of them, its bytes as numbers. */
const forms = [digits, digits.slice(0, 32), digits.slice(32), Array.from(alice.key).join(",")];

const assertNoKey = (text: string) => {
  const squeezed = text.replaceAll(/\s+/g, "").toLowerCase();
  for (const form of forms) assert.notInclude(squeezed, form);
};

const shown = (value: unknown) =>
  [
    String(value),
    JSON.stringify(value, (_, held: unknown) => (typeof held === "bigint" ? `${held}n` : held)),
    inspect(value, { depth: Infinity, showHidden: true }),
  ].join("\n");

describe("the key of a frame transaction stays secret", () => {
  it.effect("in the prover, in what is prepared with it, and in the signer", () =>
    Effect.gen(function* () {
      const node = Node.make();
      const me = yield* Prover.privateKey(key);
      const transaction = yield* FrameTx.prepare({
        sender: me.address,
        proofs: [me],
        frames: [Frame.verify(), yield* Frame.call({ to: at("a1") })],
      }).pipe(node.provide);
      const Alice = FrameSigner.privateKey(key);
      const sender = yield* Signer.Sender.pipe(Effect.provide(Alice));
      const signed = yield* FrameTx.sign(transaction);
      for (const value of [me, transaction, signed, Alice, sender]) assertNoKey(shown(value));
      // and the test did look: what is signed shows its proof
      assert.include(shown(signed), signed.proofs[0]!.proof);
    }),
  );

  it.effect("in every failure, and what is logged and traced of it", () =>
    Effect.gen(function* () {
      const reverts = Node.make({ does: () => ({ reverts: "0x" }) });
      const refuses = Node.make();
      refuses.refuse({ code: -32000, message: "insufficient funds" });
      const me = yield* Prover.privateKey(key);
      const end = Frame.expiry(DateTime.makeUnsafe(0));
      const pay = { to: at("a1"), value: 1n };
      const failures = {
        reverts: Tx.submit(pay).pipe(reverts.provide),
        refused: Tx.submit(pay).pipe(refuses.provide),
        creation: Tx.submit({ data: "0x00" }).pipe(refuses.provide),
        rules: FrameTx.prepare({ sender: me.address, proofs: [me], frames: [end, end] }).pipe(
          refuses.provide,
        ),
      };
      const tags: Record<string, string> = {};
      for (const [name, failure] of Object.entries(failures)) {
        const seen = yield* observed(
          Effect.provide(failure as typeof failures.reverts, FrameSigner.privateKey(key)),
        );
        tags[name] = seen.error._tag;
        for (const text of [seen.written, seen.logs, seen.spans]) assertNoKey(text);
        assert.include(seen.logs, "The call failed");
      }
      assert.deepStrictEqual(tags, {
        reverts: "TxReverted",
        refused: "RpcError",
        creation: "TxUnsupported",
        rules: "FrameTxInvalid",
      });
    }),
  );

  it.effect("and a value that is no key fails, without a word of it", () =>
    Effect.gen(function* () {
      for (const value of [marker, `0x${digits.slice(2)}`, `0x${digits}ab`]) {
        const wrapped = Redacted.make(value);
        const errors = [
          yield* Effect.flip(Prover.privateKey(wrapped)),
          yield* Effect.flip(Signer.accounts.pipe(Effect.provide(FrameSigner.privateKey(wrapped)))),
        ];
        for (const error of errors) {
          assert.strictEqual(error.reason._tag, "InvalidKey");
          assert.notInclude(written(error), marker);
          assertNoKey(written(error));
        }
      }
    }),
  );
});
