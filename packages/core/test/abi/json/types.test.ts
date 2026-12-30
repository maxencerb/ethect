import { describe, expectTypeOf, it } from "@effect/vitest";
import type { Cause, Effect } from "effect";
import { erc20Abi, erc721Abi } from "viem";
import {
  Abi,
  Address,
  Call,
  type Contract,
  Err,
  Ev,
  Fn,
  type Hex,
  type Transport,
} from "../../../src/index.ts";

const TOKEN = Address.zero;
const user = Address.zero;
const data: Hex.Hex = "0x";

const order = {
  type: "tuple",
  name: "order",
  components: [
    { name: "maker", type: "address" },
    { name: "amounts", type: "uint256[2]" },
    {
      name: "legs",
      type: "tuple[]",
      components: [{ name: "kind", type: "uint8" }, { type: "bytes" }],
    },
  ],
} as const;

const abi = [
  { type: "constructor", stateMutability: "nonpayable", inputs: [{ type: "address" }] },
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
      { name: "at", type: "uint32" },
    ],
  },
  {
    type: "function",
    name: "pair",
    stateMutability: "pure",
    inputs: [],
    outputs: [{ name: "first", type: "uint256" }, { type: "bool" }],
  },
  {
    type: "function",
    name: "fill",
    stateMutability: "nonpayable",
    inputs: [order, { type: "int24[]" }],
    outputs: [order],
  },
  // an ABI from before `stateMutability`
  {
    type: "function",
    name: "old",
    constant: true,
    payable: false,
    inputs: [],
    outputs: [{ type: "bytes4" }],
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
] as const;

const contract = Abi.fromJson(abi);

type Order = {
  readonly maker: Address.Address;
  readonly amounts: readonly [bigint, bigint];
  readonly legs: ReadonlyArray<readonly [number, Hex.Hex]>;
};
type TooLate = InstanceType<typeof contract.TooLate>;

/** A function of a contract that is only known when the program runs. */
type LooseFn = Fn.Fn<string, ReadonlyArray<unknown>, unknown, InstanceType<Err.Any>, Fn.Mutability>;

