import { describe, expectTypeOf, it } from "@effect/vitest";
import type { Cause, Effect } from "effect";
import type { Checked } from "../../../src/abi/parse/types.ts";
import {
  Abi,
  Address,
  Call,
  type Contract,
  Err,
  Ev,
  Fn,
  type Hash,
  type Hex,
  type Revert,
  type Transport,
} from "../../../src/index.ts";

const TOKEN = Address.zero;
const user = Address.zero;
const data: Hex.Hex = "0x";

const Vault = Abi.parse([
  "function balanceOf(address owner) view returns (uint256)",
  "function version() pure returns (string)",
  "function transfer(address to, uint256 amount) returns (bool)",
  "function deposit() payable",
  "function reserves() view returns (uint112 reserve0, uint112 reserve1, uint32 at)",
  "function pair() view returns (uint256 first, bool)",
  "struct Leg { uint8 kind; bytes data; }",
  "struct Order { address maker; uint256[2] amounts; Leg[] legs; }",
  "function fill(Order order, (uint256, bool)[] calldata pairs) payable returns (Order)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
  "event Named(uint256 indexed id, string indexed name, Order indexed order, bytes, string label)",
  "error InsufficientBalance(uint256 available, uint256 required)",
  "error Bare(address, uint48)",
  "constructor(address owner)",
  "receive() external payable",
]);

type Order = {
  readonly maker: Address.Address;
  readonly amounts: readonly [bigint, bigint];
  readonly legs: ReadonlyArray<{ readonly kind: number; readonly data: Hex.Hex }>;
};
type VaultError = InstanceType<typeof Vault.InsufficientBalance> | InstanceType<typeof Vault.Bare>;
type ReadError = Revert.Revert | Abi.Error | Transport.Error;

/** A read as the effect it is: what it gives, fails with and needs. */
type Run<T> = Effect.Effect<Effect.Success<T>, Effect.Error<T>, Effect.Services<T>>;

/** A function of a contract that is only known when the program runs. */
type LooseFn = Fn.Fn<string, ReadonlyArray<unknown>, unknown, InstanceType<Err.Any>, Fn.Mutability>;

