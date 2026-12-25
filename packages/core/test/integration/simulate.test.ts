import { afterAll, assert, describe, layer } from "@effect/vitest";
import { Effect, Result } from "effect";
import { Abi, type Address, Contract, Erc20, Hex, Revert, Tx } from "../../src/index.ts";
import { runtime } from "../../src/internal/bytecode/Executor.ts";
import { Probe } from "../contract/definitions.ts";
import { fieldsOf } from "../contract/logs.ts";
import * as CompiledPool from "../fixtures/contracts/Pool.ts";
import * as CompiledProbe from "../fixtures/contracts/Probe.ts";
import * as CompiledToken from "../fixtures/contracts/Token.ts";
import * as CompiledWrapped from "../fixtures/contracts/Wrapped.ts";
import { Pool } from "../tx/simulate/kit.ts";
import { Eth, Web3 } from "../../src/rpc.ts";
import { Http, httpUrl, report, summary } from "./harness.ts";

// `Tx.simulate` on a real client, with both ways of running several calls. Nothing is sent and
// nothing has to be deployed: the contract the calls reach is placed by a state override, at an
// address that has no code on any chain, and so is the ether the sender pays with.

if (httpUrl !== undefined) afterAll(() => console.log(summary()));

const sender = "0x5a17e23ab9c4d7f18e06b3c2a9d4f5e6071829ab" as Address.Address;
const probe = "0x9c0be5a7d1f24e63b8a05d7c21e4f6a3b9d80c17" as Address.Address;
const coin = "0x3b7d15f0c92ae684d1f7e05ab86c42d9e13f7a06" as Address.Address;
/** What the sender has: on Monad, less than 10 MON may be left to it only by one call of a block. */
const eth = 100n * 10n ** 18n;
const stateOverride = {
  [probe]: { code: CompiledProbe.runtime },
  [sender]: { balance: eth },
};

/** Six calls, each seeing the ones before it: the last asks the sender the questions of a token. */
const calls = [
  { to: probe, data: Probe.who() },
  { to: probe, data: Probe.set(7n) },
  { to: probe, data: Probe.set(9n) },
  { to: probe, data: Probe.value() },
  { to: probe, data: Probe.pay(), value: 5n },
  { to: probe, data: Probe.hook() },
] as const;

/** A call that writes the value the next one sees, one that fails, and one more. */
const failing = [
  { to: probe, data: Probe.set(7n) },
  { to: probe, data: Probe.fail() },
  { to: probe, data: Probe.set(9n) },
] as const;

/** What the calls after the first return, but for the last, whoever runs them. */
const expected = [0n, 7n, 9n, 5n] as const;
const answered = (all: boolean) => ({ erc721: all, erc1155: all, erc1155Batch: all });

/**
 * Checks who the first call saw. The caller is the sender on every node. The origin is the
 * node's to say: one that gives no origin to a sender with code goes to the report.
 */
const sawTheSender = (way: string, who: { readonly sender: string; readonly origin: string }) => {
  assert.strictEqual(who.sender, sender);
  if (who.origin !== sender) report.notes.add(`${way}: tx.origin is ${who.origin}, not the sender`);
};

/** What a simulation gave, or `undefined` with a note where the node does not serve its way. */
const ifServed = <A, E, R>(way: string, simulation: Effect.Effect<A, E | Tx.Unsupported, R>) =>
  Effect.catchIf(
    simulation,
    (error): error is Tx.Unsupported => error instanceof Tx.Unsupported,
    (unsupported) =>
      Effect.sync(() => {
        report.notes.add(`${way}: ${unsupported.message}`);
        return undefined;
      }),
  );

