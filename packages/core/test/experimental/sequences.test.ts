import { assert, describe, it } from "@effect/vitest";
import { Clock, Effect, Exit, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { FrameSigner, FrameTx } from "../../src/experimental.ts";
import { Block, type Hex, Tx } from "../../src/index.ts";
import { ok } from "../crypto/keys.ts";
import * as Node from "./node.ts";

// Whatever a program, its node and the chain do, in any order: a payment is paid once at most, and
// no payment takes the place of one that waits, unless the program asked for its nonce. "Dropped" is
// only said of one that never will be paid. On half of the seeds two nodes answer, one of them late
// and without the pool, and some payments have a time limit.
//
// A fork takes back one block or two, and puts anything that was sent at a nonce in a block, what was
// replaced there too. A wait asks for three confirmations, or for one. With one, "dropped" rests on two
// blocks, or on the last one once it has been that for a minute. So a fork takes back a block that is
// younger than a minute then, and a second one below it that is younger than fifteen seconds.
//
// Each seed is a sequence of steps. One that fails says its seed and its steps:
// `SEED=17 vp test run test/experimental/sequences.test.ts` runs it alone.

/** The first seed of each test, of five. */
const GROUPS = [1, 6, 11, 16, 21, 26, 41, 46, 251, 256, 321, 326, 651, 656];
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
  raise: 2,
  payAgain: 3,
  cut: 4,
  wait: 4,
  mine: 6,
  another: 1,
  reorg: 2,
  fork: 4,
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
  /** Whether it has a time limit. */
  readonly isShort: boolean;
  /** Whether a fork took the block of what was told back since. */
  isUndone: boolean;
}

const known = new Map<Hex.Hex, { readonly nonce: number; readonly value: bigint }>();
const read = (raw: Hex.Hex) => {
  const had = known.get(raw);
  if (had !== undefined) return had;
  const { nonce, frames } = ok(FrameTx.parseResult(raw));
  const { value } = frames.find(({ mode }) => mode === "sender")!;
  const found = { nonce: Number(nonce), value };
  known.set(raw, found);
  return found;
};

const Alice = FrameSigner.privateKey(Node.key);
const Short = FrameSigner.privateKey(Node.key, { expiresIn: "40 seconds" });

/** How late the second node is, in milliseconds. */
const LATE = [500, 1500, 3000, 13_000];

