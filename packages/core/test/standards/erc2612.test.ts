import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  encodeFunctionData,
  encodeFunctionResult,
  parseAbi,
  toFunctionSelector,
  toFunctionSignature,
} from "viem";
import { type Address, Call, Contract, Erc20, Erc2612, Fn } from "../../src/index.ts";
import * as Erc2612Module from "../../src/standards/Erc2612.ts";
import { alice, bob } from "../signer/local/kit.ts";
import * as Signatures from "./signatures.ts";

const TOKEN = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48" as Address.Address;
const abi = parseAbi(Signatures.erc2612);

describe("Erc2612", () => {
  it("has the functions of the EIPs, by their signatures, and nothing else", () => {
    assert.sameMembers(
      Object.values(Erc2612).map((fn) => fn.signature),
      abi.map((item) => toFunctionSignature(item)),
    );
    for (const item of abi) {
      const fn: Fn.Any = Erc2612[item.name];
      assert.strictEqual(fn.selector, toFunctionSelector(item));
      assert.strictEqual(fn.length, item.inputs.length);
      assert.strictEqual(fn.mutability, item.stateMutability);
    }
  });

  it("is a module of its definitions, and its contract", () => {
    const { Erc2612: contract, ...definitions } = Erc2612Module;
    assert.sameDeepMembers(Object.entries(contract), Object.entries(definitions));
    assert.strictEqual(contract, Erc2612);
  });

  it.effect("writes the permit as viem does", () =>
    Effect.gen(function* () {
      const r = `0x${"11".repeat(32)}` as const;
      const s = `0x${"22".repeat(32)}` as const;
      const args = [alice.address, bob.address, 5n, 1_800_000_000n, 27, r, s] as const;
      assert.strictEqual(
        yield* Fn.encode(Erc2612.permit(...args)),
        encodeFunctionData({ abi, functionName: "permit", args }),
      );
      const { to } = yield* Call.encode(Erc2612.permit(...args).at(TOKEN));
      assert.strictEqual(to, TOKEN);
    }),
  );

  it.effect("reads a domain by the names of its fields", () =>
    Effect.gen(function* () {
      const salt = `0x${"00".repeat(32)}` as const;
      const returned = encodeFunctionResult({
        abi,
        functionName: "eip712Domain",
        result: ["0x0f", "USD Coin", "2", 1n, TOKEN, salt, []],
      });
      assert.deepStrictEqual(yield* Fn.decode(Erc2612.eip712Domain, returned), {
        fields: "0x0f",
        name: "USD Coin",
        version: "2",
        chainId: 1n,
        verifyingContract: TOKEN,
        salt,
        extensions: [],
      });
    }),
  );

  it("extends the contract of a token", () => {
    const Token = Contract.extend(Erc20, Erc2612);
    assert.strictEqual(Token.permit, Erc2612.permit);
    assert.strictEqual(Token.allowance, Erc20.allowance);
  });
});
