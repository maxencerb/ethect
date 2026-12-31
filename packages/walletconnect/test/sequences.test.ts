import { describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { cases, isNight, random } from "../../core/test/harness/night.ts";
import { settled, whole } from "./harness/clock.ts";
import * as LiveRelay from "./harness/liveRelay.ts";
import * as Payments from "./harness/payments.ts";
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
  const live = yield* LiveRelay.make;
  const { ask, check, openPhone, sessionWith } = yield* Payments.make(live, seed);
  let phone: Effect.Success<typeof openPhone> | undefined = yield* openPhone;
  const openPage = yield* Side.make(live, sessionWith(phone.is));
  let page: Effect.Success<typeof openPage> | undefined = yield* openPage;
  const ids = { page: page.id, phone: phone.id };

  const said = [`seed ${seed}`];
  for (let left = 40; left > 0; left--) {
    const step = STEPS[next(STEPS.length)]!;
    said.push(step);
    if (step === "pay" && page !== undefined) yield* ask(page.is);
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
  yield* check(said);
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
