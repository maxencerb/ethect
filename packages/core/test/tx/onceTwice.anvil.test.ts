import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { RpcError, Signer, Transport, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { TestBundler } from "../../src/testing.ts";
import { between, bundled, Mine, setup } from "../erc4337/kit.ts";
import { hurriedAnvil } from "../harness/anvil.ts";
import { nobody } from "../safe/owners.ts";
import { Alice, bob, pay } from "../signer/local/kit.ts";
import * as Ledger from "../signer/local/ledger.ts";
import { eventually, quickly } from "./kit.ts";
import { table } from "./table.ts";

// Two servers over one table are asked for one payment at once: a second click, that another server gets.
// The second one finds what the first one signed, and sends it too when nobody has it yet. What it sent is
// on its way then, and the copy of the first one is refused: that frees no key.

const key = "invoice-7";

describe("Tx.sendOnce, two servers that send the same transaction", () => {
  /** What becomes of the copy of one: how long it is on its way, and whether the node refuses it. */
  const copy = (arrivesIn: number, refuses: boolean, loses = false): Ledger.Fate => ({
    measuresIn: 0,
    arrivesIn,
    answersIn: 0,
    loses,
    refuses,
  });
  const begin = () => {
    const node = Ledger.make();
    const { rows, Table } = table();
    const server = (fate?: Ledger.Fate, changed: Partial<Tx.Once["Service"]> = {}) =>
      Tx.sendOnce(pay(bob.address), { key }).pipe(
        Effect.provideService(Ledger.OwnFate, fate),
        Effect.updateService(Tx.Once, (once) => ({ ...once, ...changed })),
        Effect.provide([Alice, Table]),
        Effect.forkChild,
        Effect.tap(() => TestClock.adjust(0)),
      );
    const blocks = Effect.gen(function* () {
      for (let block = 0; block < 4; block++) {
        node.mine();
        yield* TestClock.adjust("4 seconds");
      }
    });
    return { node, rows, server, blocks };
  };

  it.effect("the first copy is refused and the second one is taken: it is paid once", () => {
    const { node, rows, server, blocks } = begin();
    return Effect.gen(function* () {
      const first = yield* server(copy(1_000, true));
      const second = yield* server(copy(2_000, false));
      yield* TestClock.adjust("3 seconds");
      const refused = yield* Effect.flip(Fiber.join(first));
      assert.strictEqual(refused._tag, "SignerError");
      assert.isFalse(Tx.isUnsent(refused), "another server sends it");
      assert.isTrue(rows.has(key));
      const third = yield* server();
      yield* blocks;
      assert.deepStrictEqual(yield* Fiber.join(third), yield* Fiber.join(second));
      assert.lengthOf(node.chain(), 1);
    }).pipe(node.provide);
  });

  it.effect("the key is freed while the second one looks for the first copy: it signs anew", () => {
    const { node, rows, server, blocks } = begin();
    const looksLong = Effect.updateService(Transport.Transport, ({ request }) => ({
      request: (method, params) =>
        method === "eth_getTransactionByHash"
          ? Effect.tap(request(method, params), () => Effect.sleep("2 seconds"))
          : request(method, params),
    }));
    return Effect.gen(function* () {
      const first = yield* server(copy(1_000, true));
      const second = yield* looksLong(server());
      yield* TestClock.adjust("1 second");
      yield* Fiber.await(first);
      assert.isFalse(rows.has(key));
      yield* TestClock.adjust("1 second");
      assert.isTrue(rows.has(key), "what the second one sent is under the key");
      const third = yield* server();
      yield* blocks;
      assert.deepStrictEqual(yield* Fiber.join(third), yield* Fiber.join(second));
      assert.lengthOf(node.chain(), 1);
    }).pipe(node.provide);
  });

  it.effect("the store does not say that the row is of the second one: it sends nothing", () => {
    const { node, rows, server, blocks } = begin();
    const failure = new Tx.OnceError({ message: "The store is away", cause: undefined });
    return Effect.gen(function* () {
      yield* server(copy(0, false, true)); // its bytes never arrive
      const text = rows.get(key);
      const second = yield* server(undefined, { swap: () => Effect.fail(failure) });
      yield* TestClock.adjust("1 minute");
      assert.isUndefined(second.pollUnsafe(), "it waits");
      assert.deepStrictEqual([rows.get(key), node.sent.length], [text, 1]);
      const third = yield* server();
      yield* blocks;
      assert.deepStrictEqual(yield* Fiber.join(third), yield* Fiber.join(second));
      assert.lengthOf(node.chain(), 1);
    }).pipe(node.provide);
  });
});

hurriedAnvil("Tx.sendOnce, two servers that give the same operation to a bundler", (it) => {
  it.effect("the first copy is refused and the second one is taken: it is paid once", () =>
    Effect.gen(function* () {
      yield* setup;
      const me = yield* Effect.provide(Signer.address, Mine());
      yield* Anvil.setBalance(me, 10n ** 18n);
      const { rows, Table } = table();
      const server = Tx.sendOnce({ to: nobody, value: 7n }, { key }).pipe(
        quickly,
        Effect.provide([Table, Mine()], { local: true }),
      );
      let isAsked = false;
      const isTaken = yield* Deferred.make<void>();
      const refusing = between((request) => (method, params) => {
        if (method !== "eth_sendUserOperation") return request(method, params);
        isAsked = true;
        const refusal = RpcError.fromWire({ code: -32500, message: "AA23 reverted" });
        return Effect.andThen(Deferred.await(isTaken), Effect.fail(refusal));
      });
      const taking = between(
        (request) => (method, params) =>
          method === "eth_sendUserOperation"
            ? Effect.tap(request(method, params), () => Deferred.succeed(isTaken, undefined))
            : request(method, params),
      );
      const before = yield* Eth.getBalance(nobody);
      const first = yield* Effect.forkChild(refusing(server));
      yield* eventually(() => isAsked);
      const second = yield* Effect.forkChild(taking(server));
      const refused = yield* Effect.flip(Fiber.join(first));
      assert.isFalse(Tx.isUnsent(refused), "another server gave it");
      assert.isTrue(rows.has(key));
      yield* bundled;
      const receipt = yield* Fiber.join(second);
      assert.deepStrictEqual(yield* server, receipt);
      assert.strictEqual(yield* Eth.getBalance(nobody), before + 7n);
    }).pipe(Effect.provide(TestBundler.layer({ manual: true }))),
  );
});
