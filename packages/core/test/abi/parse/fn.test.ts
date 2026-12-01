import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { encodeFunctionData, encodeFunctionResult, parseAbi, toFunctionSelector } from "viem";
import { Abi, type Address, Call, Err, Fn } from "../../../src/index.ts";
import * as Reader from "../../call/fakeReader.ts";
import { shapeOfFunction } from "../json/shape.ts";

const alice = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address.Address;
const TOKEN = "0x5fbdb2315678afecb367f032d93f642f64180aa3" as Address.Address;

describe("Fn.parse", () => {
  it.effect("gives the function its signature declares, and reads with it", () =>
    Effect.gen(function* () {
      const signature = "function balanceOf(address owner) view returns (uint256)";
      const balanceOf = Fn.parse(signature);
      assert.strictEqual(balanceOf.name, "balanceOf");
      assert.strictEqual(balanceOf.signature, "balanceOf(address)");
      assert.strictEqual(balanceOf.selector, toFunctionSelector(signature));
      assert.strictEqual(balanceOf.mutability, "view");
      assert.deepStrictEqual(
        shapeOfFunction(balanceOf),
        shapeOfFunction(Fn.view()("balanceOf", { inputs: [Abi.address], output: Abi.uint256 })),
      );
      const abi = parseAbi([signature]);
      const node = Reader.make(() => encodeFunctionResult({ abi, result: 7n }));
      assert.strictEqual(yield* node.provide(balanceOf.at(TOKEN)(alice)), 7n);
      assert.strictEqual(node.requests[0]?.data, encodeFunctionData({ abi, args: [alice] }));
    }),
  );

  it.effect("takes the structs its signature uses by name, each as its own signature", () =>
    Effect.gen(function* () {
      const structs = [
        "struct Order { address maker; uint256 amount; Leg[] legs; }",
        "struct Leg { uint8 kind; bytes data; }",
      ] as const;
      const signature = "function fill(Order order) payable returns (bool)";
      const fill = Fn.parse(signature, { structs });
      assert.strictEqual(fill.signature, "fill((address,uint256,(uint8,bytes)[]))");
      assert.strictEqual(fill.mutability, "payable");
      const order = { maker: alice, amount: 1n, legs: [{ kind: 1, data: "0x1234" }] } as const;
      const call = fill.at(TOKEN)(order, { value: 5n });
      assert.strictEqual(call.value, 5n);
      assert.strictEqual(
        (yield* Call.encode(call)).data,
        encodeFunctionData({ abi: parseAbi([...structs, signature]), args: [order] }),
      );
    }),
  );

  it("declares no error: those of a contract come with Abi.parse", () => {
    const transfer = Fn.parse("function transfer(address to, uint256 amount) returns (bool)");
    assert.deepStrictEqual(Err.of([transfer.at(TOKEN)(alice, 1n)]), []);
  });

  it.effect(
    "given what is no signature of a function, gives a function whose every use fails",
    () =>
      Effect.gen(function* () {
        const notFunctions = [
          ["event Transfer(address indexed from, address indexed to, uint256 value)", "Transfer"],
          ["error Paused()", "Paused"],
          ["struct Order { address maker; }", ""],
          ["constructor(address owner)", ""],
          ["receive() external payable", ""],
        ] as const;
        for (const [signature, name] of notFunctions) {
          const fn = Fn.parse(signature as string);
          assert.strictEqual(fn.name, name);
          const failure = yield* Effect.flip(Fn.encodeInput(fn));
          assert.strictEqual(
            failure.message,
            `${name}: ${JSON.stringify(signature)} is not the signature of a function`,
          );
        }
        // what is no text at all, where the types were not asked
        for (const notText of [undefined, null, 7, {}, []]) {
          const fn = Fn.parse(notText as never) as Fn.Any;
          const failure = yield* Effect.flip(Call.encode(fn.at(TOKEN)()));
          assert.include(failure.message, 'Cannot parse "": A signature starts with function');
        }
        const unknown = Fn.parse("function fill(Order order)" as string, { structs: 7 as never });
        assert.include(
          (yield* Effect.flip(Fn.encodeInput(unknown))).message,
          "Order is not a type",
        );
      }),
  );
});
