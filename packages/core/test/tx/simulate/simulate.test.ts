import { assert, describe, it } from "@effect/vitest";
import { Effect, Latch } from "effect";
import { encodeErrorResult } from "viem";
import {
  Address,
  Call,
  Erc20,
  type Hex,
  Revert,
  RpcError,
  Transport,
  TransportError,
  Tx,
} from "../../../src/index.ts";
import { runtime } from "../../../src/internal/bytecode/Executor.ts";
import { withExecutor } from "../../../src/tx/simulate/executor.ts";
import { pack } from "../../../src/tx/simulate/pack.ts";
import { Probe } from "../../contract/definitions.ts";
import { fieldsOf } from "../../contract/logs.ts";
import * as CompiledProbe from "../../fixtures/contracts/Probe.ts";
import { alice, bob, holding, made, word } from "./kit.ts";

// What a node answers, written by the test: the shapes anvil does not give, and the failures.

/**
 * A node a test writes: each method answers with what its function gives for
 * the params. An answer that is an `RpcError` or a `TransportError` is the
 * failure of the request. The sender has no code, unless `eth_getCode` says
 * otherwise.
 */
type Answers = Readonly<Record<string, (params: ReadonlyArray<unknown>) => unknown>>;

const node = (answers: Answers) => {
  const requests: Array<string> = [];
  const answering: Answers = { eth_getCode: () => "0x", ...answers };
  const transport = Transport.Transport.of({
    request: (method, params) =>
      Effect.suspend(() => {
        requests.push(method);
        const answer = answering[method]?.(params as ReadonlyArray<unknown>);
        return answer instanceof RpcError.RpcError ||
          answer instanceof TransportError.TransportError
          ? Effect.fail(answer)
          : Effect.succeed(answer);
      }),
  });
  return {
    /** The methods the node was asked, in order. */
    requests: requests as ReadonlyArray<string>,
    provide: Effect.provideService(Transport.Transport, transport),
  };
};

const probe = made(1);
const calls = [
  { to: probe, data: Probe.set(7n) },
  { to: probe, data: Probe.value() },
] as const;

const refusal = (code: number, message: string) => RpcError.fromWire({ code, message });
const noSuchMethod = refusal(-32601, "the method does not exist");

/** One call of an `eth_simulateV1` answer. */
const simulated = (call: {
  readonly returnData?: Hex.Hex;
  readonly error?: { readonly code: number; readonly message: string; readonly data?: Hex.Hex };
}) => ({
  status: call.error === undefined ? "0x1" : "0x0",
  returnData: call.returnData ?? "0x",
  gasUsed: "0x5209",
  logs: [],
  ...(call.error && { error: call.error }),
});

/** A block of an `eth_simulateV1` answer: what the definition reads of it, and its calls. */
const block = (...answered: ReadonlyArray<ReturnType<typeof simulated>>) => [
  {
    hash: `0x${"00".repeat(32)}`,
    parentHash: `0x${"00".repeat(32)}`,
    sha3Uncles: `0x${"00".repeat(32)}`,
    miner: `0x${"00".repeat(20)}`,
    stateRoot: `0x${"00".repeat(32)}`,
    transactionsRoot: `0x${"00".repeat(32)}`,
    receiptsRoot: `0x${"00".repeat(32)}`,
    logsBloom: null,
    number: "0x1",
    gasLimit: "0x0",
    gasUsed: "0x0",
    timestamp: "0x0",
    extraData: "0x",
    size: "0x0",
    uncles: [],
    transactions: [],
    calls: answered,
  },
];

/** What the executor returns for calls that succeeded with these words. */
const executed = (...words: ReadonlyArray<bigint>): Hex.Hex =>
  `0x${words.map((value) => `01${"00".repeat(8)}00000020${word(value)}`).join("")}`;

