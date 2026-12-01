import { describe, expectTypeOf, it } from "@effect/vitest";
import {
  Abi,
  Address,
  type Call,
  Contract,
  Erc1155,
  Erc20,
  Erc4626,
  Erc721,
  Err,
  type Fn,
  type Hex,
} from "../../src/index.ts";
import * as Signatures from "./signatures.ts";

const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const me = Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");

const permit =
  "function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)";
const insufficient =
  "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)";

describe("a built-in contract", () => {
  it("builds the call that the same function parsed from its signature builds", () => {
    const Parsed = Abi.parse(["function balanceOf(address owner) view returns (uint256)"]);
    const call = Erc20.at(USDC).balanceOf(me);
    expectTypeOf(call).toEqualTypeOf(Parsed.at(USDC).balanceOf(me));
    expectTypeOf(call).toEqualTypeOf<Call.View<bigint, never>>();
    expectTypeOf(Erc20.at(USDC).balanceOf).toEqualTypeOf(Parsed.at(USDC).balanceOf);
  });

  it("is, at an address, what the signatures of its EIP are when they are parsed", () => {
    // every function: what it takes and the call it builds
    expectTypeOf(Erc20.at(USDC)).toEqualTypeOf(Abi.parse(Signatures.erc20).at(USDC));
    expectTypeOf(Erc721.at(USDC)).toEqualTypeOf(Abi.parse(Signatures.erc721).at(USDC));
    expectTypeOf(Erc1155.at(USDC)).toEqualTypeOf(Abi.parse(Signatures.erc1155).at(USDC));
    expectTypeOf(Erc4626.at(USDC)).toEqualTypeOf(Abi.parse(Signatures.erc4626).at(USDC));
  });

  it("has the events of its EIP, and no error", () => {
    expectTypeOf(Erc20.ev).toEqualTypeOf(Abi.parse(Signatures.erc20).ev);
    expectTypeOf(Erc721.ev).toEqualTypeOf(Abi.parse(Signatures.erc721).ev);
    expectTypeOf(Erc1155.ev).toEqualTypeOf(Abi.parse(Signatures.erc1155).ev);
    expectTypeOf(Erc4626.ev).toEqualTypeOf(Abi.parse(Signatures.erc4626).ev);
    expectTypeOf<keyof typeof Erc20.err>().toEqualTypeOf<never>();
    expectTypeOf<keyof typeof Erc721.err>().toEqualTypeOf<never>();
    expectTypeOf<keyof typeof Erc1155.err>().toEqualTypeOf<never>();
    expectTypeOf<keyof typeof Erc4626.err>().toEqualTypeOf<never>();
  });

  it("types each call by its function: a read is an effect, a write is a call", () => {
    const usdc = Erc20.at(USDC);
    expectTypeOf(usdc.decimals()).toEqualTypeOf<Call.View<number, never>>();
    expectTypeOf(usdc.symbol()).toEqualTypeOf<Call.View<string, never>>();
    expectTypeOf(usdc.transfer(me, 1n)).toEqualTypeOf<Call.Call<boolean, never>>();
    expectTypeOf(usdc.transferFrom).parameters.toEqualTypeOf<
      [Address.Address, Address.Address, bigint]
    >();
    const vault = Erc4626.at(USDC);
    expectTypeOf(vault.deposit(1n, me)).toEqualTypeOf<Call.Call<bigint, never>>();
    expectTypeOf(vault.asset()).toEqualTypeOf<Call.View<Address.Address, never>>();
    // a vault is its share token
    expectTypeOf(vault.balanceOf).toEqualTypeOf(usdc.balanceOf);
    expectTypeOf(Erc4626.ev.Transfer).toEqualTypeOf(Erc20.ev.Transfer);
    const many = Erc1155.at(USDC);
    expectTypeOf(many.balanceOfBatch([me], [1n])).toEqualTypeOf<
      Call.View<ReadonlyArray<bigint>, never>
    >();
    expectTypeOf(many.supportsInterface).parameters.toEqualTypeOf<[Hex.Hex]>();
  });

  it("has `safeTransferFrom` of ERC-721 under its name and under each signature", () => {
    const nft = Erc721.at(USDC);
    expectTypeOf(nft.safeTransferFrom(me, me, 1n)).toEqualTypeOf<Call.Call<void, never>>();
    expectTypeOf(nft.safeTransferFrom(me, me, 1n, "0x")).toEqualTypeOf<Call.Call<void, never>>();
    // payable, as the EIP declares the two
    nft.safeTransferFrom(me, me, 1n, { value: 1n });
    nft.safeTransferFrom(me, me, 1n, "0x", { value: 1n });
    nft["safeTransferFrom(address,address,uint256,bytes)"](me, me, 1n, "0x", { value: 1n });
    // @ts-expect-error no `safeTransferFrom` takes two arguments
    nft.safeTransferFrom(me, me);
    expectTypeOf(Erc721.fn.safeTransferFrom.signature).toEqualTypeOf<undefined>();
    expectTypeOf(
      Erc721.fn["safeTransferFrom(address,address,uint256)"].mutability,
    ).toEqualTypeOf<"payable">();
  });
});

