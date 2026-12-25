import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  encodeAbiParameters,
  encodeErrorResult,
  encodeFunctionData,
  encodeFunctionResult,
  keccak256,
  pad,
  toEventSelector,
  toFunctionSelector,
  toHex,
} from "viem";
import {
  Abi,
  type Address,
  Call,
  type Contract,
  Err,
  Ev,
  Fn,
  type Hex,
  Revert,
} from "../../../src/index.ts";
import { fieldsOf, logOf } from "../../contract/logs.ts";
import * as Reader from "../../call/fakeReader.ts";
import { jsonAbis } from "./abis.ts";
import { functionAt, shapeOfError, shapeOfEvent, shapeOfFunction } from "./shape.ts";

const alice = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address.Address;
const bob = "0x70997970c51812dc3a7c5e88d8f8f8a8a5d0a9d3" as Address.Address;
const CONTRACT = "0x5fbdb2315678afecb367f032d93f642f64180aa3" as Address.Address;

const order = {
  type: "tuple",
  name: "order",
  components: [
    { name: "maker", type: "address" },
    { name: "amounts", type: "uint256[2]" },
  ],
} as const;

const abi = [
  { type: "constructor", stateMutability: "nonpayable", inputs: [{ type: "address" }] },
  { type: "fallback", stateMutability: "payable" },
  { type: "receive", stateMutability: "payable" },
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "owner", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "version",
    stateMutability: "pure",
    inputs: [],
    outputs: [{ type: "string" }],
  },
  { type: "function", name: "pause", stateMutability: "nonpayable", inputs: [], outputs: [] },
  {
    type: "function",
    name: "wrap",
    stateMutability: "payable",
    inputs: [{ name: "to", type: "address" }],
    outputs: [],
  },
  {
    type: "function",
    name: "reserves",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "reserve0", type: "uint112" },
      { name: "reserve1", type: "uint112" },
      { name: "at", type: "uint32" },
    ],
  },
  {
    type: "function",
    name: "pair",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "first", type: "uint256" },
      { name: "", type: "bool" },
    ],
  },
  {
    type: "function",
    name: "fill",
    stateMutability: "nonpayable",
    inputs: [
      order,
      {
        name: "pairs",
        type: "tuple[]",
        components: [{ name: "a", type: "uint8" }, { type: "bool" }],
      },
      { name: "grid", type: "int24[2][]" },
    ],
    outputs: [order],
  },
  {
    type: "event",
    name: "Filled",
    anonymous: false,
    inputs: [
      { name: "maker", type: "address", indexed: true },
      { name: "note", type: "string", indexed: true },
      { ...order, indexed: true },
      { name: "", type: "uint256", indexed: false },
    ],
  },
  {
    type: "event",
    name: "Hidden",
    anonymous: true,
    inputs: [{ name: "x", type: "uint256", indexed: false }],
  },
  {
    type: "error",
    name: "TooLate",
    inputs: [
      { name: "deadline", type: "uint256" },
      { name: "", type: "uint48" },
    ],
  },
  { type: "error", name: "Paused", inputs: [] },
] as const;

const contract = Abi.fromJson(abi);