describe("Tx.simulate: what a node answers", () => {
  it.effect("an account that cannot pay is no revert, whatever the code", () =>
    Effect.gen(function* () {
      const unfunded = "insufficient funds for gas * price + value";
      const { provide } = node({
        eth_simulateV1: () => block(simulated({ error: { code: 3, message: unfunded } })),
        eth_call: () => refusal(3, unfunded),
      });
      const error = yield* Effect.flip(Tx.simulate(calls[0], { from: alice })).pipe(provide);
      assert.deepInclude(error, { _tag: "RpcError", message: unfunded });
      assert.deepInclude(error, { reason: { _tag: "InsufficientFunds" } });
    }),
  );

  /** What `fail` reverts with, as viem encodes it from the compiled ABI. */
  const failedWith = (sender: Address.Address, value: bigint) =>
    encodeErrorResult({ abi: CompiledProbe.abi, errorName: "Failed", args: [sender, value] });

  it.effect(
    "reads the revert of an eth_simulateV1 call from its error, or from what it returned",
    () =>
      Effect.gen(function* () {
        const data = failedWith(bob, 7n);
        const shapes = {
          // Geth, anvil: the data is in the error
          "in the error": { error: { code: 3, message: "execution reverted", data } },
          // the data is what the call returned, and the error only says that it reverted
          "in what it returned": {
            returnData: data,
            error: { code: 3, message: "execution reverted" },
          },
          // Nethermind and its kind: a code of their own, the data behind a word
          "behind a prefix": {
            error: {
              code: -32015,
              message: "VM execution error.",
              data: `Reverted ${data}` as never,
            },
          },
        };
        for (const [where, shape] of Object.entries(shapes)) {
          const { provide } = node({
            eth_simulateV1: () =>
              block(simulated({ returnData: `0x${word(0n)}` }), simulated(shape)),
          });
          const failure = yield* Effect.flip(
            Tx.simulate(
              [
                { to: probe, data: Probe.set(7n) },
                { to: probe, data: Probe.fail() },
              ],
              { from: alice, method: "simulateV1" },
            ),
          ).pipe(provide);
          assert.instanceOf(failure, Tx.Reverted, where);
          assert.strictEqual(failure.call, 1, where);
          assert.deepStrictEqual(
            fieldsOf(failure.reason),
            { _tag: "Failed", sender: bob, value: 7n },
            where,
          );
          // the reason holds all the node said of a revert: there is no cause beside it
          assert.isUndefined(failure.cause, where);
        }
      }),
  );

  it.effect("says a call that failed without reverting reverted without data, and why", () =>
    Effect.gen(function* () {
      const outOfGas = { code: -32015, message: "out of gas" };
      const { provide } = node({
        eth_simulateV1: () => block(simulated({ error: outOfGas }), simulated({})),
      });
      const failure = yield* Effect.flip(
        Tx.simulate(calls, { from: alice, method: "simulateV1" }),
      ).pipe(provide);
      assert.instanceOf(failure, Tx.Reverted);
      assert.strictEqual(failure.call, 0);
      assert.instanceOf(failure.reason, Revert.Unknown);
      // what the node said of the call, as the error it is
      assert.instanceOf(failure.cause, RpcError.RpcError);
      assert.deepStrictEqual(
        [failure.cause.code, failure.cause.message, failure.cause.reason._tag],
        [-32015, "out of gas", "ExecutionError"],
      );
      assert.strictEqual(
        failure.message,
        `The first call, set(7) at ${probe}, reverted without data (the node said: out of gas)`,
      );
    }),
  );

  it.effect("says of a call that reverted with nothing that the function may be missing", () =>
    Effect.gen(function* () {
      const { provide } = node({
        eth_simulateV1: () =>
          block(simulated({ error: { code: 3, message: "execution reverted" } })),
      });
      const missing = yield* Effect.flip(
        Tx.simulate([calls[0]], { method: "simulateV1", from: alice }),
      ).pipe(provide);
      assert.instanceOf(missing, Tx.Reverted);
      assert.strictEqual(
        missing.message,
        `set(7) at ${probe} reverted without data: there may be no such function there, or it refuses without saying why`,
      );
      // ether sent with no data calls no function
      const ether = yield* Effect.flip(
        Tx.simulate([{ to: probe, value: 1n }], { method: "simulateV1", from: alice }),
      ).pipe(provide);
      assert.instanceOf(ether, Tx.Reverted);
      assert.strictEqual(ether.message, `a call without data to ${probe} reverted without data`);
    }),
  );

  it.effect("gives each call's gas used and half as much again, rounded down", () =>
    Effect.gen(function* () {
      const { provide } = node({
        eth_simulateV1: () =>
          block(
            simulated({ returnData: `0x${word(0n)}` }),
            simulated({ returnData: `0x${word(7n)}` }),
          ),
      });
      const { results, gas } = yield* Tx.simulate(calls, {
        from: alice,
        method: "simulateV1",
      }).pipe(provide);
      assert.deepStrictEqual(results, [0n, 7n]);
      // 0x5209 is 21,001
      assert.deepStrictEqual(gas, [31_501n, 31_501n]);
    }),
  );

  it.effect("does not take an answer that is not one outcome per call", () =>
    Effect.gen(function* () {
      for (const answer of [[], block(), block(simulated({}))]) {
        const { provide } = node({ eth_simulateV1: () => answer });
        const failure = yield* Effect.flip(
          Tx.simulate(calls, { from: alice, method: "simulateV1" }),
        ).pipe(provide);
        assert.instanceOf(failure, Tx.Unsupported);
        assert.strictEqual(
          failure.message,
          "The calls cannot be simulated: eth_simulateV1 did not answer for each call",
        );
      }
    }),
  );

  it.effect("takes each answer a node has for a state override it refuses", () =>
    Effect.gen(function* () {
      const refusals = [
        // Rootstock
        refusal(-32602, "State override is not allowed"),
        // too many params for the method, as Geth words it
        refusal(-32602, "too many arguments, want at most 2"),
        refusal(-32601, "the method eth_call does not exist"),
        refusal(-32004, "method not supported"),
        // a wallet's provider
        refusal(4200, "unsupported method"),
      ];
      for (const refused of refusals) {
        const { provide, requests } = node({
          eth_call: () => refused,
          eth_simulateV1: () =>
            block(
              simulated({ returnData: `0x${word(0n)}` }),
              simulated({ returnData: `0x${word(7n)}` }),
            ),
        });
        assert.deepStrictEqual((yield* Tx.simulate(calls, { from: alice }).pipe(provide)).results, [
          0n,
          7n,
        ]);
        assert.deepStrictEqual(
          requests,
          ["eth_getCode", "eth_call", "eth_simulateV1"],
          refused.message,
        );
      }
    }),
  );

  it.effect("passes on what is no refusal of the override, and forgets nothing for it", () =>
    Effect.gen(function* () {
      const failures: ReadonlyArray<RpcError.RpcError | TransportError.TransportError> = [
        refusal(-32000, "header not found"),
        refusal(-32005, "rate limit exceeded"),
        refusal(-32603, "internal error"),
        new TransportError.TransportError({ reason: { _tag: "Unreachable" }, message: "no node" }),
      ];
      for (const failing of failures) {
        let answers = 0;
        const { provide, requests } = node({
          // it fails once, then answers
          eth_call: () => (answers++ === 0 ? failing : executed(0n, 7n)),
          eth_simulateV1: () => noSuchMethod,
        });
        yield* Effect.gen(function* () {
          assert.strictEqual(yield* Effect.flip(Tx.simulate(calls, { from: alice })), failing);
          // the node is asked for an override again: it was not taken for one that refuses them
          assert.deepStrictEqual((yield* Tx.simulate(calls, { from: alice })).results, [0n, 7n]);
        }).pipe(provide);
        assert.deepStrictEqual(
          requests,
          ["eth_getCode", "eth_call", "eth_getCode", "eth_call"],
          failing.message,
        );
      }
    }),
  );

  it.effect("passes on what eth_simulateV1 fails with when it is served", () =>
    Effect.gen(function* () {
      // the sender cannot pay for a call: the node refuses to run any
      const poor = refusal(-38014, "insufficient funds for gas * price + value");
      const { provide, requests } = node({
        eth_call: () => refusal(-32602, "State override is not allowed"),
        eth_simulateV1: () => poor,
      });
      assert.strictEqual(
        yield* Effect.flip(Tx.simulate(calls, { from: alice })).pipe(provide),
        poor,
      );
      // nothing ran either way: what the node refused may have been these calls, not the override
      assert.strictEqual(
        yield* Effect.flip(Tx.simulate(calls, { from: alice })).pipe(provide),
        poor,
      );
      assert.deepStrictEqual(requests, [
        "eth_getCode",
        "eth_call",
        "eth_simulateV1",
        "eth_getCode",
        "eth_call",
        "eth_simulateV1",
      ]);
      // one call that reverts with no data, from a node that gives none
      const silent = node({ eth_call: () => refusal(3, "execution reverted") });
      const failure = yield* Effect.flip(
        Tx.simulate({ to: probe, data: Probe.value() }, { from: alice }),
      ).pipe(silent.provide);
      assert.instanceOf(failure, Tx.Reverted);
      assert.instanceOf(failure.reason, Revert.Unknown);
      // and a failure of one call that is no revert is the node's
      const down = node({ eth_call: () => refusal(-32000, "header not found") });
      const passed = yield* Effect.flip(
        Tx.simulate({ to: probe, data: Probe.value() }, { from: alice }),
      ).pipe(down.provide);
      assert.strictEqual(passed._tag, "RpcError");
    }),
  );

  it.effect("remembers a refusal for the transport that gave it, and for no other", () =>
    Effect.gen(function* () {
      const answer = () =>
        block(
          simulated({ returnData: `0x${word(0n)}` }),
          simulated({ returnData: `0x${word(7n)}` }),
        );
      const refusing = node({
        eth_call: () => refusal(-32602, "State override is not allowed"),
        eth_simulateV1: answer,
      });
      const serving = node({ eth_call: () => executed(0n, 7n), eth_simulateV1: answer });
      yield* Tx.simulate(calls, { from: alice }).pipe(refusing.provide);
      yield* Tx.simulate(calls, { from: alice }).pipe(serving.provide);
      yield* Tx.simulate(calls, { from: alice }).pipe(refusing.provide);
      yield* Tx.simulate(calls, { from: alice }).pipe(serving.provide);
      assert.deepStrictEqual(refusing.requests, [
        "eth_getCode",
        "eth_call",
        "eth_simulateV1",
        "eth_simulateV1",
      ]);
      assert.deepStrictEqual(serving.requests, [
        "eth_getCode",
        "eth_call",
        "eth_getCode",
        "eth_call",
      ]);
    }),
  );

  it.effect(
    "runs the calls of a sender with code with eth_simulateV1, whatever the executor said",
    () =>
      Effect.gen(function* () {
        const answer = () =>
          block(
            simulated({ returnData: `0x${word(0n)}` }),
            simulated({ returnData: `0x${word(7n)}` }),
          );
        // what the executor answers is not taken, a success or a revert
        for (const executor of [executed(1n, 2n), `0x00${"00".repeat(8)}00000000` as const]) {
          const { provide, requests } = node({
            eth_getCode: () => CompiledProbe.runtime,
            eth_call: () => executor,
            eth_simulateV1: answer,
          });
          const { results, gas } = yield* Tx.simulate(calls, { from: alice }).pipe(provide);
          assert.deepStrictEqual(results, [0n, 7n]);
          assert.strictEqual(gas?.length, 2);
          assert.deepStrictEqual(requests, ["eth_getCode", "eth_call", "eth_simulateV1"]);
        }
        // a node that refuses the override is remembered once eth_simulateV1 ran the calls
        const refusing = node({
          eth_getCode: () => CompiledProbe.runtime,
          eth_call: () => refusal(-32602, "State override is not allowed"),
          eth_simulateV1: answer,
        });
        yield* Tx.simulate(calls, { from: alice }).pipe(refusing.provide);
        yield* Tx.simulate(calls, { from: alice }).pipe(refusing.provide);
        assert.deepStrictEqual(refusing.requests, [
          "eth_getCode",
          "eth_call",
          "eth_simulateV1",
          "eth_simulateV1",
        ]);
        // what the code could not be read for is the failure: the executor's answer may be false
        const blind = node({
          eth_getCode: () => refusal(-32000, "header not found"),
          eth_call: () => executed(0n, 7n),
        });
        const failure = yield* Effect.flip(Tx.simulate(calls, { from: alice })).pipe(blind.provide);
        assert.strictEqual(failure._tag, "RpcError");
        assert.strictEqual(failure.message, "header not found");
      }),
  );

  it.effect("takes the code a state override gives the sender, and asks for none", () =>
    Effect.gen(function* () {
      const answer = () =>
        block(
          simulated({ returnData: `0x${word(0n)}` }),
          simulated({ returnData: `0x${word(7n)}` }),
        );
      const options = (code: Hex.Hex) => ({ from: alice, stateOverride: { [alice]: { code } } });
      // code on an account: the code given runs, with eth_simulateV1
      const account = node({ eth_call: () => executed(0n, 7n), eth_simulateV1: answer });
      yield* Tx.simulate(calls, options("0x00")).pipe(account.provide);
      assert.deepStrictEqual(account.requests, ["eth_simulateV1"]);
      // no code on a contract: it is an account for the calls, and the executor runs them
      const contract = node({
        eth_getCode: () => CompiledProbe.runtime,
        eth_call: () => executed(0n, 7n),
        eth_simulateV1: answer,
      });
      yield* Tx.simulate(calls, options("0x")).pipe(contract.provide);
      assert.deepStrictEqual(contract.requests, ["eth_call"]);
    }),
  );

  it.effect(
    "takes what is piped: the sender of Tx.from, the block and the state of Call.block and Call.stateOverride; its argument wins",
    () =>
      Effect.gen(function* () {
        const sent: Array<ReadonlyArray<unknown>> = [];
        const transport = Transport.Transport.of({
          request: (method, params) =>
            Effect.sync(() => {
              sent.push([method, ...(params as ReadonlyArray<unknown>)]);
              return block(
                simulated({ returnData: `0x${word(0n)}` }),
                simulated({ returnData: `0x${word(7n)}` }),
              );
            }),
        });
        /** The sender, the block and the state of the one `eth_simulateV1` a simulation sent. */
        const asked = <E>(simulation: Effect.Effect<unknown, E, Transport.Transport>) =>
          Effect.gen(function* () {
            sent.length = 0;
            yield* simulation.pipe(Effect.provideService(Transport.Transport, transport));
            assert.lengthOf(sent, 1);
            const [method, request, at] = sent[0]! as readonly [
              string,
              {
                readonly blockStateCalls: ReadonlyArray<{
                  readonly stateOverrides?: unknown;
                  readonly calls: ReadonlyArray<{ readonly from: string }>;
                }>;
              },
              unknown,
            ];
            assert.strictEqual(method, "eth_simulateV1");
            const [{ stateOverrides, calls: sentCalls }] = request.blockStateCalls as [
              (typeof request.blockStateCalls)[number],
            ];
            return { from: sentCalls[0]!.from, block: at, state: stateOverrides };
          });
        const v1 = { method: "simulateV1" } as const;
        // piped: the sender of Tx.from, the block of Call.block, the state of Call.stateOverride
        const piped = yield* asked(
          Tx.simulate(calls, v1).pipe(
            Tx.from(alice),
            Call.block(5n),
            Call.stateOverride({ [alice]: { balance: 5n } }),
            holding(bob).provide,
          ),
        );
        assert.deepStrictEqual(piped, {
          from: Address.checksum(alice),
          block: "0x5",
          state: { [Address.checksum(alice)]: { balance: "0x5" } },
        });
        // given as its argument, each wins over what is piped
        const given = yield* asked(
          Tx.simulate(calls, {
            ...v1,
            from: bob,
            block: 6n,
            stateOverride: { [bob]: { balance: 6n } },
          }).pipe(Tx.from(alice), Call.block(5n), Call.stateOverride({ [alice]: { balance: 5n } })),
        );
        assert.deepStrictEqual(given, {
          from: Address.checksum(bob),
          block: "0x6",
          state: { [Address.checksum(bob)]: { balance: "0x6" } },
        });
        // Call.from and Call.gas speak of reads: a simulation is from the signer still
        const reads = yield* asked(
          Tx.simulate(calls, v1).pipe(
            Call.from(alice),
            Call.gas(1n),
            Call.unbatched,
            holding(bob).provide,
          ),
        );
        assert.deepStrictEqual(reads, {
          from: Address.checksum(bob),
          block: "latest",
          state: undefined,
        });
        assert.notInclude(JSON.stringify(sent), '"gas"');
      }),
  );

  it.effect("sends each way its request: the calls, their sender, the block and the state", () =>
    Effect.gen(function* () {
      const sent: Array<ReadonlyArray<unknown>> = [];
      const transport = Transport.Transport.of({
        request: (method, params) =>
          Effect.sync(() => {
            sent.push([method, ...(params as ReadonlyArray<unknown>)]);
            if (method === "eth_getCode") return "0x";
            return method === "eth_call"
              ? executed(0n, 7n)
              : block(
                  simulated({ returnData: `0x${word(0n)}` }),
                  simulated({ returnData: `0x${word(7n)}` }),
                );
          }),
      });
      const stateOverride = { [alice]: { balance: 5n }, [made(1)]: { code: "0x00" as const } };
      const options = { from: alice, block: 19_000_000n, stateOverride };
      yield* Effect.gen(function* () {
        yield* Tx.simulate(calls, options);
        yield* Tx.simulate(calls, { ...options, method: "simulateV1" });
        yield* Tx.simulate(calls);
      }).pipe(Effect.provideService(Transport.Transport, transport), holding(bob).provide);
      const [set, value] = yield* Effect.forEach(calls, Call.encode);
      const packed = pack([
        { to: made(1), value: 0n, data: set!.data },
        { to: made(1), value: 0n, data: value!.data },
      ]);
      // every address is written in EIP-55: the calls, and the keys of the overrides
      const sender = Address.checksum(alice);
      const target = Address.checksum(made(1));
      const wire = { [sender]: { balance: "0x5" }, [target]: { code: "0x00" } };
      const signer = Address.checksum(bob);
      assert.deepStrictEqual(sent, [
        // the sender's code, at the block of the calls, beside the executor's call
        ["eth_getCode", sender, "0x121eac0"],
        // the executor joins what was put on the sender
        [
          "eth_call",
          { from: sender, to: sender, data: packed },
          "0x121eac0",
          { ...wire, [sender]: { balance: "0x5", code: runtime } },
        ],
        [
          "eth_simulateV1",
          {
            blockStateCalls: [
              {
                stateOverrides: wire,
                calls: [
                  { from: sender, to: target, data: set!.data, value: "0x0" },
                  { from: sender, to: target, data: value!.data, value: "0x0" },
                ],
              },
            ],
          },
          "0x121eac0",
        ],
        // no option: the account of the signer, at the latest block, on the state of the chain
        ["eth_getCode", signer, "latest"],
        [
          "eth_call",
          { from: signer, to: signer, data: packed },
          "latest",
          { [signer]: { code: runtime } },
        ],
      ]);
    }),
  );

  it("places the executor on the sender, next to what was put there", () => {
    assert.deepStrictEqual(withExecutor(alice), { [alice]: { code: runtime } });
    const stateOverride = {
      [alice]: { balance: 1n, nonce: 2, stateDiff: { "0x1": "0x2" }, code: "0x00" },
      [bob]: { code: "0x00" },
    } as const;
    assert.deepStrictEqual(withExecutor(alice, stateOverride), {
      [alice]: { balance: 1n, nonce: 2, stateDiff: { "0x1": "0x2" }, code: runtime },
      [bob]: { code: "0x00" },
    });
    // and what was given is not changed
    assert.strictEqual(stateOverride[alice]?.code, "0x00");
  });
});

