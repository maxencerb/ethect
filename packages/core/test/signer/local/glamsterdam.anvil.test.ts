/** The gas a local signer asks for, on a node with the prices of Glamsterdam. */
import { assert } from "@effect/vitest";
import { Effect, Logger } from "effect";
import { parseTransaction } from "viem";
import { RpcError, Signer, Transport, Tx } from "../../../src/index.ts";
import { Eth } from "../../../src/rpc.ts";
import { anvil } from "../../harness/anvil.ts";
import * as Counting from "../../harness/counting.ts";
import { deploy } from "../../harness/deploy.ts";
import { glamsterdam, TakesBack, unused } from "../../harness/glamsterdam.ts";
import {
  Alice,
  alice,
  bob,
  keyOf,
  mined,
  pay,
  probe,
  receipts,
  sent,
  transactions,
} from "./kit.ts";

const Fast = Signer.privateKey(keyOf(alice), {
  nonces: Signer.Nonces.pipelined({ inFlight: 3 }),
});

anvil(
  "a local signer, since Glamsterdam",
  (it) => {
    it.effect("several calls have room for the state they add and take back", () =>
      Effect.gen(function* () {
        const contract = yield* deploy(TakesBack);
        const calls = [pay(bob.address), probe(contract, "0x"), probe(contract, "0x")];
        const counter = Counting.make();
        const pending = yield* sent(alice.address, calls).pipe(counter.provide);
        const all = yield* receipts(pending);
        assert.deepStrictEqual(
          all.map(({ status }) => status),
          ["success", "success", "success"],
        );
        const [ether, first] = yield* transactions(pending);
        assert.strictEqual(ether!.gas, 31_500n);
        // eight filled slots had to be there, and the receipt does not say it
        assert.isAbove(Number(first!.gas), 8 * 97_920);
        assert.isBelow(Number(all[1]!.gasUsed), 120_000);
        assert.isAbove(counter.count("eth_simulateV1"), 2);
      }).pipe(Effect.provide(Alice)),
    );

    it.effect("Tx.simulate gives the same limits: each call goes through with its own", () =>
      Effect.gen(function* () {
        const to = yield* deploy(TakesBack);
        const calls = [
          { to, data: "0x" },
          { to: bob.address, value: 1n },
        ] as const;
        const { gas } = yield* Tx.simulate(calls, { from: alice.address, method: "simulateV1" });
        assert.isAbove(Number(gas[0]), 8 * 97_920);
        assert.strictEqual(gas[1], 31_500n);
        const went = yield* Tx.send(calls, { fields: gas.map((limit) => ({ gas: limit })) });
        assert.deepStrictEqual(
          went.map(({ status }) => status),
          ["success", "success"],
        );
      }).pipe(Effect.provide(Alice)),
    );

    it.effect("a call that reverts is run once: no limit is looked for", () =>
      Effect.gen(function* () {
        const counter = Counting.make();
        const reverts = yield* deploy({ creation: "0x6005600c60003960056000f360006000fd" });
        const calls = [
          { to: bob.address, value: 1n },
          { to: reverts, data: "0x" },
        ] as const;
        const error = yield* Tx.simulate(calls, {
          from: alice.address,
          method: "simulateV1",
        }).pipe(counter.provide, Effect.flip);
        assert.instanceOf(error, Tx.Reverted);
        assert.strictEqual(error.call, 1);
        assert.strictEqual(counter.count("eth_simulateV1"), 1);
      }).pipe(Effect.provide(Alice)),
    );

    it.effect("a node that measures once and refuses to try the limits changes nothing", () =>
      Effect.gen(function* () {
        let asked = 0;
        const once = Effect.updateService(Transport.Transport, (inner) =>
          Transport.Transport.of({
            request: (method, params) =>
              method === "eth_simulateV1" && ++asked > 1
                ? Effect.fail(RpcError.fromWire({ code: -32000, message: "too much gas" }))
                : inner.request(method, params),
          }),
        );
        const pending = yield* sent(alice.address, [pay(bob.address), pay(bob.address)]).pipe(once);
        assert.strictEqual(asked, 2);
        const limits = (yield* transactions(pending)).map(({ gas }) => gas);
        assert.deepStrictEqual(limits, [31_500n, 31_500n]);
      }).pipe(Effect.provide(Alice)),
    );

    it.effect(
      "ether costs 21,000 to an account that exists, and a filled slot more to a new one",
      () =>
        Effect.gen(function* () {
          const [old] = yield* transactions(yield* sent(alice.address, [pay(bob.address)]));
          assert.strictEqual(old!.gas, 21_000n);
          const pending = yield* sent(alice.address, [pay(unused(1))]);
          const [fresh] = yield* transactions(pending);
          assert.isAtLeast(Number(fresh!.gas), 204_600);
          const [receipt] = yield* receipts(pending);
          assert.strictEqual(receipt!.gasUsed, 204_600n);
        }).pipe(Effect.provide(Alice)),
    );

    it.effect("an empty transaction, which fills a nonce, fits its 21,000", () =>
      Effect.gen(function* () {
        // three at once: the one at nonce 1 is refused once the others are gone, and nothing takes it
        let accepted = 0;
        let refused = false;
        const broadcast = Tx.Broadcast.of({
          send: (raw) =>
            Effect.gen(function* () {
              if (parseTransaction(raw).nonce === 1 && !refused) {
                refused = true;
                yield* Effect.repeat(Effect.sleep("5 millis"), { until: () => accepted === 2 });
                return yield* RpcError.fromWire({ code: -32000, message: "underpriced" });
              }
              const hash = yield* Eth.sendRawTransaction(raw);
              accepted += 1;
              return hash;
            }),
        });
        yield* Effect.forEach(
          [1n, 2n, 3n],
          (value) => Effect.exit(sent(alice.address, [pay(bob.address, value)])),
          {
            concurrency: "unbounded",
          },
        ).pipe(Effect.provideService(Tx.Broadcast, broadcast));
        yield* Effect.repeat(mined(alice.address), { until: (count) => count === 3 });
        const block = (yield* Eth.getBlockByNumber("latest", true))!;
        const filler = block.transactions.find(({ nonce }) => nonce === 1)!;
        assert.strictEqual(filler.to, alice.address);
        const receipt = yield* Eth.getTransactionReceipt(filler.hash);
        assert.strictEqual(receipt!.status, "success");
        assert.strictEqual(receipt!.gasUsed, 12_000n);
      }).pipe(Effect.provide(Fast), Effect.provide(Logger.layer([]))),
    );
  },
  glamsterdam,
);
