import { assert } from "@effect/vitest";
import {
  Cause,
  Context,
  Deferred,
  type Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Result,
  type Scope,
} from "effect";
import { Bundler } from "../../src/erc4337.ts";
import {
  type Call,
  type Eip1193,
  RpcError,
  Signer,
  type Transport,
  TransportError,
  Tx,
  Wallets,
} from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { Safe, SafeApp, SafeQueue } from "../../src/safe.ts";
import { type AnvilNode, TestBundler, TestSafe, TestWallet } from "../../src/testing.ts";
import { Batching, deployed } from "../delegation/kit.ts";
import { between, betweenNode, Mine, setup } from "../erc4337/kit.ts";
import { hurriedAnvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Safes from "../harness/safes.ts";
import { alice, bob, carol, nobody, signerOf } from "../safe/owners.ts";
import { aLook, eventually, quickly } from "./kit.ts";

// A payment under a key, from each kind of sender. The program is killed just before the payment leaves
// and just after, or it is interrupted at each request it makes. Or its person answers the prompt of a
// wallet once nobody waits for it any more. The next one knows the store alone. What it says is in the
// table, and the money is counted on the chain. A new sender is a new row.

const key = "payout-7";
const one: ReadonlyArray<Call.Encoded> = [{ to: nobody, data: "0x", value: 7n }];
const two: ReadonlyArray<Call.Encoded> = [
  { to: nobody, data: "0x", value: 3n },
  { to: nobody, data: "0x", value: 4n },
];

type Moment = "before" | "after";
/** Passed before and after each thing a program asks. One of them is the payment, which leaves with it. */
type Gate = (moment: Moment, isPayment: boolean, method?: string) => Effect.Effect<void>;
const open: Gate = () => Effect.void;

/** What is asked of a service, between the two. */
const passing =
  (gate: Gate, isPayment: boolean, method?: string) =>
  <A, E, R>(asked: Effect.Effect<A, E, R>) =>
    Effect.andThen(gate("before", isPayment, method), asked).pipe(
      Effect.tap(() => gate("after", isPayment, method)),
    );

/** The wallet lives on when the program is killed. */
const walletOf = (provider: Eip1193.Provider, gate: Gate) =>
  Signer.wallet({
    on: (event, listener) => provider.on(event, listener),
    removeListener: (event, listener) => provider.removeListener(event, listener),
    request: (request) => {
      const isPayment = ["eth_sendTransaction", "wallet_sendCalls"].includes(request.method);
      const asked = Effect.tryPromise({
        try: () => provider.request(request),
        catch: (error) => error,
      });
      return Effect.runPromise(Effect.result(passing(gate, isPayment)(asked))).then((answer) =>
        Result.isSuccess(answer) ? answer.success : Promise.reject(answer.failure),
      );
    },
  });

/** What the person says to each prompt of their wallet. */
const Person = Context.Reference<Effect.Effect<boolean>>("test/Person", {
  defaultValue: () => Effect.succeed(true),
});

const extension = Effect.fnUntraced(function* (atomic: "supported" | "unsupported") {
  const person = yield* Person;
  const accounts = [alice.address];
  const { provider } = yield* TestWallet.make({
    accounts,
    permitted: true,
    atomic,
    approve: () => person,
  });
  return { signer: (gate: Gate) => walletOf(provider, gate) };
});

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
          passing(
            gate,
            true,
          )(Eth.sendTransaction({ from, ...call! } as never)).pipe(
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
  /** What a wallet asks its person to send, who may answer late: this payment, or one that runs it. */
  readonly prompt?: "its own" | "another";
}

/**
 * What the next program says of a payment that was cut before it left, and after. Nothing is ever
 * paid twice, and a handle in what it says is of the sender: somebody can look for it there.
 */
const senders: Readonly<Record<string, Row>> = {
  "a key": {
    calls: one,
    made: Effect.succeed({ signer: () => signerOf(alice) }),
    before: "receipts",
    after: "receipts",
  },
  "a key that batches": {
    calls: two,
    made: Effect.as(deployed, { signer: () => Batching }),
    before: "receipts",
    after: "receipts",
  },
  "a wallet": {
    calls: one,
    made: extension("unsupported"),
    before: "Unanswered",
    after: "Unanswered",
    prompt: "its own",
  },
  "a wallet that takes a batch": {
    calls: two,
    made: extension("supported"),
    before: "UnknownBatch eip5792",
    after: "receipts",
    prompt: "its own",
  },
  "a Safe of one owner, a key": {
    calls: two,
    made: Effect.map(Safes.make({ owners: [alice.address] }), ({ safe }) => ({
      signer: () => Layer.provide(Safe.signer(safe), signerOf(alice)),
    })),
    before: "TimedOut safe",
    after: "receipts",
  },
  "a Safe of one owner, a wallet": {
    calls: one,
    made: Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: [alice.address] });
      const { signer } = yield* extension("unsupported");
      return { signer: (gate: Gate) => Layer.provide(Safe.signer(safe), signer(gate)) };
    }),
    before: "TimedOut safe",
    after: "receipts",
    prompt: "another",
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
            put: (entry: SafeQueue.Entry) =>
              passing(
                gate,
                true,
              )(queue.put(entry)).pipe(
                // what a queue says of a request that went wrong
                Effect.mapError(({ message }) => {
                  const reason = { _tag: "Unavailable" } as const;
                  const mayHaveIt = message.includes("was lost");
                  return new SafeQueue.Error({ reason, message, mayHaveIt });
                }),
              ),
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
              passing(gate, method === "eth_sendUserOperation")(request(method, params)),
          )(Bundler.Bundler),
        );
      const signer = (gate: Gate) => Layer.provide(Mine(), bundler(gate));
      const me = yield* Effect.provide(Signer.address, signer(open));
      yield* Anvil.setBalance(me, 10n ** 18n);
      return { signer };
    }),
    before: "receipts",
    after: "receipts",
  },
  "a signer of a program": {
    calls: one,
    made: Effect.succeed({ signer: custodian }),
    before: "Unanswered",
    after: "Unanswered",
  },
};

