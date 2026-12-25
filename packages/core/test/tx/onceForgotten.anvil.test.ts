import { assert } from "@effect/vitest";
import { Effect, Fiber, Layer } from "effect";

import { type Call, RpcError, Signer, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { TestBundler } from "../../src/testing.ts";
import { between, bundled, Mine, setup } from "../erc4337/kit.ts";
import { hurriedAnvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import { nobody } from "../safe/owners.ts";
import { aheadOfTime, eventually, quickly, TWO_MINUTES } from "./kit.ts";
import { table } from "./table.ts";

// The payment of a smart account, and a bundler that started again and forgot it. The operation is under
// the key, signed: the same one is given again, and is paid once.

const key = "payout-7";
const amount = 7n;
const pay: Call.Encoded = { to: nobody, data: "0x", value: amount };

/** A bundler that forgets what it has when a test says so, and what was given to it since. */
const forgetful = ({ refuses = false, isAlto = false } = {}) => {
  let isGone = false;
  const seen = { sends: 0, looks: 0 };
  const asked = ["eth_getUserOperationByHash", "eth_getUserOperationReceipt"];
  const provide = between((request) => (method, params) => {
    if (method === "eth_sendUserOperation") {
      seen.sends += 1;
      if (refuses && isGone) {
        return Effect.fail(RpcError.fromWire({ code: -32500, message: "AA23 reverted" }));
      }
      isGone = false;
    }
    if (method === "eth_getUserOperationByHash") {
      seen.looks += 1;
      // it says nothing of an operation that waits
      if (isAlto) return Effect.succeed(null);
    }
    return isGone && asked.includes(method) ? Effect.succeed(null) : request(method, params);
  });
  return { seen, provide, forget: Effect.sync(() => (isGone = true)) };
};

/** Two minutes of looks, one a block. */
const later = Effect.fnUntraced(function* (
  clock: ReturnType<typeof aheadOfTime>,
  seen: { readonly looks: number },
  isOver: () => boolean,
) {
  yield* eventually(() => seen.looks >= 2);
  yield* clock.skip(TWO_MINUTES);
  while (!isOver()) {
    const before = seen.looks;
    yield* Chain.mine();
    yield* eventually(() => seen.looks > before || isOver());
  }
});

const Bundling = TestBundler.layer({ manual: true });
const begun = Effect.gen(function* () {
  yield* setup;
  const me = yield* Effect.provide(Signer.address, Mine());
  yield* Anvil.setBalance(me, 10n ** 18n);
  return yield* Eth.getBalance(nobody);
});

hurriedAnvil("Tx.sendOnce from a smart account whose bundler forgot the payment", (it) => {
  /** A program of its own each time: it knows the table and nothing else. */
  const program = ({ Table }: ReturnType<typeof table>, bundler: ReturnType<typeof forgetful>) =>
    Tx.sendOnce(pay, { key }).pipe(
      quickly,
      Effect.provide(Table, { local: true }),
      Effect.provide(Mine(), { local: true }),
      bundler.provide,
    );

  it.effect("a program that starts again gives it again at once, and it is paid once", () =>
    Effect.gen(function* () {
      const before = yield* begun;
      const payments = table();
      const bundler = forgetful();
      const first = yield* Effect.forkChild(program(payments, bundler));
      yield* eventually(() => bundler.seen.looks > 0);
      yield* Fiber.interrupt(first);
      yield* bundler.forget;
      const next = yield* Effect.forkChild(program(payments, bundler));
      yield* eventually(() => bundler.seen.sends === 2);
      yield* bundled;
      const receipt = yield* Fiber.join(next);
      assert.deepStrictEqual(yield* program(payments, bundler), receipt);
      assert.strictEqual(yield* Eth.getBalance(nobody), before + amount);
      assert.strictEqual(bundler.seen.sends, 2);
    }).pipe(Effect.provide(Bundling)),
  );

  it.effect("the program that waits gives it again after two minutes, and goes on", () =>
    Effect.gen(function* () {
      const before = yield* begun;
      const bundler = forgetful();
      const clock = aheadOfTime();
      const waiting = yield* Effect.forkChild(clock.provide(program(table(), bundler)));
      yield* eventually(() => bundler.seen.looks > 0);
      yield* bundler.forget;
      yield* later(clock, bundler.seen, () => bundler.seen.sends === 2);
      assert.isUndefined(waiting.pollUnsafe());
      yield* bundled;
      yield* Fiber.join(waiting);
      assert.strictEqual(yield* Eth.getBalance(nobody), before + amount);
    }).pipe(Effect.provide(Bundling)),
  );

  it.effect("one that does not take it again: it is lost, and its key holds it", () =>
    Effect.gen(function* () {
      yield* begun;
      const payments = table();
      const bundler = forgetful({ refuses: true });
      const clock = aheadOfTime();
      const waiting = yield* Effect.forkChild(
        clock.provide(Effect.flip(program(payments, bundler))),
      );
      yield* eventually(() => bundler.seen.looks > 0);
      yield* bundler.forget;
      yield* later(clock, bundler.seen, () => waiting.pollUnsafe() !== undefined);
      const lost = yield* Fiber.join(waiting);
      assert(lost._tag === "TxLost");
      assert.strictEqual(lost.reason._tag, "UnknownBatch");
      assert.isTrue(payments.rows.has(key));
      assert.strictEqual(bundler.seen.sends, 2);
    }).pipe(Effect.provide(Bundling)),
  );

  it.effect(
    "one that refused it, in a signer of a program that pays another way: not given again",
    () =>
      Effect.gen(function* () {
        yield* begun;
        const payments = table();
        const bundler = forgetful({ refuses: true });
        yield* bundler.forget;
        let relayed = 0;
        // the relayer was asked, and never says what it did
        const relay = Effect.suspend(() => (relayed++, Effect.never));
        const Around = Layer.effect(Signer.Sender)(
          Effect.map(Signer.Sender, (inner) => ({
            ...inner,
            submit: (request) => Effect.catch(inner.submit(request), () => relay),
          })),
        ).pipe(Layer.provide(Mine()));
        const paying = Tx.sendOnce(pay, { key }).pipe(
          quickly,
          Effect.provide([payments.Table, Around], { local: true }),
          bundler.provide,
        );
        const first = yield* Effect.forkChild(paying);
        yield* eventually(() => relayed === 1);
        yield* Fiber.interrupt(first);
        const sends = bundler.seen.sends;
        const lost = yield* Effect.flip(paying);
        assert(lost._tag === "TxLost");
        assert.strictEqual(lost.reason._tag, "Unanswered");
        assert.deepStrictEqual([bundler.seen.sends, relayed], [sends, 1]);
      }).pipe(Effect.provide(Bundling)),
  );

  it.effect("one that says nothing of what waits is given it once, and not at each look", () =>
    Effect.gen(function* () {
      yield* begun;
      const payments = table();
      const bundler = forgetful({ isAlto: true });
      const first = yield* Effect.forkChild(program(payments, bundler));
      yield* eventually(() => bundler.seen.looks > 2);
      assert.strictEqual(bundler.seen.sends, 1);
      yield* Fiber.interrupt(first);
      const { looks } = bundler.seen;
      const next = yield* Effect.forkChild(program(payments, bundler));
      yield* eventually(() => bundler.seen.looks > looks + 4);
      assert.strictEqual(bundler.seen.sends, 2);
      yield* bundled;
      yield* Fiber.join(next);
    }).pipe(Effect.provide(Bundling)),
  );

  it.effect("Tx.wait of the same operation sends nothing", () =>
    Effect.gen(function* () {
      yield* begun;
      const bundler = forgetful();
      const clock = aheadOfTime();
      const pending = yield* Tx.submit(pay).pipe(Effect.provide(Mine()), bundler.provide);
      yield* bundler.forget;
      const waiting = yield* Effect.forkChild(
        Effect.flip(Tx.wait(pending)).pipe(
          quickly,
          clock.provide,
          Effect.provide(Mine()),
          bundler.provide,
        ),
      );
      yield* later(clock, bundler.seen, () => waiting.pollUnsafe() !== undefined);
      assert.strictEqual((yield* Fiber.join(waiting))._tag, "TxLost");
      assert.strictEqual(bundler.seen.sends, 1);
    }).pipe(Effect.provide(Bundling)),
  );
});
