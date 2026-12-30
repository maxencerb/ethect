import { assert, describe, it } from "@effect/vitest";
import { Effect, Result } from "effect";
import { toEventSelector } from "viem";
import { Abi, type Address, Call, Err, Ev, Fn } from "../../../src/index.ts";
import { topicsOf } from "../../../src/contract/internal/topics.ts";
import * as Reader from "../../call/fakeReader.ts";
import { logOf } from "../../contract/logs.ts";
import { functionAt } from "../json/shape.ts";

const TOKEN = "0x5fbdb2315678afecb367f032d93f642f64180aa3" as Address.Address;

/** What `type` is refused for when it is no type. */
const notAType = (type: string) =>
  `${type} is not a type: it is no Solidity type, and no struct of that name is declared`;
const closing = "A comma or a closing parenthesis is expected";
const afterFunction =
  "Only external or public, then pure, view, nonpayable or payable, then returns (…), follow the parameters of a function";

// Each signature, why it is refused, and where it stops being one.
const malformed = [
  ["function transfer(address to, uint256 amount", closing, "at its end"],
  ["function transfer(address to uint256 amount)", closing, 'at character 29: "uint256 amount)"'],
  [
    "function transfer(address to,, uint256 amount)",
    "A type is expected",
    'at character 29: ", uint256 amount)"',
  ],
  [
    "function transfer(adress to, uint256 amount)",
    notAType("adress"),
    'at character 18: "adress to, uint256 amount)"',
  ],
  [
    "function transfer(address to, uint7 amount)",
    notAType("uint7"),
    'at character 30: "uint7 amount)"',
  ],
  ["function fill(Order order)", notAType("Order"), 'at character 14: "Order order)"'],
  [
    "function transfer(address to, uint256 amount) vew returns (bool)",
    afterFunction,
    'at character 46: "vew returns (bool)"',
  ],
  [
    "function transfer(address to, uint256 amount) returns (bool) view",
    afterFunction,
    'at character 61: "view"',
  ],
  [
    "function transfer(address to, uint256 amount) returns bool",
    "An opening parenthesis is expected",
    'at character 54: "bool"',
  ],
  [
    "function transfer(address indexed to, uint256 amount)",
    "indexed is said of a field of an event",
    'at character 26: "indexed to, uint256 amount)"',
  ],
  [
    "function transfer(address memory to, uint256 amount)",
    "memory is said of a string, bytes, an array or a struct: address is none of them",
    'at character 26: "memory to, uint256 amount)"',
  ],
  [
    "function transfer(uint256 payable amount)",
    "payable is said of an address: uint256 is not one",
    'at character 26: "payable amount)"',
  ],
  [
    "function transfer(address to, uint256[0] amounts)",
    "An array holds 1 item or more: 0",
    'at character 38: "0] amounts)"',
  ],
  [
    "function transfer(address to, uint256[ amounts)",
    "The length of an array, or ] is expected",
    'at character 39: "amounts)"',
  ],
  ["function transfer((address to, uint256 amount order)", closing, 'at character 46: "order)"'],
  ["function transfer", "An opening parenthesis is expected", "at its end"],
] as const;