const run = (seed: number, countsPool: boolean) =>
  Effect.gen(function* () {
    const draw = random(seed);
    // drawn beside the steps: a seed has the same ones with one node
    const views = random(seed + 1_000_000);
    const late = seed % 2 === 0 ? LATE[views(LATE.length)]! : 0;
    let isWell = false;
    const confirmations = views(2) === 0 ? 1 : 3;
    /** When each block was mined. */
    const blocks: Array<number> = [];
    /** What a wait said is dropped, by its bytes, and whether a deeper reorg came since. */
    const dropped = new Set<Hex.Hex>();
    let wasDeep = false;
    const node = Node.make({ countsPool, behind: () => (isWell || views(2) === 0 ? 0 : late) });
    // the clock and the chain say the same time at first
    yield* TestClock.setTime(node.time() * 1000);
    const said: Array<string> = [];
    const payments: Array<Payment> = [];
    /** Values sent at a nonce the program chose. */
    const chosen = new Set<string>();
    const sending = new Map<Payment, Fiber.Fiber<unknown, unknown>>();
    const waits: Array<Fiber.Fiber<unknown, unknown>> = [];
    let price = 2n * 10n ** 9n;

    const start = <A, E>(effect: Effect.Effect<A, E, any>, signer = Alice) =>
      // each one is a signer of its own, on the one transport
      Effect.forkChild(effect.pipe(Effect.provide(signer), node.provide) as Effect.Effect<A, E>, {
        startImmediately: true,
      });
    /** What was last sent of a payment. */
    const lastOf = (payment: Payment) => {
      const raws = node.asked("eth_sendRawTransaction").map(([raw]) => raw as Hex.Hex);
      const raw = raws.findLast((raw) => read(raw).value === payment.value);
      return raw === undefined ? undefined : Node.readOf(raw);
    };
    const nonceOf = (payment: Payment) => lastOf(payment)?.nonce;
    let wrong: string | undefined;

    const sent = ({ value }: Payment, nonce?: number) => {
      const fees = { maxFeePerGas: (price += 10n ** 9n), maxPriorityFeePerGas: 10n ** 9n };
      return Tx.submit(
        { to: Node.at("a1"), value },
        { fields: { ...fees, ...(nonce !== undefined && { nonce }) } },
      );
    };
    const submit = Effect.fnUntraced(function* (payment: Payment, nonce?: number) {
      if (nonce !== undefined) chosen.add(`${payment.value} ${nonce}`);
      payment.told = "nothing";
      payment.pending = undefined;
      const effect = sent(payment, nonce).pipe(
        Effect.onExit((exit) =>
          Effect.sync(() => {
            sending.delete(payment);
            if (Exit.isSuccess(exit)) payment.pending = exit.value;
            else if (payment.told !== "cut") payment.told = "failed";
          }),
        ),
      );
      const fiber = yield* start(effect, payment.isShort ? Short : Alice);
      if (payment.told === "nothing" && payment.pending === undefined) sending.set(payment, fiber);
    });
    const fresh = (): Payment => {
      const payment: Payment = {
        value: BigInt(payments.length + 1),
        told: "nothing",
        pending: undefined,
        isGivenUp: false,
        isShort: late > 0 && views(3) === 0,
        isUndone: false,
      };
      payments.push(payment);
      return payment;
    };
    const wait = (payment: Payment) => {
      const { pending } = payment;
      return Tx.wait(pending!, { confirmations }).pipe(
        Effect.onExit((exit) =>
          Effect.sync(() => {
            if (payment.pending !== pending) return;
            const error: any = Exit.isSuccess(exit)
              ? undefined
              : exit.cause.reasons.find((each) => each._tag === "Fail")?.error;
            if (Exit.isSuccess(exit)) {
              payment.told = "included";
              payment.isUndone = false;
            } else if (error?._tag === "TxDropped") {
              payment.told = "over";
              const { nonce } = lastOf(payment)!;
              let isOver = true;
              for (const { raw } of node.accepted) {
                const sent = read(raw);
                if (sent.value !== payment.value || sent.nonce !== nonce) continue;
                dropped.add(raw);
                // each of them: more fees may have given it more time
                const { until } = Node.readOf(raw);
                if (until === undefined || node.time() <= until) isOver = false;
              }
              const where = `seed ${seed}, countsPool ${countsPool}: ${said.join(" ")}`;
              if (!isOver && node.mines() <= nonce) wrong ??= `dropped too early: ${where}`;
            } else if (error?._tag === "TxLost") payment.told = "lost";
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
      assert.isUndefined(wrong);
      const paid = [...node.mined().values()].map((raw) => read(raw).value);
      assert.strictEqual(new Set(paid).size, paid.length, `paid twice: ${where}`);
      for (; looked < node.accepted.length; looked += 1) {
        const { raw, instead } = node.accepted[looked]!;
        const { nonce, value } = read(raw);
        if (chosen.has(`${value} ${nonce}`)) continue;
        if (instead !== undefined) {
          const { until } = Node.readOf(instead);
          const isOver = until !== undefined && node.time() > until;
          const isIts = read(instead).value === value;
          // A late node says that it does not have what was cut, nor what that was to replace: the
          // nonce goes to the next one. One of them is paid.
          const { told, isGivenUp } = payments[Number(read(instead).value) - 1]!;
          const isCut = late > 0 && (told === "cut" || isGivenUp);
          assert.isTrue(isIts || isOver || isCut, `one that waits was replaced: ${where}`);
        }
        // what the node took before at this nonce, and lost: the program was told
        for (const before of node.accepted.slice(0, looked)) {
          const old = read(before.raw);
          if (old.nonce !== nonce || old.value === value) continue;
          const payment = payments[Number(old.value) - 1]!;
          const { until } = Node.readOf(before.raw);
          if (until !== undefined && node.time() > until) continue;
          // these bytes left before those did, and arrived late: nobody can take them back
          const asked = node.asked("eth_sendRawTransaction").map(([each]) => each);
          if (asked.lastIndexOf(raw) < asked.indexOf(before.raw)) continue;
          // a wait said that what this one replaced is lost, and with it whatever has its nonce
          const isLost = payments.some((each) => each.told === "lost" && nonceOf(each) === nonce);
          assert.isTrue(
            payment.isGivenUp || payment.told !== "nothing" || isLost,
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
        // and with it whatever took that nonce since: a transaction may be replaced twice
        for (const each of payments) if (nonceOf(each) === nonce) each.isGivenUp = true;
        return submit(fresh(), nonce);
      },
      // the same payment with more fees, while the program still waits for the first one
      raise: () => {
        const old = one(
          payments.filter(
            ({ pending, told, isGivenUp }) => pending && told === "nothing" && !isGivenUp,
          ),
        );
        const nonce = old && nonceOf(old);
        if (old === undefined || nonce === undefined) return Effect.void;
        chosen.add(`${old.value} ${nonce}`);
        return start(sent(old, nonce), old.isShort ? Short : Alice);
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
      mine: () =>
        Effect.map(Clock.currentTimeMillis, (now) => {
          blocks.push(now);
          node.mine(now);
        }),
      another: () =>
        Effect.map(Clock.currentTimeMillis, (now) => {
          blocks.push(now);
          node.mineAnother(now);
        }),
      reorg: () =>
        Effect.sync(() => {
          wasDeep = true;
          for (const payment of payments) payment.isUndone = true;
          node.reorganize(1 + draw(2));
        }),
      // With one confirmation, no deeper than what "dropped" rests on.
      fork: () =>
        Effect.map(Clock.currentTimeMillis, (now) => {
          const isYoung = (at: number | undefined, than: number) =>
            at !== undefined && now - at < than;
          const [below, last] = [undefined, undefined, ...blocks].slice(-2);
          const young = isYoung(below, 15_000) ? 2 : isYoung(last, 60_000) ? 1 : 0;
          const depth = Math.min(1 + draw(2), confirmations === 1 ? young : blocks.length);
          if (depth === 0) return;
          if (confirmations === 1) for (const payment of payments) payment.isUndone = true;
          const time = node.time() - 12 * (depth - 1);
          node.fork(depth, (nonce) => {
            const all = node.accepted
              .map(({ raw }) => raw)
              .filter((raw) => {
                const { until } = Node.readOf(raw);
                const isLate = until !== undefined && until < time;
                return read(raw).nonce === nonce && !isLate && !(wasDeep && dropped.has(raw));
              });
            return one([...all, ...all, "another", undefined]);
          });
        }),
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
    isWell = true;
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
      const { value, told, pending, isGivenUp, isUndone } = payment;
      const isPaid = paid.has(value);
      if (told === "failed") assert.isFalse(isPaid, `${value} failed, and is paid: ${where}`);
      if (told === "over") assert.isFalse(isPaid, `${value} was dropped, and is paid: ${where}`);
      if (told === "included" && !isGivenUp && !isUndone) {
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
          const seeds = Array.from({ length: only === undefined ? 5 : 1 }, (_, at) => first + at);
          const runs = yield* Effect.forEach(seeds, (seed) => run(seed, countsPool));
          const sum = (of: "asked" | "paid") => runs.reduce((all, each) => all + each[of], 0);
          // the rules hold for a signer that sends nothing, too
          if (only === undefined) assert.isAbove(sum("paid"), sum("asked") / 4);
        }),
      );
    }
  }

  // the reaction of a program to "dropped" is to send the payment again
  for (const late of [500, 1500, 3000]) {
    it.effect(`two nodes at one address, one ${late} ms late: 60 payments, each paid once`, () =>
      Effect.gen(function* () {
        for (let seed = 1; seed <= 60; seed += 1) {
          const draw = random(seed);
          const node = Node.make({ behind: () => (draw(2) === 0 ? 0 : late) });
          const sending = yield* Tx.send({ to: Node.at("a1"), value: 1n }).pipe(
            Effect.retry({ while: ({ _tag }) => _tag === "TxDropped", times: 3 }),
            Effect.provide(Alice),
            node.provide,
            Effect.provideService(Block.Interval, "1 second"),
            Effect.forkChild({ startImmediately: true }),
          );
          yield* TestClock.adjust(5000 + draw(1000));
          for (let mined = 0; mined < 4; mined += 1) {
            node.mine(yield* Clock.currentTimeMillis);
            for (let step = 0; step < 16; step += 1) yield* TestClock.adjust("750 millis");
          }
          assert.strictEqual(node.mined().size, 1, `seed ${seed}`);
          yield* Fiber.join(sending);
        }
      }),
    );
  }
});