/** What a program is, whoever sends: a table that outlives it, and what it says of its payment. */
const programs = Effect.fnUntraced(function* ({ calls, made }: Row) {
  const { signer, others } = yield* made;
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
  const run = (gate: Gate, timeout: Duration.Input) =>
    Tx.sendOnce(calls, { key, timeout }).pipe(
      quickly,
      Effect.tapError((error) =>
        Effect.sync(() => {
          // what is not sent leaves nothing under the key, and what may be is never said not to be
          const isFree = rows.get(key) === undefined;
          assert.strictEqual(Tx.isUnsent(error), isFree && !Tx.isOutcome(error), error.message);
        }),
      ),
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
      betweenNode(
        (request) => (method, params) =>
          passing(gate, method === "eth_sendRawTransaction")(request(method, params)),
      ),
    );
  return {
    run,
    rows,
    paid: Eth.getBalance(nobody),
    forget: Effect.provide(Tx.forget(key), Table),
    others,
    /** The next program. It has a short limit only where nothing else would end it. */
    next: (...expected: ReadonlyArray<string>) =>
      !expected.some((one) => one.startsWith("TimedOut"))
        ? Effect.gen(function* () {
            const running = yield* Effect.forkChild(run(open, "10 seconds"));
            while (others !== undefined && running.pollUnsafe() === undefined) {
              yield* others;
              yield* Effect.sleep("20 millis");
            }
            return yield* Fiber.join(running);
          })
        : run(open, "500 millis"),
  };
});

const Around = Layer.merge(SafeQueue.memory, TestBundler.layer());

hurriedAnvil("Tx.sendOnce, killed as its payment leaves", (it) => {
  for (const [name, row] of Object.entries(senders)) {
    for (const moment of ["before", "after"] as const) {
      it.effect(`${name}: ${moment}`, () =>
        Effect.gen(function* () {
          const { forget, next, others, paid, run } = yield* programs(row);
          let isKilled = false;
          yield* Effect.forkDetach(
            run((now, isPayment) => {
              isKilled ||= isPayment && now === moment;
              return isKilled ? Effect.never : Effect.void;
            }, "10 seconds"),
          );
          yield* eventually(() => isKilled);
          const said = row[moment];
          assert.strictEqual(yield* next(said), said);
          if (moment === "before" && said !== "receipts") {
            assert.strictEqual(yield* paid, 0n);
            // somebody looked, and it is not there
            yield* forget;
            assert.strictEqual(yield* next("receipts"), "receipts");
          }
          yield* others ?? Effect.void;
          yield* Chain.allMined;
          assert.strictEqual(yield* paid, 7n);
          const last = moment === "before" || others ? "receipts" : said;
          assert.strictEqual(yield* next(last), last);
          assert.strictEqual(yield* paid, 7n);
        }).pipe(Effect.scoped, Effect.provide(Around)),
      );
    }
  }
});