describe("extend", () => {
  const Token = Erc20.extend(Abi.parse([permit, insufficient]));
  type Insufficient = InstanceType<typeof Token.err.ERC20InsufficientBalance>;

  it("keeps the functions and the events of the standard, with their literal types", () => {
    expectTypeOf<keyof typeof Token.fn>().toEqualTypeOf<keyof typeof Erc20.fn | "permit">();
    expectTypeOf(Token.ev).toEqualTypeOf(Erc20.ev);
    expectTypeOf(Token.fn.balanceOf.name).toEqualTypeOf<"balanceOf">();
    expectTypeOf(Token.at(USDC).balanceOf).parameters.toEqualTypeOf<[Address.Address]>();
  });

  it("adds what it is given, typed as `Abi.parse` types it", () => {
    const Parsed = Abi.parse([permit, insufficient]);
    expectTypeOf(Token.at(USDC).permit).toEqualTypeOf(Parsed.at(USDC).permit);
    expectTypeOf(Token.err).toEqualTypeOf(Parsed.err);
    expectTypeOf<Insufficient["needed"]>().toEqualTypeOf<bigint>();
    expectTypeOf(Token.at(USDC).permit).parameters.toEqualTypeOf<
      [Address.Address, Address.Address, bigint, bigint, number, Hex.Hex, Hex.Hex]
    >();
  });

  it("makes the errors it is given failures of every function", () => {
    const token = Token.at(USDC);
    expectTypeOf(token.balanceOf(me)).toEqualTypeOf<Call.View<bigint, Insufficient>>();
    expectTypeOf(token.transfer(me, 1n)).toEqualTypeOf<Call.Call<boolean, Insufficient>>();
    expectTypeOf(token.permit(me, me, 1n, 1n, 27, "0x", "0x")).toEqualTypeOf<
      Call.Call<void, Insufficient>
    >();
    // and the standard alone fails with none
    expectTypeOf(Erc20.at(USDC).balanceOf(me)).toEqualTypeOf<Call.View<bigint, never>>();
  });

  it("takes a contract, and a contract is extended with a contract", () => {
    const Harvest = Abi.fromJson([
      { type: "function", name: "harvest", stateMutability: "nonpayable", inputs: [], outputs: [] },
      { type: "error", name: "Paused", inputs: [] },
    ] as const);
    type Paused = InstanceType<typeof Harvest.err.Paused>;
    const MyVault = Erc4626.extend(Harvest);
    expectTypeOf(MyVault.at(USDC).harvest()).toEqualTypeOf<Call.Call<void, Paused>>();
    expectTypeOf(MyVault.at(USDC).deposit(1n, me)).toEqualTypeOf<Call.Call<bigint, Paused>>();
    const Pool = Abi.parse(["function swap(uint256 amountIn) returns (uint256)"]).extend(Token);
    expectTypeOf(Pool.at(USDC).swap(1n)).toEqualTypeOf<Call.Call<bigint, Insufficient>>();
    expectTypeOf(Pool.at(USDC).balanceOf(me)).toEqualTypeOf<Call.View<bigint, Insufficient>>();
    expectTypeOf(Pool.ev.Transfer).toEqualTypeOf(Erc20.ev.Transfer);
    // both ways give one contract type, whichever is extended
    expectTypeOf<keyof typeof Pool.fn>().toEqualTypeOf<keyof typeof Token.fn | "swap">();
  });

  it("takes a built-in contract: its module holds what a contract holds", () => {
    const Pool = Abi.parse(["function swap(uint256 amountIn) returns (uint256)"]);
    const WithShares = Pool.extend(Erc4626);
    expectTypeOf(WithShares.at(USDC).deposit(1n, me)).toEqualTypeOf<Call.Call<bigint, never>>();
    expectTypeOf(WithShares.at(USDC).swap(1n)).toEqualTypeOf<Call.Call<bigint, never>>();
    expectTypeOf<Contract.Extended<typeof Pool, typeof Erc4626>>().toEqualTypeOf<
      typeof WithShares
    >();
    expectTypeOf<Contract.Extended<typeof Erc4626, typeof Pool>["fn"]["swap"]>().toEqualTypeOf<
      (typeof Pool)["fn"]["swap"]
    >();
  });

  it("gives a function of the same name the type of the one it is extended with", () => {
    // a `transfer` that returns nothing takes the place of the standard's
    const Usdt = Erc20.extend(Abi.parse(["function transfer(address to, uint256 value)"]));
    expectTypeOf(Usdt.at(USDC).transfer(me, 1n)).toEqualTypeOf<Call.Call<void, never>>();
    expectTypeOf(Usdt.at(USDC).approve(me, 1n)).toEqualTypeOf<Call.Call<boolean, never>>();
    // other inputs: it is that function, and the name is not overloaded
    const WithData = Erc20.extend(
      Abi.parse(["function transfer(address to, uint256 value, bytes data)"]),
    );
    expectTypeOf(WithData.at(USDC).transfer).parameters.toEqualTypeOf<
      [Address.Address, bigint, Hex.Hex]
    >();
    // @ts-expect-error the `transfer` of two arguments is not there any more
    WithData.at(USDC).transfer(me, 1n);
    // one list that declares both overloads the name
    const Both = Erc20.extend(
      Abi.parse([
        "function transfer(address to, uint256 value) returns (bool)",
        "function transfer(address to, uint256 value, bytes data)",
      ]),
    );
    expectTypeOf(Both.at(USDC).transfer(me, 1n)).toEqualTypeOf<
      Call.Call<boolean, never> | Call.Call<void, never>
    >();
    expectTypeOf(Both.at(USDC)["transfer(address,uint256,bytes)"](me, 1n, "0x")).toEqualTypeOf<
      Call.Call<void, never>
    >();
    expectTypeOf(Both.fn.transfer.signature).toEqualTypeOf<undefined>();
  });

  it("takes the place of an overloaded name, and of what was under its signatures", () => {
    const One = Erc721.extend(Abi.parse(["function safeTransferFrom(address to, uint256[] ids)"]));
    expectTypeOf(One.at(USDC).safeTransferFrom).parameters.toEqualTypeOf<
      [Address.Address, ReadonlyArray<bigint>]
    >();
    expectTypeOf<keyof typeof One.fn>().toEqualTypeOf<
      Exclude<keyof typeof Erc721.fn, `safeTransferFrom(${string}`>
    >();
    expectTypeOf(One.fn.safeTransferFrom.signature).toEqualTypeOf<string>();
  });

  it("makes its errors failures of an overloaded name too, and of each signature", () => {
    const Nft = Erc721.extend(Abi.parse(["error ERC721NonexistentToken(uint256 tokenId)"]));
    type Nonexistent = InstanceType<typeof Nft.err.ERC721NonexistentToken>;
    const nft = Nft.at(USDC);
    expectTypeOf(nft.safeTransferFrom(me, me, 1n)).toEqualTypeOf<Call.Call<void, Nonexistent>>();
    expectTypeOf(nft.safeTransferFrom(me, me, 1n, "0x", { value: 1n })).toEqualTypeOf<
      Call.Call<void, Nonexistent>
    >();
    expectTypeOf(nft["safeTransferFrom(address,address,uint256)"](me, me, 1n)).toEqualTypeOf<
      Call.Call<void, Nonexistent>
    >();
    expectTypeOf(nft.ownerOf(1n)).toEqualTypeOf<Call.View<Address.Address, Nonexistent>>();
    expectTypeOf(Nft.fn.safeTransferFrom.name).toEqualTypeOf<"safeTransferFrom">();
    expectTypeOf(Nft.fn.safeTransferFrom.signature).toEqualTypeOf<undefined>();
  });

  it("gives an event or an error of the same name the type of the one it is extended with", () => {
    const Other = Erc20.extend(
      Abi.parse([
        "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)",
      ]),
    );
    expectTypeOf<InstanceType<typeof Other.ev.Transfer>["tokenId"]>().toEqualTypeOf<bigint>();
    expectTypeOf<InstanceType<typeof Other.ev.Transfer>>().not.toHaveProperty("value");
    expectTypeOf(Other.ev.Approval).toEqualTypeOf(Erc20.ev.Approval);
    const First = Abi.parse(["function f() view returns (bool)", "error Nope(uint256 code)"]);
    const Second = First.extend(Abi.parse(["error Nope(string reason)"]));
    expectTypeOf<InstanceType<typeof Second.err.Nope>["reason"]>().toEqualTypeOf<string>();
    expectTypeOf<InstanceType<typeof Second.err.Nope>>().not.toHaveProperty("code");
  });

  it("extends a contract made by hand, and one that is only known when the program runs", () => {
    class Frozen extends Err.make("Frozen", { account: Abi.address }) {}
    const Made = Contract.make({ Frozen });
    const Freezable = Erc20.extend(Made);
    expectTypeOf(Freezable.at(USDC).transfer(me, 1n)).toEqualTypeOf<Call.Call<boolean, Frozen>>();
    expectTypeOf(Freezable.err.Frozen).toEqualTypeOf<typeof Frozen>();
    const loaded: ReadonlyArray<unknown> = [];
    const Loose = Erc20.extend(Abi.fromJson(loaded));
    // a loose contract may declare any name: every function is then one of its own
    expectTypeOf(Loose.fn["anything"]).not.toBeNever();
    expectTypeOf(Loose.at(USDC)["anything"]).not.toBeNever();
  });

  it("is typed the same through a function that takes any contract", () => {
    const Paused = Abi.parse(["error Paused()"]);
    const pausable = <Fns, Evs, Errs>(contract: Contract.Contract<Fns, Evs, Errs>) =>
      contract.extend(Paused);
    const Parsed = Abi.parse(["function f() view returns (bool)"]);
    expectTypeOf(pausable(Parsed)).toEqualTypeOf(Parsed.extend(Paused));
    expectTypeOf(pausable(Parsed).at(USDC).f()).toEqualTypeOf<
      Call.View<boolean, InstanceType<typeof Paused.err.Paused>>
    >();
    expectTypeOf(pausable(Parsed).fn.f).toExtend<Fn.Any>();
  });

  it("is, on a built-in contract, the `extend` of a contract", () => {
    const Parsed = Abi.parse([permit, insufficient]);
    // the same merge, typed the same, whichever of the two is extended first
    expectTypeOf(Erc20.extend(Parsed)).toEqualTypeOf(Token);
    expectTypeOf<Contract.Extended<typeof Erc20, typeof Parsed>>().toEqualTypeOf<typeof Token>();
    // a struct declared in the list is used by name, as in any `Abi.parse`
    const Market = Erc4626.extend(
      Abi.parse([
        "struct Fee { uint16 bps; address receiver; }",
        "function fee() view returns (Fee)",
      ]),
    );
    expectTypeOf(Market.at(USDC).fee()).toEqualTypeOf<
      Call.View<{ readonly bps: number; readonly receiver: Address.Address }, never>
    >();
    expectTypeOf(Market.at(USDC).deposit(1n, me)).toEqualTypeOf<Call.Call<bigint, never>>();
    // signatures that are only known when the program runs: a loose contract
    const loaded: ReadonlyArray<string> = [];
    expectTypeOf(Erc20.extend(Abi.parse(loaded)).fn["anything"]).not.toBeNever();
  });

  it("refuses what is no contract, and a signature that does not parse", () => {
    const Parsed = Abi.parse(["function f() view returns (bool)"]);
    // @ts-expect-error a contract is extended with a contract: signatures go through `Abi.parse`
    Parsed.extend(["function g()"]);
    // @ts-expect-error and so is a built-in one
    Erc20.extend(["function g()"]);
    // @ts-expect-error adress is not a type
    Erc20.extend(Abi.parse(["function g(adress to)"]));
    // @ts-expect-error a number is no contract
    Erc20.extend(1);
  });
});
