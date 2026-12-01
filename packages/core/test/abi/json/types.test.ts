import { describe, expectTypeOf, it } from "@effect/vitest";
import type { Cause, Effect } from "effect";
import { erc20Abi, erc721Abi } from "viem";
import { Abi, Address, type Call, type Err, type Ev, Fn, type Hex } from "../../../src/index.ts";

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
const at = contract.at(TOKEN);

type Order = {
  readonly maker: Address.Address;
  readonly amounts: readonly [bigint, bigint];
  readonly legs: ReadonlyArray<readonly [number, Hex.Hex]>;
};
type TooLate = InstanceType<typeof contract.err.TooLate>;

// The assertions are checked by `vp check`: what runs here builds values and reads no node.
describe("the types of Abi.fromJson", () => {
  it("a function takes its arguments by position, and is what its stateMutability says", () => {
    expectTypeOf(at.balanceOf).parameters.toEqualTypeOf<[Address.Address]>();
    expectTypeOf(at.balanceOf(user)).toEqualTypeOf<Call.View<bigint, TooLate>>();
    expectTypeOf(at.wrap).parameters.toEqualTypeOf<[Address.Address, options?: Fn.Payment]>();
    expectTypeOf(at.wrap(user, { value: 1n })).toEqualTypeOf<Call.Call<void, TooLate>>();
    expectTypeOf(contract.fn.fill).toEqualTypeOf<
      Fn.Fn<"fill", [Order, ReadonlyArray<number>], Order, TooLate, "nonpayable">
    >();
    // one from before `stateMutability` says it with `constant` and `payable`
    expectTypeOf(contract.fn.old.mutability).toEqualTypeOf<"view">();
    expectTypeOf(at.old()).toEqualTypeOf<Call.View<Hex.Hex, TooLate>>();
    // @ts-expect-error an amount is not an address
    void (() => at.balanceOf(1n));
    // @ts-expect-error a struct is not given by position
    void (() => at.fill([user, [1n, 2n], []], []));
  });

  it("one output is that value, several with names an object, and one without a name makes them a tuple", () => {
    expectTypeOf<Effect.Success<ReturnType<typeof at.reserves>>>().toEqualTypeOf<{
      readonly reserve0: bigint;
      readonly at: number;
    }>();
    expectTypeOf<Effect.Success<ReturnType<typeof at.pair>>>().toEqualTypeOf<
      readonly [bigint, boolean]
    >();
  });

  it("an event and an error are the classes Ev.make and Err.make give", () => {
    expectTypeOf(contract.ev.Filled).toExtend<Ev.Any>();
    expectTypeOf(contract.ev.Filled.indexed).toEqualTypeOf<{
      readonly maker: Address.Address;
      // a topic holds the hash of a text and of a struct
      readonly note: Hex.Hex;
      readonly order: Hex.Hex;
    }>();
    type Filled = InstanceType<typeof contract.ev.Filled>;
    expectTypeOf<Filled["_tag"]>().toEqualTypeOf<"Filled">();
    expectTypeOf<Filled["arg3"]>().toEqualTypeOf<bigint>();
    expectTypeOf<Filled["log"]>().toEqualTypeOf<Ev.Log>();
    expectTypeOf(contract.err.TooLate).toExtend<Err.Any>();
    const error = new contract.err.TooLate({ deadline: 1n, arg1: 2 });
    expectTypeOf(error._tag).toEqualTypeOf<"TooLate">();
    expectTypeOf(error.arg1).toEqualTypeOf<number>();
    expectTypeOf(error).toExtend<Cause.YieldableError>();
  });

  it("a constructor, receive and an anonymous event declare nothing", () => {
    expectTypeOf<keyof typeof contract.fn>().toEqualTypeOf<
      "balanceOf" | "wrap" | "reserves" | "pair" | "fill" | "old"
    >();
    expectTypeOf<keyof typeof contract.ev>().toEqualTypeOf<"Filled">();
    expectTypeOf<keyof typeof contract.err>().toEqualTypeOf<"TooLate">();
  });

  it("an ABI written in the call is typed as one declared `as const`", () => {
    const { fn } = Abi.fromJson([
      {
        type: "function",
        name: "ownerOf",
        stateMutability: "view",
        inputs: [{ name: "tokenId", type: "uint256" }],
        outputs: [{ name: "", type: "address" }],
      },
    ]);
    expectTypeOf(fn.ownerOf).toEqualTypeOf<
      Fn.Fn<"ownerOf", [bigint], Address.Address, never, "view">
    >();
  });

  it("the ABIs viem exports are typed", () => {
    const erc20 = Abi.fromJson(erc20Abi).at(TOKEN);
    expectTypeOf(erc20.allowance).parameters.toEqualTypeOf<[Address.Address, Address.Address]>();
    expectTypeOf(erc20.decimals()).toEqualTypeOf<Call.View<number, never>>();
    expectTypeOf(erc20.transfer(user, 1n)).toEqualTypeOf<Call.Call<boolean, never>>();
  });

  it("an overloaded name takes each of its argument lists, and each function is under its signature", () => {
    const Erc721 = Abi.fromJson(erc721Abi);
    const nft = Erc721.at(TOKEN);
    // in the ABI viem exports, the one without `data` is payable: it also takes a value
    expectTypeOf(nft.safeTransferFrom).parameters.toEqualTypeOf<
      | [Address.Address, Address.Address, bigint, options?: Fn.Payment]
      | [Address.Address, Address.Address, bigint, Hex.Hex]
    >();
    expectTypeOf(nft.safeTransferFrom(user, user, 1n)).toEqualTypeOf<Call.Call<void, never>>();
    expectTypeOf(nft.safeTransferFrom(user, user, 1n, data)).toEqualTypeOf<
      Call.Call<void, never>
    >();
    expectTypeOf(nft.safeTransferFrom(user, user, 1n, { value: 1n })).toEqualTypeOf<
      Call.Call<void, never>
    >();
    expectTypeOf(nft["safeTransferFrom(address,address,uint256,bytes)"]).parameters.toEqualTypeOf<
      [Address.Address, Address.Address, bigint, Hex.Hex]
    >();
    expectTypeOf(Erc721.fn["safeTransferFrom(address,address,uint256)"]).toEqualTypeOf<
      Fn.Fn<"safeTransferFrom", [Address.Address, Address.Address, bigint], void, never, "payable">
    >();
    expectTypeOf(Erc721.fn.safeTransferFrom.name).toEqualTypeOf<"safeTransferFrom">();
    // @ts-expect-error a name that several functions share is no function: it has no selector
    void (() => Erc721.fn.safeTransferFrom.selector);
    // @ts-expect-error a name that one function has is not there under its signature
    void (() => Erc721.fn["ownerOf(uint256)"]);
    // a signature writes `uint` as `uint256`, and a tuple as its components
    const { fn } = Abi.fromJson([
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
    expectTypeOf<keyof typeof fn>().toEqualTypeOf<
      "set" | "set(uint256,int256[2])" | "set((address,uint256[2],(uint8,bytes)[])[])"
    >();
  });

  it("an ABI that is not `as const` gives loose functions", () => {
    const loaded: ReadonlyArray<unknown> = [
      { type: "function", name: "anything", stateMutability: "view", inputs: [] },
    ];
    const loose = Abi.fromJson(loaded);
    const fn = loose.fn["anything"]!;
    expectTypeOf(fn.name).toEqualTypeOf<string>();
    expectTypeOf(fn.at(TOKEN)).toBeCallableWith(1n, "anything", { value: 1n });
    expectTypeOf(fn.at(TOKEN)).returns.toEqualTypeOf<
      Call.View<unknown, { readonly _tag: string }> | Call.Call<unknown, { readonly _tag: string }>
    >();
    expectTypeOf(loose.at(TOKEN)["anything"]!).returns.toEqualTypeOf<
      Call.View<unknown, { readonly _tag: string }> | Call.Call<unknown, { readonly _tag: string }>
    >();
    expectTypeOf(loose.ev).toEqualTypeOf<Readonly<Record<string, Ev.Any>>>();
    expectTypeOf(loose.err).toEqualTypeOf<Readonly<Record<string, Err.Any>>>();
    // what `JSON.parse` gives is no more known
    expectTypeOf(Abi.fromJson(JSON.parse("[]"))).toEqualTypeOf<typeof loose>();
    // @ts-expect-error an ABI is a list of items
    void (() => Abi.fromJson({ abi: [] }));
  });

  it("what is not an item of an ABI is not typed: the function refuses it when the program runs", () => {
    const { fn } = Abi.fromJson([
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
    expectTypeOf(fn.odd.at(TOKEN)).parameters.toEqualTypeOf<[unknown]>();
    expectTypeOf<keyof typeof fn>().toEqualTypeOf<"odd" | "bare">();
    expectTypeOf(fn.bare).toEqualTypeOf<never>();
  });
});
