import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Fiber, Option } from "effect";
import { TestClock } from "effect/testing";
import { Signer, Transport, Tx } from "../../../src/index.ts";
import { Synced } from "../../../src/internal/synced.ts";
import { Eth } from "../../../src/rpc.ts";
import * as Counter from "../../../src/signer/local/counter.ts";
import { heldFor } from "../../../src/tx/sync.ts";
import { simple7702 } from "../../fixtures/delegates.ts";
import { cases } from "../../harness/night.ts";
import { Alice, alice, ANVIL, bob, keyOf, pay } from "./kit.ts";
import * as Ledger from "./ledger.ts";

// Whatever a program, its node and the chain do, in any order: a payment is paid once at most, and
// what a wait called over stays over. Each seed is a sequence of steps. One that fails says its
// seed and its steps: `SEED=17 vp test run test/signer/local/sequences.test.ts` runs it alone.
// Each seed runs as `Tx.submit` sends, and as `Tx.send` does with `Tx.sync`; on a node that counts
// what waits, and on one that does not; one send at a time, and several.

const SEEDS = cases({ day: 25, night: 1_000 });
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
  payAgain: 3,
  own: 3,
  wait: 5,
  waitLong: 2,
  waitBeside: 4,
  reload: 1,
  mine: 4,
  reorg: 3,
  forget: 3,
  late: 1,
  refuses: 1,
  elsewhere: 1,
} as const;
type Step = keyof typeof steps;
const drawnFrom = (steps: Partial<Record<Step, number>>) =>
  (Object.keys(steps) as Array<Step>).flatMap((step) =>
    Array.from({ length: steps[step] ?? 0 }, () => step),
  );
const drawn = drawnFrom(steps);
/** More that are cut, where the count does not say what became of them. */
const drawnWithoutPool = [...drawn, ...drawnFrom({ submitCut: 6 })];
/** A third of the seeds are short, and most of what they send is cut. */
const drawnCut = drawnFrom({
  submit: 3,
  submitAt: 4,
  submitCut: 4,
  pressCut: 4,
  own: 2,
  together: 2,
  forget: 1,
  mine: 1,
});

/** Another third are short too, and most of what they do goes at once. */
const drawnTogether = drawnFrom({ together: 6, submit: 1, submitCut: 1, forget: 1, mine: 1 });

/**
 * What goes at once, beside the press of a button. One that delegates has its nonce before its gas
 * is measured.
 */
const others = [
  "press",
  "pressLast",
  "pressLast",
  "submit",
  "delegate",
  "delegate",
  "submitNext",
  "submitNext",
  "own",
] as const;

type Needs = Signer.Sender | Signer.Authorizer | Transport.Transport;

const gwei = 10n ** 9n;
/** The gas left to the node half of the time: a send that asks it something looks first. */
const open = { maxFeePerGas: 2n * gwei, maxPriorityFeePerGas: gwei };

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
  /** Whether the program has signed something else at its nonce since. */
  isGivenAway: boolean;
  /** Whether a wait has ended on `TxLost`, read or not: whatever is sent next may have the nonce. */
  isLost: boolean;
  /** The press of it that was cut short: the program has no pending of that one. */
  cut: "none" | "speedUp" | "cancel";
  /** Which program signed it: after a reload, there is another one. */
  readonly program: number;
}

const ending = (pending: Tx.Transactions) => Effect.exit(Tx.wait(pending));

/** How a wait ended, whether something of the payment waited then, and how much the node had taken. */
interface Waited {
  readonly exit: Effect.Success<ReturnType<typeof ending>>;
  readonly isOut: boolean;
  readonly taken: number;
}