describe("Tx.simulate: the code of tokens that returned nothing", () => {
  const [first, second] = [made(2), made(3)];
  const approvals = [Erc20(first).approve(bob, 1n), Erc20(second).approve(bob, 1n)] as const;
  const silent = () => block(simulated({}), simulated({}));

  it.effect("fails with what the node said when it does not give the code", () =>
    Effect.gen(function* () {
      // "no code" and "there is code" would both be a guess, and the second a false success
      for (const said of [
        refusal(-32000, "missing trie node"),
        new TransportError.TransportError({
          reason: { _tag: "Unreachable" },
          message: "no answer",
        }),
      ]) {
        const { provide } = node({ eth_simulateV1: silent, eth_getCode: () => said });
        const failure = yield* Effect.flip(
          Tx.simulate(approvals, { from: alice, method: "simulateV1" }).pipe(provide),
        );
        assert.strictEqual(failure, said);
      }
    }),
  );

  it.effect("asks for no code after a call that failed, whose revert is the failure", () =>
    Effect.gen(function* () {
      const reverted = simulated({ error: { code: 3, message: "reverted", data: "0xdeadbeef" } });
      const { provide, requests } = node({
        eth_simulateV1: () => block(reverted, simulated({})),
        // a node without the state of the block: its refusal would hide the revert
        eth_getCode: () => refusal(-32000, "missing trie node"),
      });
      const failure = yield* Effect.flip(
        Tx.simulate(approvals, { from: alice, method: "simulateV1" }).pipe(provide),
      );
      assert.instanceOf(failure, Tx.Reverted);
      assert.strictEqual(failure.call, 0);
      assert.deepStrictEqual(requests, ["eth_simulateV1"]);
    }),
  );

  it.effect("asks for the code of the sender once, when the sender is what was called", () =>
    Effect.gen(function* () {
      const calls = [Erc20(alice).approve(bob, 1n), Erc20(alice).approve(bob, 2n)] as const;
      const empty = `0x${`01${"00".repeat(12)}`.repeat(2)}` as Hex.Hex;
      const bare = node({ eth_call: () => empty });
      const failure = yield* Effect.flip(Tx.simulate(calls, { from: alice }).pipe(bare.provide));
      assert.strictEqual(
        failure.message,
        `approve: it returned no data: there was no contract at ${alice} before these calls`,
      );
      assert.deepStrictEqual(bare.requests, ["eth_getCode", "eth_call"]);
      // a token that is the sender: what it is asked with is its code too
      const token = node({
        eth_getCode: () => "0x00",
        eth_call: () => empty,
        eth_simulateV1: silent,
      });
      const { results } = yield* Tx.simulate(calls, { from: alice }).pipe(token.provide);
      assert.deepStrictEqual(results, [true, true]);
      assert.deepStrictEqual(token.requests, ["eth_getCode", "eth_call", "eth_simulateV1"]);
    }),
  );

  it.effect("asks for the code of each address at once", () =>
    Effect.gen(function* () {
      const both = yield* Latch.make();
      let asked = 0;
      const transport = Transport.Transport.of({
        request: (method) =>
          method === "eth_simulateV1"
            ? Effect.succeed(silent())
            : Effect.suspend(() => {
                asked += 1;
                // the first is answered once the second is asked
                return Effect.as(asked === 2 ? both.open : both.await, "0x00");
              }),
      });
      const { results } = yield* Tx.simulate(approvals, {
        from: alice,
        method: "simulateV1",
      }).pipe(Effect.provideService(Transport.Transport, transport));
      assert.deepStrictEqual(results, [true, true]);
      assert.strictEqual(asked, 2);
    }),
  );
});
