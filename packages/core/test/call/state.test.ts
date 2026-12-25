import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { encodeFunctionData, parseAbi } from "viem";
import { type Address, Call } from "../../src/index.ts";
import { callsOf, MULTICALL3 } from "./aggregates.ts";
import * as FakeNode from "./fakeNode.ts";
import * as FakeReader from "./fakeReader.ts";
import { echo, TOKEN } from "./reads.ts";

const alice = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address.Address;

/** The getters of Multicall3, as its source declares them. */
const getters = parseAbi([
  "function getBlockNumber() view returns (uint256 blockNumber)",
  "function getCurrentBlockTimestamp() view returns (uint256 timestamp)",
  "function getChainId() view returns (uint256 chainid)",
  "function getBasefee() view returns (uint256 basefee)",
  "function getCurrentBlockGasLimit() view returns (uint256 gaslimit)",
  "function getEthBalance(address addr) view returns (uint256 balance)",
  "function getBlockHash(uint256 blockNumber) view returns (bytes32 blockHash)",
]);

const word = (value: bigint) => `0x${value.toString(16).padStart(64, "0")}` as const;

describe("the state of the chain, as calls", () => {
  it.effect("is a call of a getter of Multicall3, which says the state it reads", () =>
    Effect.gen(function* () {
      const cases: ReadonlyArray<
        readonly [Call.Read<unknown>, string, ReadonlyArray<unknown>, object]
      > = [
        [Call.blockNumber, "getBlockNumber", [], { _tag: "blockNumber" }],
        [Call.timestamp, "getCurrentBlockTimestamp", [], { _tag: "timestamp" }],
        [Call.chainId, "getChainId", [], { _tag: "chainId" }],
        [Call.baseFee, "getBasefee", [], { _tag: "baseFee" }],
        [Call.gasLimit, "getCurrentBlockGasLimit", [], { _tag: "gasLimit" }],
        [Call.balance(alice), "getEthBalance", [alice], { _tag: "balance", account: alice }],
        [Call.blockHash(7n), "getBlockHash", [7n], { _tag: "blockHash", block: 7n }],
      ];
      const reader = FakeReader.make(() => word(1n));
      for (const [call, functionName, args, state] of cases) {
        // the calldata viem writes for that getter
        assert.deepStrictEqual(yield* Call.encode(call), {
          to: MULTICALL3,
          data: encodeFunctionData({ abi: getters, functionName, args } as never),
          value: 0n,
        });
        yield* call.pipe(reader.provide);
        const { reads, ...said } = reader.requests.at(-1)!.state!;
        assert.deepStrictEqual(said, state, functionName);
        // and brings what reads it
        assert.isFunction(reads.plain);
      }
      assert.lengthOf(reader.requests, 7);
    }),
  );

  it.effect("gives a block number, an amount, a chain id as a number, and a hash", () =>
    Effect.gen(function* () {
      const hash = `0x${"ab".repeat(32)}` as const;
      const reader = FakeReader.make(({ state }) =>
        state?._tag === "blockHash" ? hash : word(31337n),
      );
      const read = Effect.all([
        Call.blockNumber,
        Call.timestamp,
        Call.chainId,
        Call.baseFee,
        Call.gasLimit,
        Call.balance(alice),
        Call.blockHash(7n),
      ]);
      assert.deepStrictEqual(yield* read.pipe(reader.provide), [
        31337n,
        31337n,
        31337,
        31337n,
        31337n,
        31337n,
        hash,
      ]);
    }),
  );

  it("is a read, as any call: the getter's, at the address of Multicall3", () => {
    assert.isTrue(Effect.isEffect(Call.blockNumber));
    assert.strictEqual(Call.blockNumber.to, MULTICALL3);
    assert.strictEqual(Call.blockNumber.data.fn.signature, "getBlockNumber()");
    assert.deepStrictEqual(Call.blockNumber.data.args, []);
    assert.deepStrictEqual(Call.balance(alice).data.args, [alice]);
    assert.deepStrictEqual(Call.blockHash(7n).data.args, [7n]);
  });

  it.effect("is read beside the call of a function, in its eth_call, at its block", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const read = Call.all([{ to: TOKEN, data: echo(5n) }, Call.blockNumber, Call.timestamp]);
      assert.deepStrictEqual(yield* read.pipe(node.provide), [5n, 9n, node.chain.at(9).timestamp]);
      assert.deepStrictEqual(
        callsOf(node).map(({ block, calls }) => [block, calls]),
        [["latest", [TOKEN, MULTICALL3, MULTICALL3]]],
      );
      // one eth_call: beside it, the node is asked once whether it is ArbOS
      assert.deepStrictEqual(
        node.requests.map(({ method }) => method),
        ["eth_call", "eth_getCode"],
      );
    }),
  );

  it("is a call like any other: it has a key, and each one its own", () => {
    assert.strictEqual(Call.key(Call.blockNumber), Call.key(Call.blockNumber));
    assert.notStrictEqual(Call.key(Call.blockNumber), Call.key(Call.timestamp));
    assert.notStrictEqual(Call.key(Call.balance(alice)), Call.key(Call.balance(MULTICALL3)));
    assert.strictEqual(Call.key(Call.blockHash(7n)), Call.key(Call.blockHash(7n)));
  });

  it.effect("is read at the block piped on it, and on a program that reads it", () =>
    Effect.gen(function* () {
      const reader = FakeReader.make(() => word(1n));
      yield* Call.balance(alice).pipe(Call.block(5n), reader.provide);
      const program = Effect.gen(function* () {
        return yield* Call.timestamp;
      });
      yield* program.pipe(Call.block("finalized"), reader.provide);
      assert.deepStrictEqual(
        reader.requests.map(({ block, batch }) => [block, batch]),
        [
          [5n, true],
          ["finalized", true],
        ],
      );
    }),
  );
});
