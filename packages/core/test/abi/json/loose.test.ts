import { assert, describe, expectTypeOf, it } from "@effect/vitest";
import { Effect, Result } from "effect";
import {
  encodeFunctionData,
  encodeFunctionResult,
  erc20Abi,
  erc721Abi,
  toEventSelector,
} from "viem";
import {
  Abi,
  AbiError,
  type Address,
  Call,
  type Contract,
  Err,
  Ev,
  Fn,
} from "../../../src/index.ts";
import { topicsOf } from "../../../src/contract/internal/topics.ts";
import * as Reader from "../../call/fakeReader.ts";
import { logOf } from "../../contract/logs.ts";
import { functionAt } from "./shape.ts";

const alice = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address.Address;
const TOKEN = "0x5fbdb2315678afecb367f032d93f642f64180aa3" as Address.Address;

/** An ABI as a program has it when it was not written in it: read from a file, or sent by a server. */
const loaded = (abi: ReadonlyArray<unknown>): ReadonlyArray<unknown> =>
  JSON.parse(JSON.stringify(abi)) as ReadonlyArray<unknown>;

/** A function of a contract that is only known when the program runs. */
type LooseFn = Fn.Fn<
  string,
  ReadonlyArray<unknown>,
  unknown,
  { readonly _tag: string },
  Fn.Mutability
>;

