import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { FrameSigner, FrameTx } from "../../src/experimental.ts";
import { Block, type Hex, Tx } from "../../src/index.ts";
import { ok } from "../crypto/keys.ts";
import * as Node from "./node.ts";

// Whatever a program, its node and the chain do, in any order: a payment is paid once at most, and
// no payment takes the place of one that waits, unless the program asked for its nonce. Each seed
// is a sequence of steps. One that fails says its seed and its steps:
// `SEED=17 vp test run test/experimental/sequences.test.ts` runs it alone.

/** The first seed of each test, of ten. */
const GROUPS = [1, 11, 21, 31];
const only = process.env["SEED"];

/** Numbers from a seed, each below the one asked for: mulberry32. */
const random = (seed: number) => {
  let state = seed;
  return (below: number) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
  };
};

/** Each step, and how many times out of all it comes. */
const steps = {
  submit: 7,
  replace: 2,
  payAgain: 3,
  cut: 4,
  wait: 4,
  mine: 6,
  another: 1,
  reorg: 2,
  forget: 2,
  refuse: 1,
  slow: 2,
  late: 2,
  gone: 2,
  lose: 2,
} as const;
type Step = keyof typeof steps;
const drawn = (Object.keys(steps) as Array<Step>).flatMap((step) =>
  Array.from({ length: steps[step] }, () => step),
);

/** How far the clock goes after a step. */
const pauses = ["0 millis", "20 millis", "300 millis", "1500 millis", "4 seconds", "11 seconds"];

/** What the program knows of a payment. Its value is its own. */
interface Payment {
  readonly value: bigint;
  /** What the last wait said, or why there is none to wait for. */
  told: "nothing" | "included" | "over" | "lost" | "cut" | "failed";
  pending: Tx.Pending | undefined;
  /** The program asked for something else at its nonce. */
  isGivenUp: boolean;
}

const read = (raw: Hex.Hex) => {
  const { nonce, frames } = ok(FrameTx.parseResult(raw));
  return { nonce: Number(nonce), value: frames.find(({ mode }) => mode === "sender")!.value };
};

const Alice = FrameSigner.privateKey(Node.key);

