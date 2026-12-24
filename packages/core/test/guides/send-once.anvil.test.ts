import { assert } from "@effect/vitest";
import { Data, type Duration, Effect, Fiber, Option, Schedule, Semaphore } from "effect";
import {
  type Call,
  Connection,
  type Eip1193,
  Erc20,
  Err,
  Signer,
  Tx,
  type Wallets as Listed,
  Wallets,
} from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { TestWallet } from "../../src/testing.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import { alice, keyOf } from "../signer/local/kit.ts";
import { quickly, setup } from "../tx/kit.ts";
import { asked, ethect, eventually, user } from "./ethect.ts";

// The guide `guides/send-once`, run without React: `once.ts` and `payout.ts` as the page has them.
// `localStorage` and `navigator.locks` are the ones of a test, shared by its tabs. A test may wait
// less than two minutes for a wallet, and asks a node that is away again after 20 ms, and not 5 s.

/** What the tabs of a site share, and what a reload keeps. */
const browser = () => {
  const items = new Map<string, string>();
  const held = new Set<string>();
  return {
    localStorage: {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
      removeItem: (key: string) => void items.delete(key),
    },
    navigator: {
      locks: {
        /** `navigator.locks.request` with `ifAvailable`: the lock, or `null` when it is held. */
        request: async (
          name: string,
          _: { readonly ifAvailable: true },
          use: (lock: object | null) => Promise<void> | void,
        ) => {
          if (held.has(name)) return use(null);
          held.add(name);
          try {
            await use({ name });
          } finally {
            held.delete(name);
          }
        },
      },
    },
  };
};

// --- `once.ts` ----------------------------------------------------------------------------------

class Busy extends Data.TaggedError("Busy")<{}> {}
class Unsure extends Data.TaggedError("Unsure")<{}> {}

type Payment<E> = Call.Call<unknown, E>;

const once = (
  { localStorage, navigator }: ReturnType<typeof browser>,
  patience: Duration.Input = "2 minutes",
) => {
  const lock = (id: string) =>
    Effect.acquireRelease(
      Effect.promise(
        () =>
          new Promise<(() => void) | undefined>((got) => {
            void navigator.locks.request(id, { ifAvailable: true }, (lock) =>
              lock ? new Promise<void>((free) => got(free)) : got(undefined),
            );
          }),
      ),
      (free) => Effect.sync(() => free?.()),
    ).pipe(Effect.flatMap((free) => (free ? Effect.void : Effect.fail(new Busy()))));

  const keep = (id: string, text: string) => Effect.sync(() => localStorage.setItem(id, text));
  const forget = (id: string) => Effect.sync(() => localStorage.removeItem(id));
  const markPaid = (id: string) => keep(id, "paid");
  const started = (id: string) => localStorage.getItem(id) !== null;

  const ask = <E>(id: string, call: Payment<E>) =>
    keep(id, "asked").pipe(
      Effect.andThen(Tx.submit(call)),
      Effect.tap((pending) => keep(id, Tx.toJson(pending))),
      Effect.tapError((error) => (error._tag === "TxLost" ? Effect.void : forget(id))),
      Effect.timeoutOrElse({
        duration: patience,
        orElse: () => Effect.fail(new Unsure()),
      }),
    );

  const settle = <E>(id: string, pending: Tx.Pending, call: Payment<E>) =>
    Tx.wait(pending, { errors: Err.of([call]) }).pipe(
      Effect.retry({
        while: ({ _tag }) =>
          _tag === "RpcError" || _tag === "TransportError" || _tag === "SignerError",
        schedule: Schedule.spaced("20 millis"),
      }),
      Effect.tap(markPaid(id)),
      Effect.tapError((error) => (Tx.isOutcome(error) ? forget(id) : Effect.void)),
    );

  const payOnce = <E>(id: string, call: Payment<E>) =>
    Effect.gen(function* () {
      yield* lock(id);
      const kept = localStorage.getItem(id);
      if (kept === "paid") return;
      const pending =
        kept === null ? yield* ask(id, call) : Option.getOrUndefined(Tx.fromJson(kept));
      if (!pending) return yield* new Unsure();
      yield* settle(id, pending, call);
    }).pipe(Effect.scoped);

  return { payOnce, forget, started };
};

// --- `payout.ts` --------------------------------------------------------------------------------

