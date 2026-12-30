import { assert, describe, it } from "@effect/vitest";
import { Exit, Result } from "effect";
import {
  encodeFunctionData,
  encodeFunctionResult,
  getAddress,
  multicall3Abi,
  toFunctionSelector,
} from "viem";
import * as Multicall3 from "../../../src/call/batching/multicall3.ts";
import { type Address, type Hex, Revert } from "../../../src/index.ts";
import * as Compiled from "../../../src/internal/bytecode/Multicall3.ts";
import { MULTICALL3 } from "../aggregates.ts";

const TOKEN = "0x5fbdb2315678afecb367f032d93f642f64180aa3" as Address.Address;

const requests = [
  { to: TOKEN, data: "0x18160ddd" },
  { to: MULTICALL3, data: `0x70a08231${"00".repeat(12)}${TOKEN.slice(2)}` },
  { to: TOKEN, data: "0x" },
] as const;

describe("Multicall3", () => {
  it("is where it is deployed on every chain that has it", () => {
    assert.strictEqual(
      getAddress(Multicall3.address),
      "0xcA11bde05977b3631167028862bE2a173976CA11",
    );
  });

  it("is asked with the calldata viem writes for aggregate3, every call allowed to fail", () => {
    const calldata = Multicall3.aggregate(requests);
    assert.deepStrictEqual(
      calldata,
      Result.succeed(
        encodeFunctionData({
          abi: multicall3Abi,
          functionName: "aggregate3",
          args: [
            requests.map(({ to, data }) => ({ target: to, allowFailure: true, callData: data })),
          ],
        }),
      ),
    );
    assert.deepStrictEqual(
      Multicall3.aggregate([]),
      Result.succeed(
        encodeFunctionData({ abi: multicall3Abi, functionName: "aggregate3", args: [[]] }),
      ),
    );
  });

  it("does not encode a request that is no call: one with no address, or bytes that are not hex", () => {
    const none = Multicall3.aggregate([{ to: undefined, data: "0x" }]);
    assert.strictEqual(Result.isFailure(none) && none.failure._tag, "AbiError");
    const odd = Multicall3.aggregate([{ to: TOKEN, data: "0xzz" as Hex.Hex }]);
    assert.strictEqual(Result.isFailure(odd) && odd.failure._tag, "AbiError");
  });

  it("refuses an answer whose entries share their bytes, which no aggregator writes", () => {
    const word = (value: number) => value.toString(16).padStart(64, "0");
    /** `count` entries, whose bytes are the one word of the last of them. */
    const shared = (count: number): Hex.Hex =>
      `0x${[
        word(32),
        word(count),
        ...Array.from({ length: count }, () => word(32 * count)),
        ...[1, 64, 32, 7].map(word),
      ].join("")}`;
    const [one, ten] = [1, 10].map((count) => Multicall3.outcomesOf(shared(count), count));
    assert.deepStrictEqual(one, Result.succeed([Exit.succeed(`0x${word(7)}` as const)]));
    assert.strictEqual(Result.isFailure(ten!) && ten.failure._tag, "AbiError");
  });

  it("reads what aggregate3 returned: the bytes of a call, or the data it reverted with", () => {
    const answer = encodeFunctionResult({
      abi: multicall3Abi,
      functionName: "aggregate3",
      result: [
        { success: true, returnData: "0x2a" },
        { success: false, returnData: "0xdeadbeef01" },
        { success: true, returnData: "0x" },
        { success: false, returnData: "0x" },
      ],
    });
    assert.deepStrictEqual(
      Multicall3.outcomesOf(answer, 4),
      Result.succeed([
        Exit.succeed("0x2a"),
        Exit.fail(new Revert.Unknown({ selector: "0xdeadbeef", data: "0xdeadbeef01" })),
        Exit.succeed("0x"),
        Exit.fail(new Revert.Unknown({ selector: "0x", data: "0x" })),
      ]),
    );
  });

  it("refuses an answer that is not one to the calls that were asked", () => {
    const one = encodeFunctionResult({
      abi: multicall3Abi,
      functionName: "aggregate3",
      result: [{ success: true, returnData: "0x2a" }],
    });
    const wrong = Multicall3.outcomesOf(one, 2);
    assert.strictEqual(
      Result.isFailure(wrong) && wrong.failure.message,
      "aggregate3: 1 answers to 2 calls",
    );
    for (const garbage of ["0x1234", "0x123", `0x${"ff".repeat(64)}`] as const) {
      assert.isTrue(Result.isFailure(Multicall3.outcomesOf(garbage, 1)), garbage);
    }
  });

  it("is placed by an override that holds its compiled code", () => {
    assert.deepStrictEqual(Multicall3.placedAt(TOKEN), { [TOKEN]: { code: Compiled.runtime } });
  });

  it("is asked its chain id to know whether a node takes the override", () => {
    assert.deepStrictEqual(Multicall3.probeOf(TOKEN, 5n), {
      to: TOKEN,
      data: toFunctionSelector("getChainId()"),
      block: 5n,
      batch: true,
    });
  });
});
