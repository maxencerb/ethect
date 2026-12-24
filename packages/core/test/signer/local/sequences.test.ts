import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Fiber, Option } from "effect";
import { TestClock } from "effect/testing";
import { type Signer, type Transport, Tx } from "../../../src/index.ts";
import { simple7702 } from "../../fixtures/delegates.ts";
import { Alice, bob, pay } from "./kit.ts";
import * as Ledger from "./ledger.ts";

// Whatever a program, its node and the chain do, in any order: a payment is paid once at most, and
// what a wait called over stays over. Each seed is a sequence of steps. One that fails says its
// seed and its steps: `SEED=17 vp test run test/signer/local/sequences.test.ts` runs it alone.

const SEEDS = 400;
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
  submit: 5,
  submitAt: 2,
  press: 8,
  together: 6,
  pressCut: 3,
  submitCut: 1,
  wait: 5,
  waitLong: 2,
  mine: 4,
  reorg: 3,
  forget: 3,
  late: 1,
  refuses: 1,
  elsewhere: 1,
} as const;
type Step = keyof typeof steps;
const drawn = (Object.keys(steps) as Array<Step>).flatMap((step) =>
  Array.from({ length: steps[step] }, () => step),
);

type Needs = Signer.Sender | Signer.Authorizer | Transport.Transport;

const gwei = 10n ** 9n;
/** The gas left to the node half of the time: a send that asks it something looks first. */
const open = { maxFeePerGas: 2n * gwei, maxPriorityFeePerGas: gwei };
const set = { ...open, gas: 21_000n };

/** One signature asked for, and what the program knows of it. Its value is its own. */
interface Payment {
  /** What is paid. Signed again, it is the same call. */
  readonly call: number;
  readonly value: bigint;
  readonly first: Tx.Transactions;
  last: Tx.Transactions;
  /** What a wait said last. Nobody signs again what was not said to be over, or lost. */
  told: "nothing" | "mined" | "over" | "lost";
  /** Whether the program itself asked for something else at its nonce, and whether to cancel it. */
  isGivenUp: boolean;
  isCancelled: boolean;
}

