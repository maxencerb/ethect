import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { cases, isNight, random } from "../../core/test/harness/night.ts";
import { settled, whole } from "./harness/clock.ts";
import * as LiveRelay from "./harness/liveRelay.ts";
import * as Payments from "./harness/payments.ts";
import * as Tabs from "./harness/tabs.ts";

// Up to four tabs of an app ask a phone for payments. One of them has the socket, and speaks for all, while
// tabs are opened, closed and killed, in any order. What holds for one page holds for each tab: see
// `sequences.test.ts`. With an odd seed the network and the phone are lost and found too. With an even one the
// relay drops connections and answers late at the most, and a tab that is still open has the hash of each
// payment that was made for it.
// A failure says its seed and its steps: `NIGHT=1 SEED=17 vp test run test/tabs.test.ts` runs it alone.

const only = process.env["SEED"];
const seeds = Array.from({ length: cases({ day: 1, night: 80 }) }, (_, seed) => seed);

/** Each step, as many times as it is to come. */
const TABS = `pay pay pay pay open open open open open close close kill kill
  drop drop mute unmute unmute short short short second second half minutes`.split(/\s+/);
const LOSSES = `losePage losePage findPage findPage losePhone findPhone findPhone
  closePhone killPhone openPhone openPhone openPhone`.split(/\s+/);

/**
 * Lets the time pass, and what the tabs say to each other with it. Their channel is of the platform, and a
 * first tab that says nothing for 3 seconds is taken for a dead one: the clock makes no longer leap.
 */
const pass = (minutes: number) =>
  Effect.forEach(
    Array.from({ length: minutes * 24 }),
    () => Effect.andThen(TestClock.adjust("2500 millis"), settled),
    { discard: true },
  );

const run = Effect.fnUntraced(function* (seed: number) {
  const isWell = seed % 2 === 0;
  const steps = isWell ? TABS : [...TABS, ...LOSSES];
  const next = random(seed);
  const live = yield* LiveRelay.make;
  const { ask, check, openPhone, sessionWith } = yield* Payments.make(live, seed);
  let phone: Effect.Success<typeof openPhone> | undefined = yield* openPhone;
  const openTab = yield* Tabs.make(live, sessionWith(phone.is));
  const first = yield* openTab;
  const tabs = [first];
  const ids = { page: first.id, phone: phone.id };
  /** The tab that asked for each payment. */
  const askers = new Map<number, typeof first>();

  const said = [`seed ${seed}`];
  for (let left = 45; left > 0; left--) {
    const step = steps[next(steps.length)]!;
    const at = next(Math.max(tabs.length, 1));
    const tab = tabs[at];
    const isOfTab = tab !== undefined && ["pay", "close", "kill"].includes(step);
    said.push(isOfTab ? `${step} ${tab.name}` : step);
    if (step === "pay" && tab !== undefined) askers.set(yield* ask(tab.is), tab);
    if (step === "open" && tabs.length < 4) tabs.push(yield* openTab);
    if (step === "close" && tab !== undefined) yield* tabs.splice(at, 1)[0]!.close;
    if (step === "kill" && tab !== undefined) yield* tabs.splice(at, 1)[0]!.kill;
    if (step === "losePage") live.lose(ids.page);
    if (step === "losePhone") live.lose(ids.phone);
    if (step === "findPage") live.away.delete(ids.page);
    if (step === "findPhone") live.away.delete(ids.phone);
    if (step === "drop") live.drop();
    if (step === "mute") live.unanswered.add("irn_publish");
    if (step === "unmute") live.unanswered.clear();
    if (step === "closePhone" && phone !== undefined) phone = yield* phone.close;
    if (step === "killPhone" && phone !== undefined) phone = yield* phone.kill;
    if (step === "openPhone") phone ??= yield* openPhone;
    if (step === "short") yield* TestClock.adjust("100 millis");
    if (step === "second") yield* TestClock.adjust("1 second");
    if (step === "half") yield* pass(0.5);
    if (step === "minutes") yield* pass(1 + next(4));
    // at times the next step comes before the tabs heard of this one
    if (next(4) !== 0) yield* settled;
  }

  // All is well again, for longer than the 15 minutes that a request holds.
  live.away.clear();
  live.unanswered.clear();
  phone ??= yield* openPhone;
  if (tabs.length === 0) tabs.push(yield* openTab);
  yield* pass(17);
  const doubts = yield* check(said);
  if (!isWell) return;
  const open = doubts.filter((payment) => tabs.includes(askers.get(payment)!));
  assert.deepStrictEqual(open, [], `made, and an open tab is not told: ${said.join(", ")}`);
});

describe("payments from several tabs, whatever happens, in any order", () => {
  for (const seed of only === undefined ? seeds : [Number(only)]) {
    it.effect.runIf(isNight)(
      `each is made once at the most, and its tab is told: seed ${seed}`,
      () => whole(Effect.scoped(run(seed))),
      60_000,
    );
  }
});
