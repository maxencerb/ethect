import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Result, Stream } from "effect";
import { TestClock } from "effect/testing";
import { cases, isNight, random } from "../../core/test/harness/night.ts";
import type { Wallet } from "../src/wallet.ts";
import { chains, start } from "./harness/app.ts";
import { requested, type Rejection } from "./harness/ask.ts";
import { settled, whole } from "./harness/clock.ts";
import * as LiveRelay from "./harness/liveRelay.ts";
import * as Phone from "./harness/phone.ts";
import * as Side from "./harness/side.ts";

// A page asks a phone for payments, over a relay, while each of the three is lost, found, closed, killed
// and opened again, in any order. The phone makes a payment once at the most. The page is told of each: the
// hash of one that was made, a failure that says that it was not, or one that says that it may have been.
// A failure says its seed and its steps: `NIGHT=1 SEED=17 vp test run test/sequences.test.ts` runs it alone.

const only = process.env["SEED"];
const seeds = Array.from({ length: cases({ day: 1, night: 400 }) }, (_, seed) => seed);

/** Each step, as many times as it is to come. */
const STEPS = `pay pay pay losePage losePhone findPage findPhone drop mute unmute
  closePage killPage openPage openPage openPage closePhone killPhone openPhone openPhone openPhone
  short short second second half minutes`.split(/\s+/);

const run = Effect.fnUntraced(function* (seed: number) {
  const next = random(seed);
  const outer = yield* Effect.scope;
  const live = yield* LiveRelay.make;
  /** How many times the phone made each payment, by its value. */
  const made = new Map<number, number>();
  const asked: Array<Fiber.Fiber<Result.Result<unknown, Rejection>>> = [];

  /** The person of the phone: pays, a while later, after a no at times, twice at times, or never looks. */
  const answer = Effect.fnUntraced(function* (request: Wallet.Request, isDead: () => boolean) {
    if (request.ask._tag !== "Transaction") return;
    const payment = Number(request.ask.call.value);
    const mood = random(seed * 1_000 + payment);
    const [does, looks, before, after] = [mood(8), mood(5), mood(3), mood(3)];
    if (does === 0) return;
    yield* Effect.sleep(`${[0, 0, 3, 40, 400][looks]!} seconds`);
    if (does === 1) return yield* request.reject;
    const paying = Effect.gen(function* () {
      yield* Effect.sleep(`${[0, 5, 60][before]!} seconds`);
      if (isDead()) return yield* Effect.never;
      made.set(payment, (made.get(payment) ?? 0) + 1);
      yield* Effect.sleep(`${[0, 5, 60][after]!} seconds`);
      return `0x${payment}`;
    });
    const presses = does === 2 ? [paying, paying] : [paying];
    yield* Effect.forEach(presses, request.answerWith, { concurrency: "unbounded" });
  });
  const openPhone = yield* Side.make(live, (relay, store, isDead) =>
    Effect.tap(Phone.open(relay, store), ({ requests }) =>
      requests.pipe(
        Stream.runForEach((request) => Effect.forkScoped(answer(request, isDead))),
        Effect.forkScoped({ startImmediately: true }),
      ),
    ),
  );
  let phone: Effect.Success<typeof openPhone> | undefined = yield* openPhone;
  const { pair, proposals } = phone.is;
  const openPage = yield* Side.make(live, (relay, store) =>
    Effect.gen(function* () {
      const service = yield* start(relay, store);
      const [session] = yield* service.sessions;
      if (session !== undefined) return session;
      // the first time
      const { approval, uri } = yield* service.connect({ chains });
      const approving = yield* Effect.forkChild(approval);
      yield* pair(uri);
      const { approve } = yield* Phone.next(proposals);
      yield* approve({ chains, accounts: [Phone.alice] });
      return yield* Fiber.join(approving);
    }),
  );
  let page: Effect.Success<typeof openPage> | undefined = yield* openPage;
  const ids = { page: page.id, phone: phone.id };

  const said = [`seed ${seed}`];
  for (let left = 40; left > 0; left--) {
    const step = STEPS[next(STEPS.length)]!;
    said.push(step);
    if (step === "pay" && page !== undefined) {
      const value = `0x${(asked.length + 1).toString(16)}`;
      const params = [{ from: Phone.alice, to: Phone.bob, value }];
      const asking = requested(page.is, { method: "eth_sendTransaction", params });
      asked.push(yield* Effect.forkIn(Effect.result(asking), outer, { startImmediately: true }));
    }
    if (step === "losePage") live.lose(ids.page);
    if (step === "losePhone") live.lose(ids.phone);
    if (step === "findPage") live.away.delete(ids.page);
    if (step === "findPhone") live.away.delete(ids.phone);
    if (step === "drop") live.drop();
    if (step === "mute") live.unanswered.add("irn_publish");
    if (step === "unmute") live.unanswered.clear();
    if (step === "closePage" && page !== undefined) page = yield* page.close;
    if (step === "killPage" && page !== undefined) page = yield* page.kill;
    if (step === "openPage") page ??= yield* openPage;
    if (step === "closePhone" && phone !== undefined) phone = yield* phone.close;
    if (step === "killPhone" && phone !== undefined) phone = yield* phone.kill;
    if (step === "openPhone") phone ??= yield* openPhone;
    if (step === "short") yield* TestClock.adjust("100 millis");
    if (step === "second") yield* TestClock.adjust("1 second");
    if (step === "half") yield* TestClock.adjust("30 seconds");
    if (step === "minutes") yield* TestClock.adjust(`${1 + next(6)} minutes`);
    yield* settled;
  }

  // All is well again, for an hour.
  live.away.clear();
  live.unanswered.clear();
  phone ??= yield* openPhone;
  page ??= yield* openPage;
  for (let minute = 0; minute < 60; minute++) {
    yield* TestClock.adjust("1 minute");
    yield* settled;
  }
  for (const [index, fiber] of asked.entries()) {
    const payment = index + 1;
    const times = made.get(payment) ?? 0;
    const after = `payment ${payment}, made ${times} times, after ${said.join(", ")}`;
    assert.isAtMost(times, 1, after);
    assert.isDefined(fiber.pollUnsafe(), `it never ends: ${after}`);
    const told = yield* Fiber.join(fiber);
    if (Result.isSuccess(told)) {
      assert.deepStrictEqual([told.success, times], [`0x${payment}`, 1], after);
      continue;
    }
    const { code, message, data } = told.failure;
    const isUnsent = code === 4001 || (data as { sent?: boolean } | undefined)?.sent === false;
    if (isUnsent) assert.strictEqual(times, 0, `it says "${message}": ${after}`);
    else assert.match(message, /may/i, after);
  }
});

describe("payments over a relay, whatever happens, in any order", () => {
  for (const seed of only === undefined ? seeds : [Number(only)]) {
    it.effect.runIf(isNight)(
      `each is made once at the most, and the page is told: seed ${seed}`,
      () => whole(Effect.scoped(run(seed))),
      60_000,
    );
  }
});
