/**
 * Payments that a page asks a phone for, over a live relay: the person who makes them, and what the page
 * may be told of each. What the person does comes from a seed, whatever the order of what happens.
 */
import { assert } from "@effect/vitest";
import { Effect, Fiber, Result, Stream } from "effect";
import type * as KeyValueStore from "effect/persistence/KeyValueStore";
import { random } from "../../../core/test/harness/night.ts";
import type { WalletConnect } from "../../src/index.ts";
import type { Relay } from "../../src/relay.ts";
import type { Wallet } from "../../src/wallet.ts";
import { chains, start } from "./app.ts";
import { requested, type Rejection } from "./ask.ts";
import type { LiveRelay } from "./liveRelay.ts";
import * as Phone from "./phone.ts";
import * as Side from "./side.ts";

export const make = Effect.fnUntraced(function* (live: LiveRelay, seed: number) {
  const outer = yield* Effect.scope;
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

  /** Opens the phone, in the hands of its person. */
  const openPhone = yield* Side.make(live, (relay, store, isDead) =>
    Effect.tap(Phone.open(relay, store), ({ requests }) =>
      requests.pipe(
        Stream.runForEach((request) => Effect.forkScoped(answer(request, isDead))),
        Effect.forkScoped({ startImmediately: true }),
      ),
    ),
  );

  /** The session of a page that starts: the one it kept, or a new one with this wallet the first time. */
  const sessionWith = ({ pair, proposals }: Wallet.Wallet["Service"]) =>
    Effect.fnUntraced(function* (
      relay: Relay.Relay["Service"],
      store: KeyValueStore.KeyValueStore,
    ) {
      const service = yield* start(relay, store);
      const [session] = yield* service.sessions;
      if (session !== undefined) return session;
      const { approval, uri } = yield* service.connect({ chains });
      const approving = yield* Effect.forkChild(approval);
      yield* pair(uri);
      const { approve } = yield* Phone.next(proposals);
      yield* approve({ chains, accounts: [Phone.alice] });
      return yield* Fiber.join(approving);
    });

  /** Asks for the next payment, which is worth its number, and gives this number. */
  const ask = Effect.fnUntraced(function* (session: WalletConnect.Session) {
    const payment = asked.length + 1;
    const value = `0x${payment.toString(16)}`;
    const params = [{ from: Phone.alice, to: Phone.bob, value }];
    const asking = requested(session, { method: "eth_sendTransaction", params });
    asked.push(yield* Effect.forkIn(Effect.result(asking), outer, { startImmediately: true }));
    return payment;
  });

  /**
   * Each was made once at the most, and the page was told: the hash of one that was made, a failure that
   * says that it was not, or one that says that it may have been. What fails says the steps.
   *
   * It gives the payments that were made, and that the page is in doubt about.
   */
  const check = Effect.fnUntraced(function* (steps: ReadonlyArray<string>) {
    const doubts: Array<number> = [];
    for (const [index, fiber] of asked.entries()) {
      const payment = index + 1;
      const times = made.get(payment) ?? 0;
      const after = `payment ${payment}, made ${times} times, after ${steps.join(", ")}`;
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
      if (times === 1) doubts.push(payment);
    }
    return doubts;
  });

  return { openPhone, sessionWith, ask, check };
});