// The assertions are checked by `vp check`: what runs here builds values and reads no node.
describe("the types of Abi.parse", () => {
  it("a function takes its arguments by position, without names", () => {
    expectTypeOf(Vault.balanceOf).parameters.toEqualTypeOf<[Address.Address]>();
    expectTypeOf(Vault.transfer).parameters.toEqualTypeOf<[Address.Address, bigint]>();
    expectTypeOf(Vault.version).parameters.toEqualTypeOf<[]>();
    expectTypeOf(Vault.transfer.name).toEqualTypeOf<"transfer">();
    // @ts-expect-error an amount is not an address
    void (() => Vault.balanceOf(1n));
    // @ts-expect-error both arguments are needed
    void (() => Vault.transfer(user));
  });

  it("a function gives its data, a view or a write by the word that says so, and only a payable one's call carries a value", () => {
    expectTypeOf(Vault.balanceOf.mutability).toEqualTypeOf<"view">();
    expectTypeOf(Vault.version.mutability).toEqualTypeOf<"pure">();
    expectTypeOf(Vault.transfer.mutability).toEqualTypeOf<"nonpayable">();
    expectTypeOf(Vault.deposit.mutability).toEqualTypeOf<"payable">();
    // called, a function gives its data: nothing is read, nothing is sent
    expectTypeOf(Vault.balanceOf(user)).toEqualTypeOf<Fn.Data<bigint, VaultError, "view">>();
    expectTypeOf(Vault.balanceOf(user)).not.toExtend<Effect.Effect<any, any, any>>();
    expectTypeOf(Vault.version()).toEqualTypeOf<Fn.Data<string, VaultError, "pure">>();
    expectTypeOf(Vault.transfer(user, 1n)).toEqualTypeOf<
      Fn.Data<boolean, VaultError, "nonpayable">
    >();
    // the data of a view is read at an address, and that of any function is sent
    const read = Vault(TOKEN).balanceOf(user);
    expectTypeOf(read).toEqualTypeOf<Call.Read<bigint, VaultError>>();
    expectTypeOf<Run<typeof read>>().toEqualTypeOf<
      Effect.Effect<bigint, VaultError | ReadError, Transport.Transport | Call.Reader>
    >();
    expectTypeOf({ to: TOKEN, data: Vault.transfer(user, 1n) }).toExtend<
      Call.Call<boolean, VaultError>
    >();
    // @ts-expect-error a write is not read
    const sent: Effect.Effect<unknown, unknown, unknown> = Vault(TOKEN).transfer(user, 1n);
    void sent;
    // the value is the call's: no function takes it among its arguments
    expectTypeOf(Vault.deposit).parameters.toEqualTypeOf<[]>();
    expectTypeOf({ to: TOKEN, data: Vault.deposit(), value: 1n }).toExtend<
      Call.Call<void, VaultError>
    >();
    expectTypeOf({ to: TOKEN, data: Vault.transfer(user, 1n), value: 1n }).not.toExtend<
      Call.Call<boolean, VaultError>
    >();
    // @ts-expect-error a payable function takes no value: its call carries it
    void (() => Vault.deposit({ value: 1n }));
  });

  it("returns one value, several with names as an object, and a tuple when one has none", () => {
    const reserves = Vault(TOKEN).reserves();
    expectTypeOf<Effect.Success<typeof reserves>>().toEqualTypeOf<{
      readonly reserve0: bigint;
      readonly reserve1: bigint;
      readonly at: number;
    }>();
    expectTypeOf(Fn.decodeOutput(Vault.pair, data)).toEqualTypeOf<
      Effect.Effect<readonly [bigint, boolean], Abi.Error>
    >();
  });

  it("a struct is an object of its members, an array of a fixed length a tuple, and parentheses a tuple", () => {
    expectTypeOf(Vault.fill).parameters.toEqualTypeOf<
      [Order, ReadonlyArray<readonly [bigint, boolean]>]
    >();
    expectTypeOf(Vault.fill).returns.toEqualTypeOf<Fn.Data<Order, VaultError, "payable">>();
  });

  it("each elementary type is the type `Abi` gives it", () => {
    const { take } = Abi.parse([
      "function take(address a, bool b, string c, bytes d, bytes4 e, bytes32 f, uint8 g, uint48 h, uint56 i, uint256 j, int24 k, int256 l, uint m, int n, address payable o)",
    ]);
    expectTypeOf(take).parameters.toEqualTypeOf<
      [
        Address.Address,
        boolean,
        string,
        Hex.Hex,
        Hex.Hex,
        Hex.Hex,
        number,
        number,
        bigint,
        bigint,
        number,
        bigint,
        bigint,
        bigint,
        Address.Address,
      ]
    >();
  });

  it("an array of 32 items or fewer is a tuple, and a longer one a list", () => {
    const { lists } = Abi.parse([
      "function lists(uint8[] any, uint8[1] one, uint8[32] many, uint8[33] more, uint8[2][] pairs, uint8[][2] two)",
    ]);
    type Lists = Parameters<typeof lists>;
    expectTypeOf<Lists[0]>().toEqualTypeOf<ReadonlyArray<number>>();
    expectTypeOf<Lists[1]>().toEqualTypeOf<readonly [number]>();
    expectTypeOf<Lists[2]["length"]>().toEqualTypeOf<32>();
    expectTypeOf<Lists[3]>().toEqualTypeOf<ReadonlyArray<number>>();
    expectTypeOf<Lists[4]>().toEqualTypeOf<ReadonlyArray<readonly [number, number]>>();
    expectTypeOf<Lists[5]>().toEqualTypeOf<
      readonly [ReadonlyArray<number>, ReadonlyArray<number>]
    >();
  });

  it("structs and tuples nest five levels deep", () => {
    const { deep } = Abi.parse([
      "struct A { B[] b; }",
      "struct B { C c; }",
      "struct C { D[2] d; }",
      "struct D { E e; }",
      "struct E { (uint256 value, bool) pair; }",
      "function deep(A a) view returns (((((uint8 leaf) four) three) two) one)",
    ]);
    type D = { readonly e: { readonly pair: readonly [bigint, boolean] } };
    expectTypeOf(deep).parameters.toEqualTypeOf<
      [{ readonly b: ReadonlyArray<{ readonly c: { readonly d: readonly [D, D] } }> }]
    >();
    expectTypeOf(deep).returns.toEqualTypeOf<
      Fn.Data<
        { readonly two: { readonly three: { readonly four: { readonly leaf: number } } } },
        never,
        "view"
      >
    >();
  });

  it("an event is a class of its fields: an indexed one can be filtered on, as its hash where it is one", () => {
    const transfer = new Vault.Transfer({ from: user, to: user, value: 1n, log: {} as Ev.Log });
    expectTypeOf(transfer._tag).toEqualTypeOf<"Transfer">();
    expectTypeOf(transfer.value).toEqualTypeOf<bigint>();
    expectTypeOf(transfer.log).toEqualTypeOf<Ev.Log>();
    expectTypeOf(Vault.Transfer.indexed).toEqualTypeOf<{
      readonly from: Abi.Indexed<Address.Address>;
      readonly to: Abi.Indexed<Address.Address>;
    }>();
    // what it is known by, as on an event defined by hand
    expectTypeOf(Vault.Transfer.signature).toEqualTypeOf<string>();
    expectTypeOf(Vault.Transfer.topic).toEqualTypeOf<Hash.Hash>();
    // a text and a struct are stored as their hash, and a field without a name is named by its place
    expectTypeOf(Vault.Named.indexed).toEqualTypeOf<{
      readonly id: Abi.Indexed<bigint>;
      readonly name: Abi.Indexed<Hex.Hex>;
      readonly order: Abi.Indexed<Hex.Hex>;
    }>();
    type Named = InstanceType<typeof Vault.Named>;
    expectTypeOf<Named["arg3"]>().toEqualTypeOf<Hex.Hex>();
    expectTypeOf<Named["label"]>().toEqualTypeOf<string>();
    expectTypeOf<keyof Contract.Events<typeof Vault>>().toEqualTypeOf<"Transfer" | "Named">();
  });

  it("an error is a class of its fields, and a failure of every function", () => {
    const error = new Vault.InsufficientBalance({ available: 1n, required: 2n });
    expectTypeOf(error._tag).toEqualTypeOf<"InsufficientBalance">();
    expectTypeOf(error.required).toEqualTypeOf<bigint>();
    expectTypeOf(error).toExtend<Cause.YieldableError>();
    expectTypeOf(Vault.InsufficientBalance.selector).toEqualTypeOf<Hex.Hex>();
    type Bare = InstanceType<typeof Vault.Bare>;
    expectTypeOf<Bare["arg0"]>().toEqualTypeOf<Address.Address>();
    expectTypeOf<Bare["arg1"]>().toEqualTypeOf<number>();
    const read = Vault(TOKEN).balanceOf(user);
    expectTypeOf<Effect.Error<typeof read>>().toEqualTypeOf<VaultError | ReadError>();
    expectTypeOf<keyof Contract.Errors<typeof Vault>>().toEqualTypeOf<
      "InsufficientBalance" | "Bare"
    >();
    // @ts-expect-error a field is missing
    void (() => new Vault.InsufficientBalance({ available: 1n }));
  });

  it("spaces between words do not count, nor do lines", () => {
    const { fill, Filled } = Abi.parse([
      "  function fill( Order   order ,uint256[2] sizes )   external   view\n  returns( bool ok ,\tuint8 )  ",
      " struct Order{address maker;uint256 amount ; } ",
      "event  Filled ( address   indexed maker ,string  indexed note )",
    ]);
    expectTypeOf(fill).toEqualTypeOf<
      Fn.Fn<
        "fill",
        [{ readonly maker: Address.Address; readonly amount: bigint }, readonly [bigint, bigint]],
        readonly [boolean, number],
        never,
        "view"
      >
    >();
    expectTypeOf(Filled.indexed).toEqualTypeOf<{
      readonly maker: Abi.Indexed<Address.Address>;
      readonly note: Abi.Indexed<Hex.Hex>;
    }>();
  });

  it("a contract is one record of its functions, events and errors: a constructor, fallback, receive and a struct declare nothing", () => {
    expectTypeOf<keyof typeof Vault>().toEqualTypeOf<
      | "balanceOf"
      | "version"
      | "transfer"
      | "deposit"
      | "reserves"
      | "pair"
      | "fill"
      | "Transfer"
      | "Named"
      | "InsufficientBalance"
      | "Bare"
    >();
  });

  it("an overloaded name takes each of its argument lists, and each function is under its signature", () => {
    const Nft = Abi.parse([
      "function safeTransferFrom(address from, address to, uint256 tokenId)",
      "function safeTransferFrom(address from, address to, uint256 tokenId, bytes data)",
      "function get(uint256 id) view returns (uint256)",
      "function get(address owner) view returns (address)",
      "function ownerOf(uint256 tokenId) view returns (address)",
    ]);
    expectTypeOf(Nft.safeTransferFrom).parameters.toEqualTypeOf<
      | [Address.Address, Address.Address, bigint]
      | [Address.Address, Address.Address, bigint, Hex.Hex]
    >();
    expectTypeOf(Nft.safeTransferFrom(user, user, 1n)).toEqualTypeOf<
      Fn.Data<void, never, "nonpayable">
    >();
    expectTypeOf(Nft.safeTransferFrom(user, user, 1n, data)).toEqualTypeOf<
      Fn.Data<void, never, "nonpayable">
    >();
    expectTypeOf(Nft["safeTransferFrom(address,address,uint256)"]).parameters.toEqualTypeOf<
      [Address.Address, Address.Address, bigint]
    >();
    expectTypeOf(
      Nft["safeTransferFrom(address,address,uint256,bytes)"].name,
    ).toEqualTypeOf<"safeTransferFrom">();
    expectTypeOf<keyof typeof Nft>().toEqualTypeOf<
      | "safeTransferFrom"
      | "safeTransferFrom(address,address,uint256)"
      | "safeTransferFrom(address,address,uint256,bytes)"
      | "get"
      | "get(uint256)"
      | "get(address)"
      | "ownerOf"
    >();
    // the name gives what one of its functions gives, and each of them what it gives
    expectTypeOf(Nft.get(1n)).toEqualTypeOf<
      Fn.Data<bigint, never, "view"> | Fn.Data<Address.Address, never, "view">
    >();
    expectTypeOf(Nft["get(uint256)"](1n)).toEqualTypeOf<Fn.Data<bigint, never, "view">>();
    expectTypeOf(Nft.get.signature).toEqualTypeOf<undefined>();
    // @ts-expect-error no function of that name takes two arguments
    void (() => Nft.safeTransferFrom(user, user));
    // @ts-expect-error a name that one function has is not there under its signature
    void (() => Nft["ownerOf(uint256)"]);
  });

  it("signatures that are only known when the program runs give a loose contract: Fn.isFn, Ev.isEv and Err.isErr tell its definitions apart", () => {
    const signatures: Array<string> = ["function anything()"];
    const loose = Abi.parse(signatures);
    type Loose = LooseFn | Contract.Overloaded<string, LooseFn> | Ev.Any | Err.Any;
    expectTypeOf(loose).toEqualTypeOf<Contract.At<Readonly<Record<string, Loose>>>>();
    const one = loose["anything"];
    if (Fn.isFn(one)) {
      expectTypeOf(one).toEqualTypeOf<LooseFn>();
      expectTypeOf(one.name).toEqualTypeOf<string>();
      expectTypeOf(one).toBeCallableWith(1n, "anything");
      expectTypeOf(one).returns.toEqualTypeOf<
        Fn.Data<unknown, InstanceType<Err.Any>, Fn.Mutability>
      >();
      expectTypeOf(one.selector).toEqualTypeOf<Hex.Hex>();
      expectTypeOf(one.mutability).toEqualTypeOf<Fn.Mutability>();
    } else if (Ev.isEv(one)) {
      expectTypeOf(one).toEqualTypeOf<Ev.Any>();
    } else if (Err.isErr(one)) {
      expectTypeOf(one).toEqualTypeOf<Err.Any>();
    } else {
      // what is left is a name that several functions share, or nothing
      expectTypeOf(one).toEqualTypeOf<Contract.Overloaded<string, LooseFn> | undefined>();
    }
  });

  it("a signature that does not parse does not compile, and the message says why", () => {
    type Refused<Signatures extends ReadonlyArray<string>> = Checked<Signatures>[number];
    expectTypeOf<
      Refused<["function f(uint7 x)"]>
    >().toEqualTypeOf<"uint7 is not a type: it is no Solidity type, and no struct of that name is declared">();
    expectTypeOf<
      Refused<["function f(Order order)"]>
    >().toEqualTypeOf<"Order is not a type: it is no Solidity type, and no struct of that name is declared">();
    expectTypeOf<
      Refused<["function f(uint256 x"]>
    >().toEqualTypeOf<"A parenthesis is not closed">();
    expectTypeOf<
      Refused<["function f(uint256 x,)"]>
    >().toEqualTypeOf<"A parameter is missing after a comma">();
    expectTypeOf<Refused<["function f(uint256,,bool)"]>>().toEqualTypeOf<"A type is expected">();
    expectTypeOf<
      Refused<["function f(uint256 a b)"]>
    >().toEqualTypeOf<"a b is not a name: a name is one word">();
    expectTypeOf<
      Refused<["function f() vew"]>
    >().toEqualTypeOf<"vew is not expected after the parameters of a function">();
    expectTypeOf<
      Refused<["function f() returns bool"]>
    >().toEqualTypeOf<"returns is followed by what is returned, in parentheses">();
    expectTypeOf<
      Refused<["function f() returns (bool) view"]>
    >().toEqualTypeOf<"view is not expected after what a function returns">();
    expectTypeOf<
      Refused<["function (uint256 x)"]>
    >().toEqualTypeOf<" is not the name of a function: a name is one word">();
    expectTypeOf<
      Refused<["function f"]>
    >().toEqualTypeOf<"A function has a name, then its parameters in parentheses">();
    expectTypeOf<
      Refused<["event E(uint256 x) view"]>
    >().toEqualTypeOf<"view is not expected after the parameters of an event">();
    expectTypeOf<
      Refused<["error E(uint256 x) anonymous"]>
    >().toEqualTypeOf<"anonymous is not expected after the parameters of an error">();
    expectTypeOf<Refused<["error E(uint256 x"]>>().toEqualTypeOf<"A parenthesis is not closed">();
    expectTypeOf<
      Refused<["func f()"]>
    >().toEqualTypeOf<"A signature starts with function, event, error, struct, constructor, fallback or receive">();
    expectTypeOf<Refused<["struct A { }"]>>().toEqualTypeOf<"A struct has one member or more">();
    expectTypeOf<Refused<["struct A { B b; }", "struct B { A a; }"]>>().toEqualTypeOf<
      "The struct A holds itself" | "The struct B holds itself"
    >();
    // the signatures that parse are left as they are: the error is on the one that does not
    expectTypeOf<Checked<["function f()", "function g(uint7 x)", "event E()"]>>().toEqualTypeOf<
      [
        "function f()",
        "uint7 is not a type: it is no Solidity type, and no struct of that name is declared",
        "event E()",
      ]
    >();
    // @ts-expect-error uint7 is not a type
    void (() => Abi.parse(["function f(uint7 x)"]));
    // @ts-expect-error a parenthesis is not closed
    void (() => Abi.parse(["function f()", "event E(uint256 x"]));
    // @ts-expect-error a struct that is not declared is no type
    void (() => Abi.parse(["function f(Order order)"]));
  });
});

