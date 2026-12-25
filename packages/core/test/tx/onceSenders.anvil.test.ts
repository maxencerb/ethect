import { assert } from "@effect/vitest";
import { Effect, Layer, type Scope } from "effect";
import { Bundler } from "../../src/erc4337.ts";
import { type Call, type Eip1193, Signer, type Transport, Tx, Wallets } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { Safe, SafeApp, SafeQueue } from "../../src/safe.ts";
import { type AnvilNode, TestBundler, TestSafe, TestWallet } from "../../src/testing.ts";
import { between, Mine, setup } from "../erc4337/kit.ts";
import { hurriedAnvil } from "../harness/anvil.ts";
import * as Safes from "../harness/safes.ts";
import { alice, bob, carol, nobody, signerOf } from "../safe/owners.ts";
import { eventually, quickly } from "./kit.ts";

// A program that pays under a key and is killed, just before its payment leaves and just after, for
// each kind of sender. The next one knows the store alone. What it says is in the table, and the
// money is counted on the chain. `onceKilled` has a key of the program, at each of its steps.

const key = "payout-7";
const one: ReadonlyArray<Call.Encoded> = [{ to: nobody, data: "0x", value: 7n }];
const two: ReadonlyArray<Call.Encoded> = [
  { to: nobody, data: "0x", value: 3n },
  { to: nobody, data: "0x", value: 4n },
];

type Moment = "before" | "after";
/** Passed just before a payment leaves, and just after. */
type Gate = (moment: Moment) => Effect.Effect<void>;
const open: Gate = () => Effect.void;

/** What is asked of a service, between the two. */
const passing =
  (gate: Gate) =>
  <A, E, R>(asked: Effect.Effect<A, E, R>) =>
    Effect.andThen(gate("before"), asked).pipe(Effect.tap(() => gate("after")));

/** The wallet lives on when the program is killed. */
const walletOf = (provider: Eip1193.Provider, gate: Gate) =>
  Signer.wallet({
    on: (event, listener) => provider.on(event, listener),
    removeListener: (event, listener) => provider.removeListener(event, listener),
    request: (request) =>
      ["eth_sendTransaction", "wallet_sendCalls"].includes(request.method)
        ? Effect.runPromise(passing(gate)(Effect.promise(() => provider.request(request))))
        : provider.request(request),
  });

const extension = (atomic: "supported" | "unsupported") =>
  Effect.map(TestWallet.make({ accounts: [alice.address], atomic }), ({ provider }) => ({
    signer: (gate: Gate) => walletOf(provider, gate),
  }));

/** The other owner of a Safe of two signs what waits, and executes it. */
const executed = Effect.fnUntraced(function* (safe: Safe.Transaction["safe"]) {
  for (const waiting of yield* Safe.waiting(safe)) {
    const signed = yield* Effect.provide(Safe.sign(waiting), signerOf(bob));
    const pending = yield* Effect.provide(Safe.execute(signed), signerOf(carol));
    yield* Effect.provide(quickly(Tx.wait(pending)), signerOf(carol));
  }
});

/** A signer of a program that asks a service, which keeps the keys. */
const custodian = (gate: Gate) =>
  Layer.effect(Signer.Sender)(
    Effect.map(Effect.context<Transport.Transport>(), (node) =>
      Signer.Sender.of({
        accounts: Effect.succeed([alice.address]),
        capabilities: () => Effect.succeed({ atomic: "unsupported", unattended: true, all: {} }),
        status: () => Effect.die("It gives no handle"),
        replace: () => Effect.die("It replaces nothing"),
        signTransaction: () => Effect.die("It signs nothing that it does not send"),
        submit: ({ calls: [call], chainId, from }) =>
          passing(gate)(Eth.sendTransaction({ from, ...call! } as never)).pipe(
            Effect.map(
              (hash) => ({ _tag: "Transactions", hashes: [hash], from, chainId }) as const,
            ),
            Effect.orDie,
            Effect.provideContext(node),
          ),
      }),
    ),
  );

type Around =
  | Transport.Transport
  | Call.Reader
  | AnvilNode.AnvilNode
  | Bundler.Bundler
  | SafeQueue.SafeQueue;

interface Row {
  readonly calls: ReadonlyArray<Call.Encoded>;
  readonly made: Effect.Effect<
    {
      readonly signer: (gate: Gate) => Layer.Layer<Signer.Sender, unknown, Around>;
      /** What the others do, who have a word to say before it is paid. */
      readonly others?: Effect.Effect<void, unknown, Around>;
    },
    unknown,
    Around | Scope.Scope
  >;
  readonly before: string;
  readonly after: string;
}

/**
 * What the next program says of a payment that was cut before it left, and after. Nothing is ever
 * paid twice, and a handle in what it says is of the sender: somebody can look for it there.
 */