hurriedAnvil("Tx.sendOnce, interrupted at each request", (it) => {
  for (const [name, row] of Object.entries(senders)) {
    it.effect(name, () =>
      Effect.gen(function* () {
        const { next, others, paid, rows, run } = yield* programs(row);
        /** How many requests a send still makes once its payment is out, as far as this goes. */
        const MORE = 4;
        const met = { nothing: 0, asked: 0 };
        for (let at = 0, last = Infinity; at <= last; at++) {
          rows.clear();
          const before = yield* paid;
          let count = 0;
          let isAsked = false;
          let isCut = false;
          const running = yield* Effect.forkChild(
            run((moment, isPayment) => {
              if (isCut) return Effect.never;
              isAsked ||= isPayment;
              if (isPayment && moment === "after") last = Math.min(last, count + MORE);
              isCut = count++ === at;
              return isCut ? Effect.never : Effect.void;
            }, "10 seconds"),
          );
          yield* eventually(() => isCut || running.pollUnsafe() !== undefined);
          if (!isCut) break;
          yield* Fiber.interrupt(running);

          const where = `cut at ${at}`;
          const may = isAsked ? [row.before, row.after] : ["receipts"];
          const said = yield* next(...may);
          assert.include([...may, "receipts"], said, where);
          yield* others ?? Effect.void;
          const now = (yield* paid) - before;
          assert.isTrue(now === 7n || (now === 0n && said !== "receipts"), `${where}: ${now}`);
          met[isAsked ? "asked" : "nothing"]++;
        }
        // the send of a program's own signer begins with its payment
        const isFirst = name === "a signer of a program";
        assert.isTrue(met.asked > 1 && met.nothing > 0 !== isFirst, JSON.stringify(met));
      }).pipe(Effect.scoped, Effect.provide(Around)),
    );
  }
});

/** What goes wrong with a request, before it is made or once it was. */
const faults = {
  "is not reached": (method: string) =>
    new TransportError.TransportError({
      reason: { _tag: "Unreachable", unsent: true },
      message: `Nobody was there for ${method}`,
    }),
  "does not answer": (method: string) =>
    new TransportError.TransportError({
      reason: { _tag: "ConnectionLost" },
      message: `The answer to ${method} was lost`,
    }),
  refuses: (method: string) =>
    new RpcError.RpcError({
      code: -32000,
      message: `no ${method} for you`,
      reason: { _tag: "InvalidInput" },
    }),
};

hurriedAnvil("Tx.isUnsent, of a send whose requests fail one after the other", (it) => {
  for (const [name, row] of Object.entries(senders)) {
    // what one of a program fails with is its own
    if (name === "a signer of a program") continue;
    for (const [what, fault] of Object.entries(faults)) {
      it.effect(`${name}: one ${what}`, () =>
        Effect.gen(function* () {
          const { signer, others } = yield* row.made;
          const paid = Eth.getBalance(nobody);
          const said = { unsent: 0, other: 0, sent: 0 };
          for (let at = 0, isOver = false; !isOver; at++) {
            const before = yield* paid;
            let count = 0;
            let asked = "";
            const failing: Gate = (moment, _, method = "it") =>
              Effect.suspend((): Effect.Effect<void> => {
                // before it is made, or once it was: the answer is what is lost
                if (moment !== (what === "does not answer" ? "after" : "before"))
                  return Effect.void;
                if (count === at) asked = method;
                return count++ === at ? (Effect.fail(fault(method)) as never) : Effect.void;
              });
            const sending = Tx.send(row.calls, { timeout: "3 seconds" }).pipe(
              quickly,
              Effect.provide(signer(failing), { local: true }),
              betweenNode(
                (request) => (method, params) =>
                  passing(failing, false, method)(request(method, params)),
              ),
              Effect.exit,
            );
            const running = yield* Effect.forkChild(sending);
            while (running.pollUnsafe() === undefined) {
              yield* others ?? Effect.void;
              yield* Effect.sleep("10 millis");
            }
            const exit = yield* Fiber.join(running);
            isOver = count <= at;
            yield* others ?? Effect.void;
            yield* aLook;
            const now = (yield* paid) - before;
            const where = `${at} ${asked}: ${Exit.isFailure(exit) ? Cause.pretty(exit.cause) : ""}`;
            if (Exit.isSuccess(exit)) {
              assert.strictEqual(now, 7n, where);
              said.sent++;
            } else {
              const isUnsent = Tx.isUnsent(Cause.squash(exit.cause));
              if (isUnsent) assert.strictEqual(now, 0n, where);
              said[isUnsent ? "unsent" : "other"]++;
            }
          }
          assert.isAbove(said.unsent, 0);
          // once it is out, a request that fails says nothing of the kind
          assert.isTrue(said.other > 0 || said.sent > 0);
        }).pipe(Effect.scoped, Effect.provide(Around)),
      );
    }
  }
});

