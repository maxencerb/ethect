import { readFileSync } from "node:fs";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { type Address, type Call, type Hash, Signer, Tx } from "../../src/index.ts";
import * as Kept from "../../src/tx/once/kept.ts";
import * as MockPool from "../harness/mockPool.ts";
import { nobody } from "../safe/owners.ts";
import { scripted } from "./kit.ts";

// What `Tx.sendOnce` keeps outlives the release that wrote it. A page that was open before a deploy, a
// deploy that is taken back or a second server reads what another release wrote. What it does not
// understand never means that nothing was sent.

const alice = `0x${"a1".repeat(20)}` as Address.Address;
const bob = `0x${"b0".repeat(20)}` as Address.Address;
const hash = `0x${"c0".repeat(32)}` as Hash.Hash;
const pay: Call.Call<never, never> = { to: bob, value: 1n };
const key = "invoice-7";

/** A table, and a signer that sends at once. */
const server = () => {
  const rows = new Map<string, string>();
  const wrote: Array<string> = [];
  const node = MockPool.make();
  const signer = scripted({
    account: alice,
    submit: () =>
      Effect.sync(() => {
        node.include(hash);
        return { _tag: "Transactions", hashes: [hash], from: alice, chainId: 31337 } as const;
      }),
  });
  const Rows = Tx.Once.make({
    claim: (key, text) =>
      Effect.sync(() => {
        const there = rows.get(key);
        if (there !== undefined) return there;
        rows.set(key, text);
        wrote.push(text);
        return undefined;
      }),
    swap: (key, was, text) =>
      Effect.sync(() => {
        if (rows.get(key) !== was) return false;
        if (text === undefined) rows.delete(key);
        else {
          rows.set(key, text);
          wrote.push(text);
        }
        return true;
      }),
  });
  const provide = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(signer.provide, Effect.provide(Rows), node.provide);
  return {
    rows,
    wrote,
    node,
    provide,
    signed: () => signer.asked.submits.length,
    send: Effect.gen(function* () {
      const sending = yield* Effect.forkChild(Effect.exit(provide(Tx.sendOnce(pay, { key }))));
      yield* node.until(sending);
      return yield* Effect.flatten(Fiber.join(sending));
    }),
  };
};

/** What a payment that was made leaves under its key. */
const paid = Effect.gen(function* () {
  const { send, wrote } = server();
  yield* send;
  return wrote.map((text): Record<string, unknown> => JSON.parse(text));
});

/**
 * What the published alpha.13 wrote on a new anvil, by what sent it. Each paid 7 wei to nobody: in one
 * call, or 3 and 4 in two.
 */
const byAlpha13: Record<string, { readonly calls: string }> = JSON.parse(
  readFileSync(new URL("../fixtures/keptByAlpha13.json", import.meta.url), "utf8"),
);
const one = [{ to: nobody, value: 7n }];
const two = [
  { to: nobody, value: 3n },
  { to: nobody, value: 4n },
];

describe("what another release kept", () => {
  it.effect("says its version", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        (yield* paid).map(({ _tag, version }) => [_tag, version]),
        [
          ["Asked", 1],
          ["Sent", 1],
        ],
      );
    }),
  );

  it.effect("before there were versions: it is waited for, and nothing is signed", () =>
    Effect.gen(function* () {
      const { version: _, ...sent } = (yield* paid).at(-1)!;
      const { rows, send, signed, node } = server();
      rows.set(key, JSON.stringify(sent));
      node.include(hash);
      assert.strictEqual((yield* send).transactionHash, hash);
      assert.strictEqual(signed(), 0);
    }),
  );

  // Read in part, or as other calls, a payment would be lost, or made again.
  for (const [who, kept] of Object.entries(byAlpha13)) {
    it.effect(`by alpha.13, of ${who}: all of it is read, for the same calls`, () =>
      Effect.gen(function* () {
        const read = yield* Effect.fromOption(Kept.fromJson(JSON.stringify(kept)));
        assert.deepStrictEqual(JSON.parse(Kept.toJson(read)), { ...kept, version: 1 });
        const contents = yield* Effect.forEach([one, two], Kept.contentsOf);
        assert.include(contents, kept.calls);
      }),
    );
  }

  for (const _tag of ["Unsigned", "Asked", "Sent", "Reverted"]) {
    it.effect(`by a later version, "${_tag}": nothing is signed, and it stays as it is`, () =>
      Effect.gen(function* () {
        const { rows, send, signed, provide } = server();
        const text = JSON.stringify({ id: hash, ...(yield* paid).at(-1), _tag, version: 2 });
        rows.set(key, text);
        const error = yield* Effect.flip(send);
        assert(error._tag === "TxLost");
        assert.isFalse(Tx.isUnsent(error));
        // the text begins with the id: how it begins is said, and never all of it
        assert.deepStrictEqual(error.reason, {
          _tag: "Unreadable",
          begins: `${text.slice(0, 24)}…`,
        });
        assert.isUndefined(error.pending);
        assert.instanceOf(error.cause, Signer.Error);
        assert.include(error.cause.message, "newer version");
        assert.include(
          error.message,
          `Tx.forget leaves it there. It begins with "${text.slice(0, 24)}…"`,
        );
        yield* provide(Tx.forget(key));
        assert.strictEqual(rows.get(key), text);
        assert.strictEqual(signed(), 0);
      }),
    );
  }
});