const senders: Readonly<Record<string, Row>> = {
  "a wallet": {
    calls: one,
    made: extension("unsupported"),
    before: "Unanswered",
    after: "Unanswered",
  },
  "a wallet that takes a batch": {
    calls: two,
    made: extension("supported"),
    before: "UnknownBatch eip5792",
    after: "receipts",
  },
  "a Safe of one owner": {
    calls: one,
    made: Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: [alice.address] });
      const { signer } = yield* extension("unsupported");
      return { signer: (gate: Gate) => Layer.provide(Safe.signer(safe), signer(gate)) };
    }),
    before: "TimedOut safe",
    after: "receipts",
  },
  "a Safe of two owners": {
    calls: two,
    made: Effect.gen(function* () {
      const owners = [alice.address, bob.address];
      const { safe } = yield* Safes.make({ owners, threshold: 2 });
      const queue = (gate: Gate) =>
        Layer.effect(SafeQueue.SafeQueue)(
          Effect.map(SafeQueue.SafeQueue, (queue) => ({
            ...queue,
            put: (entry: SafeQueue.Entry) => passing(gate)(queue.put(entry)),
          })),
        );
      return {
        signer: (gate: Gate) =>
          Safe.signer(safe).pipe(Layer.provide(signerOf(alice)), Layer.provide(queue(gate))),
        others: executed(safe),
      };
    }),
    before: "TimedOut safe",
    after: "TimedOut safe",
  },
  "a page in a Safe, loaded again": {
    calls: one,
    made: Effect.gen(function* () {
      const page = yield* TestSafe.make();
      yield* Anvil.setBalance(page.address, 10n ** 18n);
      const provider = Effect.gen(function* () {
        const [wallet] = yield* (yield* Wallets.Wallets).get;
        return yield* wallet!.provider;
      });
      return {
        signer: (gate: Gate) =>
          Layer.unwrap(Effect.map(provider, (provider) => walletOf(provider, gate))).pipe(
            Layer.provide(SafeApp.wallets),
            Layer.provide(page.layer),
          ),
      };
    }),
    before: "TimedOut eip5792",
    // Safe{Wallet} knows the payment by a hash that this page never heard
    after: "TimedOut eip5792",
  },
  "a smart account": {
    calls: two,
    made: Effect.gen(function* () {
      yield* setup;
      const bundler = (gate: Gate) =>
        Layer.effect(Bundler.Bundler)(
          between(
            (request) => (method, params) =>
              method === "eth_sendUserOperation"
                ? passing(gate)(request(method, params))
                : request(method, params),
          )(Bundler.Bundler),
        );
      const signer = (gate: Gate) => Layer.provide(Mine(), bundler(gate));
      const me = yield* Effect.provide(Signer.address, signer(open));
      yield* Anvil.setBalance(me, 10n ** 18n);
      return { signer };
    }),
    before: "TimedOut erc4337",
    after: "receipts",
  },
  "a signer of a program": {
    calls: one,
    made: Effect.succeed({ signer: custodian }),
    before: "Unanswered",
    after: "Unanswered",
  },
};

hurriedAnvil("Tx.sendOnce, killed as its payment leaves", (it) => {
  for (const [name, { calls, made, ...said }] of Object.entries(senders)) {
    for (const moment of ["before", "after"] as const) {
      it.effect(`${name}: ${moment}`, () =>
        Effect.gen(function* () {
          const { signer, others = Effect.void } = yield* made;
          const rows = new Map<string, string>();
          const Table = Tx.Once.make({
            claim: (key, text) =>
              Effect.sync(() => {
                const there = rows.get(key);
                if (there === undefined) rows.set(key, text);
                return there;
              }),
            swap: (key, was, text) =>
              Effect.sync(() => {
                if (rows.get(key) !== was) return false;
                if (text === undefined) rows.delete(key);
                else rows.set(key, text);
                return true;
              }),
          });
          const paid = Eth.getBalance(nobody);
          const run = (gate: Gate, timeout: "10 seconds" | "500 millis") =>
            Tx.sendOnce(calls, { key, timeout }).pipe(
              quickly,
              Effect.match({
                onSuccess: () => "receipts",
                onFailure: (error) =>
                  error._tag === "TxLost"
                    ? [
                        error.reason._tag,
                        ...(error.pending?._tag === "Handle" ? [error.pending.kind] : []),
                      ].join(" ")
                    : `${error._tag}: ${error.message}`,
              }),
              Effect.provide(signer(gate), { local: true }),
              Effect.provide(Table),
            );
          const next = (expected: string) =>
            run(open, expected.startsWith("TimedOut") ? "500 millis" : "10 seconds");

          let isKilled = false;
          yield* Effect.forkDetach(
            run((now) => {
              isKilled ||= now === moment;
              return isKilled ? Effect.never : Effect.void;
            }, "10 seconds"),
          );
          yield* eventually(() => isKilled);
          assert.strictEqual(yield* next(said[moment]), said[moment]);
          if (moment === "before") {
            assert.strictEqual(yield* paid, 0n);
            // somebody looked, and it is not there
            yield* Effect.provide(Tx.forget(key), Table);
            yield* run(open, others === Effect.void ? "10 seconds" : "500 millis");
          }
          yield* others;
          assert.strictEqual(yield* paid, 7n);
          const last = moment === "before" || others !== Effect.void ? "receipts" : said.after;
          assert.strictEqual(yield* next(last), last);
          assert.strictEqual(yield* paid, 7n);
        }).pipe(Effect.scoped, Effect.provide(Layer.merge(SafeQueue.memory, TestBundler.layer()))),
      );
    }
  }
});
