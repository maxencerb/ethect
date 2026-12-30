import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit } from "effect";
import { toFunctionSelector } from "viem";
import { askedOf, dependsOnArbos } from "../../../src/call/batching/inside.ts";
import { type Address, Call, Revert } from "../../../src/index.ts";
import { ARBSYS, HISTORY, MULTICALL3 } from "../aggregates.ts";
import * as FakeReader from "../fakeReader.ts";

const alice = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address.Address;
const word = (value: bigint) => `0x${value.toString(16).padStart(64, "0")}` as const;
const hash = `0x${"ab".repeat(32)}` as const;
const reverted = Exit.fail(new Revert.Unknown({ selector: "0x", data: "0x" }));

/** The request a read of `call` is, at `block`. */
const requestOf = (call: Call.Read<unknown>, block: Call.Request["block"] = "latest") =>
  Effect.gen(function* () {
    const reader = FakeReader.make(() => word(0n));
    yield* call.pipe(Call.block(block), reader.provide);
    return reader.requests[0]!;
  });

/** Where the calls that carry a read go, and with which bytes. */
const sent = (entries: ReadonlyArray<Call.Request>) => entries.map(({ to, data }) => [to, data]);

describe("a value of the chain, asked inside a call", () => {
  it.effect(
    "is its getter of Multicall3 for the time, the gas limit, the chain id and a balance",
    () =>
      Effect.gen(function* () {
        for (const call of [
          Call.timestamp,
          Call.gasLimit,
          Call.chainId,
          Call.balance(alice),
          Call.baseFee,
        ]) {
          const request = yield* requestOf(call);
          for (const arbos of [false, true]) {
            const { entries, answer } = askedOf(request, arbos);
            assert.deepStrictEqual(entries, [request]);
            assert.strictEqual(entries[0]?.to, MULTICALL3);
            assert.deepStrictEqual(answer([Exit.succeed(word(7n))]), Exit.succeed(word(7n)));
            assert.strictEqual(answer([reverted]), reverted);
          }
          assert.isFalse(dependsOnArbos(request));
        }
      }),
  );

  it.effect("is the block number a contract sees, or the one ArbSys says on ArbOS", () =>
    Effect.gen(function* () {
      const request = yield* requestOf(Call.blockNumber);
      assert.isTrue(dependsOnArbos(request));
      assert.deepStrictEqual(sent(askedOf(request, false).entries), [
        [MULTICALL3, toFunctionSelector("getBlockNumber()")],
      ]);
      const onArbos = askedOf(request, true);
      assert.deepStrictEqual(sent(onArbos.entries), [
        [ARBSYS, toFunctionSelector("arbBlockNumber()")],
      ]);
      // it still says which state it reads: sent alone, it is the plain method
      assert.strictEqual(onArbos.entries[0]?.state, request.state);
      assert.deepStrictEqual(onArbos.answer([Exit.succeed(word(9n))]), Exit.succeed(word(9n)));
    }),
  );

  it.effect("is known without asking at a block that is named by its number", () =>
    Effect.gen(function* () {
      for (const block of [5n, { blockNumber: 5n }] as const) {
        const request = yield* requestOf(Call.blockNumber, block);
        assert.isFalse(dependsOnArbos(request));
        const { entries, answer } = askedOf(request, true);
        assert.lengthOf(entries, 0);
        assert.deepStrictEqual(answer([]), Exit.succeed(word(5n)));
      }
      // a hash does not say the number of its block
      const byHash = yield* requestOf(Call.blockNumber, { blockHash: hash });
      assert.lengthOf(askedOf(byHash, false).entries, 1);
    }),
  );

  it.effect("is the hash the contract of EIP-2935 holds, else the one blockhash holds", () =>
    Effect.gen(function* () {
      const request = yield* requestOf(Call.blockHash(7n));
      assert.isTrue(dependsOnArbos(request));
      const { entries, answer } = askedOf(request, false);
      assert.deepStrictEqual(sent(entries), [
        [HISTORY, word(7n)],
        [MULTICALL3, `${toFunctionSelector("getBlockHash(uint256)")}${word(7n).slice(2)}`],
      ]);
      const other = `0x${"cd".repeat(32)}` as const;
      assert.deepStrictEqual(answer([Exit.succeed(hash), Exit.succeed(other)]), Exit.succeed(hash));
      // no such contract, a block it does not hold, or one it reverts for: blockhash is asked
      for (const none of [
        Exit.succeed("0x" as const),
        Exit.succeed(word(0n)),
        reverted,
        undefined,
      ]) {
        assert.deepStrictEqual(answer([none, Exit.succeed(other)]), Exit.succeed(other));
      }
      // neither holds it: the chain did not say, and the node is asked
      assert.isUndefined(answer([reverted, Exit.succeed(word(0n))]));
      assert.isUndefined(answer([Exit.succeed("0x" as const), reverted]));
      assert.isUndefined(answer([undefined, undefined]));
      // what is no hex is refused where the answer is read, as for any call
      const noHex = Exit.succeed(`0x${"zz".repeat(32)}` as const);
      assert.deepStrictEqual(answer([noHex, undefined]), noHex);
    }),
  );

  it.effect("asks ArbSys in place of blockhash on ArbOS, which knows none of its blocks", () =>
    Effect.gen(function* () {
      const request = yield* requestOf(Call.blockHash(7n));
      const { entries, answer } = askedOf(request, true);
      assert.deepStrictEqual(sent(entries), [
        [HISTORY, word(7n)],
        [ARBSYS, `${toFunctionSelector("arbBlockHash(uint256)")}${word(7n).slice(2)}`],
      ]);
      // ArbSys reverts for a block that is not among its last 256
      assert.isUndefined(answer([reverted, reverted]));
      assert.deepStrictEqual(answer([reverted, Exit.succeed(hash)]), Exit.succeed(hash));
    }),
  );

  it("is the read itself for a call that reads no value of the chain", () => {
    const request: Call.Request = { to: alice, data: "0x18160ddd", block: "latest", batch: true };
    assert.deepStrictEqual(askedOf(request, false).entries, [request]);
    assert.deepStrictEqual(askedOf(request, true).entries, [request]);
    assert.isFalse(dependsOnArbos(request));
  });
});