const run = (seed: number, countsPool: boolean) =>
  Effect.gen(function* () {
    const draw = random(seed);
    const node = Node.make({ countsPool });
    const said: Array<string> = [];
    const payments: Array<Payment> = [];
    /** Values sent at a nonce the program chose. */
    const chosen = new Set<string>();
    const sending = new Map<Payment, Fiber.Fiber<unknown, unknown>>();
    const waits: Array<Fiber.Fiber<unknown, unknown>> = [];
    let price = 2n * 10n ** 9n;

    const start = <A, E>(effect: Effect.Effect<A, E, any>) =>
      // each one is a signer of its own, on the one transport
      Effect.forkChild(effect.pipe(Effect.provide(Alice), node.provide) as Effect.Effect<A, E>, {
        startImmediately: true,
      });
    const nonceOf = (payment: Payment) =>
      node
        .asked("eth_sendRawTransaction")
        .map(([raw]) => read(raw))
        .findLast(({ value }) => value === payment.value)?.nonce;

    const submit = Effect.fnUntraced(function* (payment: Payment, nonce?: number) {
      if (nonce !== undefined) chosen.add(`${payment.value} ${nonce}`);
      payment.told = "nothing";
      payment.pending = undefined;
      const fees = { maxFeePerGas: (price += 10n ** 9n), maxPriorityFeePerGas: 10n ** 9n };
      const effect = Tx.submit(
        { to: Node.at("a1"), value: payment.value },
        { fields: { ...fees, ...(nonce !== undefined && { nonce }) } },
      ).pipe(
        Effect.onExit((exit) =>
          Effect.sync(() => {
            sending.delete(payment);
            if (Exit.isSuccess(exit)) payment.pending = exit.value;
            else if (payment.told !== "cut") payment.told = "failed";
          }),
        ),
      );
      const fiber = yield* start(effect);
      if (payment.told === "nothing" && payment.pending === undefined) sending.set(payment, fiber);
    });
    const fresh = (): Payment => {
      const payment: Payment = {
        value: BigInt(payments.length + 1),
        told: "nothing",
        pending: undefined,
        isGivenUp: false,
      };
      payments.push(payment);
      return payment;
    };
    const wait = (payment: Payment) => {
      const { pending } = payment;
      return Tx.wait(pending!).pipe(
        Effect.onExit((exit) =>
          Effect.sync(() => {
            if (payment.pending !== pending) return;
            const error: any = Exit.isSuccess(exit)
              ? undefined
              : exit.cause.reasons.find((each) => each._tag === "Fail")?.error;
            if (Exit.isSuccess(exit)) payment.told = "included";
            else if (error?._tag === "TxDropped") payment.told = "over";
            else if (error?._tag === "TxLost") payment.told = "lost";
          }),
        ),
      );
    };
    const one = <A>(all: ReadonlyArray<A>) =>
      all.length === 0 ? undefined : all[draw(all.length)];

    /** What must hold after each step. */
    let looked = 0;
    const check = () => {
      const where = `seed ${seed}, countsPool ${countsPool}: ${said.join(" ")}`;
      const paid = [...node.mined().values()].map((raw) => read(raw).value);
      assert.strictEqual(new Set(paid).size, paid.length, `paid twice: ${where}`);
      for (; looked < node.accepted.length; looked += 1) {
        const { raw, instead } = node.accepted[looked]!;
        const { nonce, value } = read(raw);
        if (chosen.has(`${value} ${nonce}`)) continue;
        if (instead !== undefined) {
          assert.strictEqual(read(instead).value, value, `one that waits was replaced: ${where}`);
        }
        // what the node took before at this nonce, and lost: the program was told
        for (const before of node.accepted.slice(0, looked)) {
          const old = read(before.raw);
          if (old.nonce !== nonce || old.value === value) continue;
          const payment = payments[Number(old.value) - 1]!;
          assert.isTrue(
            payment.isGivenUp || payment.told !== "nothing",
            `the nonce ${nonce} of ${old.value} went to ${value} without a word: ${where}`,
          );
        }
      }
    };

    const step: Record<Step, () => Effect.Effect<unknown>> = {
      submit: () => submit(fresh()),
      replace: () => {
        const old = one(payments.filter(({ pending, told }) => pending && told === "nothing"));
        const nonce = old && nonceOf(old);
        if (old === undefined || nonce === undefined) return Effect.void;
        old.isGivenUp = true;
        return submit(fresh(), nonce);
      },
      payAgain: () => {
        const old = one(payments.filter(({ told }) => told === "over" || told === "lost"));
        return old === undefined
          ? Effect.void
          : submit(old, old.told === "lost" ? nonceOf(old) : undefined);
      },
      cut: () => {
        const cut = one([...sending]);
        if (cut === undefined) return Effect.void;
        cut[0].told = "cut";
        return Fiber.interrupt(cut[1]);
      },
      wait: () => {
        const payment = one(payments.filter(({ pending }) => pending !== undefined));
        return payment === undefined
          ? Effect.void
          : Effect.map(start(wait(payment)), (fiber) => waits.push(fiber));
      },
      mine: () => Effect.sync(node.mine),
      another: () => Effect.sync(node.mineAnother),
      reorg: () => Effect.sync(() => node.reorganize(1 + draw(2))),
      forget: () => Effect.sync(node.forget),
      refuse: () =>
        Effect.sync(() => node.refuse({ code: -32000, message: "txpool is full, try later" })),
      slow: () =>
        Effect.sync(() =>
          node.next("eth_sendRawTransaction", (answer) => Effect.tap(answer, Effect.sleep(1000))),
        ),
      late: () =>
        Effect.sync(() => {
          const after = 200 + draw(2000);
          node.next("eth_sendRawTransaction", (answer) =>
            // the bytes are on their way, whatever becomes of the program that sent them
            Effect.flatMap(
              Effect.forkDetach(Effect.exit(Effect.delay(answer, after)), {
                startImmediately: true,
              }),
              (arrives) => Effect.flatten(Fiber.join(arrives)),
            ),
          );
        }),
      gone: () =>
        Effect.sync(() =>
          node.next("eth_sendRawTransaction", () =>
            Effect.andThen(Effect.sleep(1000), Effect.fail(Node.silence)),
          ),
        ),
      lose: () => Effect.sync(node.lose),
    };

    const count = 12 + draw(30);
    for (let done = 0; done < count; done += 1) {
      const name = drawn[draw(drawn.length)]!;
      const pause = pauses[draw(pauses.length)]!;
      said.push(`${name}+${pause.replace(" ", "")}`);
      yield* step[name]();
      yield* TestClock.adjust(pause as "0 millis");
      check();
    }

    // the node is well from now on: every send ends, and so does every wait
    said.push("END");
    node.settle();
    for (let round = 0; round < 60 && (round < 4 || sending.size > 0); round += 1) {
      yield* TestClock.adjust("6 seconds");
      node.mine();
      check();
    }
    const where = `seed ${seed}, countsPool ${countsPool}: ${said.join(" ")}`;
    assert.strictEqual(sending.size, 0, `a send never ends: ${where}`);
    const last = yield* Effect.forEach(
      payments.filter(({ pending }) => pending !== undefined),
      (payment) => start(wait(payment)),
    );
    // what the node lost goes back to it, and into a block
    const isOver = () => last.every((each) => each.pollUnsafe() !== undefined);
    for (let round = 0; round < 25 && !isOver(); round += 1) {
      yield* TestClock.adjust("12 seconds");
      node.mine();
    }
    yield* TestClock.adjust("5 seconds");
    check();
    const paid = new Set([...node.mined().values()].map((raw) => read(raw).value));
    for (const payment of payments) {
      const { value, told, pending, isGivenUp } = payment;
      const isPaid = paid.has(value);
      if (told === "failed") assert.isFalse(isPaid, `${value} failed, and is paid: ${where}`);
      if (told === "over") assert.isFalse(isPaid, `${value} was dropped, and is paid: ${where}`);
      if (told === "included" && !isGivenUp) {
        assert.isTrue(isPaid, `${value} was included, and is not: ${where}`);
      }
      if (pending !== undefined && told === "nothing") {
        // a nonce below it is missing: the send that came next said so, and a wait warns
        assert.isAbove(
          nonceOf(payment)!,
          node.expects(),
          `nobody says what became of ${value}: ${where}`,
        );
      }
    }
    yield* Fiber.interruptAll([...last, ...waits]);
    return { asked: payments.length, paid: paid.size };
  }).pipe(Effect.provideService(Block.Interval, "1 second"));

describe("a signer of frame transactions: whatever happens, in any order", () => {
  for (const countsPool of [true, false]) {
    const kind = countsPool ? "counts its pool" : "counts without its pool";
    for (const first of only === undefined ? GROUPS : [Number(only)]) {
      it.effect(`a payment is paid once at most, on a node that ${kind}: from seed ${first}`, () =>
        Effect.gen(function* () {
          const seeds = Array.from({ length: only === undefined ? 10 : 1 }, (_, at) => first + at);
          const runs = yield* Effect.forEach(seeds, (seed) => run(seed, countsPool));
          const sum = (of: "asked" | "paid") => runs.reduce((all, each) => all + each[of], 0);
          // the rules hold for a signer that sends nothing, too
          if (only === undefined) assert.isAbove(sum("paid"), sum("asked") / 3);
        }),
      );
    }
  }
});
