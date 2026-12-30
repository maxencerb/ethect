import { describe, expectTypeOf, it } from "@effect/vitest";
import type { Effect } from "effect";
import {
  Abi,
  Address,
  Call,
  Contract,
  Erc1155,
  Erc6909,
  Erc20,
  Erc4626,
  Erc721,
  Err,
  type Fn,
  type Hex,
  type Transport,
  Tx,
} from "../../src/index.ts";
import * as Signatures from "./signatures.ts";

const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const me = Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");

const permit =
  "function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)";
const insufficient =
  "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)";

/** What a read gives: its value, or its errors and those of any read. */
type Read<A, E = never> = Effect.Effect<A, E | Call.Error, Transport.Transport | Call.Reader>;

/** A read as the effect it is: what it gives, fails with and needs. */
type Run<T> = Effect.Effect<Effect.Success<T>, Effect.Error<T>, Effect.Services<T>>;

/** What a bound contract held, and a standard's module does not. */
type Bound = "at" | "fn" | "ev" | "err" | "extend";

/** A module as a record of its exports, compared key by key. */
type Exports<M> = { readonly [K in keyof M]: M[K] };

describe("a standard", () => {
  it("is a contract, its definitions under their names: no `at`, `fn`, `ev`, `err` or `extend`", () => {
    // @ts-expect-error the address is given by a call of the contract: `Erc20(USDC)`
    void Erc20.at;
    // @ts-expect-error each function is under its name on it
    void Erc20.fn;
    // @ts-expect-error and each event
    void Erc20.ev;
    // @ts-expect-error and each error, of which a standard has none
    void Erc20.err;
    // @ts-expect-error a standard is extended with `Contract.extend(Erc20, …)`
    void Erc20.extend;
    // @ts-expect-error
    void Erc721.at;
    // @ts-expect-error
    void Erc721.extend;
    // @ts-expect-error
    void Erc1155.at;
    // @ts-expect-error
    void Erc1155.extend;
    // @ts-expect-error
    void Erc6909.at;
    // @ts-expect-error
    void Erc6909.extend;
    // @ts-expect-error
    void Erc4626.at;
    // @ts-expect-error
    void Erc4626.extend;
    expectTypeOf<Extract<keyof typeof Erc20, Bound>>().toEqualTypeOf<never>();
    expectTypeOf<Extract<keyof typeof Erc721, Bound>>().toEqualTypeOf<never>();
    expectTypeOf<Extract<keyof typeof Erc1155, Bound>>().toEqualTypeOf<never>();
    expectTypeOf<Extract<keyof typeof Erc6909, Bound>>().toEqualTypeOf<never>();
    expectTypeOf<Extract<keyof typeof Erc4626, Bound>>().toEqualTypeOf<never>();
    // each is a contract, as any other is
    expectTypeOf(Erc20).toExtend<Contract.Any>();
    expectTypeOf(Erc721).toExtend<Contract.Any>();
    expectTypeOf(Erc1155).toExtend<Contract.Any>();
    expectTypeOf(Erc6909).toExtend<Contract.Any>();
    expectTypeOf(Erc4626).toExtend<Contract.Any>();
  });

  it("gives the data that the same function parsed from its signature gives", () => {
    const Parsed = Abi.parse(["function balanceOf(address owner) view returns (uint256)"]);
    const data = Erc20.balanceOf(me);
    expectTypeOf(data).toEqualTypeOf(Parsed.balanceOf(me));
    expectTypeOf(data).toEqualTypeOf<Fn.Data<bigint, never, "view">>();
    expectTypeOf(Erc20.balanceOf).toEqualTypeOf(Parsed.balanceOf);
    // the data is no effect: put at an address, it is a read, the same as the contract's there
    const read = data.at(USDC);
    expectTypeOf<Run<typeof read>>().toEqualTypeOf<Read<bigint>>();
    expectTypeOf(read).toEqualTypeOf(Erc20(USDC).balanceOf(me));
  });

  it("is what the signatures of its EIP are when they are parsed", () => {
    const parsed = {
      erc20: Abi.parse(Signatures.erc20),
      erc721: Abi.parse(Signatures.erc721),
      erc1155: Abi.parse(Signatures.erc1155),
      erc6909: Abi.parse(Signatures.erc6909),
      erc4626: Abi.parse(Signatures.erc4626),
    };
    // every definition: what each function takes and gives, and each event
    expectTypeOf<Exports<typeof Erc20>>().toEqualTypeOf<Exports<typeof parsed.erc20>>();
    expectTypeOf<Exports<typeof Erc721>>().toEqualTypeOf<Exports<typeof parsed.erc721>>();
    expectTypeOf<Exports<typeof Erc1155>>().toEqualTypeOf<Exports<typeof parsed.erc1155>>();
    expectTypeOf<Exports<typeof Erc6909>>().toEqualTypeOf<Exports<typeof parsed.erc6909>>();
    expectTypeOf<Exports<typeof Erc4626>>().toEqualTypeOf<Exports<typeof parsed.erc4626>>();
  });

  it("has the events of its EIP, and no error", () => {
    const parsed = {
      erc20: Abi.parse(Signatures.erc20),
      erc721: Abi.parse(Signatures.erc721),
      erc1155: Abi.parse(Signatures.erc1155),
      erc6909: Abi.parse(Signatures.erc6909),
      erc4626: Abi.parse(Signatures.erc4626),
    };
    expectTypeOf<Contract.Events<typeof Erc20>>().toEqualTypeOf<
      Contract.Events<typeof parsed.erc20>
    >();
    expectTypeOf<Contract.Events<typeof Erc721>>().toEqualTypeOf<
      Contract.Events<typeof parsed.erc721>
    >();
    expectTypeOf<Contract.Events<typeof Erc1155>>().toEqualTypeOf<
      Contract.Events<typeof parsed.erc1155>
    >();
    expectTypeOf<Contract.Events<typeof Erc6909>>().toEqualTypeOf<
      Contract.Events<typeof parsed.erc6909>
    >();
    expectTypeOf<Contract.Events<typeof Erc4626>>().toEqualTypeOf<
      Contract.Events<typeof parsed.erc4626>
    >();
    expectTypeOf<keyof Contract.Errors<typeof Erc20>>().toEqualTypeOf<never>();
    expectTypeOf<keyof Contract.Errors<typeof Erc721>>().toEqualTypeOf<never>();
    expectTypeOf<keyof Contract.Errors<typeof Erc1155>>().toEqualTypeOf<never>();
    expectTypeOf<keyof Contract.Errors<typeof Erc6909>>().toEqualTypeOf<never>();
    expectTypeOf<keyof Contract.Errors<typeof Erc4626>>().toEqualTypeOf<never>();
  });

  it("types the data of each function: a read is read, a write is sent", () => {
    expectTypeOf(Erc20.decimals()).toEqualTypeOf<Fn.Data<number, never, "view">>();
    expectTypeOf(Erc20.symbol()).toEqualTypeOf<Fn.Data<string, never, "view">>();
    expectTypeOf(Erc20.transfer(me, 1n)).toEqualTypeOf<Fn.Data<boolean, never, "nonpayable">>();
    expectTypeOf(Erc20.transferFrom).parameters.toEqualTypeOf<
      [Address.Address, Address.Address, bigint]
    >();
    expectTypeOf(Erc20.transferFrom.name).toEqualTypeOf<"transferFrom">();
    void Tx.send({ to: USDC, data: Erc20.transfer(me, 1n) });
    // @ts-expect-error a write is not read: it is sent
    const sent: Effect.Effect<unknown, unknown, unknown> = Erc20(USDC).transfer(me, 1n);
    void sent;
    expectTypeOf(Erc4626.deposit(1n, me)).toEqualTypeOf<Fn.Data<bigint, never, "nonpayable">>();
    expectTypeOf(Erc4626.asset()).toEqualTypeOf<Fn.Data<Address.Address, never, "view">>();
    expectTypeOf(Erc1155.balanceOfBatch([me], [1n])).toEqualTypeOf<
      Fn.Data<ReadonlyArray<bigint>, never, "view">
    >();
    expectTypeOf(Erc1155.supportsInterface).parameters.toEqualTypeOf<[Hex.Hex]>();
    // reads of several standards, together
    const read = Call.all({
      decimals: { to: USDC, data: Erc20.decimals() },
      shares: { to: USDC, data: Erc4626.balanceOf(me) },
      owner: { to: USDC, data: Erc721.ownerOf(1n) },
      uri: { to: USDC, data: Erc1155.uri(1n) },
    });
    expectTypeOf(read).toEqualTypeOf<
      Read<{
        readonly decimals: number;
        readonly shares: bigint;
        readonly owner: Address.Address;
        readonly uri: string;
      }>
    >();
  });

  it("has every definition of ERC-20 in ERC-4626, typed the same", () => {
    // a vault is its share token
    expectTypeOf<Exclude<keyof typeof Erc20, keyof typeof Erc4626>>().toEqualTypeOf<never>();
    expectTypeOf<{ readonly [K in keyof typeof Erc20]: (typeof Erc4626)[K] }>().toEqualTypeOf<{
      readonly [K in keyof typeof Erc20]: (typeof Erc20)[K];
    }>();
    expectTypeOf(Erc4626.balanceOf).toEqualTypeOf(Erc20.balanceOf);
    expectTypeOf(Erc4626.Transfer).toEqualTypeOf(Erc20.Transfer);
  });

  it("has `safeTransferFrom` of ERC-721 under its name and under each signature", () => {
    expectTypeOf(Erc721.safeTransferFrom(me, me, 1n)).toEqualTypeOf<
      Fn.Data<void, never, "payable">
    >();
    expectTypeOf(Erc721.safeTransferFrom(me, me, 1n, "0x")).toEqualTypeOf<
      Fn.Data<void, never, "payable">
    >();
    // @ts-expect-error no `safeTransferFrom` takes two arguments
    Erc721.safeTransferFrom(me, me);
    expectTypeOf(Erc721.safeTransferFrom.name).toEqualTypeOf<"safeTransferFrom">();
    expectTypeOf(Erc721.safeTransferFrom.signature).toEqualTypeOf<undefined>();
    // each of the two, under its signature
    const three = Erc721["safeTransferFrom(address,address,uint256)"];
    const four = Erc721["safeTransferFrom(address,address,uint256,bytes)"];
    expectTypeOf(three).parameters.toEqualTypeOf<[Address.Address, Address.Address, bigint]>();
    expectTypeOf(four).parameters.toEqualTypeOf<
      [Address.Address, Address.Address, bigint, Hex.Hex]
    >();
    expectTypeOf(three.name).toEqualTypeOf<"safeTransferFrom">();
    expectTypeOf(three.mutability).toEqualTypeOf<"payable">();
    expectTypeOf(four(me, me, 1n, "0x")).toEqualTypeOf<Fn.Data<void, never, "payable">>();
    // @ts-expect-error each takes its own arguments
    three(me, me, 1n, "0x");
    // the name stands for the two
    expectTypeOf(Erc721.safeTransferFrom).toEqualTypeOf<
      Contract.Overloaded<"safeTransferFrom", typeof three | typeof four>
    >();
  });

  it("sends a value with the payable functions of ERC-721, and with no other", () => {
    void Tx.send({ to: USDC, data: Erc721.approve(me, 1n), value: 1n });
    void Tx.send({ to: USDC, data: Erc721.transferFrom(me, me, 1n), value: 1n });
    void Tx.send({ to: USDC, data: Erc721.safeTransferFrom(me, me, 1n), value: 1n });
    void Tx.send({ to: USDC, data: Erc721.safeTransferFrom(me, me, 1n, "0x"), value: 1n });
    void Tx.send([
      { to: USDC, data: Erc20.approve(me, 1n) },
      { to: USDC, data: Erc721.approve(me, 1n), value: 1n },
    ]);
    // @ts-expect-error `approve` of ERC-20 is not payable: its call takes no value
    void Tx.send({ to: USDC, data: Erc20.approve(me, 1n), value: 1n });
    // @ts-expect-error nor is `setApprovalForAll` of ERC-721
    void Tx.send({ to: USDC, data: Erc721.setApprovalForAll(me, true), value: 1n });
    // @ts-expect-error the value is the call's, and no argument of the function
    Erc721.approve(me, 1n, { value: 1n });
  });
});

