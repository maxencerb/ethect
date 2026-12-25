import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Exit, Fiber, Result } from "effect";
import { TestClock } from "effect/testing";
import { type Call, type Eip1193, type Hash, Signer, Transport, Tx } from "../../src/index.ts";
import * as MockPool from "../harness/mockPool.ts";
import { alice, bob, pay } from "../signer/local/kit.ts";

// A page that pays with a wallet, left at each of its steps: before and after each request to the
// node and the wallet, and each write of its store. Its person answers the prompt afterwards. The next
// page finds the store and the wallet as they are, and the money is counted in the wallet.

const key = "invoice-7";
const reverted = { code: 3, message: "execution reverted", data: "0x" };
const refused = { code: 4001, message: "User rejected the request" };

/** What a person says to a prompt: a refusal, or that the wallet sends it. */
type Said = "yes" | typeof reverted | typeof refused;

type Gate = (step: string) => Effect.Effect<void>;

/** A person with one wallet, one node and one browser, and as many pages as they open. */
const person = (calls: ReadonlyArray<Call.Encoded>) => {
  const node = MockPool.make();
  const rows = new Map<string, string>();
  const prompts: Array<Deferred.Deferred<Said>> = [];
  const batches = new Map<string, Hash.Hash>();
  let paid = 0;
  const send = Effect.gen(function* () {
    const prompt = Deferred.makeUnsafe<Said>();
    prompts.push(prompt);
    const said = yield* Deferred.await(prompt);
    if (said !== "yes") return yield* Effect.fail(said);
    const hash = `0x${(++paid).toString(16).padStart(64, "c")}` as Hash.Hash;
    node.include(hash);
    return hash;
  });
  const receiptOf = (hash: Hash.Hash) => ({
    logs: [],
    status: "0x1",
    blockHash: `0x${"0".repeat(64)}`,
    blockNumber: "0x1",
    gasUsed: "0x5208",
    transactionHash: hash,
  });
  const asked = (method: string, params: ReadonlyArray<any>): Effect.Effect<unknown, unknown> => {
    switch (method) {
      case "eth_accounts":
      case "eth_requestAccounts":
        return Effect.succeed([alice.address]);
      case "eth_chainId":
        return Effect.succeed("0x7a69");
      case "wallet_getCapabilities":
        return Effect.succeed({ "0x7a69": { atomic: { status: "supported" } } });
      case "eth_sendTransaction":
        return send;
      case "wallet_sendCalls": {
        const [{ id }] = params;
        return Effect.map(send, (hash) => (batches.set(id, hash), { id }));
      }
      case "wallet_getCallsStatus": {
        const hash = batches.get(params[0]);
        return hash === undefined
          ? Effect.fail({ code: 5730, message: "Unknown bundle id" })
          : Effect.succeed({
              version: "2.0.0",
              id: params[0],
              chainId: "0x7a69",
              atomic: true,
              status: 200,
              receipts: [receiptOf(hash)],
            });
      }
      default:
        return Effect.fail({ code: 4200, message: `No ${method} here` });
    }
  };
  /** A page: its connection to the wallet and to the store, with a gate before and after each step. */
  const page = (gate: Gate = () => Effect.void) => {
    const passing =
      (what: string) =>
      <A, E, R>(step: Effect.Effect<A, E, R>) =>
        Effect.andThen(gate(`before ${what}`), step).pipe(
          Effect.tap(() => gate(`after ${what}`)),
          Effect.tapError(() => gate(`after ${what}`)),
        );
    const provider: Eip1193.Provider = {
      on: () => {},
      removeListener: () => {},
      request: ({ method, params }) =>
        Effect.runPromise(
          Effect.result(passing(method)(asked(method, (params ?? []) as ReadonlyArray<any>))),
        ).then((answer) =>
          Result.isSuccess(answer) ? answer.success : Promise.reject(answer.failure),
        ),
    };
    const Table = Tx.Once.make({
      claim: (key, text) =>
        Effect.sync(() => {
          const there = rows.get(key);
          if (there === undefined) rows.set(key, text);
          return there;
        }).pipe(passing("claim")),
      swap: (key, was, text) =>
        Effect.sync(() => {
          if (rows.get(key) !== was) return false;
          if (text === undefined) rows.delete(key);
          else rows.set(key, text);
          return true;
        }).pipe(passing("swap")),
    });
    return Tx.sendOnce(calls, { key }).pipe(
      Effect.provide([Signer.wallet(provider), Table], { local: true }),
      Effect.updateService(Transport.Transport, (transport) => ({
        ...transport,
        request: (method, params) => passing(method)(transport.request(method, params)),
      })),
      node.provide,
    );
  };
  return { node, prompts, page, paid: () => paid };
};