describe.skipIf(httpUrl === undefined)("Tx.simulate on a real node", () => {
  layer(Http(httpUrl ?? ""), { excludeTestServices: true })("over HTTP", (it) => {
    it.effect("runs six calls with the executor placed on the sender", () =>
      Effect.gen(function* () {
        report.node = yield* Effect.orElseSucceed(Web3.clientVersion(), () => report.node);
        const options = { from: sender, stateOverride, method: "override" } as const;
        const simulation = yield* ifServed("override", Tx.simulate(calls, options));
        if (simulation === undefined) return;
        const [who, ...rest] = simulation.results;
        sawTheSender("override", who);
        assert.deepStrictEqual(rest, [...expected, answered(true)]);
        assert.isUndefined(simulation.gas);
        report.notes.add(`override: served, with ${Hex.size(runtime)} bytes of code on the sender`);

        // a custom error, with the value the call before it wrote
        const failure = yield* Effect.flip(Tx.simulate(failing, options));
        assert.instanceOf(failure, Tx.Reverted);
        assert.strictEqual(failure.call, 1);
        assert.deepStrictEqual(fieldsOf(failure.reason), { _tag: "Failed", sender, value: 7n });
      }),
    );

    it.effect("runs them with eth_simulateV1, and gives a gas limit for each", () =>
      Effect.gen(function* () {
        const options = { from: sender, stateOverride, method: "simulateV1" } as const;
        const simulation = yield* ifServed("simulateV1", Tx.simulate(calls, options));
        if (simulation === undefined) return;
        const [who, ...rest] = simulation.results;
        sawTheSender("simulateV1", who);
        // the sender is the account it is: it has no code to answer a token with
        assert.deepStrictEqual(rest, [...expected, answered(false)]);
        assert.strictEqual(simulation.gas?.length, calls.length);
        assert.isTrue(simulation.gas?.every((gas) => gas >= 21_000n));
        report.notes.add(`simulateV1: served, gas limits ${simulation.gas?.join(", ")}`);

        const failure = yield* Effect.flip(Tx.simulate(failing, options));
        assert.instanceOf(failure, Tx.Reverted);
        assert.strictEqual(failure.call, 1);
        assert.deepStrictEqual(fieldsOf(failure.reason), { _tag: "Failed", sender, value: 7n });
      }),
    );

    it.effect("picks the first way the node serves, or says that it serves neither", () =>
      Effect.gen(function* () {
        const picked = yield* Effect.result(Tx.simulate(calls, { from: sender, stateOverride }));
        if (Result.isFailure(picked)) {
          assert.instanceOf(picked.failure, Tx.Unsupported);
          assert.strictEqual(picked.failure.reason._tag, "Simulation");
          return void report.notes.add(`neither way: ${picked.failure.message}`);
        }
        const { results, gas } = picked.success;
        const [who, ...rest] = results;
        assert.strictEqual(who.sender, sender);
        // the executor answers the token, and gives no gas: eth_simulateV1 does the opposite
        assert.deepStrictEqual(rest, [...expected, answered(gas === undefined)]);
        report.notes.add(`picked: ${gas === undefined ? "override" : "simulateV1"}`);
      }),
    );

    it.effect("runs the calls of a sender with code with eth_simulateV1, or says it cannot", () =>
      Effect.gen(function* () {
        // the pool's code on the sender, and another pool that each call supplies back into it
        const pool = "0x7e1f0c4ab95d23e86f0a9b1c3d5e7f8091a2b3c4" as Address.Address;
        const pooled = {
          [sender]: { code: CompiledPool.runtime },
          [pool]: { code: CompiledPool.runtime },
        };
        const given = yield* ifServed(
          "a sender given code",
          Tx.simulate(
            [
              { to: pool, data: Pool.supplyBack(5n) },
              { to: pool, data: Pool.supplyBack(3n) },
            ],
            { from: sender, stateOverride: pooled },
          ),
        );
        if (given !== undefined) {
          assert.deepStrictEqual(given.results, [5n, 8n]);
          assert.strictEqual(given.gas?.length, 2);
          report.notes.add("a sender given code: simulateV1, the calls back reached its code");
        }
        // Multicall3 where it is deployed: a sender whose code the node gives
        const multicall3 = "0xca11bde05977b3631167028862be2a173976ca11" as Address.Address;
        if ((yield* Eth.getCode(multicall3, "latest")) === "0x") {
          return void report.notes.add("a contract sender: no Multicall3 here");
        }
        const deployed = yield* ifServed(
          "a contract sender",
          Tx.simulate(
            [
              { to: probe, data: Probe.set(7n) },
              { to: probe, data: Probe.value() },
            ],
            { from: multicall3, stateOverride },
          ),
        );
        if (deployed === undefined) return;
        assert.deepStrictEqual(deployed.results, [0n, 7n]);
        assert.strictEqual(deployed.gas?.length, 2);
        report.notes.add("a contract sender: simulateV1");
      }),
    );

    it.effect("previews what calls give and take, and what somebody else may take after them", () =>
      Effect.gen(function* () {
        // ether as a token: its `deposit` has no `Transfer`, and `sell` gives ether back
        const Wrapped = Contract.make(
          Abi.parse(["function deposit(address to) payable", "function sell(uint256 value)"]),
        );
        const previewed = yield* ifServed(
          "preview",
          Tx.preview(
            [
              Wrapped(probe).deposit(sender).pipe(Tx.value(50n)),
              Wrapped(probe).sell(20n),
              Erc20(coin).approve(probe, 7n),
            ],
            {
              from: sender,
              metadata: true,
              stateOverride: {
                ...stateOverride,
                [probe]: { code: CompiledWrapped.runtime },
                [coin]: { code: CompiledToken.runtime },
              },
            },
          ),
        );
        if (previewed === undefined) return;
        assert.deepStrictEqual(previewed.changes, [
          { _tag: "Ether", before: eth, after: eth - 30n, diff: -30n },
          {
            _tag: "Token",
            token: probe,
            before: 0n,
            after: 30n,
            diff: 30n,
            symbol: "WRAP",
            decimals: 18,
          },
        ]);
        assert.deepStrictEqual(
          previewed.approvals.map((approval) => [approval._tag, approval.token, approval.spender]),
          [["Token", coin, probe]],
        );
        assert.deepStrictEqual(previewed.unread, []);
        assert.strictEqual(previewed.gas.length, 3);
        report.notes.add("preview: served, with the fees of the calls in no balance");
      }),
    );

    it.effect("reads an approval of USDT, which returns nothing, as `true`", () =>
      Effect.gen(function* () {
        // its code has no licence, so no copy of it is among the fixtures
        const usdt = "0xdac17f958d2ee523a2206206994597c13d831ec7" as Address.Address;
        if ((yield* Eth.getCode(usdt, "latest")) === "0x") {
          return void report.notes.add("USDT: not on this chain");
        }
        const approvals = [Erc20(usdt).approve(probe, 0n), Erc20(usdt).approve(probe, 1n)] as const;
        for (const method of ["override", "simulateV1"] as const) {
          const simulation = yield* ifServed(
            `USDT, ${method}`,
            Tx.simulate(approvals, { from: sender, method }),
          );
          if (simulation === undefined) continue;
          assert.deepStrictEqual(simulation.results, [true, true]);
          report.notes.add(`USDT, ${method}: approved`);
        }
        const alone = yield* Tx.simulate(approvals[1], { from: sender });
        assert.deepStrictEqual(alone.results, [true]);
      }),
    );

    it.effect("names a transfer of USDT above the balance, which takes all the gas", () =>
      Effect.gen(function* () {
        const usdt = "0xdac17f958d2ee523a2206206994597c13d831ec7" as Address.Address;
        if ((yield* Eth.getCode(usdt, "latest")) === "0x") return;
        const { approve, transfer } = Erc20(usdt);
        const says = (error: unknown, call: number) => {
          assert(error instanceof Tx.Reverted, String(error));
          assert.strictEqual(error.call, call);
          assert.instanceOf(error.reason, Revert.Unknown);
          report.notes.add(`USDT: ${error.message}`);
        };
        const alone = { from: sender };
        says(yield* Effect.flip(Tx.simulate(transfer(probe, 1n), alone)), 0);
        says(yield* Effect.flip(Tx.estimate(transfer(probe, 1n), alone)), 0);
        // the calls after it have no gas left, and the node refuses the list
        const calls = [approve(probe, 1n), transfer(probe, 1n), approve(probe, 0n)] as const;
        const options = { from: sender, method: "simulateV1" } as const;
        const simulated = Effect.flip(Tx.simulate(calls, options));
        const failure = yield* simulated;
        if (failure instanceof Tx.Unsupported) return void report.notes.add(failure.message);
        says(failure, 1);
        says(yield* Effect.flip(Tx.estimate(calls, alone)), 1);
      }),
    );
  });
});
