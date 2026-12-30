import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Schedule } from "effect";
import { TestClock } from "effect/testing";
import { Transport, TransportError, Tx } from "../../src/index.ts";
import { cases, isNight, random } from "../harness/night.ts";
import { Alice, bob, pay } from "../signer/local/kit.ts";
import * as Ledger from "../signer/local/ledger.ts";
import { table } from "./table.ts";

// Two servers with one key and one table, and whatever happens to them and to their node, in any order:
// in the end each payment is on the chain once, and each key has the receipt of its own. One that fails
// says its seed and its steps: `NIGHT=1 SEED=17 vp test run test/tx/onceSequences.test.ts` runs it alone.

const only = process.env["SEED"];
const seeds = Array.from({ length: cases({ day: 1, night: 2_000 }) }, (_, seed) => seed);

/** What each key pays. They are alike two by two: nothing but the key tells them apart. */
const values = { a: 1n, b: 1n, c: 2n, d: 2n };
type Key = keyof typeof values;
const KEYS = Object.keys(values) as ReadonlyArray<Key>;

/** Each step, as many times as it is to come. */
const STEPS = `pay pay payByBoth payByBoth speedUp speedUp cancel kill kill interrupt
  mine mine mine seconds seconds minutes reorg forget late loses refuses refuses
  slow slow measures measures baseFee`.split(/\s+/);

const silence = Effect.fail(
  new TransportError.TransportError({ reason: { _tag: "Timeout" }, message: "No answer in time" }),
);

/** A server over a table that outlives it. Once it is killed, nothing that it asks for is answered. */
const start = (once: Tx.Once["Service"], sent: Map<Key, Tx.Transactions>) => {
  let isDead = false;
  const alive = Effect.suspend(() => (isDead ? Effect.never : Effect.void));
  const living = <A, E, R>(asked: Effect.Effect<A, E, R>) =>
    Effect.andThen(alive, asked).pipe(Effect.tap(alive));
  const Rows = Layer.succeed(Tx.Once)({
    claim: (key, text) => living(once.claim(key, text)),
    swap: (key, was, text) => living(once.swap(key, was, text)),
  });
  const here = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provide([Alice, Rows]),
      Effect.updateService(Transport.Transport, ({ request }) => ({
        request: (method, params) =>
          living(request(method, params)).pipe(
            Effect.timeoutOrElse({ duration: "10 seconds", orElse: () => living(silence) }),
          ),
      })),
    );
  const onSent = (key: Key) => (pending: Tx.Pending) =>
    Effect.sync(() => void sent.set(key, pending as Tx.Transactions));
  return {
    kill: () => void (isDead = true),
    pay: (key: Key) =>
      here(Tx.sendOnce(pay(bob.address, values[key]), { key, onSent: onSent(key) })).pipe(
        Effect.tapErrorTag("TxDropped", () => Effect.sync(() => sent.delete(key))),
      ),
    /** Has another transaction take the place of the one that was sent, for as long as it is not over. */
    replace: (key: Key, by: "speedUp" | "cancel") => {
      const pending = sent.get(key);
      if (pending === undefined) return Effect.void;
      return here(Effect.flatMap(Tx[by](pending), onSent(key)));
    },
  };
};

const run = Effect.fnUntraced(function* (seed: number, node: ReturnType<typeof Ledger.make>) {
  const next = random(seed);
  const once = yield* Effect.provide(Tx.Once, table().Table);
  const sent = new Map<Key, Tx.Transactions>();
  const servers = [start(once, sent), start(once, sent)];
  const running: Array<Fiber.Fiber<unknown, unknown>> = [];
  const begin = <A, E>(effect: Effect.Effect<A, E, Transport.Transport>) =>
    Effect.map(Effect.forkDetach(effect), (fiber) => void running.push(fiber));
  const turns = (count: number) => Effect.repeat(Effect.yieldNow, { times: count });

  const said = [`seed ${seed}`];
  for (let left = 6 + next(18); left > 0; left--) {
    const step = STEPS[next(STEPS.length)]!;
    const [key, at] = [KEYS[next(KEYS.length)]!, next(2)];
    said.push(`${step} ${key}${at}`);
    if (step === "pay") yield* begin(servers[at]!.pay(key));
    if (step === "payByBoth") for (const { pay } of servers) yield* begin(pay(key));
    if (step === "speedUp" || step === "cancel") yield* begin(servers[at]!.replace(key, step));
    if (step === "kill") {
      yield* turns(next(60)); // in the middle of whatever it does
      servers[at]!.kill();
      servers[at] = start(once, sent);
    }
    if (step === "interrupt" && running.length > 0) {
      yield* Effect.forkDetach(Fiber.interrupt(running[next(running.length)]!));
    }
    if (step === "mine") node.mine();
    if (step === "seconds") yield* TestClock.adjust(`${1 + next(20)} seconds`);
    if (step === "minutes") yield* TestClock.adjust(`${2 + next(8)} minutes`);
    if (step === "reorg") node.reorg(1 + next(2), next(2) === 0);
    if (step === "forget") node.forget(next(5));
    if (step === "late") node.state.late = next(3);
    if (step === "loses") node.state.loses = !node.state.loses;
    if (step === "refuses") node.state.refuses = !node.state.refuses;
    if (step === "slow") node.state.arrivesIn = [0, 5_000, 45_000][next(3)]!;
    if (step === "measures") node.state.measuresIn = [0, 3_000, 9_000][next(3)]!;
    if (step === "baseFee") node.state.base = [1n, 10n ** 9n, 5n * 10n ** 9n][next(3)]!;
    if (next(2) === 0) yield* turns(30);
  }

  // The node is well again. A new server asks for each until it is made, then for all of them again.
  // At once: one can wait for the nonce of another, which was lost on its way.
  const well = { loses: false, refuses: false, late: 0, arrivesIn: 0, measuresIn: 0, base: 1n };
  Object.assign(node.state, well);
  for (const { kill } of servers) kill();
  const { pay } = start(once, sent);
  yield* TestClock.adjust("2 minutes");
  const patiently = { times: 8, schedule: Schedule.spaced("2 minutes") };
  const askingAll = Effect.all(
    KEYS.map((key) => Effect.retry(pay(key), patiently)),
    { concurrency: "unbounded" },
  );
  const asking = yield* Effect.forkDetach(Effect.andThen(askingAll, askingAll));
  for (let block = 0; block < 600 && asking.pollUnsafe() === undefined; block++) {
    node.mine();
    yield* TestClock.adjust("12 seconds");
  }
  const after = `after ${said.join(", ")}`;
  assert.isDefined(asking.pollUnsafe(), `it never ends, ${after}`);
  const receipts = yield* Fiber.join(asking);
  const paid = node.chain().filter(({ to }) => to === bob.address.toLowerCase());
  assert.strictEqual(paid.length, KEYS.length, `paid ${paid.length} times, ${after}`);
  const own = receipts.map(({ transactionHash }) =>
    paid.find((one) => one.hash === transactionHash),
  );
  assert.strictEqual(new Set(own).size, KEYS.length, `one receipt for two, ${after}`);
  for (const [at, key] of KEYS.entries()) assert.strictEqual(own[at]?.value, values[key], after);
});

describe("Tx.sendOnce, whatever happens, in any order", () => {
  for (const seed of only === undefined ? seeds : [Number(only)]) {
    it.effect.runIf(isNight)(`each payment is made once: seed ${seed}`, () => {
      const node = Ledger.make();
      return node.provide(run(seed, node));
    });
  }
});
