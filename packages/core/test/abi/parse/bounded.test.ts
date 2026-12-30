import { assert, describe, it } from "@effect/vitest";
import { Effect, Result } from "effect";
import { Abi, Err, Fn } from "../../../src/index.ts";
import { read, structsOf } from "../../../src/abi/parse/signature.ts";
import { functionAt } from "../json/shape.ts";

/** Structs that each hold the one before twice: the last has 2^`count` members at the end. */
const doubled = (count: number): ReadonlyArray<string> => [
  "struct S0 { uint256 a; }",
  ...Array.from(
    { length: count },
    (_, index) => `struct S${index + 1} { S${index} a; S${index} b; }`,
  ),
];

/** What a call with `1n` for a struct fails with: that it is none, when the function parsed. */
const refusalOf = (contract: object, name: string): string => {
  const failure = Effect.runSync(Effect.flip(Fn.encodeCall(functionAt(contract, name)(1n))));
  assert.instanceOf(failure, Abi.Error);
  return failure.message;
};

describe("what an ABI in words costs", () => {
  it("structs that hold each other have so many members at most, each counted where it is used", () => {
    const most = "The structs of an ABI have 100000 members at most, each counted where it is used";
    for (const count of [17, 31]) {
      const contract = Abi.parse([
        ...doubled(count),
        "function small(S3 s) view",
        `function large(S${count} s) view`,
      ] as Array<string>);
      assert.include(refusalOf(contract, "large"), most);
      assert.notInclude(refusalOf(contract, "small"), most);
    }
  });

  it("a struct used by many functions counts for each", () => {
    // 2^14 members, seven times
    const contract = Abi.parse([
      ...doubled(12),
      ...Array.from({ length: 20 }, (_, index) => `function f${index}(S12 s) view`),
    ] as Array<string>);
    assert.notInclude(refusalOf(contract, "f0"), "members at most");
    assert.include(refusalOf(contract, "f19"), "members at most");
  });

  it("a struct that does not parse is read once, whatever uses it", () => {
    const signatures = ["struct S { uint256 a; Nope b; }"];
    const structs = structsOf(signatures);
    let reads = 0;
    const counted = {
      ...structs,
      declared: Object.assign(new Map(structs.declared), {
        get: (name: string) => (reads++, structs.declared.get(name)),
      }),
    };
    const reasonOf = (signature: string) =>
      Result.match(read(signature, counted), {
        onFailure: ({ message }) => message,
        onSuccess: () => "it parses",
      });
    const reason =
      "Nope is not a type: it is no Solidity type, and no struct of that name is declared";
    assert.include(reasonOf("function f0(S s) view"), reason);
    const once = reads;
    for (const signature of ["function f1(S s) view", "error E(S[] s)", "event F((S s) t)"]) {
      assert.include(reasonOf(signature), reason);
    }
    assert.strictEqual(reads, once);
  });

  it("a struct refused for how deep it is used parses where it is not", () => {
    const contract = Abi.parse([
      "struct S { uint256 a; }",
      `function deep(${"(".repeat(32)}S s${")".repeat(32)}) view`,
      "function flat(S s) view",
    ] as Array<string>);
    assert.include(refusalOf(contract, "deep"), "nests 32 arrays and tuples at most");
    assert.notInclude(refusalOf(contract, "flat"), "nests");
  });

  it("a message repeats the start of a long signature", () => {
    const contract = Abi.parse([
      `error Long(${"uint256 a, ".repeat(10_000)}nope b)`,
    ] as Array<string>);
    const long = Object.values(contract).find(Err.isErr);
    assert(long !== undefined);
    const { message } = Effect.runSync(Effect.flip(Err.encode(new long({ error: 1n }) as never)));
    assert.isBelow(message.length, 3000);
    assert.include(message, 'Cannot parse "error Long(uint256 a, uint256 a');
  });
});