describe("Abi.fromJson: what each item becomes", () => {
  it.effect(
    "a function is a view, a pure, a nonpayable or a payable one, by its stateMutability",
    () =>
      Effect.gen(function* () {
        assert.strictEqual(contract.balanceOf.mutability, "view");
        assert.strictEqual(contract.version.mutability, "pure");
        assert.strictEqual(contract.pause.mutability, "nonpayable");
        assert.strictEqual(contract.wrap.mutability, "payable");
        // whatever it is, a call of it is plain data: one that only reads is read, any is sent
        assert.isFalse(Effect.isEffect(contract.balanceOf(alice)));
        assert.isFalse(Effect.isEffect(contract.pause()));
        // the value is the call's, beside the data of a payable one
        const wrap = { to: CONTRACT, data: contract.wrap(alice), value: 5n };
        assert.deepStrictEqual(contract.wrap(alice).args, [alice]);
        assert.deepStrictEqual(yield* Call.encode(wrap), {
          to: CONTRACT,
          data: encodeFunctionData({ abi, functionName: "wrap", args: [alice] }),
          value: 5n,
        });
      }),
  );

  it("a function is a JS function: called, it gives its data, and its name and length are its own", () => {
    const { balanceOf, pause, fill } = contract;
    assert.strictEqual(balanceOf(alice).fn, balanceOf);
    assert.deepStrictEqual(balanceOf(alice).args, [alice]);
    assert.strictEqual(pause().fn, pause);
    assert.deepStrictEqual(pause().args, []);
    const order = { maker: alice, amounts: [1n, 2n] } as const;
    const filled = fill(order, [[1, true]], [[1, 2]]);
    assert.strictEqual(filled.fn, fill);
    assert.deepStrictEqual(filled.args, [order, [[1, true]], [[1, 2]]]);
    assert.typeOf(balanceOf, "function");
    assert.strictEqual(balanceOf.name, "balanceOf");
    assert.strictEqual(fill.name, "fill");
    assert.strictEqual(balanceOf.length, 1);
    assert.strictEqual(pause.length, 0);
    assert.strictEqual(fill.length, 3);
  });

  it("a function is the one a definer builds by hand", () => {
    const TooLate = Err.make("TooLate", { deadline: Abi.uint256, arg1: Abi.uint48 });
    const Paused = Err.make("Paused");
    const Order = Abi.struct({ maker: Abi.address, amounts: Abi.array(Abi.uint256, 2) });
    const errors = [TooLate, Paused];
    const byHand = {
      balanceOf: Fn.view("balanceOf", { inputs: [Abi.address], outputs: Abi.uint256, errors }),
      wrap: Fn.payable("wrap", { inputs: [Abi.address], errors }),
      reserves: Fn.view("reserves", {
        outputs: { reserve0: Abi.uint112, reserve1: Abi.uint112, at: Abi.uint32 },
        errors,
      }),
      fill: Fn.nonpayable("fill", {
        inputs: [
          Order,
          Abi.array(Abi.tuple([Abi.uint8, Abi.bool])),
          Abi.array(Abi.array(Abi.int24, 2)),
        ],
        outputs: Order,
        errors,
      }),
    };
    for (const [name, fn] of Object.entries(byHand)) {
      const built = contract[name as keyof typeof byHand];
      assert.deepStrictEqual(shapeOfFunction(built), shapeOfFunction(fn), name);
    }
    assert.deepStrictEqual(shapeOfError(contract.TooLate), shapeOfError(TooLate));
    assert.deepStrictEqual(
      shapeOfEvent(contract.Filled),
      shapeOfEvent(
        Ev.make("Filled", {
          maker: Abi.indexed(Abi.address),
          note: Abi.indexed(Abi.string, "hash"),
          order: Abi.indexed(Order, "hash"),
          arg3: Abi.uint256,
        }),
      ),
    );
  });

  it.effect(
    "one output is that value, several with names are an object, and one without a name makes them a tuple",
    () =>
      Effect.gen(function* () {
        const encoded = (
          functionName: keyof Contract.Functions<typeof contract>,
          result: unknown,
        ) => encodeFunctionResult({ abi, functionName, result } as never);
        assert.strictEqual(
          yield* Fn.decodeOutput(contract.balanceOf, encoded("balanceOf", 7n)),
          7n,
        );
        assert.deepStrictEqual(
          yield* Fn.decodeOutput(contract.reserves, encoded("reserves", [1n, 2n, 3])),
          { reserve0: 1n, reserve1: 2n, at: 3 },
        );
        assert.deepStrictEqual(yield* Fn.decodeOutput(contract.pair, encoded("pair", [1n, true])), [
          1n,
          true,
        ]);
        assert.isUndefined(yield* Fn.decodeOutput(contract.pause, "0x"));
        const value = { maker: alice, amounts: [1n, 2n] } as const;
        assert.deepStrictEqual(
          yield* Fn.decodeOutput(contract.fill, encoded("fill", value)),
          value,
        );
      }),
  );

  it.effect(
    "a tuple whose components all have a name is a struct, and a tuple when one has none",
    () =>
      Effect.gen(function* () {
        const args = [
          { maker: alice, amounts: [1n, 2n] as const },
          [
            [1, true],
            [2, false],
          ],
          [
            [-1, 1],
            [2, -2],
          ],
        ] as const;
        assert.strictEqual(
          yield* Fn.encodeCall(contract.fill(...args)),
          encodeFunctionData({ abi, functionName: "fill", args }),
        );
        // the struct by position, or the tuple by name, is not what the type takes
        const wrong = contract.fill as (...args: Array<unknown>) => Fn.Data<unknown, unknown>;
        const failure = yield* Effect.flip(Fn.encodeCall(wrong([alice, [1n, 2n]], [], [])));
        assert.include(failure.message, "fill: Cannot encode (address,uint256[2])");
        // an array of a fixed length takes that many items
        const short = yield* Effect.flip(Fn.encodeCall(wrong(args[0], args[1], [[1]])));
        assert.include(short.message, "fill: Cannot encode int24[2][]");
      }),
  );

  it("an event has its indexed fields in topics, and a field without a name is named by its place", () => {
    const { Filled } = contract;
    assert.sameMembers(Object.keys(Filled.indexed), ["maker", "note", "order"]);
    assert.strictEqual(Filled.signature, "Filled(address,string,(address,uint256[2]),uint256)");
    assert.strictEqual(Filled.topic, toEventSelector(Filled.signature));
    const item = abi.find((one) => one.type === "event" && one.name === "Filled")!;
    // viem encodes no topic for a struct: Solidity stores the hash of its values, one word each
    const hashed = keccak256(encodeAbiParameters([order], [{ maker: bob, amounts: [1n, 2n] }]));
    const topics = [toEventSelector(item), pad(alice), keccak256(toHex("late")), hashed];
    const [decoded] = Ev.decode(Filled, [
      logOf(CONTRACT, topics, encodeAbiParameters([{ type: "uint256" }], [9n])),
    ]);
    assert.instanceOf(decoded, Filled);
    assert.deepStrictEqual(
      { ...fieldsOf(decoded!), log: undefined },
      {
        _tag: "Filled",
        maker: alice,
        // a topic holds the hash of a text or of a struct: the field is that hash
        note: keccak256(toHex("late")),
        order: hashed,
        arg3: 9n,
        log: undefined,
      },
    );
  });

  it("an error has its fields by name, and one without a name by its place", () => {
    const { TooLate, Paused } = contract;
    assert.strictEqual(TooLate.signature, "TooLate(uint256,uint48)");
    assert.strictEqual(TooLate.selector, toFunctionSelector(TooLate.signature));
    const data = encodeErrorResult({ abi, errorName: "TooLate", args: [100n, 5] });
    const decoded = Err.decode([Paused, TooLate], data);
    assert.instanceOf(decoded, TooLate);
    assert.strictEqual(decoded.deadline, 100n);
    assert.strictEqual(decoded.arg1, 5);
    assert.strictEqual(decoded.message, "TooLate(deadline: 100, arg1: 5)");
    assert.instanceOf(
      Err.decode([Paused, TooLate], encodeErrorResult({ abi, errorName: "Paused" })),
      Paused,
    );
  });

  it.effect("every error of the ABI is a failure of every function", () =>
    Effect.gen(function* () {
      const { TooLate, Paused } = contract;
      const balance = contract(CONTRACT).balanceOf(alice);
      assert.sameMembers([...Err.of([balance])], [TooLate, Paused]);
      assert.sameMembers(
        [...Err.of([{ to: CONTRACT, data: contract.pause() }])],
        [TooLate, Paused],
      );
      const data = encodeErrorResult({ abi, errorName: "TooLate", args: [100n, 5] });
      const reverting = Reader.make(() =>
        Effect.fail(new Revert.Unknown({ selector: data.slice(0, 10) as Hex.Hex, data })),
      );
      const failure = yield* reverting.provide(Effect.flip(balance));
      assert.instanceOf(failure, TooLate);
      const caught = yield* reverting.provide(
        balance.pipe(Effect.catchTag("TooLate", (error) => Effect.succeed(error.deadline))),
      );
      assert.strictEqual(caught, 100n);
    }),
  );

  it("a contract is one record of its functions, events and errors: a constructor, fallback, receive and an anonymous event declare nothing", () => {
    // an anonymous event has no topic that says which event a log is
    assert.sameMembers(Object.keys(contract), [
      "balanceOf",
      "version",
      "pause",
      "wrap",
      "reserves",
      "pair",
      "fill",
      "Filled",
      "TooLate",
      "Paused",
    ]);
  });

  it("an item that is there twice declares one definition", () => {
    const twice = Abi.fromJson([abi[3], abi[3], abi[10], abi[10], abi[12], abi[12]]);
    assert.deepStrictEqual(Object.keys(twice), ["balanceOf", "Filled", "TooLate"]);
    assert.strictEqual(twice.balanceOf.selector, "0x70a08231");
  });

  it("uint and int are 256 bits, as Solidity reads them", () => {
    const { f } = Abi.fromJson([
      {
        type: "function",
        name: "f",
        stateMutability: "pure",
        inputs: [{ type: "uint" }, { type: "int[2]" }],
        outputs: [],
      },
    ]);
    assert.strictEqual(f.signature, "f(uint256,int256[2])");
  });

  it("an ABI from before stateMutability says it with constant and payable", () => {
    // the registry of ENS, as it was compiled in 2017
    const [, ens] = jsonAbis.find(([name]) => name === "ensAbi")!;
    const registry = Abi.fromJson(ens);
    assert.isFalse(ens.some((item) => "stateMutability" in item));
    assert.strictEqual(functionAt(registry, "resolver").mutability, "view");
    assert.strictEqual(functionAt(registry, "setOwner").mutability, "nonpayable");
    const old = Abi.fromJson([
      {
        type: "function",
        name: "deposit",
        constant: false,
        payable: true,
        inputs: [],
        outputs: [],
      },
      {
        type: "function",
        name: "total",
        constant: true,
        payable: false,
        inputs: [],
        outputs: [{ type: "uint256" }],
      },
    ]);
    assert.strictEqual(old.deposit.mutability, "payable");
    assert.strictEqual(old.total.mutability, "view");
  });
});