describe("Abi.fromJson of an ABI that is not `as const`", () => {
  it.effect(
    "reads a valid ABI: its functions take any arguments, and are checked when encoded",
    () =>
      Effect.gen(function* () {
        const Erc20 = Abi.fromJson(loaded(erc20Abi));
        const balanceOf = Erc20["balanceOf"];
        assert(Fn.is(balanceOf), "balanceOf is a function");
        assert.strictEqual(
          yield* Fn.encode(balanceOf(alice)),
          encodeFunctionData({ abi: erc20Abi, functionName: "balanceOf", args: [alice] }),
        );
        // what comes back is unknown to the types, and is the value all the same
        const answering = Reader.make(() =>
          encodeFunctionResult({ abi: erc20Abi, functionName: "balanceOf", result: 7n }),
        );
        const call = balanceOf(alice).at(TOKEN) as Call.Read;
        const balance = yield* answering.provide(call);
        assert.strictEqual(balance, 7n);
        // an argument of the wrong type gives data, and fails when it is encoded
        const failure = yield* Effect.flip(Fn.encode(balanceOf(7n)));
        assert.instanceOf(failure, AbiError.AbiError);
        assert.include(failure.message, "balanceOf: Cannot encode address");
        assert.strictEqual(functionAt(Erc20, "transfer").selector, "0xa9059cbb");
        assert.sameMembers(
          Object.keys(Erc20).filter((key) => Ev.is(Erc20[key])),
          ["Approval", "Transfer"],
        );
      }),
  );

  it("each key holds a function, a name several share, an event or an error: Fn.is, Ev.is and Err.is pick each", () => {
    const Nft = Abi.fromJson(
      loaded([
        ...erc721Abi,
        { type: "error", name: "Paused", inputs: [] },
        { type: "error", name: "TooLate", inputs: [{ name: "deadline", type: "uint256" }] },
      ]),
    );
    const picked = (is: (definition: unknown) => boolean) =>
      Object.keys(Nft).filter((key) => is(Nft[key]));
    // a name that several functions share is no function: each of them is, under its signature
    assert.sameMembers(picked(Fn.is), [
      "approve",
      "balanceOf",
      "getApproved",
      "isApprovedForAll",
      "name",
      "ownerOf",
      "safeTransferFrom(address,address,uint256)",
      "safeTransferFrom(address,address,uint256,bytes)",
      "setApprovalForAll",
      "supportsInterface",
      "symbol",
      "tokenByIndex",
      "tokenOfOwnerByIndex",
      "tokenURI",
      "totalSupply",
      "transferFrom",
    ]);
    assert.sameMembers(picked(Ev.is), ["Approval", "ApprovalForAll", "Transfer"]);
    assert.sameMembers(picked(Err.is), ["Paused", "TooLate"]);
    assert.deepStrictEqual(
      picked((one) => !Fn.is(one) && !Ev.is(one) && !Err.is(one)),
      ["safeTransferFrom"],
    );
    // and each narrows what a key holds to its kind
    for (const one of Object.values(Nft)) {
      expectTypeOf(one).toEqualTypeOf<
        LooseFn | Contract.Overloaded<string, LooseFn> | Ev.Any | Err.Any
      >();
      if (Fn.is(one)) {
        expectTypeOf(one).toEqualTypeOf<LooseFn>();
        assert.deepStrictEqual(one(1n).args, [1n]);
      } else if (Ev.is(one)) {
        expectTypeOf(one).toEqualTypeOf<Ev.Any>();
        assert.include(["Approval", "ApprovalForAll", "Transfer"], new one({})._tag);
      } else if (Err.is(one)) {
        expectTypeOf(one).toEqualTypeOf<Err.Any>();
        assert.include(["Paused", "TooLate"], new one({ deadline: 1n })._tag);
      } else {
        expectTypeOf(one).toEqualTypeOf<Contract.Overloaded<string, LooseFn>>();
        assert.strictEqual(one.name, "safeTransferFrom");
      }
    }
  });

  // Each of these has a kind and a name, and something else that is not of an ABI.
  const broken = [
    ["a type that is none", { inputs: [{ type: "uint7" }] }, "uint7 is not a Solidity type"],
    [
      "an array of no item",
      { inputs: [{ type: "uint256[0]" }] },
      "uint256[0] is not a Solidity type",
    ],
    [
      "a parameter without a type",
      { inputs: [{ name: "to" }] },
      'A parameter has a type: {"name":"to"} has none',
    ],
    [
      "a parameter that is no object",
      { inputs: ["address"] },
      'A parameter has a type: "address" has none',
    ],
    [
      "a tuple without components",
      { inputs: [{ type: "tuple" }] },
      "A tuple has components: null is no list of them",
    ],
    [
      "a tuple of nothing",
      { inputs: [{ type: "tuple", components: [] }] },
      "A tuple has one component or more",
    ],
    [
      "inputs that are no list",
      { inputs: "address" },
      'The inputs of broken are a list: "address" is not one',
    ],
    ["no inputs", {}, "The inputs of broken are a list: null is not one"],
    [
      "a stateMutability that is none",
      { inputs: [], stateMutability: "constant" },
      "The stateMutability of broken is pure, view, nonpayable or payable",
    ],
    [
      "outputs that are no list",
      { inputs: [], outputs: {} },
      "The outputs of broken are a list: {} is not one",
    ],
  ] as const;

  it.effect.each(broken)(
    "a function with %s fails where it is used, and says why",
    ([, parts, reason]) =>
      Effect.gen(function* () {
        const item = { type: "function", name: "broken", stateMutability: "view", ...parts };
        const contract = Abi.fromJson(loaded([item, ...erc20Abi]));
        const fn = functionAt(contract, "broken");
        assert.strictEqual(fn.name, "broken");
        const encoding = yield* Effect.flip(Call.encode({ to: TOKEN, data: fn() }));
        assert.instanceOf(encoding, AbiError.AbiError);
        assert.strictEqual(encoding.message, `broken: ${reason}`);
        assert.strictEqual((yield* Effect.flip(Fn.encode(fn()))).message, `broken: ${reason}`);
        // the functions beside it are not touched
        assert.strictEqual(functionAt(contract, "transfer").selector, "0xa9059cbb");
      }),
  );

  it.effect("a function that cannot be read is a view: reading it fails, and nothing throws", () =>
    Effect.gen(function* () {
      const contract = Abi.fromJson(loaded([{ type: "function", name: "broken", inputs: 1 }]));
      const fn = functionAt(contract, "broken");
      assert.strictEqual(fn.mutability, "view");
      // called, it gives its data all the same
      const data = fn(1n, 2n);
      assert.strictEqual(data.fn, fn);
      assert.deepStrictEqual(data.args, [1n, 2n]);
      const silent = Reader.make(() => "0x");
      const failure = yield* silent.provide(Effect.flip(data.at(TOKEN) as Call.Read));
      assert.instanceOf(failure, AbiError.AbiError);
      assert.lengthOf(silent.requests, 0);
      assert.instanceOf(yield* Effect.flip(Fn.decode(fn, "0x")), AbiError.AbiError);
    }),
  );

  it("an output that is no type is refused when what came back is decoded", () => {
    const contract = Abi.fromJson(
      loaded([
        {
          type: "function",
          name: "get",
          stateMutability: "view",
          inputs: [],
          outputs: [{ type: "uint257" }],
        },
      ]),
    );
    const get = functionAt(contract, "get");
    const call = { to: TOKEN, data: get() };
    assert.isTrue(Result.isSuccess(Effect.runSync(Effect.result(Call.encode(call)))));
    const decoded = Effect.runSync(Effect.flip(Fn.decode(get, `0x${"00".repeat(32)}`)));
    assert.strictEqual(decoded.message, "get: uint257 is not a Solidity type");
  });

  it("an event or an error that cannot be read decodes nothing", () => {
    const contract = Abi.fromJson(
      loaded([
        { type: "event", name: "Sent", inputs: [{ name: "to", type: "adress", indexed: true }] },
        { type: "error", name: "Failed", inputs: "none" },
        {
          type: "event",
          name: "Twice",
          inputs: [
            { name: "a", type: "uint256" },
            { name: "a", type: "bool" },
          ],
        },
      ]),
    );
    const { Sent, Failed, Twice } = contract;
    assert(Ev.is(Sent) && Ev.is(Twice), "Sent and Twice are events");
    assert(Err.is(Failed), "Failed is an error");
    const topic = toEventSelector("Sent(address)");
    assert.deepStrictEqual(
      Ev.decode(Sent, [logOf(TOKEN, [topic, `0x${"00".repeat(32)}`], "0x")]),
      [],
    );
    assert.strictEqual(Err.decode([Failed], "0x12345678")._tag, "RevertUnknown");
    // what asks for its logs is told why
    assert.strictEqual(
      (
        Result.getOrThrowWith(
          Result.flip(topicsOf(Sent)),
          () => new Error("it was read"),
        ) as AbiError.AbiError
      ).message,
      "adress is not a Solidity type",
    );
    assert.strictEqual(
      (
        Result.getOrThrowWith(
          Result.flip(topicsOf(Twice)),
          () => new Error("it was read"),
        ) as AbiError.AbiError
      ).message,
      "Two fields are named a",
    );
  });

  it.effect(
    "a type nests 32 arrays and tuples at most: one made to nest without end is refused",
    () =>
      Effect.gen(function* () {
        const nesting = (levels: number): unknown => {
          let parameter: unknown = { type: "uint8" };
          for (let level = 0; level < levels; level++) {
            parameter = { type: "tuple", components: [parameter] };
          }
          return parameter;
        };
        const taking = (name: string, input: unknown) => ({
          type: "function",
          name,
          stateMutability: "view",
          inputs: [input],
        });
        const contract = Abi.fromJson([
          taking("deep", nesting(32)),
          taking("deeper", nesting(33)),
          taking("lists", { type: `uint8${"[]".repeat(33)}` }),
          // far past what the stack holds, were it read all the way down
          taking("endless", nesting(20_000)),
          taking("endlessLists", { type: `uint8${"[2]".repeat(20_000)}` }),
        ] as ReadonlyArray<unknown>);
        assert.isTrue(
          functionAt(contract, "deep").signature.startsWith(`deep(${"(".repeat(32)}uint8`),
        );
        const reason = "A type nests 32 arrays and tuples at most";
        for (const name of ["deeper", "lists", "endless", "endlessLists"]) {
          const failure = yield* Effect.flip(Fn.encode(functionAt(contract, name)(1)));
          assert.strictEqual(failure.message, `${name}: ${reason}`);
        }
      }),
  );

  it("what has no kind or no name declares nothing", () => {
    const contract = Abi.fromJson(
      loaded([
        42,
        null,
        "function transfer(address to, uint256 amount)",
        [],
        { type: "function" },
        { type: "function", name: 7, inputs: [] },
        { type: "funtion", name: "transfer", inputs: [] },
        { name: "transfer", inputs: [] },
      ]),
    );
    assert.deepStrictEqual(Object.keys(contract), []);
  });

  it("what is no list declares nothing, and nothing throws", () => {
    for (const notAList of [undefined, null, "[]", { abi: erc20Abi }, 7]) {
      const contract = Abi.fromJson(notAList as never) as ReturnType<
        typeof Abi.fromJson<Array<unknown>>
      >;
      assert.deepStrictEqual(Object.keys(contract), []);
    }
  });
});
