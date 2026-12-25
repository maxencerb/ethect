import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Signer, Transport, Tx } from "../../src/index.ts";
import { type Left, Limit, type Listener, muted } from "../../src/internal/limit.ts";
import { Safe, SafeQueue } from "../../src/safe.ts";
import { TestSigner } from "../../src/testing.ts";
import { submitting, together } from "../../src/tx/submit.ts";
import { Batching, chain as delegates } from "../delegation/kit.ts";
import * as Smart from "../erc4337/kit.ts";
import { anvil } from "../harness/anvil.ts";
import * as Safes from "../harness/safes.ts";
import * as Owners from "../safe/owners.ts";
import { Alice, bob, carol, keyOf, pay } from "../signer/local/kit.ts";
import { quickly } from "./kit.ts";

// What each signer says of a send just before it leaves: it is what a time limit fails with.

type Request = Transport.Transport["Service"]["request"];

const sends = ["eth_sendRawTransaction", "eth_sendTransaction", "eth_sendUserOperation"];

/** Submits, and gives the pending with what was said, and what left, in order. */
const listened = (calls: ReadonlyArray<Tx.Sendable>, atomic?: false) =>
  Effect.gen(function* () {
    const said: Array<Left | "it leaves"> = [];
    const recording =
      (request: Request): Request =>
      (method, params) => {
        if (sends.includes(method)) said.push("it leaves");
        return request(method, params);
      };
    const listener: Listener = {
      isOver: () => false,
      leaves: (left) => said.push(left) > 0,
      mined: () => {},
      within: () => muted(listener),
    };
    const step = yield* together(calls, {});
    const pending = yield* submitting({ ...step, ...(atomic === false && { atomic }) }, {}).pipe(
      Effect.provideService(Limit, listener),
      Smart.betweenNode(recording),
    );
    return { said, pending };
  });

/** Nothing is said to have left until it is named, and it is named as its pending does. */
const named = ({ said, pending }: Effect.Success<ReturnType<typeof listened>>) => {
  const leaves = said.indexOf("it leaves");
  assert.isAbove(leaves, 0);
  assert.deepStrictEqual(said[leaves - 1], pending);
};

const calls = [pay(bob.address, 1n), pay(bob.address, 2n)] as const;
const one = [pay(bob.address, 1n)] as const;

anvil("What a signer says before it sends", (it) => {
  it.effect("a key: the transactions so far, and the one that leaves", () =>
    Effect.gen(function* () {
      const { said, pending } = yield* listened(calls, false);
      const left = said.flatMap((each, index) => (each === "it leaves" ? [said[index - 1]] : []));
      assert.deepStrictEqual(
        left.map((each) => (each as Tx.Transactions).hashes.length),
        [1, 2],
      );
      assert.deepStrictEqual(left[1], pending);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("several keys: what the key that holds the account says", () =>
    Effect.gen(function* () {
      named(yield* listened(one));
    }).pipe(Effect.provide(Signer.all([Alice, Signer.privateKey(keyOf(carol))])), quickly),
  );

  it.effect("a key that batches: one transaction for all the calls", () =>
    Effect.gen(function* () {
      yield* delegates;
      named(yield* listened(calls));
      named(yield* listened(calls));
    }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect("a Safe that is executed at once: its handle, with the transaction", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: [Owners.alice.address, Owners.bob.address] });
      named(yield* listened(calls).pipe(Effect.provide(Owners.safeOf(safe, Owners.alice))));
    }).pipe(quickly, Effect.provide(SafeQueue.memory)),
  );

  it.effect("a Safe that needs another owner: its handle, before the queue has it", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({
        owners: [Owners.alice.address, Owners.bob.address],
        threshold: 2,
      });
      const { said, pending } = yield* listened(one).pipe(
        Effect.provide(Owners.safeOf(safe, Owners.alice)),
      );
      // what `Tx.submit` says once it has the answer is the last one
      const [before] = said.slice(-2);
      assert.strictEqual((before as Tx.Handle).id, (pending as Tx.Handle).id);
      assert.isDefined(yield* Safe.status(before as Tx.Handle));
    }).pipe(quickly, Effect.provide(SafeQueue.memory)),
  );

  it.effect("a smart account: the handle of its operation", () =>
    Effect.gen(function* () {
      yield* Smart.setup;
      yield* Effect.gen(function* () {
        yield* Smart.funded;
        const { said, pending } = yield* listened(calls);
        const before = said[said.lastIndexOf(pending) - 1];
        assert.deepStrictEqual(before, pending);
      }).pipe(Effect.provide(Smart.Owned()));
    }).pipe(quickly),
  );

  it.effect("an account of the node: something with no name, then its hash", () =>
    Effect.gen(function* () {
      const { said, pending } = yield* listened(one);
      const leaves = said.indexOf("it leaves");
      assert.strictEqual(said[leaves - 1], "unnamed");
      assert.deepStrictEqual(said[leaves + 1], pending);
    }).pipe(Effect.provide(TestSigner.layer()), quickly),
  );
});