interface Payouts {
  readonly signed: (id: string) => Effect.Effect<Signer.Signed | undefined>;
  readonly save: (id: string, signed: Signer.Signed) => Effect.Effect<void>;
  readonly locked: <A, E, R>(use: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
}

const payout = (db: Payouts, id: string, call: Call.Call<unknown>) =>
  Effect.gen(function* () {
    const send = Effect.gen(function* () {
      const kept = yield* db.signed(id);
      const signed = kept ?? (yield* Signer.signTransaction(call));
      if (!kept) yield* db.save(id, signed);
      yield* Eth.sendRawTransaction(signed.raw).pipe(
        Effect.catchTag("RpcError", (error) => Effect.logDebug(error.message)),
      );
      return signed.hash;
    });
    return yield* Tx.wait(yield* db.locked(send));
  });

// --- the page -----------------------------------------------------------------------------------

const ORDER = "invoice-1042";

/** The same wallet, which sends, and then says that something went wrong. */
const failsAfterSending = ({ wallet, provider }: TestWallet.TestWallet): Listed.Wallet => {
  const answers: Eip1193.Provider = {
    request: async (args) => {
      const answer = await provider.request(args);
      if (args.method !== "eth_sendTransaction") return answer;
      throw { code: -32603, message: "Internal JSON-RPC error." };
    },
    on: (event, listener) => provider.on(event, listener),
    removeListener: (event, listener) => provider.removeListener(event, listener),
  };
  return { ...wallet, provider: Effect.succeed(answers) };
};

/** A shop, and a wallet that pays it 40. `tab` opens the page: again for a reload. */
const shop = ({
  patience,
  listed = ({ wallet }) => wallet,
  ...options
}: Omit<TestWallet.Options, "accounts"> & {
  readonly patience?: Duration.Input;
  readonly listed?: (wallet: TestWallet.TestWallet) => Listed.Wallet;
} = {}) =>
  Effect.gen(function* () {
    const { alice, bob, token } = yield* setup;
    const wallet = yield* TestWallet.make({ accounts: [alice], ...options });
    const shared = browser();
    const { payOnce, forget, started } = once(shared, patience);
    const before = yield* Erc20(token).balanceOf(bob);
    const tab = (away?: (method: string) => boolean) =>
      Effect.gen(function* () {
        const app = yield* ethect(Wallets.of([listed(wallet)]), away && { away });
        yield* app.click(Connection.connect(listed(wallet)));
        /** What a click ended with: "paid", or the tag of its failure. */
        const pay = app
          .click(
            payOnce(ORDER, Erc20(token).transfer(bob, 40n)).pipe(
              Effect.match({ onSuccess: () => "paid", onFailure: (error) => error._tag }),
            ),
          )
          .pipe(Effect.map((exit) => (exit._tag === "Success" ? exit.value : "interrupted")));
        return { pay, close: app.runtime.disposeEffect };
      });
    return {
      tab,
      forget: forget(ORDER),
      started: () => started(ORDER),
      kept: () => shared.localStorage.getItem(ORDER),
      /** What the shop received since the test began. */
      received: Effect.map(Erc20(token).balanceOf(bob), (now) => now - before),
      /** How often the wallet was asked to send. */
      prompts: Effect.map(
        asked(wallet),
        (methods) => methods.filter((method) => method === "eth_sendTransaction").length,
      ),
    };
  });

anvil("guide: send once, never twice", (it) => {
  it.effect("a double click, and a click after it was paid", () =>
    Effect.gen(function* () {
      const { tab, received, prompts } = yield* shop();
      const { pay } = yield* tab();
      const both = yield* Effect.all([pay, pay], { concurrency: 2 });
      assert.deepStrictEqual(both, ["paid", "Busy"]);
      assert.strictEqual(yield* pay, "paid");
      assert.strictEqual(yield* prompts, 1);
      assert.strictEqual(yield* received, 40n);
    }),
  );

  it.effect("two tabs", () =>
    Effect.gen(function* () {
      const { tab, received, prompts } = yield* shop();
      const [one, two] = [yield* tab(), yield* tab()];
      const both = yield* Effect.all([one.pay, two.pay], { concurrency: 2 });
      assert.sameMembers(both, ["paid", "Busy"]);
      assert.strictEqual(yield* prompts, 1);
      assert.strictEqual(yield* received, 40n);
    }),
  );

  it.effect("a refusal: nothing is kept, and the next click asks again", () =>
    Effect.gen(function* () {
      const person = user("eth_sendTransaction");
      const { tab, started, received } = yield* shop({ approve: person.approve });
      const { pay } = yield* tab();
      assert.strictEqual(yield* pay, "SignerRejected");
      assert.isFalse(started());
      person.relent();
      assert.strictEqual(yield* pay, "paid");
      assert.strictEqual(yield* received, 40n);
    }),
  );

  it.effect("a reload during the wait: the next visit waits, and the wallet is not asked", () =>
    Effect.gen(function* () {
      const { tab, kept, received, prompts } = yield* shop();
      yield* Chain.automine(false);
      const first = yield* tab();
      const clicked = yield* Effect.forkChild(first.pay);
      yield* eventually(() => Option.isSome(Tx.fromJson(kept())));
      yield* first.close;
      assert.strictEqual(yield* Fiber.join(clicked), "interrupted");

      const second = yield* tab();
      const resumed = yield* Effect.forkChild(second.pay);
      yield* Chain.mine();
      yield* Chain.automine(true);
      assert.strictEqual(yield* Fiber.join(resumed), "paid");
      assert.strictEqual(yield* prompts, 1);
      assert.strictEqual(yield* received, 40n);
    }),
  );

  it.effect("a wallet that never answers is asked again only when the person says so", () =>
    Effect.gen(function* () {
      const { tab, forget, started, prompts } = yield* shop({
        silent: ["eth_sendTransaction"],
        patience: "100 millis",
      });
      const { pay } = yield* tab();
      assert.strictEqual(yield* pay, "Unsure");
      assert.isTrue(started());
      assert.strictEqual(yield* pay, "Unsure");
      assert.strictEqual(yield* prompts, 1);
      yield* forget;
      yield* pay;
      assert.strictEqual(yield* prompts, 2);
    }),
  );

  it.effect("a wallet that sent it and then failed: the next click does not pay again", () =>
    Effect.gen(function* () {
      const { tab, started, received, prompts } = yield* shop({ listed: failsAfterSending });
      const { pay } = yield* tab();
      assert.strictEqual(yield* pay, "TxLost");
      assert.isTrue(started());
      assert.strictEqual(yield* pay, "Unsure");
      assert.strictEqual(yield* prompts, 1);
      // nothing waited for the block of what the wallet sent
      yield* Chain.mine();
      assert.strictEqual(yield* received, 40n);
    }),
  );

  it.effect("the node is away during the wait: it is asked until it answers", () =>
    Effect.gen(function* () {
      const { tab, received, prompts } = yield* shop();
      let refused = 0;
      const { pay } = yield* tab(
        (method) => method === "eth_getTransactionReceipt" && refused++ < 3,
      );
      assert.strictEqual(yield* pay, "paid");
      assert.isAbove(refused, 3);
      assert.strictEqual(yield* prompts, 1);
      assert.strictEqual(yield* received, 40n);
    }),
  );

  it.effect("a payout is made once: again, from two workers, and after a crash", () =>
    Effect.gen(function* () {
      const { bob, token } = yield* setup;
      const before = yield* Erc20(token).balanceOf(bob);
      const rows = new Map<string, Signer.Signed>();
      const row = yield* Semaphore.make(1);
      const db: Payouts = {
        signed: (id) => Effect.sync(() => rows.get(id)),
        save: (id, signed) => Effect.sync(() => void rows.set(id, signed)),
        locked: row.withPermits(1),
      };
      const pay = (id: string) =>
        payout(db, id, Erc20(token).transfer(bob, 40n)).pipe(
          Effect.provide(Signer.privateKey(keyOf(alice))),
        );
      const received = Effect.map(Erc20(token).balanceOf(bob), (now) => now - before);

      // two workers take the same job, and a third one another job
      yield* Effect.all([pay("a"), pay("a"), pay("b")], { concurrency: 3 });
      assert.strictEqual(yield* received, 80n);
      yield* pay("a");
      assert.strictEqual(yield* received, 80n);

      // a worker that stopped after `save`, and before the send
      const signed = yield* Signer.signTransaction(Erc20(token).transfer(bob, 40n)).pipe(
        Effect.provide(Signer.privateKey(keyOf(alice))),
      );
      yield* db.save("c", signed);
      assert.strictEqual(yield* received, 80n);
      yield* pay("c");
      yield* pay("c");
      assert.strictEqual(yield* received, 120n);
    }).pipe(quickly),
  );
});
