/** The gas a local signer asks for, on a node with the prices of Glamsterdam. */
import { assert } from "@effect/vitest";
import { Effect, Logger } from "effect";
import { parseTransaction } from "viem";
import {
  type Address,
  type Call,
  type Hex,
  RpcError,
  Signer,
  Transport,
  Tx,
} from "../../../src/index.ts";
import { Eth } from "../../../src/rpc.ts";
import { anvil } from "../../harness/anvil.ts";
import * as Counting from "../../harness/counting.ts";
import { deploy } from "../../harness/deploy.ts";
import {
  Burner,
  burns,
  creating,
  glamsterdam,
  swallows,
  takesBack,
  TakesBack,
  TakesBackOnce,
  TakesBackAndSays,
  unused,
} from "../../harness/glamsterdam.ts";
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
  nonces: Signer.Nonces.pipelined({ inFlight: 3, gap: "fill" }),
});

/** What eight slots filled and emptied go out with: the first limit doubled three times, and the margin. */
const ROOM = 1_099_046n;

/** The same, for the contract that looks at one more slot first. */
const ROOM_ONCE = 1_119_830n;

/** From the next block on, a contract that took slots back reverts. */
const stop = Effect.fnUntraced(function* (to: Address.Address) {
  const [from] = yield* Eth.accounts();
  yield* Eth.sendTransactionSync({ from: from!, to, data: "0x01" });
});

const statusOf = ({ status }: { readonly status?: string }) => status;

/** The gas each call was given, in each simulation. */
const simulatedGas = (requests: ReadonlyArray<Counting.Request>) =>
  requests
    .filter(({ method }) => method === "eth_simulateV1")
    .map(({ params }) =>
      (params as any)[0].blockStateCalls[0].calls.map(({ gas }: { gas?: Hex.Hex }) =>
        gas === undefined ? undefined : BigInt(gas),
      ),
    ) as ReadonlyArray<ReadonlyArray<bigint | undefined>>;

/** Sends calls, and waits: their receipts, the limits they went out with, and what was simulated. */
const going = Effect.fnUntraced(function* (...args: [ReadonlyArray<Call.Encoded>, object?]) {
  const counter = Counting.make();
  const pending = yield* sent(alice.address, ...args).pipe(counter.provide);
  return {
    all: yield* receipts(pending),
    limits: (yield* transactions(pending)).map(({ gas }) => gas),
    simulations: counter.count("eth_simulateV1"),
  };
});