describe("the types of Fn.parse", () => {
  it("gives the function of the signature, with no error of its own", () => {
    const balanceOf = Fn.parse("function balanceOf(address owner) view returns (uint256)");
    expectTypeOf(balanceOf).toEqualTypeOf<
      Fn.Fn<"balanceOf", [Address.Address], bigint, never, "view">
    >();
    expectTypeOf(balanceOf(user)).toEqualTypeOf<Fn.Data<bigint, never, "view">>();
    const read = balanceOf(user).at(TOKEN);
    expectTypeOf(read).toEqualTypeOf<Call.Read<bigint>>();
    expectTypeOf<Run<typeof read>>().toEqualTypeOf<
      Effect.Effect<bigint, ReadError, Transport.Transport | Call.Reader>
    >();
    expectTypeOf(Fn.encodeCall(balanceOf(user))).toEqualTypeOf<Effect.Effect<Hex.Hex, Abi.Error>>();
  });

  it("takes the structs its signature uses", () => {
    const fill = Fn.parse("function fill(Order order, Leg[] legs) payable", {
      structs: [
        "struct Order { address maker; uint256[2] amounts; Leg[] legs; }",
        "struct Leg { uint8 kind; bytes data; }",
      ],
    });
    expectTypeOf(fill).parameters.toEqualTypeOf<[Order, Order["legs"]]>();
    // @ts-expect-error a struct that is not given is no type
    void (() => Fn.parse("function fill(Order order)"));
    // @ts-expect-error nor is one whose own struct is missing
    void (() => Fn.parse("function fill(Order order)", { structs: ["struct Order { Leg leg; }"] }));
  });

  it("takes the signature of a function, and no other", () => {
    // @ts-expect-error an event is not a function
    void (() => Fn.parse("event Transfer(address indexed from, uint256 value)"));
    // @ts-expect-error nor is a struct
    void (() => Fn.parse("struct Order { address maker; }"));
    // @ts-expect-error a type that is none
    void (() => Fn.parse("function f(uint7 x)"));
    const signature: string = "function f()";
    expectTypeOf(Fn.parse(signature)).toEqualTypeOf<
      Fn.Fn<string, ReadonlyArray<unknown>, unknown, never, Fn.Mutability>
    >();
  });
});
