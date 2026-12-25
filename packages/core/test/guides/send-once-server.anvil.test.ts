import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assert } from "@effect/vitest";
import { Deferred, Effect, Layer } from "effect";
import { Address, Call, type Signer, Transport, type Tx } from "../../src/index.ts";
import { anvil } from "../harness/anvil.ts";
import { jump } from "../harness/hurry.ts";
import { programs } from "../harness/page.ts";
import { Alice } from "../signer/local/kit.ts";
import { quickly } from "../tx/kit.ts";
import { eventually } from "./ethect.ts";

// The server of `guides/send-once`, taken from the page, over a table of SQLite in a file.

const SHOP = Address.makeUnsafe(`0x${"5c".repeat(20)}`);

interface Server {
  readonly payAll: (
    payouts: ReadonlyArray<{ id: string; to: Address.Address; value: bigint }>,
  ) => Effect.Effect<
    ReadonlyArray<string>,
    Tx.Lost,
    Tx.Once | Signer.Signer | Signer.Sender | Transport.Transport
  >;
  readonly Payments: Layer.Layer<Tx.Once>;
}

/** A process that stops for good at its step `at`: nothing runs after it, and no finalizer. */
const process = (at: number) => {
  const steps: Array<string> = [];
  let isDead = false;
  const gate = (step: string) =>
    Effect.suspend(() => {
      if (!isDead) steps.push(step);
      isDead ||= steps.length > at;
      return isDead ? Effect.never : Effect.void;
    });
  return {
    steps,
    isDead: () => isDead,
    /** `Effect.try` of the page, around each statement of its table. */
    statement: <A>(run: () => A) =>
      gate("before a statement").pipe(
        Effect.andThen(Effect.try(run)),
        Effect.tap(() => gate("after a statement")),
      ),
    transport: Effect.updateService(Transport.Transport, (inner) =>
      Transport.Transport.of({
        request: (method, params) =>
          method === "eth_sendRawTransaction"
            ? Effect.andThen(gate("before it leaves"), inner.request(method, params)).pipe(
                Effect.tap(() => gate("after it left")),
              )
            : Effect.suspend(() => (isDead ? Effect.never : inner.request(method, params))),
      }),
    ),
  };
};

/** Starts the server on its table: again after a crash. */
const start = Effect.fnUntraced(function* (database: string, at = Number.POSITIVE_INFINITY) {
  const one = process(at);
  const name = `statement${Math.random().toString(36).slice(2)}`;
  Object.assign(globalThis, { [name]: one.statement });
  const { payAll, Payments } = yield* programs<Server>(
    "guides/send-once",
    ["payments.ts", "pay-all.ts"],
    undefined,
    {},
    (code) =>
      code
        .replace(`process.env.DATABASE ?? "payments.db"`, JSON.stringify(database))
        .replaceAll("Effect.try(", `(globalThis as any).${name}(`),
  );
  // twins: the same person and the same amount, which one transaction could seem to pay
  const run = payAll([
    { id: "payout-1", to: SHOP, value: 7n },
    { id: "payout-2", to: SHOP, value: 7n },
  ]).pipe(Effect.provide(Layer.merge(Payments, Alice), { local: true }), one.transport);
  return { ...one, run };
});

/** What was signed before the crash leaves after another transaction took its nonce. */
const overtaken = Effect.updateService(Transport.Transport, (inner) => {
  const isTaken = Deferred.makeUnsafe<void>();
  let sends = 0;
  return Transport.Transport.of({
    request: (method, params) => {
      const answer = inner.request(method, params);
      if (method !== "eth_sendRawTransaction") return answer;
      return Effect.suspend(() =>
        sends++ === 0
          ? Effect.andThen(Deferred.await(isTaken), answer)
          : Effect.ensuring(answer, Deferred.succeed(isTaken, undefined)),
      );
    },
  });
});

const folder = Effect.acquireRelease(
  Effect.promise(() => mkdtemp(join(tmpdir(), "send-once-"))),
  (path) => Effect.promise(() => rm(path, { recursive: true })),
);

/** The next start pays the two once, wherever the one before was stopped. */
const stopped = Effect.gen(function* () {
  const tables = yield* folder;
  const balance = Call.balance(SHOP);
  const met = new Set<string>();
  for (let at = 0; ; at++) {
    const database = join(tables, `${at}.db`);
    const before = yield* balance;
    const first = yield* start(database, at);
    const killed = yield* Effect.forkDetach(first.run);
    yield* eventually(() => first.isDead() || killed.pollUnsafe() !== undefined);
    if (!first.isDead()) break;
    met.add(first.steps.at(-1)!);

    const lines = yield* (yield* start(database)).run;
    const stopped = `stopped at ${at}, ${first.steps.at(-1)}`;
    assert.strictEqual((yield* balance) - before, 14n, stopped);
    assert.strictEqual(new Set(lines.map((line) => line.slice(-66))).size, 2, stopped);
    // and once more
    assert.sameMembers([...(yield* (yield* start(database)).run)], [...lines], stopped);
    assert.strictEqual((yield* balance) - before, 14n, stopped);
  }
  assert.sameMembers(
    [...met],
    ["before a statement", "after a statement", "before it leaves", "after it left"],
  );
}).pipe(quickly, Effect.scoped);

/** A new payment takes the nonce of one that was signed before the crash. */
const crossed = Effect.gen(function* () {
  const database = join(yield* folder, "payments.db");
  const balance = Call.balance(SHOP);
  const before = yield* balance;
  let at = 0;
  for (let step = ""; step !== "before it leaves"; at++) {
    const first = yield* start(`${database}-${at}`, at);
    const killed = yield* Effect.forkDetach(first.run);
    yield* eventually(() => first.isDead() || killed.pollUnsafe() !== undefined);
    step = first.steps.at(-1)!;
  }
  // no block comes after its own: a wait looks again fifteen seconds later
  const lines = yield* (yield* start(`${database}-${at - 1}`)).run.pipe(overtaken, jump);
  assert.strictEqual((yield* balance) - before, 14n);
  assert.isTrue(
    lines.every((line) => line.includes(" paid: ")),
    lines.join(),
  );
}).pipe(Effect.scoped);

anvil("guides/send-once: the server", (it) => {
  // One after the other: both count what the same person has.
  it.effect("stopped at each of its steps, and overtaken: each payment is made once", () =>
    Effect.andThen(stopped, crossed),
  );
});