/** Lets promises and fibers run. */
const settle = Effect.gen(function* () {
  for (let turn = 0; turn < 40; turn++) yield* Effect.promise(() => Promise.resolve());
  yield* TestClock.adjust("10 millis");
  for (let turn = 0; turn < 40; turn++) yield* Effect.promise(() => Promise.resolve());
});

const payments = {
  "one call": [pay(bob.address)],
  "a batch": [pay(bob.address), pay(bob.address, 2n)],
};

describe("Tx.sendOnce with a wallet, left at each step", () => {
  for (const [name, calls] of Object.entries(payments)) {
    for (const [what, answer] of Object.entries({
      yes: "yes" as const,
      no: refused,
      "it would revert": reverted,
    })) {
      it.effect(`${name}, and then: ${what}`, () =>
        Effect.gen(function* () {
          const met: Array<string> = [];
          for (let at = 0; ; at++) {
            const { node, prompts, page, paid } = person(calls);
            const steps: Array<string> = [];
            const reached = Deferred.makeUnsafe<void>();
            const isLeft = Deferred.makeUnsafe<void>();
            // the step it is left at goes on once the page is gone
            const gate: Gate = (step) =>
              Effect.suspend(() => {
                if (steps.push(step) !== at + 1) return Effect.void;
                Deferred.doneUnsafe(reached, Exit.void);
                return Deferred.await(isLeft);
              });
            const first = yield* Effect.forkDetach(page(gate));
            yield* settle;
            for (let turn = 0; turn < 5 && !Deferred.isDoneUnsafe(reached); turn++) {
              // the person answers in time when the step comes after it
              if (prompts[0] !== undefined) yield* Deferred.succeed(prompts[0], answer);
              yield* settle;
              // a store has ten seconds for a write
              if (Deferred.isDoneUnsafe(reached)) break;
              yield* TestClock.adjust("10 seconds");
              node.mine();
              yield* settle;
            }
            if (!Deferred.isDoneUnsafe(reached)) break;
            const leaving = yield* Effect.forkDetach(Fiber.interrupt(first));
            yield* settle;
            yield* Deferred.succeed(isLeft, undefined);
            yield* Fiber.join(leaving);
            yield* settle;
            const where = `left ${steps[at]} (${at})`;
            met.push(steps[at]!);
            const [prompt] = prompts;
            if (prompt !== undefined) yield* Deferred.succeed(prompt, answer);
            yield* settle;
            // a second page, whose person says yes
            const next = yield* Effect.forkDetach(Effect.exit(page()));
            for (let turn = 0; turn < 60 && next.pollUnsafe() === undefined; turn++) {
              yield* settle;
              for (const prompt of prompts) yield* Deferred.succeed(prompt, "yes");
              yield* settle;
              yield* TestClock.adjust("10 seconds");
              node.mine();
              yield* settle;
            }
            const exit = yield* Fiber.join(next);
            assert.isTrue(Exit.isSuccess(exit), where);
            assert.strictEqual(paid(), 1, where);
          }
          assert.include(met, "before claim");
          assert.include(
            met,
            `after ${calls.length === 1 ? "eth_sendTransaction" : "wallet_sendCalls"}`,
          );
        }),
      );
    }
  }
});