hurriedAnvil("Tx.sendOnce, whose person answers once nobody waits", (it) => {
  /** A payment whose call ended with the prompt open. `say` is what the person answers then. */
  const left = Effect.fnUntraced(function* (row: Row, by: "a time limit" | "an interruption") {
    const first = yield* Deferred.make<boolean>();
    let prompts = 0;
    const person = Effect.suspend(() =>
      prompts++ === 0 ? Deferred.await(first) : Effect.succeed(true),
    );
    const program = yield* Effect.provideService(programs(row), Person, person);
    if (by === "a time limit") {
      // on a busy machine the first limits are over before the wallet is asked, and the key is free
      for (let limit = 500; prompts === 0; limit *= 2) {
        const said = yield* program.run(open, limit);
        assert.match(said, prompts === 0 ? /^SignerError/ : /^TimedOut/);
      }
    } else {
      const running = yield* Effect.forkChild(program.run(open, "10 seconds"));
      yield* eventually(() => prompts === 1);
      yield* Fiber.interrupt(running);
    }
    const paying = (before: bigint) =>
      Effect.repeat(program.paid, { until: (now) => now === before + 7n });
    return {
      ...program,
      say: (answer: boolean) => Deferred.succeed(first, answer),
      paying,
      kept: () => program.rows.get(key),
    };
  });

  for (const [name, row] of Object.entries(senders)) {
    if (row.prompt === undefined) continue;
    const isItsOwn = row.prompt === "its own";
    for (const by of ["a time limit", "an interruption"] as const) {
      const check = (
        what: string,
        test: (
          payment: Effect.Success<ReturnType<typeof left>>,
        ) => Effect.Effect<void, unknown, Around>,
      ) =>
        it.effect(`${name}, after ${by}: ${what}`, () =>
          Effect.flatMap(left(row, by), test).pipe(Effect.scoped, Effect.provide(Around)),
        );

      check("yes", ({ kept, next, paid, paying, say }) =>
        Effect.gen(function* () {
          assert.include(kept(), '"Asked"');
          yield* say(true);
          yield* paying(0n);
          if (isItsOwn) yield* eventually(() => kept()?.includes('"Sent"') === true);
          else {
            // the transaction of whoever pays for the Safe is not this payment
            yield* aLook;
            assert.include(kept(), '"kind":"safe"');
          }
          for (let times = 0; times < 2; times++) {
            assert.strictEqual(yield* next("receipts"), "receipts");
          }
          assert.strictEqual(yield* paid, 7n);
        }),
      );

      check("no", ({ forget, kept, next, paid, say }) =>
        Effect.gen(function* () {
          yield* say(false);
          if (isItsOwn) yield* eventually(() => kept() === undefined);
          else {
            // the Safe may have it in a queue: somebody looks
            yield* aLook;
            assert.include(kept(), '"kind":"safe"');
            yield* forget;
          }
          assert.strictEqual(yield* paid, 0n);
          assert.strictEqual(yield* next("receipts"), "receipts");
          assert.strictEqual(yield* paid, 7n);
        }),
      );

      check("yes, and somebody had said that it was not sent", ({ forget, kept, paying, say }) =>
        Effect.gen(function* () {
          yield* forget;
          assert.isUndefined(kept());
          yield* say(true);
          yield* paying(0n);
          yield* aLook;
          assert.isUndefined(kept());
        }),
      );

      for (const answer of [true, false]) {
        check(
          `${answer ? "yes" : "no"}, and it was paid again since`,
          ({ forget, kept, next, paid, paying, say }) =>
            Effect.gen(function* () {
              yield* forget;
              assert.strictEqual(yield* next("receipts"), "receipts");
              const second = kept();
              assert.include(second, '"Sent"');
              yield* say(answer);
              if (answer) yield* paying(7n);
              yield* aLook;
              assert.strictEqual(kept(), second);
              assert.strictEqual(yield* next("receipts"), "receipts");
              assert.strictEqual(yield* paid, answer ? 14n : 7n);
            }),
        );
      }

      check("nothing, the page is gone", ({ next, paid }) =>
        Effect.gen(function* () {
          assert.strictEqual(yield* next(row.before), row.before);
          assert.strictEqual(yield* paid, 0n);
        }),
      );
    }
  }
});