describe("a signature that does not parse", () => {
  it.effect.each(malformed)("%s", ([signature, reason, where]) =>
    Effect.gen(function* () {
      // alone, it is a function whose every use fails: it has the name that was read
      const fn = Fn.parse(signature as string);
      const message = `${fn.name}: Cannot parse ${JSON.stringify(signature)}: ${reason}, ${where}`;
      assert.include(["transfer", "fill"], fn.name);
      assert.strictEqual((yield* Effect.flip(Fn.encodeCall(fn()))).message, message);
      assert.strictEqual((yield* Effect.flip(Fn.decodeOutput(fn, "0x"))).message, message);
      // in a list, it is there under its name, and the others are read
      const contract = Abi.parse([
        signature,
        "function decimals() view returns (uint8)",
      ] as Array<string>);
      const call = { to: TOKEN, data: functionAt(contract, fn.name)(1n) };
      const failure = yield* Effect.flip(Call.encode(call));
      assert.instanceOf(failure, Abi.Error);
      assert.strictEqual(failure.message, message);
      assert.strictEqual(functionAt(contract, "decimals").selector, "0x313ce567");
    }),
  );

  it.effect("is a view: reading it fails with the same message, and no node is asked", () =>
    Effect.gen(function* () {
      const fn = Fn.parse("function balanceOf(adress owner) view returns (uint256)" as string);
      assert.strictEqual(fn.mutability, "view");
      // called, it gives its data all the same: nothing throws
      const data = fn(TOKEN);
      assert.strictEqual(data.fn, fn);
      assert.deepStrictEqual(data.args, [TOKEN]);
      const silent = Reader.make(() => "0x");
      const call = data.at(TOKEN) as Call.Read;
      const failure = yield* silent.provide(Effect.flip(call));
      assert.instanceOf(failure, Abi.Error);
      assert.include(failure.message, 'balanceOf: Cannot parse "function balanceOf(adress owner)');
      assert.lengthOf(silent.requests, 0);
    }),
  );

  it("an event or an error that does not parse is there under its name, and decodes nothing", () => {
    const contract = Abi.parse([
      "event Transfer(address calldata from)",
      "event Approval(address owner) anonymous view",
      "error Failed(uint256 indexed code)",
      "error Paused(",
    ] as Array<string>);
    const events = Object.values(contract).filter(Ev.isEv);
    const errors = Object.values(contract).filter(Err.isErr);
    assert.sameMembers(Object.keys(contract), ["Transfer", "Approval", "Failed", "Paused"]);
    assert.sameMembers(events, [contract["Transfer"], contract["Approval"]]);
    assert.sameMembers(errors, [contract["Failed"], contract["Paused"]]);
    const reasonOf = (key: string) => {
      const event = contract[key];
      assert(Ev.isEv(event), `${key} is an event`);
      return (
        Result.getOrThrowWith(
          Result.flip(topicsOf(event)),
          () => new Error("it parsed"),
        ) as Abi.Error
      ).message;
    };
    assert.strictEqual(
      reasonOf("Transfer"),
      'Cannot parse "event Transfer(address calldata from)": calldata is said of a parameter of a function, at character 23: "calldata from)"',
    );
    assert.strictEqual(
      reasonOf("Approval"),
      'Cannot parse "event Approval(address owner) anonymous view": Only anonymous follows the parameters of an event, at character 40: "view"',
    );
    const log = logOf(TOKEN, [toEventSelector("Transfer(address)")], `0x${"00".repeat(32)}`);
    assert.deepStrictEqual(Ev.decode(events, [log]), []);
    assert.strictEqual(Err.decode(errors, "0x12345678")._tag, "RevertUnknown");
  });

  it.effect("an error is not anonymous", () =>
    Effect.gen(function* () {
      const { Late } = Abi.parse(["error Late(uint256 by) anonymous"] as Array<string>);
      assert(Err.isErr(Late));
      const failure = yield* Effect.flip(Err.encode(new Late({ by: 1n }) as never));
      assert.include(
        (failure as Abi.Error).message,
        'Nothing follows the parameters of an error, at character 23: "anonymous"',
      );
    }),
  );

  // What is wrong with a struct is told where the struct is used.
  const structs = [
    [
      "struct Order { }",
      'Cannot parse "struct Order { }": A struct has one member or more, at its end',
    ],
    [
      "struct Order { adress maker; }",
      `Cannot parse "struct Order { adress maker; }": ${notAType("adress")}, at character 15: "adress maker; }"`,
    ],
    [
      "struct Order { address maker, uint256 amount; }",
      'Cannot parse "struct Order { address maker, uint256 amount; }": A member of a struct ends with ;, at character 28: ", uint256 amount; }"',
    ],
    [
      "struct Order { address indexed maker; }",
      'Cannot parse "struct Order { address indexed maker; }": indexed is said of a field of an event, at character 23: "indexed maker; }"',
    ],
    [
      "struct Order address maker; }",
      'Cannot parse "struct Order address maker; }": An opening brace is expected, at character 13: "address maker; }"',
    ],
    [
      "struct Order { address maker; } and more",
      'Cannot parse "struct Order { address maker; } and more": Nothing follows the members of a struct, at character 32: "and more"',
    ],
    [
      "struct Order { Order inner; }",
      'Cannot parse "struct Order { Order inner; }": The struct Order holds itself, at character 15: "Order inner; }"',
    ],
  ] as const;

  it.effect.each(structs)("%s, where it is used", ([struct, reason]) =>
    Effect.gen(function* () {
      const contract = Abi.parse([struct, "function fill(Order order) payable"] as Array<string>);
      const failure = yield* Effect.flip(Fn.encodeCall(functionAt(contract, "fill")()));
      assert.strictEqual(
        failure.message,
        `fill: Cannot parse "function fill(Order order) payable": ${reason}, at character 14: "Order order) payable"`,
      );
    }),
  );

  it.effect("structs that hold each other have no end", () =>
    Effect.gen(function* () {
      const contract = Abi.parse([
        "struct A { B b; }",
        "struct B { C[] c; }",
        "struct C { A a; }",
        "function first(A a)",
        "function last(C c)",
      ] as Array<string>);
      const first = yield* Effect.flip(Fn.encodeCall(functionAt(contract, "first")()));
      assert.include(first.message, "The struct A holds itself");
      const last = yield* Effect.flip(Fn.encodeCall(functionAt(contract, "last")()));
      // A was read for the first function, and its reason is kept
      assert.include(last.message, 'Cannot parse "struct C { A a; }"');
      assert.include(last.message, "The struct A holds itself");
    }),
  );

  it.effect(
    "a type nests 32 arrays and tuples at most: one made to nest without end is refused",
    () =>
      Effect.gen(function* () {
        const tuples = (levels: number) => `${"(".repeat(levels)}uint8${")".repeat(levels)}`;
        const chain = (length: number) => [
          ...Array.from({ length }, (_, index) => `struct S${index} { S${index + 1} next; }`),
          `struct S${length} { uint8 last; }`,
        ];
        const contract = Abi.parse([
          `function deep(${tuples(32)} a)`,
          `function deeper(${tuples(33)} a)`,
          `function lists(uint8${"[]".repeat(33)} a)`,
          // far past what the stack holds, were they read all the way down
          `function endless(${tuples(20_000)} a)`,
          `function endlessLists(uint8${"[2]".repeat(20_000)} a)`,
          ...chain(5000),
          "function chained(S0 first)",
        ] as Array<string>);
        const deep = functionAt(contract, "deep");
        assert.strictEqual(deep.signature, `deep(${tuples(32)})`);
        for (const name of ["deeper", "lists", "endless", "endlessLists", "chained"]) {
          const failure = yield* Effect.flip(Fn.encodeCall(functionAt(contract, name)(1)));
          assert.include(failure.message, "A type nests 32 arrays and tuples at most", name);
        }
        // a struct that is too deep in one place is read where it is not
        const chained = Abi.parse([
          ...chain(40),
          "function whole(S0 first)",
          "function end(S20 from)",
        ] as Array<string>);
        const whole = yield* Effect.flip(Fn.encodeCall(functionAt(chained, "whole")(1)));
        assert.include(whole.message, "A type nests 32 arrays and tuples at most");
        assert.strictEqual(functionAt(chained, "end").signature, `end(${tuples(21)})`);
      }),
  );

  it("what has no kind or no name declares nothing, and nothing throws", () => {
    const contract = Abi.parse([
      "transfer(address,uint256)",
      "func transfer()",
      "function (address to)",
      "function 2transfer(address to)",
      "event",
      "",
      "   ",
    ] as Array<string>);
    assert.deepStrictEqual(Object.keys(contract), []);
    for (const notAList of [undefined, null, "function f()", 7, [7, null, {}]]) {
      assert.deepStrictEqual(Object.keys(Abi.parse(notAList as never)), []);
    }
  });
});