// The assertions are checked by `vp check`: what runs here builds values and reads no node.
describe("the types of Abi.fromJson", () => {
  it("a function takes its arguments by position, gives its data, and is what its stateMutability says", () => {
    expectTypeOf(contract.balanceOf).parameters.toEqualTypeOf<[Address.Address]>();
    expectTypeOf(contract.balanceOf(user)).toEqualTypeOf<Fn.Data<bigint, TooLate, "view">>();
    const read = contract(TOKEN).balanceOf(user);
    expectTypeOf(read).toEqualTypeOf<Call.Read<bigint, TooLate>>();
    expectTypeOf<
      Effect.Effect<Effect.Success<typeof read>, Effect.Error<typeof read>>
    >().toEqualTypeOf<Effect.Effect<bigint, TooLate | Call.Error>>();
    expectTypeOf<Effect.Services<typeof read>>().toEqualTypeOf<Transport.Transport | Call.Reader>();
    // a payable one takes no value: its call carries it
    expectTypeOf(contract.wrap).parameters.toEqualTypeOf<[Address.Address]>();
    expectTypeOf({ to: TOKEN, data: contract.wrap(user), value: 1n }).toExtend<
      Call.Call<void, TooLate>
    >();
    expectTypeOf(contract.fill).toEqualTypeOf<
      Fn.Fn<"fill", [Order, ReadonlyArray<number>], Order, TooLate, "nonpayable">
    >();
    // one from before `stateMutability` says it with `constant` and `payable`
    expectTypeOf(contract.old.mutability).toEqualTypeOf<"view">();
    expectTypeOf(contract.old()).toEqualTypeOf<Fn.Data<Hex.Hex, TooLate, "view">>();
    // @ts-expect-error an amount is not an address
    void (() => contract.balanceOf(1n));
    // @ts-expect-error a struct is not given by position
    void (() => contract.fill([user, [1n, 2n], []], []));
  });

  it("one output is that value, several with names an object, and one without a name makes them a tuple", () => {
    expectTypeOf(contract.reserves).returns.toEqualTypeOf<
      Fn.Data<{ readonly reserve0: bigint; readonly at: number }, TooLate, "view">
    >();
    expectTypeOf(Fn.decodeOutput(contract.pair, data)).toEqualTypeOf<
      Effect.Effect<readonly [bigint, boolean], Abi.Error>
    >();
  });

  it("an event and an error are the classes Ev.make and Err.make give", () => {
    expectTypeOf(contract.Filled).toExtend<Ev.Any>();
    expectTypeOf(contract.Filled.indexed).toEqualTypeOf<{
      readonly maker: Abi.Indexed<Address.Address>;
      // a topic holds the hash of a text and of a struct
      readonly note: Abi.Indexed<Hex.Hex>;
      readonly order: Abi.Indexed<Hex.Hex>;
    }>();
    type Filled = InstanceType<typeof contract.Filled>;
    expectTypeOf<Filled["_tag"]>().toEqualTypeOf<"Filled">();
    expectTypeOf<Filled["arg3"]>().toEqualTypeOf<bigint>();
    expectTypeOf<Filled["log"]>().toEqualTypeOf<Ev.Log>();
    expectTypeOf(contract.TooLate).toExtend<Err.Any>();
    const error = new contract.TooLate({ deadline: 1n, arg1: 2 });
    expectTypeOf(error._tag).toEqualTypeOf<"TooLate">();
    expectTypeOf(error.arg1).toEqualTypeOf<number>();
    expectTypeOf(error).toExtend<Cause.YieldableError>();
  });

  it("a contract is one record of its functions, events and errors: a constructor and receive declare nothing", () => {
    expectTypeOf<keyof typeof contract>().toEqualTypeOf<
      "balanceOf" | "wrap" | "reserves" | "pair" | "fill" | "old" | "Filled" | "Hidden" | "TooLate"
    >();
    expectTypeOf<keyof Contract.Functions<typeof contract>>().toEqualTypeOf<
      "balanceOf" | "wrap" | "reserves" | "pair" | "fill" | "old"
    >();
    expectTypeOf<keyof Contract.Events<typeof contract>>().toEqualTypeOf<"Filled" | "Hidden">();
    expectTypeOf(contract.Hidden.topic).toEqualTypeOf<undefined>();
    expectTypeOf<keyof Contract.Errors<typeof contract>>().toEqualTypeOf<"TooLate">();
  });

  it("an ABI written in the call is typed as one declared `as const`", () => {
    const { ownerOf } = Abi.fromJson([
      {
        type: "function",
        name: "ownerOf",
        stateMutability: "view",
        inputs: [{ name: "tokenId", type: "uint256" }],
        outputs: [{ name: "", type: "address" }],
      },
    ]);
    expectTypeOf(ownerOf).toEqualTypeOf<
      Fn.Fn<"ownerOf", [bigint], Address.Address, never, "view">
    >();
  });

  it("the ABIs viem exports are typed", () => {
    const Erc20 = Abi.fromJson(erc20Abi);
    expectTypeOf(Erc20.allowance).parameters.toEqualTypeOf<[Address.Address, Address.Address]>();
    expectTypeOf(Erc20.decimals()).toEqualTypeOf<Fn.Data<number, never, "view">>();
    expectTypeOf(Erc20.transfer(user, 1n)).toEqualTypeOf<Fn.Data<boolean, never, "nonpayable">>();
  });

  it("an overloaded name takes each of its argument lists, and each function is under its signature", () => {
    const Erc721 = Abi.fromJson(erc721Abi);
    expectTypeOf(Erc721.safeTransferFrom).parameters.toEqualTypeOf<
      | [Address.Address, Address.Address, bigint]
      | [Address.Address, Address.Address, bigint, Hex.Hex]
    >();
    // in the ABI viem exports, the one without `data` is payable: the name gives the data of either
    expectTypeOf(Erc721.safeTransferFrom(user, user, 1n)).toEqualTypeOf<
      Fn.Data<void, never, "payable"> | Fn.Data<void, never, "nonpayable">
    >();
    expectTypeOf(
      Erc721["safeTransferFrom(address,address,uint256,bytes)"],
    ).parameters.toEqualTypeOf<[Address.Address, Address.Address, bigint, Hex.Hex]>();
    expectTypeOf(Erc721["safeTransferFrom(address,address,uint256)"]).toEqualTypeOf<
      Fn.Fn<"safeTransferFrom", [Address.Address, Address.Address, bigint], void, never, "payable">
    >();
    // under its signature, the payable one's call carries a value
    expectTypeOf({
      to: TOKEN,
      data: Erc721["safeTransferFrom(address,address,uint256)"](user, user, 1n),
      value: 1n,
    }).toExtend<Call.Call<void>>();
    expectTypeOf(Erc721.safeTransferFrom.name).toEqualTypeOf<"safeTransferFrom">();
    // @ts-expect-error a name that several functions share is no function: it has no selector
    void (() => Erc721.safeTransferFrom.selector);
    // @ts-expect-error a name that one function has is not there under its signature
    void (() => Erc721["ownerOf(uint256)"]);
    // a signature writes `uint` as `uint256`, and a tuple as its components
    const set = Abi.fromJson([
      {
        type: "function",
        name: "set",
        stateMutability: "nonpayable",
        inputs: [{ type: "uint" }, { type: "int[2]" }],
        outputs: [],
      },
      {
        type: "function",
        name: "set",
        stateMutability: "nonpayable",
        inputs: [{ ...order, type: "tuple[]" }],
        outputs: [],
      },
    ]);
    expectTypeOf<keyof typeof set>().toEqualTypeOf<
      "set" | "set(uint256,int256[2])" | "set((address,uint256[2],(uint8,bytes)[])[])"
    >();
  });

  it("an ABI that is not `as const` gives a loose contract: Fn.isFn, Ev.isEv and Err.isErr narrow what a key holds", () => {
    const loaded: ReadonlyArray<unknown> = [
      { type: "function", name: "anything", stateMutability: "view", inputs: [] },
    ];
    const loose = Abi.fromJson(loaded);
    expectTypeOf(loose).toEqualTypeOf<
      Contract.At<
        Readonly<Record<string, LooseFn | Contract.Overloaded<string, LooseFn> | Ev.Any | Err.Any>>
      >
    >();
    const one = loose["anything"];
    if (Fn.isFn(one)) {
      expectTypeOf(one).toEqualTypeOf<LooseFn>();
      expectTypeOf(one.name).toEqualTypeOf<string>();
      expectTypeOf(one).toBeCallableWith(1n, "anything", { value: 1n });
      expectTypeOf(one).returns.toEqualTypeOf<
        Fn.Data<unknown, InstanceType<Err.Any>, Fn.Mutability>
      >();
    }
    if (Ev.isEv(one)) {
      expectTypeOf(one).toEqualTypeOf<Ev.Any>();
      expectTypeOf(one.indexed).toEqualTypeOf<object>();
    }
    if (Err.isErr(one)) {
      expectTypeOf(one).toExtend<Err.Any>();
      expectTypeOf<InstanceType<typeof one>["_tag"]>().toEqualTypeOf<string>();
    }
    // what `JSON.parse` gives is no more known
    expectTypeOf(Abi.fromJson(JSON.parse("[]"))).toEqualTypeOf<typeof loose>();
    // @ts-expect-error an ABI is a list of items
    void (() => Abi.fromJson({ abi: [] }));
  });

  it("what is not an item of an ABI is not typed: the function refuses it when the program runs", () => {
    const odd = Abi.fromJson([
      {
        type: "function",
        name: "odd",
        stateMutability: "view",
        inputs: [{ type: "uint7" }],
        outputs: [],
      },
      { type: "function", name: "bare", stateMutability: "view" },
      { type: "funtion", name: "typo", inputs: [] },
    ]);
    expectTypeOf(odd.odd).parameters.toEqualTypeOf<[unknown]>();
    expectTypeOf<keyof typeof odd>().toEqualTypeOf<"odd" | "bare">();
    expectTypeOf(odd.bare).toEqualTypeOf<never>();
  });
});
