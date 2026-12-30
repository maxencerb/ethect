import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { Address, Call, type Hex, Revert, RpcError, Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import * as Fixtures from "../harness/fixtures.ts";
import * as MockChain from "../harness/mockChain.ts";

const alice = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address.Address;
const TOKEN = "0x5fbdb2315678afecb367f032d93f642f64180aa3" as Address.Address;
// as a request has them: every address is written in EIP-55
const wire = { alice: Address.checksum(alice), TOKEN: Address.checksum(TOKEN) };
const word = (value: bigint | number) => `0x${value.toString(16).padStart(64, "0")}`;

type Answer = (params: ReadonlyArray<unknown>) => unknown;

/**
 * A node a test writes: a chain of ten blocks on chain 10, with the answers
 * given for the other methods. An answer that is an `RpcError` is the error
 * the node answers with.
 */
const node = (answers: Readonly<Record<string, Answer>> = {}) => {
  const chain = MockChain.make({ length: 10, chainId: 10 });
  const calls: Array<ReadonlyArray<unknown>> = [];
  const transport = Transport.Transport.of({
    request: (method, params) =>
      Effect.suspend(() => {
        const given = params as ReadonlyArray<unknown>;
        calls.push([method, ...given]);
        const answer = method in answers ? answers[method]!(given) : chain.answer(method, given);
        return answer instanceof RpcError.RpcError ? Effect.fail(answer) : Effect.succeed(answer);
      }),
  });
  return {
    chain,
    transport,
    /** Every request the node got: its method, then its params. */
    calls: calls as ReadonlyArray<ReadonlyArray<unknown>>,
    /** The request, as the reader `Call.direct` gives calls it. */
    call: (request: Partial<Call.Request>) =>
      Effect.gen(function* () {
        const reader = yield* Call.Reader;
        return yield* reader.call({
          to: TOKEN,
          data: "0x18160ddd",
          block: "latest",
          batch: true,
          ...request,
        });
      }).pipe(Effect.provide(Call.direct), Effect.provideService(Transport.Transport, transport)),
  };
};

describe("Call.direct: a call", () => {
  it.effect("is one eth_call, at the block of the request", () =>
    Effect.gen(function* () {
      const { call, calls } = node({ eth_call: () => "0x2a" });
      assert.strictEqual(yield* call({}), "0x2a");
      assert.strictEqual(yield* call({ block: 19_000_000n }), "0x2a");
      assert.strictEqual(yield* call({ block: "finalized", batch: false }), "0x2a");
      assert.deepStrictEqual(calls, [
        ["eth_call", { to: wire.TOKEN, data: "0x18160ddd" }, "latest"],
        ["eth_call", { to: wire.TOKEN, data: "0x18160ddd" }, "0x121eac0"],
        ["eth_call", { to: wire.TOKEN, data: "0x18160ddd" }, "finalized"],
      ]);
    }),
  );

  it.effect("carries the sender, the gas and the overrides the request has", () =>
    Effect.gen(function* () {
      const { call, calls } = node({ eth_call: () => "0x" });
      const stateOverride = { [TOKEN]: { balance: 1n } };
      yield* call({ from: alice, gas: 100_000n });
      yield* call({ stateOverride });
      yield* call({ stateOverride, blockOverride: { number: 5n } });
      // a block override is the fourth param: the third is sent with nothing in it
      yield* call({ blockOverride: { time: 9n } });
      const request = { to: wire.TOKEN, data: "0x18160ddd" };
      assert.deepStrictEqual(calls, [
        ["eth_call", { ...request, from: wire.alice, gas: "0x186a0" }, "latest"],
        ["eth_call", request, "latest", { [wire.TOKEN]: { balance: "0x1" } }],
        ["eth_call", request, "latest", { [wire.TOKEN]: { balance: "0x1" } }, { number: "0x5" }],
        ["eth_call", request, "latest", {}, { time: "0x9" }],
      ]);
    }),
  );

  it.effect("has no address for a deployment", () =>
    Effect.gen(function* () {
      const { call, calls } = node({ eth_call: () => "0x6000" });
      yield* call({ to: undefined, data: "0x6000" });
      assert.deepStrictEqual(calls, [["eth_call", { data: "0x6000" }, "latest"]]);
    }),
  );

  it.effect("writes the params of a plain call as Eth.call encodes them, to the text", () =>
    Effect.gen(function* () {
      const plain: ReadonlyArray<Partial<Call.Request>> = [
        {},
        { block: 0n },
        { block: 19_000_000n },
        { block: "pending" },
        { from: alice },
        { to: undefined, data: "0x6000" },
        { data: "0xABCDEF" },
      ];
      for (const request of plain) {
        const direct = node({ eth_call: () => "0x" });
        const encoded = node({ eth_call: () => "0x" });
        yield* direct.call(request);
        const { to, data, block, from } = {
          to: TOKEN as Address.Address | undefined,
          data: "0x18160ddd" as Hex.Hex,
          block: "latest" as const,
          ...request,
        };
        yield* Eth.call({ data, ...(to && { to }), ...(from && { from }) }, block).pipe(
          Effect.provideService(Transport.Transport, encoded.transport),
        );
        assert.strictEqual(JSON.stringify(direct.calls), JSON.stringify(encoded.calls));
      }
    }),
  );

  it.effect("leaves to the schemas a block they refuse, and refuses it before sending", () =>
    Effect.gen(function* () {
      const { call, calls } = node({ eth_call: () => "0x" });
      const failure = yield* Effect.flip(call({ block: -1n }));
      assert.strictEqual(failure._tag, "TransportError");
      assert.strictEqual(
        failure._tag === "TransportError" ? failure.reason._tag : undefined,
        "Unserializable",
      );
      assert.deepStrictEqual(calls, []);
    }),
  );

  it.effect(
    "leaves raw calldata that is not hex to the schemas, and refuses it before sending",
    () =>
      Effect.gen(function* () {
        const { call, calls } = node({ eth_call: () => "0x" });
        const failure = yield* Effect.flip(call({ data: "0xzz" as Hex.Hex }));
        assert.strictEqual(failure._tag, "TransportError");
        assert.strictEqual(
          failure._tag === "TransportError" ? failure.reason._tag : undefined,
          "Unserializable",
        );
        assert.deepStrictEqual(calls, []);
      }),
  );

  it.effect("fails with the revert data, whichever way the node says it reverted", () =>
    Effect.gen(function* () {
      const reverts = Fixtures.fromClients().filter(({ name }) =>
        name.endsWith("eth_call-revert.io"),
      );
      assert.lengthOf(reverts, 3);
      for (const { name, response } of reverts) {
        const { call } = node({ eth_call: () => RpcError.fromWire(response.error as never) });
        const failure = yield* Effect.flip(call({}));
        assert.instanceOf(failure, Revert.Unknown, name);
        assert.deepStrictEqual(
          [failure.selector, failure.data],
          ["0xdeadbeef", "0xdeadbeef"],
          name,
        );
      }
    }),
  );

  it.effect("fails with a revert of no data when the node gave none", () =>
    Effect.gen(function* () {
      const reverted = RpcError.fromWire({ code: 3, message: "execution reverted" });
      const { call } = node({ eth_call: () => reverted });
      const failure = yield* Effect.flip(call({}));
      assert.instanceOf(failure, Revert.Unknown);
      assert.deepStrictEqual([failure.selector, failure.data], ["0x", "0x"]);
    }),
  );

  it.effect("lets any other error of the node through as it is", () =>
    Effect.gen(function* () {
      const outOfGas = RpcError.fromWire({ code: -32000, message: "out of gas" });
      const { call } = node({ eth_call: () => outOfGas });
      assert.strictEqual(yield* Effect.flip(call({})), outOfGas);
      // an answer that is not bytes is no answer: the node did not serve the call
      const odd = node({ eth_call: () => 42 });
      const failure = yield* Effect.flip(odd.call({}));
      assert.strictEqual(failure._tag, "TransportError");
    }),
  );
});

describe("Call.direct: the state of the chain", () => {
  const state = (read: Call.Read<unknown>, block: Call.Request["block"] = "latest") => ({
    state: (read as unknown as Pick<Required<Call.Request>, "state">).state,
    block,
  });

  it.effect("reads the block number with eth_blockNumber, or from the request", () =>
    Effect.gen(function* () {
      const { call, calls } = node();
      assert.strictEqual(yield* call(state(Call.blockNumber)), word(9));
      // a read at a block number is at that number: nothing is asked
      assert.strictEqual(yield* call(state(Call.blockNumber, 5n)), word(5));
      assert.deepStrictEqual(calls, [["eth_blockNumber"]]);
    }),
  );

  it.effect("reads the chain id once per transport", () =>
    Effect.gen(function* () {
      const { call, calls } = node();
      assert.strictEqual(yield* call(state(Call.chainId)), word(10));
      assert.strictEqual(yield* call(state(Call.chainId, 5n)), word(10));
      assert.deepStrictEqual(calls, [["eth_chainId"]]);
    }),
  );

  it.effect("reads a balance with eth_getBalance, at the block of the request", () =>
    Effect.gen(function* () {
      const { call, calls } = node({ eth_getBalance: () => "0xde0b6b3a7640000" });
      const balance = Call.balance(alice);
      assert.strictEqual(yield* call(state(balance)), word(10n ** 18n));
      yield* call(state(balance, 5n));
      assert.deepStrictEqual(calls, [
        ["eth_getBalance", wire.alice, "latest"],
        ["eth_getBalance", wire.alice, "0x5"],
      ]);
    }),
  );

  it.effect("reads the timestamp and the gas limit from one block header", () =>
    Effect.gen(function* () {
      const { call, calls, chain } = node();
      assert.strictEqual(yield* call(state(Call.timestamp)), word(chain.at().timestamp));
      assert.strictEqual(yield* call(state(Call.timestamp, 3n)), word(chain.at(3).timestamp));
      assert.strictEqual(yield* call(state(Call.gasLimit, "latest")), word(0));
      const byHash = { blockHash: chain.at(4).hash };
      assert.strictEqual(yield* call(state(Call.timestamp, byHash)), word(chain.at(4).timestamp));
      assert.deepStrictEqual(calls, [
        ["eth_getBlockByNumber", "latest", false],
        ["eth_getBlockByNumber", "0x3", false],
        ["eth_getBlockByNumber", "latest", false],
        ["eth_getBlockByHash", chain.at(4).hash, false],
      ]);
    }),
  );

  it.effect("checks a header against the block asked for", () =>
    Effect.gen(function* () {
      const { chain } = node();
      const { call } = node({
        eth_getBlockByHash: () => chain.wireAt(3),
        eth_getBlockByNumber: () => chain.wireAt(3),
      });
      for (const request of [
        state(Call.timestamp, { blockHash: chain.at(4).hash }),
        state(Call.gasLimit, { blockNumber: 4n }),
        state(Call.blockHash(4n)),
      ]) {
        const result = yield* Effect.result(call(request));
        assert.strictEqual(result._tag, "Failure");
        if (result._tag === "Failure") assert.strictEqual(result.failure._tag, "TransportError");
      }
    }),
  );

  it.effect("refuses a replaced header when the read asks for a canonical block", () =>
    Effect.gen(function* () {
      const { chain, call } = node();
      const blockHash = chain.at().hash;
      chain.reorg(1);
      const read = state(Call.timestamp, { blockHash, requireCanonical: true });
      const result = yield* Effect.result(call(read));
      assert.strictEqual(result._tag, "Failure");
      if (result._tag === "Failure") assert.include(result.failure.message, blockHash);
    }),
  );

  it.effect("reads the base fee from the header, and reverts where the chain has none", () =>
    Effect.gen(function* () {
      const chain = MockChain.make({ length: 3 });
      const london = node({
        eth_getBlockByNumber: (params) => ({
          ...(chain.answer("eth_getBlockByNumber", params) as object),
          baseFeePerGas: "0x7",
        }),
      });
      assert.strictEqual(yield* london.call(state(Call.baseFee)), word(7));
      // the getter of Multicall3 reverts on a chain without the opcode: so does this
      const failure = yield* Effect.flip(node().call(state(Call.baseFee)));
      assert.instanceOf(failure, Revert.Unknown);
      assert.strictEqual(failure.message, "Reverted without data");
    }),
  );

  it.effect(
    "reads a block hash from the header of that block, and none where there is no block",
    () =>
      Effect.gen(function* () {
        const { call, calls, chain } = node();
        const hashOf = (block: bigint) => state(Call.blockHash(block), 8n);
        assert.strictEqual(yield* call(hashOf(4n)), chain.at(4).hash);
        assert.strictEqual(yield* call(hashOf(400n)), word(0));
        assert.deepStrictEqual(calls, [
          ["eth_getBlockByNumber", "0x4", false],
          ["eth_getBlockByNumber", "0x190", false],
        ]);
      }),
  );

  it.effect("fails when the node does not have the block a read is at", () =>
    Effect.gen(function* () {
      const failure = yield* Effect.flip(node().call(state(Call.timestamp, 400n)));
      assert.strictEqual(failure._tag, "TransportError");
      assert.strictEqual(failure.message, "The node has no block 400");
      const tagged = yield* Effect.flip(
        node({ eth_getBlockByNumber: () => null }).call(state(Call.blockNumber, "safe")),
      );
      assert.strictEqual(tagged.message, "The node has no block safe");
    }),
  );

  it.effect(
    "asks the getter with an eth_call when the read has an override: a contract sees it",
    () =>
      Effect.gen(function* () {
        const { call, calls } = node({ eth_call: () => word(7) });
        const getter = { to: TOKEN, data: "0x4d2301cc" } as const;
        const balance = { ...getter, ...state(Call.balance(alice), 5n) };
        const stateOverride = { [alice]: { balance: 7n } };
        assert.strictEqual(yield* call({ ...balance, stateOverride }), word(7));
        yield* call({ ...balance, blockOverride: { number: 9n } });
        yield* call({ ...balance, stateOverride, blockOverride: { number: 9n }, from: alice });
        const sent = { ...getter, to: wire.TOKEN };
        assert.deepStrictEqual(calls, [
          ["eth_call", sent, "0x5", { [wire.alice]: { balance: "0x7" } }],
          ["eth_call", sent, "0x5", {}, { number: "0x9" }],
          [
            "eth_call",
            { ...sent, from: wire.alice },
            "0x5",
            { [wire.alice]: { balance: "0x7" } },
            { number: "0x9" },
          ],
        ]);
      }),
  );

  it.effect("keeps the plain method for a read with a sender or a gas limit alone", () =>
    Effect.gen(function* () {
      const { call, calls } = node({ eth_getBalance: () => "0x7" });
      const balance = state(Call.balance(alice), 5n);
      // neither changes the state of the chain
      yield* call({ ...balance, from: alice });
      yield* call({ ...balance, gas: 100_000n });
      yield* call({ ...balance, from: alice, gas: 100_000n, batch: false });
      assert.deepStrictEqual(calls, Array(3).fill(["eth_getBalance", wire.alice, "0x5"]));
    }),
  );

  it.effect("returns each as the word a getter would: what the call's function decodes", () =>
    Effect.gen(function* () {
      const { call } = node();
      const answer: Hex.Hex = yield* call(state(Call.blockNumber));
      assert.lengthOf(answer, 66);
    }),
  );
});
