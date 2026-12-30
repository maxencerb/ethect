import { assert } from "@effect/vitest";
import { Effect, type Layer } from "effect";
import { type Address, Call, type Signer, Transport, Tx } from "../../src/index.ts";
import { SafeQueue } from "../../src/safe.ts";
import * as Smart from "../erc4337/kit.ts";
import { hurriedAnvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Safes from "../harness/safes.ts";
import { alice, safeOf } from "../safe/owners.ts";
import { quickly } from "./kit.ts";

// A Safe and a smart account answer a send with a handle, which no `Tx.Partial` holds. A list of
// theirs that is cut while its first call is waited for is a `Tx.Lost`: a wait for its `pending` says
// nothing of the calls after it, and `failedAt` does.

const [first, second] = ["0e", "0f"].map((byte) => `0x${byte.repeat(20)}` as Address.Address) as [
  Address.Address,
  Address.Address,
];
const calls = [
  { to: first, value: 7n },
  { to: second, value: 7n },
];
const paid = Effect.all([Call.balance(first), Call.balance(second)]);

const accounts = {
  "a smart account": Effect.gen(function* () {
    yield* Smart.setup;
    const signer = Smart.Owned();
    yield* Effect.provide(Smart.funded, signer);
    return signer;
  }),
  "a Safe that executes": Effect.gen(function* () {
    const { safe } = yield* Safes.make({ owners: [alice.address] });
    return safeOf(safe, alice);
  }),
};

/** Sends the list, which is cut as soon as something left, while no block is mined. */
const cut = Effect.fnUntraced(function* (
  signer: Layer.Layer<
    Signer.Sender,
    unknown,
    Transport.Transport | Call.Reader | SafeQueue.SafeQueue
  >,
  by: "its timeout" | "a node that is away",
  batch: "never" | "auto",
) {
  yield* Chain.automine(false);
  let isOut = false;
  const isAway = by === "a node that is away";
  const node = Smart.betweenNode((request) => (method, params) => {
    if (isOut && isAway) return Smart.silence;
    const asked = request(method, params);
    return method === "eth_sendRawTransaction" || method === "eth_sendTransaction"
      ? Effect.tap(asked, () => Effect.sync(() => void (isOut = true)))
      : asked;
  });
  const sending = Tx.send(calls, { batch, ...(!isAway && { timeout: "1 hour" }) });
  const lost = yield* Effect.flip(sending).pipe(
    Smart.overOnce(() => isOut),
    Effect.provide(signer),
    node,
  );
  assert.instanceOf(lost, Tx.Lost);
  assert.strictEqual(lost.reason._tag, isAway ? "Unanswered" : "TimedOut");
  assert(lost.pending?._tag === "Handle");
  yield* Chain.automine(true);
  yield* Chain.mine();
  yield* Effect.provide(Tx.wait(lost.pending), signer);
  return lost;
});

hurriedAnvil("Tx.send: a list from an account that gives handles", (it) => {
  for (const [name, account] of Object.entries(accounts)) {
    for (const by of ["its timeout", "a node that is away"] as const) {
      it.effect(`${name}, one by one, cut by ${by}: the first call that was never signed`, () =>
        Effect.gen(function* () {
          const lost = yield* cut(yield* account, by, "never");
          assert.deepStrictEqual([lost.failedAt, lost.receipts], [1, []]);
          assert.deepStrictEqual(yield* paid, [7n, 0n]);
        }).pipe(quickly, Effect.provide(SafeQueue.memory)),
      );

      it.effect(`${name}, all at once, cut by ${by}: no call is left`, () =>
        Effect.gen(function* () {
          const lost = yield* cut(yield* account, by, "auto");
          assert.notProperty(lost, "failedAt");
          assert.deepStrictEqual(yield* paid, [7n, 7n]);
        }).pipe(quickly, Effect.provide(SafeQueue.memory)),
      );
    }
  }
});