const run = Effect.fnUntraced(function* (
  seed: number,
  node: ReturnType<typeof Ledger.make>,
  how: {
    readonly isSynced: boolean;
    readonly counts: boolean;
    readonly nonces: Signer.Nonces;
  },
) {
  const { isSynced, counts, nonces } = how;
  node.state.counts = counts;
  const next = random(seed);
  if (next(4) === 0) Object.assign(node.state, { client: "besu", base: gwei });
  const said: Array<string> = [
    node.state.client,
    ...(isSynced ? ["Tx.sync"] : []),
    ...(counts ? [] : ["counts without its pool"]),
  ];
  const payments: Array<Payment> = [];
  /** What was cut short, by its value. */
  const cut = new Set<bigint>();
  /** What was cut once the node had said that it took it: it is sent again if the node forgets it. */
  const taken = new Set<bigint>();
  /** What was signed for a nonce the program chose, with those it takes, and who signed each one. */
  const chosen = new Map<bigint, ReadonlyArray<number>>();
  const signedBy = new Map<bigint, number>();
  /** Each new send, in order: the call it pays, and what there was when the program asked for it. */
  const signed: Array<{
    readonly call: number;
    readonly value: bigint;
    readonly there: ReadonlySet<bigint>;
  }> = [];
  /** Which payment each press of a button was for, and how much the node had taken by then. */
  const presses: Array<{ readonly value: bigint; readonly after: number }> = [];
  /** How much the node had taken when a wait last said that a nonce is lost. */
  const lost = new Map<number, number>();
  /** How much the node had taken at each reload. */
  const reloads: Array<number> = [];
  /** The nonces another program used. */
  const outside = new Set<number>();
  /** What the program signed itself, by its value. */
  const itself = new Set<bigint>();
  /** Those that went well: their nonces, and how much had left for the node, and was taken. */
  const own: Array<{
    readonly call: number;
    readonly value: bigint;
    readonly at: ReadonlyArray<number>;
    /** By the time the program was given these nonces. */
    readonly left: number;
    readonly taken: number;
    /**
     * Whether something else may have them since: it is mined there, or a wait said that what was
     * there is lost, or the program started again.
     */
    isOver: boolean;
  }> = [];
  /** The waits that go on beside the steps, and how each ended. */
  const beside: Array<{
    readonly payment: Payment;
    readonly fiber: Fiber.Fiber<Waited>;
  }> = [];
  let value = 0n;
  let calls = 0;
  let program = 0;
  /** What the signer of the first program knows. */
  const counter = yield* Counter.of(alice.address, ANVIL);
  /** That of the program that runs: a signer keeps what it knows for one transport. */
  let transport = yield* Transport.Transport;
  const here = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.suspend(() => Effect.provideService(effect, Transport.Transport, transport));

  /** The first thing that did not hold. Each check says it: one in a send may be caught there. */
  let wrong: string | undefined;
  const check = (holds: boolean, what: string) => {
    if (!holds) wrong ??= `${what}\nseed ${seed}\n  ${said.join("\n  ")}`;
    assert(wrong === undefined, wrong);
  };

  /** Ends an effect, a second at a time, with a block every so often. */
  const over = Effect.fnUntraced(function* <A, E, R>(
    effect: Effect.Effect<A, E, R>,
    seconds: number,
    // an answer that is held has blocks to wait for: some come in time
    every = isSynced ? 2 + next(8) : Number.POSITIVE_INFINITY,
  ) {
    const fiber = yield* Effect.forkChild(here(Effect.exit(effect)));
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
  const nonceOf = ({ first }: Payment) => first.nonces![0]!;
  /** The call that a value pays, when this program signed it. */
  const callOf = (value: bigint) => signed.find((one) => one.value === value)?.call;

  /**
   * Whether a reorg took something back at a nonce that its signer has no more: it is another
   * program's, or it was cut, or the program sent it itself, or something else left for that nonce
   * since.
   */
  const isForgotten = (nonce: number) => {
    const back = node.takenBack.get(nonce);
    if (back === undefined) return false;
    const last = node.sent.findLast((one) => one.nonce === back.nonce);
    return cut.has(back.value) || itself.has(back.value) || last?.hash !== back.hash;
  };

  /**
   * Whether a nonce is missing below one, and its signer has nothing to send there: it is free, and
   * those that came since need two in a row, or a reorg took back what the signer has no more. Or
   * the program sent something there itself.
   */
  const isAboveNothing = (nonce: number) => {
    const isOwn = (below: number) => own.some(({ at }) => at.includes(below));
    const isNothing = (below: number) =>
      counter.holes.includes(below) || isForgotten(below) || isOwn(below);
    return node.missing(nonce).some(isNothing);
  };

  /**
   * Whether blocks come, nothing was cut short or refused, and nobody asked for anything else. Nor
   * was it sent again when it was mined already: its signer has not kept what the node says is used.
   */
  const isWell = (payment: Payment) =>
    said.includes("the end") &&
    (payment.told === "nothing" || payment.told === "mined") &&
    !payment.isGivenUp &&
    // it may be the first one that is mined, and only the raise that is kept
    payment.cut === "none" &&
    // one that authorizes, at the nonce of another authorization: the one after it stays empty
    [...chosen.values()].every(({ length }) => length === 1) &&
    // nothing is sent again above it
    !isAboveNothing(nonceOf(payment)) &&
    !node.used.has(nonceOf(payment)) &&
    !said.some(
      (step) =>
        ["pressCut", "submitCut", "elsewhere", "late", "refuses", "reload"].includes(step) ||
        step.endsWith(" refused"),
    ) &&
    cut.size === 0;

  /**
   * Signs a call, at a nonce when the program chooses it, for as long as it waits for the answer.
   * Gives what it was refused with.
   */
  const submit = Effect.fnUntraced(function* (
    call: number,
    {
      nonce,
      within = 30_000,
      asks = next(2) === 0,
      // it takes the nonce of its authorization too
      delegates = next(4) === 0,
    }: {
      readonly nonce?: number;
      readonly within?: number;
      readonly asks?: boolean;
      readonly delegates?: boolean;
    } = {},
  ) {
    const paid = ++value;
    const more = BigInt(1 + next(4)) * 2n * gwei;
    const takes = nonce === undefined ? [] : delegates ? [nonce, nonce + 1] : [nonce];
    if (nonce !== undefined) chosen.set(paid, takes);
    signedBy.set(paid, program);
    signed.push({ call, value: paid, there: node.has() });
    // such a node takes one that pays more in the place of another: here they pay as they please
    const isMore = nonce !== undefined || (!counts && next(2) === 0);
    const fees = isMore ? { maxFeePerGas: 2n * more, maxPriorityFeePerGas: more } : open;
    const gas = nonce !== undefined || !asks ? { gas: 21_000n } : {};
    const fields = { ...fees, ...gas, ...(nonce !== undefined && { nonce }) };
    // what is there is not what the program wants there any more, whether this one arrives or not
    for (const payment of payments) {
      if (takes.includes(nonceOf(payment))) payment.isGivenUp = payment.isGivenAway = true;
    }
    const synced: Synced = { receipts: new Map(), first: heldFor("5 seconds") };
    const sending = Tx.submit(pay(bob.address, paid), { fields }).pipe(
      Effect.provideService(Synced, isSynced ? synced : undefined),
    );
    if (delegates) said.push("  delegates");
    const exit = yield* (delegates ? sending.pipe(Tx.delegate(simple7702.address)) : sending).pipe(
      Effect.timeoutOption(within),
      Effect.exit,
    );
    if (Exit.isFailure(exit) || Option.isNone(exit.value)) {
      if (Exit.isSuccess(exit)) cut.add(paid);
      if (node.accepted.has(paid)) taken.add(paid);
      said.push(`  = ${paid} ${Exit.isFailure(exit) ? "refused" : "cut short"}`);
      return Exit.isFailure(exit) ? Option.getOrThrow(Exit.findErrorOption(exit)) : undefined;
    }
    const pending = exit.value.value as Tx.Transactions;
    said.push(`  = ${paid} at nonce ${pending.nonces![0]}`);
    // Given again after a reload, when the node forgot what was there: the program sees that. So it
    // does when two cross, at a nonce that it chose for one of them.
    for (const payment of payments) {
      if (nonceOf(payment) !== pending.nonces![0]) continue;
      payment.isGivenAway = true;
      payment.isGivenUp ||= nonce !== undefined || chosen.has(payment.value);
    }
    // the wait of the send takes the receipt that came
    const isMined = synced.receipts.size > 0;
    if (isMined) {
      const end = yield* ending(pending).pipe(Effect.provideService(Synced, synced));
      check(Exit.isSuccess(end), `${paid} is mined, and its wait does not say so`);
      said.push("  mined, in the answer");
    }
    // or for a later one, that was cut: it says no nonce
    const isGivenUp = [...chosen].some(
      ([later, at]) => later > paid && at.includes(pending.nonces![0]!),
    );
    payments.push({
      call,
      value: paid,
      first: pending,
      last: pending,
      told: isMined ? "mined" : "nothing",
      isGivenUp,
      isCancelled: false,
      isGivenAway: isGivenUp,
      isLost: false,
      cut: "none",
      program,
    });
    return undefined;
  });

  /**
   * A payment that the program signs and sends itself, at a nonce it has from `use`: to the node, or
   * to a relay, which shows it to the node later, or never. Its signer may have sent one there
   * before, that was refused, or cut.
   */
  const sendOwn = Effect.fnUntraced(function* (call: number) {
    const [isSecond, isPrivate, delegates] = [next(2) === 0, next(2) === 0, next(4) === 0];
    // enough to take the place of the first one
    const more = isSecond ? 10n * gwei : BigInt(1 + next(4)) * 2n * gwei;
    const sending = Effect.fnUntraced(function* (nonce: number) {
      const [there, left, taken] = [node.has(), node.sent.length, node.taken.length];
      const isAgain = signed.some((one) => one.call === call && there.has(one.value));
      check(!isAgain, `the call ${call} is sent again, and the node has it`);
      if (isSecond) {
        const isCut = next(2) === 0;
        const fate: Ledger.Fate = {
          measuresIn: 0,
          arrivesIn: next(3) * 500,
          answersIn: next(3) * 400,
          loses: isCut && next(3) === 0,
          refuses: !isCut,
        };
        const within = isCut ? 1 + next(1500) : 30_000;
        yield* submit(call, { nonce, within, delegates }).pipe(
          Effect.provideService(Ledger.OwnFate, fate),
        );
        if (payments.some((payment) => payment.call === call)) return undefined;
      }
      const paid = ++value;
      signed.push({ call, value: paid, there: node.has() });
      signedBy.set(paid, program);
      itself.add(paid);
      const fields = { nonce, gas: 21_000n, maxFeePerGas: 2n * more, maxPriorityFeePerGas: more };
      const signing = Signer.signTransaction(pay(bob.address, paid), { fields });
      const { raw } = yield* delegates ? signing.pipe(Tx.delegate(simple7702.address)) : signing;
      const shown = Eth.sendRawTransaction(raw);
      if (!isPrivate) yield* shown;
      else if (next(3) > 0) yield* Effect.forkDetach(Effect.delay(shown, `${next(90)} seconds`));
      const at = delegates ? [nonce, nonce + 1] : [nonce];
      return { call, value: paid, at, left, taken, isOver: false };
    });
    const using = nonces.use(alice.address, ANVIL, sending, delegates ? 2 : 1);
    const exit = yield* Effect.exit(using);
    if (Exit.isFailure(exit)) return void said.push(`  = the call ${call} refused`);
    if (exit.value === undefined) return;
    const { value: paid, at } = exit.value;
    said.push(`  = ${paid} at nonce ${at[0]}, sent by the program itself`);
    own.push(exit.value);
    for (const payment of payments) {
      if (nonceOf(payment) === at[0]) payment.isGivenAway = true;
    }
  });

  /**
   * After a reload, the nonce alone protects. The program has what it stored: the last pending of
   * what is not over, as far as it knows, and of what it did not replace itself.
   */
  const isStored = ({ told, isGivenUp, isCancelled, isGivenAway }: Payment) =>
    (told === "nothing" || told === "mined") && (!isGivenUp || isCancelled) && !isGivenAway;

  /** A press of a button, on a pending the program has: the first one, or the last. */
  const press = (payment: Payment) => {
    const isOld = payment.program !== program;
    const isCancel = next(2) === 0 || (isOld && payment.cut === "cancel");
    const isFirst = next(2) === 0 && !isOld;
    said.push(
      `  ${isCancel ? "cancel" : "speedUp"} ${isFirst ? "first" : "last"} of ${payment.value}`,
    );
    presses.push({ value: payment.value, after: node.taken.length });
    if (isCancel) payment.isGivenUp = payment.isCancelled = true;
    const given = isFirst ? payment.first : payment.last;
    return (isCancel ? Tx.cancel : Tx.speedUp)(given).pipe(
      Effect.tap((pending) =>
        Effect.sync(() => {
          // two at once: one that sent nothing gives back what it was given, and says nothing new
          if (pending !== given) payment.last = pending;
        }),
      ),
      Effect.onInterrupt(() =>
        Effect.sync(() => {
          if (payment.cut !== "cancel") payment.cut = isCancel ? "cancel" : "speedUp";
        }),
      ),
    );
  };

  /**
   * How a wait ends, and what the node had of the payment then. When it says that the payment is
   * lost, nothing of it waits, above a nonce the node misses or not: the program signs it again.
   *
   * But for a raise that the pending does not name, once nobody has its hash: after a reload, on a
   * node that does not count it above a nonce it misses, or at all. Or when a reorg took it back,
   * and something else left for its nonce since.
   */
  const waited = (payment: Payment, pending: Tx.Transactions) =>
    Effect.map(ending(pending), (exit) => {
      const there = node.at(nonceOf(payment));
      const isNamed = [...pending.hashes, ...(pending.others?.[0] ?? [])].some(
        (hash) => hash === there?.hash,
      );
      const nonce = nonceOf(payment);
      const isUnheard =
        !isNamed &&
        (isForgotten(nonce) ||
          (payment.program !== program && (!counts || node.isAboveGap(nonce))));
      const isOut =
        !isUnheard &&
        (there?.value === payment.value || (there?.value === 0n && payment.isCancelled));
      const error = Option.getOrUndefined(Exit.findErrorOption(exit));
      if (error?._tag === "TxLost") {
        payment.isLost = true;
        for (const one of own) one.isOver ||= one.at[0] === nonce;
      }
      return { exit, isOut, taken: node.taken.length } satisfies Waited;
    });

  /** Does what the end of a wait says: over, it is signed again. Lost, at its nonce. */
  const heard = Effect.fnUntraced(function* (payment: Payment, { exit, isOut, taken }: Waited) {
    if (Exit.isSuccess(exit)) {
      said.push(`  = ${payment.value} mined`);
      payment.told = "mined";
      return;
    }
    const error = Option.getOrThrow(Exit.findErrorOption(exit));
    said.push(`  = ${payment.value} ${error._tag}`);
    if (error._tag === "TxDropped") {
      // or what took its nonce was there before it: the program chose that nonce, or came too late
      const [by, own] = [error.replacedBy, payment.first.hashes[0]].map((hash) =>
        node.taken.findIndex((entry) => entry.hash === hash),
      );
      // the program chose a nonce that a send on its way had: the node may take either
      const isCrossed = chosen.has(payment.value) || chosen.has(node.taken[by!]?.value ?? 0n);
      // Nor does a program that was reloaded know of what the node forgot: it gives the nonce again.
      const signer = signedBy.get(node.taken[by!]?.value ?? 0n);
      const isTheirs = signer !== undefined && signer !== payment.program;
      const isAsked =
        isCrossed ||
        isTheirs ||
        payment.isGivenUp ||
        payment.isLost ||
        payment.program !== program ||
        outside.has(nonceOf(payment)) ||
        by! < own!;
      check(isAsked, `${payment.value} was replaced, and nobody asked for it`);
      payment.told = "over";
      if (isLast(payment)) yield* over(submit(payment.call), 60);
    } else if (
      error._tag === "TxLost" &&
      error.reason._tag === "UnknownTransaction" &&
      error.reason.nonce !== undefined
    ) {
      check(!isWell(payment), `${payment.value} is lost, and nothing lost it`);
      if (payment.told !== "over") payment.told = "lost";
      check(!isOut, `${payment.value} is lost, and the node still has it, or what replaced it`);
      lost.set(nonceOf(payment), taken);
      if (isLast(payment)) yield* over(submit(payment.call, { nonce: error.reason.nonce }), 60);
    }
  });

  const wait = Effect.fnUntraced(function* (payment: Payment, seconds: number, every: number) {
    const end = yield* over(waited(payment, payment.last), seconds, every);
    if (end !== undefined) yield* heard(payment, yield* end);
    return end !== undefined;
  });

  /** What the waits beside the steps said since the last one. */
  const listen = Effect.gen(function* () {
    for (const one of beside.slice()) {
      const end = one.fiber.pollUnsafe();
      if (end === undefined) continue;
      beside.splice(beside.indexOf(one), 1);
      said.push(`the wait beside, for the first of ${one.payment.value}`);
      yield* heard(one.payment, yield* end);
    }
  });

  /**
   * What the node took at each nonce, one after the other. What was replaced there does not come
   * back, unless the two crossed, and a cancellation takes the place of what it cancels, and of
   * nothing else.
   */
  /**
   * Whether the program sent something at the nonce of one that was on its way, and that came
   * first: the nonces of the authorizations of the other one are free then, and it may still arrive.
   * What another program sent was never on its way from here.
   */
  const isOvertaken = (at: number) => {
    const late = node.taken[at];
    if (late === undefined) return false;
    // a relay had it before the node did
    const left = own.find(({ value }) => value === late.value)?.taken ?? late.left;
    return node.taken
      .slice(left, at)
      .some((one) => one.nonce === late.nonce && chosen.has(one.value));
  };

  const inPlace = () => {
    const last = new Map<number, number>();
    const had = new Set<bigint>();
    for (const [index, { nonce, value, left }] of node.taken.entries()) {
      const before = last.get(nonce);
      last.set(nonce, index);
      const old = before === undefined ? value : node.taken[before]!.value;
      // a wait said since that all of it is lost: whatever comes next has the nonce
      const isLost = (lost.get(nonce) ?? -1) > (before ?? index);
      // What waits has its nonce, whether it was cut or not: only what a program sends at that nonce
      // takes its place, or a raise of what was there before.
      const waited = node.instead.get(index)?.value;
      if (waited !== undefined && waited !== value && value !== 0n && !isLost) {
        const isTheirs = signedBy.get(waited) !== signedBy.get(value);
        const isRaise = presses.some(
          (press) => press.value === value && press.after > before! && press.after <= index,
        );
        // the program chose a nonce that a send on its way had: the node may take either
        const isCrossed =
          chosen.has(waited) && !signed.find((one) => one.value === value)!.there.has(waited);
        // its signer had sent that one there, for the same call
        const isSecond = itself.has(value) && callOf(value) === callOf(waited);
        check(
          chosen.has(value) || isTheirs || isCrossed || isSecond || (isRaise && !cut.has(waited)),
          `${value} took the place of ${waited}, which waited`,
        );
      }
      // Nor is one given the nonce of an authorization of another, or the other way around. But one
      // that was outrun is sent again once a reorg took back what outran it.
      for (const other of node.sharing.get(index)!) {
        const isAsked = [value, other.value].some((one) => one === 0n || chosen.has(one));
        const isTheirs = signedBy.get(other.value) !== signedBy.get(value);
        const isOver = payments.some((one) => one.value === other.value && one.isLost);
        const isBack = node.takenBack.has(nonce) || node.takenBack.has(other.nonce);
        const arrived = node.taken.findLastIndex(({ hash }) => hash === other.hash);
        const isCrossed = isOvertaken(index) || isOvertaken(arrived);
        check(
          isAsked || isTheirs || isOver || isBack || isCrossed,
          `${value} was given a nonce of ${other.value}, which waits`,
        );
      }
      // One that was cut short leaves nothing here to say what is there. Nor is what it was to
      // replace sent again.
      const isCrossed = node.sent.some(
        (one) => cut.has(one.value) && one.nonce === nonce && one.left > before!,
      );
      // the program chose the nonce of what it sent itself: nobody tells its signer when a relay shows
      // that
      const isUntold = itself.has(old) && chosen.has(value);
      if (old !== value && !isLost && !cut.has(old) && !isCrossed && !isUntold) {
        // a raise that was cut may still be on its way when the next one is there
        const isLate = left <= before!;
        check(
          value === 0n || !had.has(value) || isLate,
          `${value} came back in the place of ${old}`,
        );
        const replaced = payments.find((payment) => payment.value === old);
        // After a reload, nobody knows of what the node forgot there: the nonce may be filled.
        const now = reloads.filter((taken) => taken <= index).length;
        const isFilled = replaced !== undefined && replaced.program < now && waited === undefined;
        const isAsked = value !== 0n || replaced === undefined || replaced.isCancelled || isFilled;
        check(isAsked, `${old} was cancelled, and nobody asked for it`);
      }
      had.add(value);
    }
  };

  /**
   * What the program sent itself keeps its nonces: a relay may have it, and nobody sees it. The next
   * one there is one that the program sent by choice. Or it was outrun, and is sent again to a node
   * that is late, or once a reorg took back what outran it.
   */
  const isKept = () => {
    const takesOne = (at: ReadonlyArray<number>) => (entry: Ledger.Entry) =>
      at.some((nonce) => nonce >= entry.nonce && nonce < entry.nonce + entry.takes);
    for (const one of own) {
      const { call, value, at, left } = one;
      // or it can never be mined: something else is, at its nonce
      const isUsed = (entry: Ledger.Entry) => entry.value !== value && takesOne([at[0]!])(entry);
      one.isOver ||= node.chain().some(isUsed);
      if (one.isOver) continue;
      // but for one of the same call, before it, and one that a relay had before
      const isNew = (other: bigint) =>
        !(itself.has(other) && other <= value) && callOf(other) !== call;
      // or one that waits at the nonce of its authorization since before the program started again
      const isOlder = (other: { readonly nonce: number; readonly value: bigint }) =>
        other.nonce !== at[0] && signedBy.get(other.value) !== signedBy.get(value);
      const next = node.sent
        .slice(left)
        .find((other) => isNew(other.value) && !isOlder(other) && takesOne(at)(other));
      if (next === undefined) continue;
      const isOutrun = node.takenBack.has(next.nonce) || outside.has(next.nonce);
      check(chosen.has(next.value) || isOutrun, `${next.value} was given the nonce of ${value}`);
    }
  };

  /**
   * Whether another program had its nonce, in a block that was taken back since. The node may have
   * the bytes of ours still, and nobody can take back what a wait said.
   */
  const isBack = (payment: Payment) => {
    const isTheirs = ({ nonce, value }: Ledger.Entry) =>
      nonce === nonceOf(payment) && value >= 1_000_000n;
    return outside.has(nonceOf(payment)) && !node.chain().some(isTheirs);
  };

  /**
   * Each nonce below the next one is somebody's, or free, and never both. One that is neither stays
   * empty, and what is sent above it waits for good. But where a reorg took something back, and once
   * the program starts again: its signer knows nothing of what was sent before.
   */
  const inOrder = () => {
    if (reloads.length > 0) return;
    const { sent, holes, floor, counted, next } = counter;
    const isSomebodys = (nonce: number) =>
      sent.has(nonce) ||
      Counter.isAwaited(counter, nonce) ||
      Counter.isCut(counter, nonce) ||
      Counter.authorOf(counter, nonce) !== undefined;
    for (const hole of holes) check(!isSomebodys(hole), `${hole} is free, and somebody's`);
    // a node that is behind counts too few, and takes what is sent at a nonce that is used
    if (said.includes("late")) return;
    for (let nonce = Math.max(floor, counted.next); nonce < next; nonce++) {
      const isFree = holes.includes(nonce);
      const isElsewhere = isForgotten(nonce) || outside.has(nonce);
      check(isFree || isSomebodys(nonce) || isElsewhere, `nobody has the nonce ${nonce}`);
    }
  };

  const holds = () => {
    inOrder();
    const chain = node.chain();
    for (const payment of payments) {
      const { value, told } = payment;
      const isPaid = chain.some((entry) => entry.value === value);
      if (told === "over" && !isBack(payment))
        check(!isPaid, `${value} is paid, after a wait said that it is over`);
    }
    for (let call = 0; call < calls; call++) {
      const paid = signed.filter(
        (one) => one.call === call && chain.some((entry) => entry.value === one.value),
      );
      // What was cut has no pending. Signed again while the node has it, they are two payments.
      const isOnce = paid.slice(1).every(({ there }, index) => {
        const first = paid[index]!.value;
        const payment = payments.find(({ value }) => value === first);
        const isThere = there.has(first) || taken.has(first);
        return (cut.has(first) && isThere) || (payment !== undefined && isBack(payment));
      });
      check(isOnce, `paid twice: ${paid.map(({ value }) => value).join(" and ")}`);
    }
    inPlace();
    isKept();
  };

  const kind = next(3);
  const among = [drawnCut, drawnTogether, counts ? drawn : drawnWithoutPool][kind]!;
  const length = kind < 2 ? 3 + next(6) : 6 + next(12);
  for (let index = 0; index < length; index++) {
    const step = index === 0 ? "submit" : among[next(among.length)]!;
    said.push(step);
    node.state.answersIn = next(3) * 400;
    // what is on its way arrives, and in the time that it is given
    node.state.arrivesIn = next(3) === 0 ? next(6) * 500 : 0;
    // or never, when it is cut
    const isCut = ["submitCut", "pressCut"].includes(step) || next(3) === 0;
    node.state.loses =
      isCut && ["submitCut", "submitAt", "pressCut"].includes(step) && next(3) === 0;
    if (node.state.loses) said.push("  lost on its way");
    const payment = payments.length === 0 ? undefined : payments[next(payments.length)]!;
    if (step === "submit") yield* over(submit(calls++), 60);
    else if (step === "submitCut") yield* over(submit(calls++, { within: 1 + next(500) }), 60);
    else if (step === "payAgain") {
      const isLast = ({ call, value }: (typeof signed)[number]) =>
        cut.has(value) && signed.findLast((one) => one.call === call)?.value === value;
      const again = signed.filter(isLast);
      if (again.length === 0) continue;
      const { call, value } = again[next(again.length)]!;
      said.push(`  ${value} again`);
      yield* over(submit(call, { within: next(3) === 0 ? 1 + next(500) : 30_000 }), 60);
    } else if (step === "own") yield* over(sendOwn(calls++), 60);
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
    else if (step === "reload") {
      for (const { fiber } of beside.splice(0)) yield* Fiber.interrupt(fiber);
      program++;
      reloads.push(node.taken.length);
      for (const one of own) one.isOver = true;
      transport = { ...transport };
    } else if (payment === undefined) continue;
    else if (step === "waitBeside") {
      const fiber = yield* Effect.forkChild(here(waited(payment, payment.first)));
      beside.push({ payment, fiber });
    } else if (payment.program !== program && !isStored(payment)) continue;
    else if (step === "submitAt") {
      const within = isCut ? 1 + next(500) : 30_000;
      yield* over(submit(calls++, { nonce: nonceOf(payment), within }), 60);
    } else if (step === "press") yield* over(press(payment), 60);
    else if (step === "pressCut") {
      yield* over(Effect.timeoutOption(press(payment), 1 + next(500)), 60);
    } else if (step === "together") {
      // each one has a fate of its own
      const some = Array.from({ length: 2 + next(4) }, (_, index) => {
        const which = index === 0 ? "press" : others[next(others.length)]!;
        const isCut = next(3) === 0;
        const within = isCut ? 1 + next(1500) : 30_000;
        const fate: Ledger.Fate = {
          measuresIn: next(3) * 700,
          arrivesIn: next(3) === 0 ? next(6) * 500 : 0,
          answersIn: next(3) * 400,
          loses: isCut && next(3) === 0,
          refuses: next(4) === 0,
        };
        const what = Effect.suspend((): Effect.Effect<unknown, unknown, Needs> => {
          const ends = [isCut && "cut", fate.loses && "lost", fate.refuses && "refused"];
          said.push(`  ${[which, ...ends.filter(Boolean)].join(", ")}`);
          if (which === "submit" || which === "delegate") {
            return submit(calls++, { within, asks: true, delegates: which === "delegate" });
          }
          // a program that counts for itself: another send may be about to use that nonce
          if (which === "submitNext") {
            const nonce = 1 + Math.max(node.expects() - 1, ...payments.map(nonceOf));
            return submit(calls++, { nonce, within });
          }
          if (which === "own") return sendOwn(calls++);
          const last = payments.findLast((one) => one.program === program) ?? payment;
          return Effect.timeoutOption(press(which === "press" ? payment : last), within);
        });
        return Effect.exit(what).pipe(
          Effect.delay(index * next(500)),
          Effect.provideService(Ledger.OwnFate, fate),
        );
      });
      yield* over(Effect.all(some, { concurrency: "unbounded" }), 60);
    } else yield* wait(payment, step === "wait" ? 15 : 180, next(2) === 0 ? 12 : 1000);
    node.state.loses = false;
    yield* TestClock.adjust(`${next(12)} seconds`);
    yield* listen;
    holds();
  }

  // The node is well again. Whatever was cut or lost, one more payment finds its nonce, or is told
  // which one is missing.
  said.push("one more");
  Object.assign(node.state, { answersIn: 0, arrivesIn: 0, late: 0, refuses: false });
  yield* TestClock.adjust("12 seconds");
  const sent = yield* over(submit(calls++, { asks: true }), 60);
  const refused = sent === undefined ? undefined : yield* sent;
  const isNamed =
    refused?._tag === "SignerError" &&
    refused.reason._tag === "MissingNonce" &&
    isForgotten(refused.reason.nonce);
  // Or the program sent something at a nonce itself, and chose it for another one, that is lost: the
  // node may have the first one still.
  const last = node.sent.at(-1)?.nonce;
  const isTaken =
    refused?._tag === "SignerError" &&
    refused.reason._tag === "ReplacementUnderpriced" &&
    own.some(({ at, value }) => at[0] === last && node.has().has(value));
  // after a reload, nobody knows of what waits above a nonce that is missing
  const isUnseen = reloads.length > 0;
  check(
    refused === undefined || isNamed || isTaken || isUnseen,
    `${value} is refused: ${refused?.message}`,
  );
  const more = payments.findLast((payment) => payment.value === value);

  // blocks come: every wait ends, or something still waits for a nonce
  said.push("the end");
  for (const payment of payments.slice()) {
    const isOver = yield* wait(payment, 400, 12);
    check(isOver || node.isWaiting(), `the wait of ${payment.value} does not end`);
    holds();
  }
  for (const { payment, fiber } of beside.splice(0)) {
    const end = yield* over(Fiber.join(fiber), 400, 12);
    check(
      end !== undefined || node.isWaiting(),
      `the wait beside of ${payment.value} does not end`,
    );
    if (end !== undefined) yield* heard(payment, yield* end);
    holds();
  }
  // nor does that payment wait without a word: a wait said that it is over, or a warning why
  const isMined = node.chain().some((entry) => entry.value === more?.value);
  const isSaid = more === undefined || more.told === "over" || more.isLost || node.isWarned();
  check(isMined || isSaid, `${more?.value} waits, and nobody said for what`);
});

const { serial, pipelined } = Signer.Nonces;
const four = pipelined({ inFlight: 4, gap: "fill" });
/** A signer that has four on their way at once. */
const Fast = Signer.privateKey(keyOf(alice), { nonces: four });

// each test has a clock of its own: they go side by side, since a clock that is moved mostly waits
describe("whatever happens, in any order", { concurrent: true }, () => {
  const seeds =
    only === undefined ? Array.from({ length: SEEDS }, (_, seed) => seed) : [Number(only)];
  // few to a test: five tests share a thread, and none may come near the time it is given
  const together = 5;
  const ways = [
    { isSynced: false, counts: true, says: "" },
    { isSynced: true, counts: true, says: ", with Tx.sync" },
    { isSynced: false, counts: false, says: ", on a node that counts without its pool" },
    { isSynced: true, counts: false, says: ", with Tx.sync, on such a node" },
  ].flatMap((how) => [
    { ...how, signer: Alice, nonces: serial },
    { ...how, signer: Fast, nonces: four, says: `${how.says}, several at once` },
  ]);
  for (const { signer, ...how } of ways) {
    for (let from = 0; from < seeds.length; from += together) {
      const some = seeds.slice(from, from + together);
      const which = `seeds ${some[0]} to ${some.at(-1)}${how.says}`;
      it.effect(`paid once at most, and over is over: ${which}`, () =>
        Effect.forEach(some, (seed) => {
          const node = Ledger.make();
          return run(seed, node, how).pipe(Effect.provide(signer), node.provide);
        }),
      );
    }
  }
});