describe("Contract.extend, of a standard", () => {
  const Token = Contract.extend(Erc20, Abi.parse([permit, insufficient]));
  type Insufficient = InstanceType<typeof Token.ERC20InsufficientBalance>;

  it("keeps the functions and the events of the standard, with their literal types", () => {
    expectTypeOf<keyof Contract.Functions<typeof Token>>().toEqualTypeOf<
      keyof Contract.Functions<typeof Erc20> | "permit"
    >();
    expectTypeOf<Contract.Events<typeof Token>>().toEqualTypeOf<Contract.Events<typeof Erc20>>();
    expectTypeOf(Token.Transfer).toEqualTypeOf(Erc20.Transfer);
    expectTypeOf(Token.balanceOf.name).toEqualTypeOf<"balanceOf">();
    expectTypeOf(Token.balanceOf).parameters.toEqualTypeOf<[Address.Address]>();
  });

  it("adds what it is given, typed as `Abi.parse` types it", () => {
    const Parsed = Abi.parse([permit, insufficient]);
    expectTypeOf(Token.permit).toEqualTypeOf(Parsed.permit);
    expectTypeOf<Contract.Errors<typeof Token>>().toEqualTypeOf<Contract.Errors<typeof Parsed>>();
    expectTypeOf<Insufficient["needed"]>().toEqualTypeOf<bigint>();
    expectTypeOf(Token.permit).parameters.toEqualTypeOf<
      [Address.Address, Address.Address, bigint, bigint, number, Hex.Hex, Hex.Hex]
    >();
  });

  it("makes the errors it is given failures of every function", () => {
    expectTypeOf(Token.balanceOf(me)).toEqualTypeOf<Fn.Data<bigint, Insufficient, "view">>();
    expectTypeOf(Token.transfer(me, 1n)).toEqualTypeOf<
      Fn.Data<boolean, Insufficient, "nonpayable">
    >();
    expectTypeOf(Token.permit(me, me, 1n, 1n, 27, "0x", "0x")).toEqualTypeOf<
      Fn.Data<void, Insufficient, "nonpayable">
    >();
    // a read of it fails with them
    const read = Token(USDC).balanceOf(me);
    expectTypeOf<Run<typeof read>>().toEqualTypeOf<Read<bigint, Insufficient>>();
    // and the standard alone fails with none
    expectTypeOf(Erc20.balanceOf(me)).toEqualTypeOf<Fn.Data<bigint, never, "view">>();
    const standard = Erc20(USDC).balanceOf(me);
    expectTypeOf<Run<typeof standard>>().toEqualTypeOf<Read<bigint>>();
  });

  it("takes a contract, and a contract is extended with a contract", () => {
    const Harvest = Abi.fromJson([
      { type: "function", name: "harvest", stateMutability: "nonpayable", inputs: [], outputs: [] },
      { type: "error", name: "Paused", inputs: [] },
    ] as const);
    type Paused = InstanceType<typeof Harvest.Paused>;
    const MyVault = Contract.extend(Erc4626, Harvest);
    expectTypeOf(MyVault.harvest()).toEqualTypeOf<Fn.Data<void, Paused, "nonpayable">>();
    expectTypeOf(MyVault.deposit(1n, me)).toEqualTypeOf<Fn.Data<bigint, Paused, "nonpayable">>();
    const Swap = Abi.parse(["function swap(uint256 amountIn) returns (uint256)"]);
    const Pool = Contract.extend(Swap, Token);
    expectTypeOf(Pool.swap(1n)).toEqualTypeOf<Fn.Data<bigint, Insufficient, "nonpayable">>();
    expectTypeOf(Pool.balanceOf(me)).toEqualTypeOf<Fn.Data<bigint, Insufficient, "view">>();
    expectTypeOf(Pool.Transfer).toEqualTypeOf(Erc20.Transfer);
    // both ways give one contract type, whichever is extended
    expectTypeOf<keyof typeof Pool>().toEqualTypeOf<keyof typeof Token | "swap">();
  });

  it("takes a standard on either side: its module is a contract", () => {
    const Pool = Abi.parse(["function swap(uint256 amountIn) returns (uint256)"]);
    const WithShares = Contract.extend(Pool, Erc4626);
    expectTypeOf(WithShares.deposit(1n, me)).toEqualTypeOf<Fn.Data<bigint, never, "nonpayable">>();
    expectTypeOf(WithShares.swap(1n)).toEqualTypeOf<Fn.Data<bigint, never, "nonpayable">>();
    expectTypeOf<Contract.At<Contract.Extended<typeof Pool, typeof Erc4626>>>().toEqualTypeOf<
      typeof WithShares
    >();
    expectTypeOf<Contract.Extended<typeof Erc4626, typeof Pool>["swap"]>().toEqualTypeOf<
      (typeof Pool)["swap"]
    >();
    // two standards: what the second declares under a name takes its place
    const Both = Contract.extend(Erc20, Erc1155);
    expectTypeOf(Both.balanceOf).toEqualTypeOf(Erc1155.balanceOf);
    expectTypeOf(Both.transfer).toEqualTypeOf(Erc20.transfer);
  });

  it("gives a function of the same name the type of the one it is extended with", () => {
    // a `transfer` that returns nothing takes the place of the standard's
    const Usdt = Contract.extend(
      Erc20,
      Abi.parse(["function transfer(address to, uint256 value)"]),
    );
    expectTypeOf(Usdt.transfer(me, 1n)).toEqualTypeOf<Fn.Data<void, never, "nonpayable">>();
    expectTypeOf(Usdt.approve(me, 1n)).toEqualTypeOf<Fn.Data<boolean, never, "nonpayable">>();
    // other inputs: it is that function, and the name is not overloaded
    const WithData = Contract.extend(
      Erc20,
      Abi.parse(["function transfer(address to, uint256 value, bytes data)"]),
    );
    expectTypeOf(WithData.transfer).parameters.toEqualTypeOf<[Address.Address, bigint, Hex.Hex]>();
    // @ts-expect-error the `transfer` of two arguments is not there any more
    WithData.transfer(me, 1n);
    // one list that declares both overloads the name
    const Both = Contract.extend(
      Erc20,
      Abi.parse([
        "function transfer(address to, uint256 value) returns (bool)",
        "function transfer(address to, uint256 value, bytes data)",
      ]),
    );
    expectTypeOf(Both.transfer(me, 1n)).toEqualTypeOf<
      Fn.Data<boolean, never, "nonpayable"> | Fn.Data<void, never, "nonpayable">
    >();
    expectTypeOf(Both["transfer(address,uint256,bytes)"](me, 1n, "0x")).toEqualTypeOf<
      Fn.Data<void, never, "nonpayable">
    >();
    expectTypeOf(Both.transfer.signature).toEqualTypeOf<undefined>();
  });

  it("takes the place of an overloaded name, and of what was under its signatures", () => {
    const One = Contract.extend(
      Erc721,
      Abi.parse(["function safeTransferFrom(address to, uint256[] ids)"]),
    );
    expectTypeOf(One.safeTransferFrom).parameters.toEqualTypeOf<
      [Address.Address, ReadonlyArray<bigint>]
    >();
    expectTypeOf<keyof typeof One>().toEqualTypeOf<
      Exclude<keyof typeof Erc721, `safeTransferFrom(${string}`>
    >();
    expectTypeOf(One.safeTransferFrom.signature).toEqualTypeOf<string>();
  });

  it("makes its errors failures of an overloaded name too, and of each signature", () => {
    const Nft = Contract.extend(
      Erc721,
      Abi.parse(["error ERC721NonexistentToken(uint256 tokenId)"]),
    );
    type Nonexistent = InstanceType<typeof Nft.ERC721NonexistentToken>;
    expectTypeOf(Nft.safeTransferFrom(me, me, 1n)).toEqualTypeOf<
      Fn.Data<void, Nonexistent, "payable">
    >();
    expectTypeOf(Nft.safeTransferFrom(me, me, 1n, "0x")).toEqualTypeOf<
      Fn.Data<void, Nonexistent, "payable">
    >();
    expectTypeOf(Nft["safeTransferFrom(address,address,uint256)"](me, me, 1n)).toEqualTypeOf<
      Fn.Data<void, Nonexistent, "payable">
    >();
    expectTypeOf(Nft.ownerOf(1n)).toEqualTypeOf<Fn.Data<Address.Address, Nonexistent, "view">>();
    expectTypeOf(Nft.safeTransferFrom.name).toEqualTypeOf<"safeTransferFrom">();
    expectTypeOf(Nft.safeTransferFrom.signature).toEqualTypeOf<undefined>();
    // still payable: a value goes with the call, and the error is its failure
    expectTypeOf(
      Tx.send({ to: USDC, data: Nft.safeTransferFrom(me, me, 1n, "0x"), value: 1n }),
    ).toEqualTypeOf(Tx.send({ to: USDC, data: Nft.transferFrom(me, me, 1n) }));
  });

  it("gives an event or an error of the same name the type of the one it is extended with", () => {
    const Other = Contract.extend(
      Erc20,
      Abi.parse([
        "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)",
      ]),
    );
    expectTypeOf<InstanceType<typeof Other.Transfer>["tokenId"]>().toEqualTypeOf<bigint>();
    expectTypeOf<InstanceType<typeof Other.Transfer>>().not.toHaveProperty("value");
    expectTypeOf(Other.Approval).toEqualTypeOf(Erc20.Approval);
    const First = Abi.parse(["function f() view returns (bool)", "error Nope(uint256 code)"]);
    const Second = Contract.extend(First, Abi.parse(["error Nope(string reason)"]));
    expectTypeOf<InstanceType<typeof Second.Nope>["reason"]>().toEqualTypeOf<string>();
    expectTypeOf<InstanceType<typeof Second.Nope>>().not.toHaveProperty("code");
  });

  it("extends a contract made by hand, and one that is only known when the program runs", () => {
    class Frozen extends Err.make("Frozen", { account: Abi.address }) {}
    const Made = Contract.make({ Frozen });
    const Freezable = Contract.extend(Erc20, Made);
    expectTypeOf(Freezable.transfer(me, 1n)).toEqualTypeOf<
      Fn.Data<boolean, Frozen, "nonpayable">
    >();
    expectTypeOf(Freezable.Frozen).toEqualTypeOf<typeof Frozen>();
    const loaded: ReadonlyArray<unknown> = [];
    const Loose = Contract.extend(Erc20, Abi.fromJson(loaded));
    // a loose contract may declare any name: every definition is then one of its own
    expectTypeOf(Loose["anything"]).not.toBeNever();
  });

  it("is typed the same through a function that takes any contract", () => {
    const Paused = Abi.parse(["error Paused()"]);
    const pausable = <C extends Contract.Any>(contract: C) => Contract.extend(contract, Paused);
    const Parsed = Abi.parse(["function f() view returns (bool)"]);
    expectTypeOf(pausable(Parsed)).toEqualTypeOf(Contract.extend(Parsed, Paused));
    expectTypeOf(pausable(Parsed).f()).toEqualTypeOf<
      Fn.Data<boolean, InstanceType<typeof Paused.Paused>, "view">
    >();
    expectTypeOf(pausable(Parsed).f).toExtend<Fn.Any>();
    // and a standard, through the same function
    expectTypeOf(pausable(Erc20)).toEqualTypeOf(Contract.extend(Erc20, Paused));
  });

  it("is one merge, typed as `Contract.Extended` says", () => {
    const Parsed = Abi.parse([permit, insufficient]);
    expectTypeOf(Contract.extend(Erc20, Parsed)).toEqualTypeOf(Token);
    expectTypeOf<Contract.At<Contract.Extended<typeof Erc20, typeof Parsed>>>().toEqualTypeOf<
      typeof Token
    >();
    // a struct declared in the list is used by name, as in any `Abi.parse`
    const Market = Contract.extend(
      Erc4626,
      Abi.parse([
        "struct Fee { uint16 bps; address receiver; }",
        "function fee() view returns (Fee)",
      ]),
    );
    expectTypeOf(Market.fee()).toEqualTypeOf<
      Fn.Data<{ readonly bps: number; readonly receiver: Address.Address }, never, "view">
    >();
    expectTypeOf(Market.deposit(1n, me)).toEqualTypeOf<Fn.Data<bigint, never, "nonpayable">>();
    // signatures that are only known when the program runs: a loose contract
    const loaded: ReadonlyArray<string> = [];
    expectTypeOf(Contract.extend(Erc20, Abi.parse(loaded))["anything"]).not.toBeNever();
  });

  it("refuses what is no contract, and a signature that does not parse", () => {
    const Parsed = Abi.parse(["function f() view returns (bool)"]);
    // @ts-expect-error a contract is extended with a contract: signatures go through `Abi.parse`
    Contract.extend(Parsed, ["function g()"]);
    // @ts-expect-error and so is a standard
    Contract.extend(Erc20, ["function g()"]);
    // @ts-expect-error adress is not a type
    Contract.extend(Erc20, Abi.parse(["function g(adress to)"]));
    // @ts-expect-error a number is no contract
    Contract.extend(Erc20, 1);
    // @ts-expect-error on either side
    Contract.extend(1, Erc20);
  });
});
