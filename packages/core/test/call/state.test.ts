import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { encodeFunctionData, parseAbi } from "viem";
import { type Address, Call } from "../../src/index.ts";
import { MULTICALL3 } from "./aggregates.ts";
import * as FakeReader from "./fakeReader.ts";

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
        readonly [Call.View<unknown>, string, ReadonlyArray<unknown>, Call.Request["state"]]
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
        assert.deepStrictEqual(reader.requests.at(-1)?.state, state, functionName);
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

  it("is a call like any other: it has a key, and each one its own", () => {
    assert.strictEqual(Call.key(Call.blockNumber), Call.key(Call.blockNumber));
    assert.notStrictEqual(Call.key(Call.blockNumber), Call.key(Call.timestamp));
    assert.notStrictEqual(Call.key(Call.balance(alice)), Call.key(Call.balance(MULTICALL3)));
    assert.strictEqual(Call.key(Call.blockHash(7n)), Call.key(Call.blockHash(7n)));
  });

  it.effect("is read at the block of the options, and of Call.withBlock", () =>
    Effect.gen(function* () {
      const reader = FakeReader.make(() => word(1n));
      yield* Call.read(Call.balance(alice), { block: 5n }).pipe(reader.provide);
      yield* Call.timestamp.pipe(Call.withBlock("finalized"), reader.provide);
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