const run = Effect.fnUntraced(function* (seed: number, node: ReturnType<typeof Ledger.make>) {
  const next = random(seed);
  if (next(4) === 0) Object.assign(node.state, { client: "besu", base: gwei });
  const said: Array<string> = [node.state.client];
  const payments: Array<Payment> = [];
  /** What was cut short, by its value, and by its nonce when the program chose it. */
  const cut = new Set<bigint | number | undefined>();
  /** How much the node had taken when a wait last said that a nonce is lost. */
  const lost = new Map<number, number>();
  /** The nonces another program used. */
  const outside = new Set<number>();
  let value = 0n;
  let calls = 0;

  const check = (holds: boolean, what: string) =>
    assert(holds, `${what}\nseed ${seed}\n  ${said.join("\n  ")}`);

  /** Ends an effect, a second at a time, with a block every so often. */
  const over = Effect.fnUntraced(function* <A, E, R>(
    effect: Effect.Effect<A, E, R>,
    seconds: number,
    every = Number.POSITIVE_INFINITY,
  ) {
    const fiber = yield* Effect.forkChild(Effect.exit(effect));
    for (let second = 1; second <= seconds && fiber.pollUnsafe() === undefined; second++) {
      yield* TestClock.adjust("1 second");
      if (second % every === 0) node.mine();
    }
    const exit = fiber.pollUnsafe();
    if (exit === undefined) yield* Fiber.interrupt(fiber);
    return exit === undefined ? undefined : yield* exit;
  });

  /** Whether its call was not signed again since: only then does the program do it. */
  const isLast = ({ call, value }: Payment) =>
    payments.findLast((payment) => payment.call === call)?.value === value;
  /** Whether blocks come, nothing was cut short or refused, and nobody asked for anything else. */
  const isWell = ({ told, isGivenUp }: Payment) =>
    said.includes("the end") &&
    (told === "nothing" || told === "mined") &&
    !isGivenUp &&
    !said.some((step) =>
      ["pressCut", "submitCut", "elsewhere", "late", "refuses"].includes(step),
    ) &&
    cut.size === 0;
  const nonceOf = ({ first }: Payment) => first.nonces![0]!;

  /** Signs a call, at a nonce when the program chooses it, for as long as it waits for the answer. */
  const submit = Effect.fnUntraced(function* (
    call: number,
    { nonce, within = 30_000 }: { readonly nonce?: number; readonly within?: number } = {},
  ) {
    const paid = ++value;
    const more = BigInt(1 + next(4)) * 2n * gwei;
    const fields =
      nonce === undefined
        ? next(2) === 0
          ? set
          : open
        : { ...set, nonce, maxFeePerGas: 2n * more, maxPriorityFeePerGas: more };
    // what is there is not what the program wants there any more, whether this one arrives or not
    for (const payment of payments) {
      if (nonce !== undefined && nonceOf(payment) === nonce) payment.isGivenUp = true;
    }
    const sending = Tx.submit(pay(bob.address, paid), { fields });
    // it takes the nonce of its authorization too
    const delegates = nonce === undefined && next(4) === 0;
    if (delegates) said.push("  delegates");
    const exit = yield* (delegates ? sending.pipe(Tx.delegate(simple7702.address)) : sending).pipe(
      Effect.timeoutOption(within),
      Effect.exit,
    );
    if (Exit.isFailure(exit) || Option.isNone(exit.value)) {
      if (Exit.isSuccess(exit)) cut.add(paid).add(nonce);
      said.push(`  = ${paid} ${Exit.isFailure(exit) ? "refused" : "cut short"}`);
      return;
    }
    const pending = exit.value.value as Tx.Transactions;
    said.push(`  = ${paid} at nonce ${pending.nonces![0]}`);
    payments.push({
      call,
      value: paid,
      first: pending,
      last: pending,
      told: "nothing",
      isGivenUp: false,
      isCancelled: false,
    });
  });

  /** A press of a button, on a pending the program has: the first one, or the last. */
  const press = (payment: Payment) => {
    const [isCancel, isFirst] = [next(2) === 0, next(2) === 0];
    said.push(
      `  ${isCancel ? "cancel" : "speedUp"} ${isFirst ? "first" : "last"} of ${payment.value}`,
    );
    if (isCancel) payment.isGivenUp = payment.isCancelled = true;
    return (isCancel ? Tx.cancel : Tx.speedUp)(isFirst ? payment.first : payment.last).pipe(
      Effect.tap((pending) =>
        Effect.sync(() => {
          payment.last = pending;
        }),
      ),
    );
  };

  /** Waits, and does what the failure says: over, it is signed again. Lost, at its nonce. */
  const wait = Effect.fnUntraced(function* (payment: Payment, seconds: number, every: number) {
    const exit = yield* over(Tx.wait(payment.last), seconds, every);
    if (exit === undefined) return false;
    if (Exit.isSuccess(exit)) {
      said.push(`  = ${payment.value} mined`);
      payment.told = "mined";
      return true;
    }
    const error = Option.getOrThrow(Exit.findErrorOption(exit));
    said.push(`  = ${payment.value} ${error._tag}`);
    if (error._tag === "TxDropped") {
      // or what took its nonce was there before it: the program chose that nonce, or came too late
      const [by, own] = [error.replacedBy, payment.first.hashes[0]].map((hash) =>
        node.taken.findIndex((entry) => entry.hash === hash),
      );
      const isAsked = payment.isGivenUp || outside.has(nonceOf(payment)) || by! < own!;
      check(isAsked, `${payment.value} was replaced, and nobody asked for it`);
      payment.told = "over";
      if (isLast(payment)) yield* over(submit(payment.call), 60);
    } else if (error._tag === "TxLost" && error.nonce !== undefined) {
      check(!isWell(payment), `${payment.value} is lost, and nothing lost it`);
      if (payment.told !== "over") payment.told = "lost";
      lost.set(nonceOf(payment), node.taken.length);
      if (isLast(payment)) yield* over(submit(payment.call, { nonce: error.nonce }), 60);
    }
    return true;
  });

  /**
   * What the node took at each nonce, one after the other. What was replaced there does not come
   * back, and a cancellation takes the place of what it cancels, and of nothing else.
   */
  const inPlace = () => {
    const last = new Map<number, number>();
    const had = new Set<bigint>();
    for (const [index, { nonce, value }] of node.taken.entries()) {
      const before = last.get(nonce);
      last.set(nonce, index);
      const old = before === undefined ? value : node.taken[before]!.value;
      // a wait said since that all of it is lost: whatever comes next has the nonce
      const isLost = (lost.get(nonce) ?? -1) > (before ?? index);
      // one that was cut short leaves nothing here to say what is there
      if (old !== value && !isLost && !cut.has(old) && !cut.has(nonce)) {
        check(value === 0n || !had.has(value), `${value} came back in the place of ${old}`);
        const replaced = payments.find((payment) => payment.value === old);
        const isAsked = value !== 0n || replaced === undefined || replaced.isCancelled;
        check(isAsked, `${old} was cancelled, and nobody asked for it`);
      }
      had.add(value);
    }
  };

  const holds = () => {
    const chain = node.chain();
    for (const { value, told } of payments) {
      const isPaid = chain.some((entry) => entry.value === value);
      if (told === "over") check(!isPaid, `${value} is paid, after a wait said that it is over`);
    }
    for (let call = 0; call < calls; call++) {
      const paid = payments.filter(
        (one) => one.call === call && chain.some((entry) => entry.value === one.value),
      );
      check(paid.length < 2, `paid twice: ${paid.map(({ value }) => value).join(" and ")}`);
    }
    inPlace();
  };

  const length = 6 + next(12);
  for (let index = 0; index < length; index++) {
    const step = index === 0 ? "submit" : drawn[next(drawn.length)]!;
    said.push(step);
    node.state.answersIn = next(3) * 400;
    const payment = payments.length === 0 ? undefined : payments[next(payments.length)]!;
    if (step === "submit") yield* over(submit(calls++), 60);
    else if (step === "submitCut") yield* over(submit(calls++, { within: 1 + next(500) }), 60);
    else if (step === "mine") node.mine();
    else if (step === "reorg") {
      const [depth, isKept] = [1 + next(4), next(2) === 0];
      said.push(`  ${depth} blocks, ${isKept ? "back in the pool" : "gone"}`);
      node.state.late = 0;
      node.reorg(depth, isKept);
    } else if (step === "forget") node.forget(next(4));
    else if (step === "late") node.state.late = 1 - node.state.late;
    else if (step === "refuses") node.state.refuses = !node.state.refuses;
    else if (step === "elsewhere") outside.add(node.elsewhere(1_000_000n + BigInt(index)));
    else if (payment === undefined) continue;
    else if (step === "submitAt") {
      const within = next(3) === 0 ? 1 + next(500) : 30_000;
      yield* over(submit(calls++, { nonce: nonceOf(payment), within }), 60);
    } else if (step === "press") yield* over(press(payment), 60);
    else if (step === "pressCut") {
      yield* over(Effect.timeoutOption(press(payment), 1 + next(500)), 60);
    } else if (step === "together") {
      node.state.answersIn = 400;
      const some = Array.from({ length: 2 + next(2) }, (_, index) => {
        const what: Effect.Effect<unknown, unknown, Needs> =
          index === 0 || next(3) > 0
            ? Effect.suspend(() => press(payment))
            : Effect.suspend(() => submit(calls++));
        return Effect.delay(Effect.exit(what), index * next(300));
      });
      yield* over(Effect.all(some, { concurrency: "unbounded" }), 60);
    } else yield* wait(payment, step === "wait" ? 15 : 180, next(2) === 0 ? 12 : 1000);
    yield* TestClock.adjust(`${next(12)} seconds`);
    holds();
  }

  // the node is well again, and blocks come: every wait ends, or something still waits for a nonce
  said.push("the end");
  Object.assign(node.state, { answersIn: 0, late: 0, refuses: false });
  for (const payment of payments.slice()) {
    const isOver = yield* wait(payment, 400, 12);
    check(isOver || node.isWaiting(), `the wait of ${payment.value} does not end`);
    holds();
  }
});

describe("whatever happens, in any order", () => {
  const seeds =
    only === undefined ? Array.from({ length: SEEDS }, (_, seed) => seed) : [Number(only)];
  const together = 25;
  for (let from = 0; from < seeds.length; from += together) {
    const some = seeds.slice(from, from + together);
    it.effect(`paid once at most, and over is over: seeds ${some[0]} to ${some.at(-1)}`, () =>
      Effect.forEach(some, (seed) => {
        const node = Ledger.make();
        return run(seed, node).pipe(Effect.provide(Alice), node.provide);
      }),
    );
  }
});