anvil(
  "a local signer, since Glamsterdam",
  (it) => {
    it.effect("several calls have room for the state they add and take back", () =>
      Effect.gen(function* () {
        const contract = yield* deploy(TakesBack);
        const calls = [pay(bob.address), probe(contract, "0x"), probe(contract, "0x")];
        const { all, limits, simulations } = yield* going(calls);
        assert.deepStrictEqual(all.map(statusOf), ["success", "success", "success"]);
        // eight filled slots had to be there, and the receipt does not say it
        assert.deepStrictEqual(limits, [31_500n, ROOM, ROOM]);
        assert.isBelow(Number(all[1]!.gasUsed), 120_000);
        assert.strictEqual(simulations, 5);
      }).pipe(Effect.provide(Alice)),
    );

    it.effect("one filled slot is found at once, and more calls ask for no more requests", () =>
      Effect.gen(function* () {
        const one = yield* deploy(creating(takesBack(1)));
        const single = yield* going([probe(one, "0x"), pay(bob.address)]);
        assert.deepStrictEqual(single.limits, [240_000n, 31_500n]);
        assert.strictEqual(single.simulations, 3);
        const eight = yield* deploy(TakesBack);
        const { all, limits, simulations } = yield* going(
          Array.from({ length: 8 }, () => probe(eight, "0x")),
        );
        assert.deepStrictEqual(new Set(all.map(statusOf)), new Set(["success"]));
        assert.deepStrictEqual(new Set(limits), new Set([ROOM]));
        assert.strictEqual(simulations, 5);
      }).pipe(Effect.provide(Alice)),
    );

    it.effect("a call that lets another one fail has the room that one needs", () =>
      Effect.gen(function* () {
        const inner = yield* deploy(TakesBackAndSays);
        const outer = yield* deploy(swallows(inner));
        const { all } = yield* going([pay(bob.address), probe(outer, "0x")]);
        // it succeeds without that room too, and the log is not there
        assert.deepStrictEqual(all.map(statusOf), ["success", "success"]);
        assert.deepStrictEqual(
          all[1]!.logs.map(({ address }) => address),
          [inner],
        );
      }).pipe(Effect.provide(Alice)),
    );

    it.effect("a call that looks at the gas it has is tried once", () =>
      Effect.gen(function* () {
        const contract = yield* deploy(burns(yield* deploy(Burner)));
        const calls = [probe(contract, "0x"), pay(bob.address)];
        const counter = Counting.make();
        const options = { from: alice.address, method: "simulateV1" } as const;
        const { gas } = yield* Tx.simulate(calls, options).pipe(counter.provide);
        const [first] = simulatedGas(counter.requests)[1]!;
        assert.strictEqual(first, 232_057n);
        // that limit, and the margin
        assert.deepStrictEqual(gas, [278_469n, 31_500n]);
        assert.strictEqual(counter.count("eth_simulateV1"), 2);
      }).pipe(Effect.provide(Alice)),
    );

    it.effect("a pending block has no hash to be found by: the tries name it as it was given", () =>
      Effect.gen(function* () {
        const to = yield* deploy(TakesBack);
        const calls = [
          { to, data: "0x" },
          { to: bob.address, value: 1n },
        ] as const;
        const { gas } = yield* Tx.simulate(calls, {
          from: alice.address,
          method: "simulateV1",
          block: "pending",
        });
        assert.deepStrictEqual(gas, [ROOM, 31_500n]);
      }).pipe(Effect.provide(Alice)),
    );

    it.effect(
      "a call that needs more than 2^24 has it: since the fork, the block alone bounds it",
      () =>
        Effect.gen(function* () {
          // 200 filled slots: what they cost is no execution, of which there is 2^24 at most
          const contract = yield* deploy(creating(takesBack(200)));
          const { all, limits } = yield* going([pay(bob.address), probe(contract, "0x")]);
          assert.deepStrictEqual(all.map(statusOf), ["success", "success"]);
          assert.isAbove(Number(limits[1]), 2 ** 24);
          assert.isAtMost(Number(limits[1]), 30_000_000);
        }).pipe(Effect.provide(Alice)),
    );

    it.effect("one call that needs almost 2^24 has the whole of the margin", () =>
      Effect.gen(function* () {
        const to = yield* deploy(creating(takesBack(145)));
        const estimate = yield* Eth.estimateGas({ from: alice.address, to });
        assert.isBelow(Number(estimate), 2 ** 24);
        const { all, limits } = yield* going([probe(to, "0x")]);
        assert.deepStrictEqual(all.map(statusOf), ["success"]);
        assert.deepStrictEqual(limits, [(estimate * 6n) / 5n]);
        assert.isAbove(Number(limits[0]), 2 ** 24);
      }).pipe(Effect.provide(Alice)),
    );

    it.effect("a limit is never above what a block holds", () =>
      Effect.gen(function* () {
        // it uses more than two thirds of a block: half as much again is no limit a node takes
        const { creation } = creating("5b".repeat(16_000));
        const { all, limits } = yield* going([
          { data: creation, value: 0n } as never,
          pay(bob.address),
        ]);
        assert.deepStrictEqual(all.map(statusOf), ["success", "success"]);
        assert.isAbove(Number(all[0]!.gasUsed), 20_000_000);
        assert.strictEqual(limits[0], 30_000_000n);
      }).pipe(Effect.provide(Alice)),
    );

    it.effect("a limit that is set stays, and the others are found", () =>
      Effect.gen(function* () {
        const contract = yield* deploy(TakesBack);
        const calls = [pay(bob.address), probe(contract, "0x")];
        const { limits } = yield* going(calls, { fields: [{ gas: 50_000n }, {}] });
        assert.deepStrictEqual(limits, [50_000n, ROOM]);
      }).pipe(Effect.provide(Alice)),
    );

    it.effect("Tx.simulate gives the same limits, on the block and the state it was given", () =>
      Effect.gen(function* () {
        const to = yield* deploy(TakesBack);
        const calls = [
          { to, data: "0x" },
          { to: bob.address, value: 1n },
        ] as const;
        const options = { from: alice.address, method: "simulateV1" } as const;
        assert.deepStrictEqual((yield* Tx.simulate(calls, options)).gas, [ROOM, 31_500n]);
        const went = yield* Tx.send(calls, { fields: [{ gas: ROOM }, { gas: 31_500n }] });
        assert.deepStrictEqual(went.map(statusOf), ["success", "success"]);

        // the code is there for the simulation alone
        const nowhere = [{ to: unused(9), data: "0x" }, calls[1]] as const;
        const stateOverride = { [unused(9)]: { code: `0x${takesBack(8)}` } } as const;
        const pretended = yield* Tx.simulate(nowhere, { ...options, stateOverride });
        assert.deepStrictEqual(pretended.gas, [ROOM, 31_500n]);

        // nor does a block that is pretended change what they need: the node makes those before it
        const head = yield* Eth.blockNumber();
        const later = { ...options, blockOverride: { number: head + 5n } };
        assert.deepStrictEqual((yield* Tx.simulate(calls, later)).gas, [ROOM, 31_500n]);

        // and it does something else since the block that is asked for
        const once = yield* deploy(TakesBackOnce);
        const block = yield* Eth.blockNumber();
        yield* stop(once);
        const old = [{ to: once, data: "0x" }, calls[1]] as const;
        assert.instanceOf(yield* Effect.flip(Tx.simulate(old, options)), Tx.Reverted);
        const before = yield* Tx.simulate(old, { ...options, block });
        assert.deepStrictEqual(before.gas, [ROOM_ONCE, 31_500n]);
      }).pipe(Effect.provide(Alice)),
    );

    it.effect("a chain that moves in between changes nothing: every try is on the same block", () =>
      Effect.gen(function* () {
        const contract = yield* deploy(TakesBackOnce);
        let asked = 0;
        const moves = Effect.updateService(Transport.Transport, (inner) =>
          Transport.Transport.of({
            request: (method, params) =>
              method === "eth_simulateV1" && ++asked === 2
                ? stop(contract).pipe(
                    Effect.orDie,
                    Effect.andThen(inner.request(method, params)),
                    Effect.provideService(Transport.Transport, inner),
                  )
                : inner.request(method, params),
          }),
        );
        const calls = [pay(bob.address), probe(contract, "0x")];
        const options = { from: alice.address, method: "simulateV1" } as const;
        const { gas } = yield* Tx.simulate(calls, options).pipe(moves);
        assert.deepStrictEqual(gas, [31_500n, ROOM_ONCE]);
        assert.strictEqual(asked, 5);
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

    it.effect(
      "a call that fails with all the gas there is stops the send before anything is signed",
      () =>
        Effect.gen(function* () {
          const counter = Counting.make();
          let asked = 0;
          // the second call goes through at first, and never again
          const moody = Effect.updateService(Transport.Transport, (inner) =>
            Transport.Transport.of({
              request: (method, params) =>
                method === "eth_simulateV1" && ++asked > 1
                  ? Effect.map(inner.request(method, params), (answer) =>
                      (answer as Array<{ calls: Array<object> }>).map((block) => ({
                        ...block,
                        calls: block.calls.map((call, index) =>
                          index === 1 ? { ...call, status: "0x0", returnData: "0x08c379a0" } : call,
                        ),
                      })),
                    )
                  : inner.request(method, params),
            }),
          );
          const error = yield* sent(alice.address, [pay(bob.address), pay(bob.address)]).pipe(
            moody,
            counter.provide,
            Effect.flip,
          );
          assert.strictEqual(error._tag, "EstimateReverted");
          if (error._tag === "EstimateReverted") {
            assert.strictEqual(error.call, 1);
            assert.strictEqual(error.data, "0x08c379a0");
          }
          assert.strictEqual(counter.count("eth_sendRawTransaction"), 0);
        }).pipe(Effect.provide(Alice)),
    );

    it.effect("a node that refuses to try the limits stops the send, with what it says", () =>
      Effect.gen(function* () {
        const contract = yield* deploy(TakesBack);
        const calls = [pay(bob.address), probe(contract, "0x")];
        // at the first try, and once a limit was seen to be short
        for (const from of [2, 3]) {
          let asked = 0;
          const refusing = Effect.updateService(Transport.Transport, (inner) =>
            Transport.Transport.of({
              request: (method, params) =>
                method === "eth_simulateV1" && ++asked >= from
                  ? Effect.fail(RpcError.fromWire({ code: -32005, message: "too many requests" }))
                  : inner.request(method, params),
            }),
          );
          const counter = Counting.make();
          const refused = yield* sent(alice.address, calls).pipe(
            refusing,
            counter.provide,
            Effect.flip,
          );
          assert.strictEqual(refused.message, "too many requests");
          assert.strictEqual(asked, from);
          assert.strictEqual(counter.count("eth_sendRawTransaction"), 0);

          asked = 0;
          const options = { from: alice.address, method: "simulateV1" } as const;
          const list = [
            { to: bob.address, value: 1n },
            { to: contract, data: "0x" },
          ] as const;
          const error = yield* Tx.simulate(list, options).pipe(refusing, Effect.flip);
          assert.strictEqual(error.message, "too many requests");
        }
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

    it.effect("an empty transaction, which fills a nonce, is measured too", () =>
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
        // the 12,000 a transfer to oneself costs, and a fifth more
        assert.strictEqual(filler.gas, 14_400n);
        const receipt = yield* Eth.getTransactionReceipt(filler.hash);
        assert.strictEqual(receipt!.status, "success");
        assert.strictEqual(receipt!.gasUsed, 12_000n);
      }).pipe(Effect.provide(Fast), Effect.provide(Logger.layer([]))),
    );
  },
  glamsterdam,
);
