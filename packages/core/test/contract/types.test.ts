import { describe, expectTypeOf, it } from "@effect/vitest";
import { type Cause, type Effect, Schema } from "effect";
import {
  Abi,
  type AbiError,
  Address,
  Call,
  Contract,
  Err,
  Ev,
  Fn,
  type Hex,
  type Revert,
  type Transport,
  type _,
} from "../../src/index.ts";
import type { Log } from "../../src/rpc.ts";
import {
  Deposit,
  ExceededMaxDeposit,
  ExceededMaxWithdraw,
  Nft,
  NftTransfer,
  NonexistentToken,
  Token as Minted,
  Transfer,
} from "./definitions.ts";

const VAULT = Address.zero;
const user = Address.zero;
const logs: ReadonlyArray<Log.Log> = [];
const data: Hex.Hex = "0x";

class Position extends Abi.Class<Position>("Position")({
  supplyShares: Abi.uint256,
  collateral: Abi.uint128,
}) {}

const deposit = Fn.nonpayable<[assets: _, receiver: _]>()("deposit", {
  inputs: [Abi.uint256, Abi.address],
  output: Abi.uint256,
  errors: [ExceededMaxDeposit],
});
const maxWithdraw = Fn.view<[owner: _]>()("maxWithdraw", {
  inputs: [Abi.address],
  output: Abi.uint256,
});
const ownerOf = Fn.view<[tokenId: _]>()("ownerOf", {
  inputs: [Abi.uint256],
  output: Abi.address,
  errors: [NonexistentToken],
});
const getReserves = Fn.view()("getReserves", {
  inputs: [],
  outputs: { reserve0: Abi.uint112, reserve1: Abi.uint112, blockTimestampLast: Abi.uint32 },
});
const position = Fn.view<[id: _, user: _]>()("position", {
  inputs: [Abi.bytes32, Abi.address],
  output: Position,
});
const wrap = Fn.payable()("deposit", { inputs: [] });
const version = Fn.pure()("version", { inputs: [], output: Abi.string });

/** What a read can fail with, beyond the errors of its function. */
type ReadError = Revert.Revert | AbiError.AbiError | Transport.Error;

/** What a call returns. */
type Returned<C> = C extends Call.Call<infer A, any> ? A : never;

// The assertions are checked by `vp check`: what runs here builds values and reads no node.
describe("the types of Fn", () => {
  it("a function takes the arguments its inputs say, under the names it was given", () => {
    expectTypeOf(deposit.at(VAULT)).parameters.toEqualTypeOf<
      [assets: bigint, receiver: Address.Address]
    >();
    expectTypeOf(maxWithdraw.at(VAULT)).parameters.toEqualTypeOf<[owner: Address.Address]>();
    expectTypeOf(getReserves.at(VAULT)).parameters.toEqualTypeOf<[]>();
    expectTypeOf(deposit.name).toEqualTypeOf<"deposit">();
    expectTypeOf(deposit.mutability).toEqualTypeOf<"nonpayable">();
    // @ts-expect-error an amount is a bigint
    void (() => deposit.at(VAULT)(100, user));
    // @ts-expect-error both arguments are needed
    void (() => deposit.at(VAULT)(100n));
    // @ts-expect-error the names are one for each input
    void (() => Fn.view<[owner: _, spender: _]>()("balanceOf", { inputs: [Abi.address] }));
  });

  it("only a payable function takes a value", () => {
    expectTypeOf(wrap.at(VAULT)).toBeCallableWith({ value: 1n });
    expectTypeOf(wrap.at(VAULT)).toBeCallableWith();
    expectTypeOf(wrap.at(VAULT)).parameters.toEqualTypeOf<[options?: Fn.Payment]>();
    // @ts-expect-error a function that is not payable takes no value
    void (() => deposit.at(VAULT)(100n, user, { value: 1n }));
    // @ts-expect-error nor does a view
    void (() => maxWithdraw.at(VAULT)(user, { value: 1n }));
  });

  it("a call of a view is an effect, and a write is not", () => {
    const view = maxWithdraw.at(VAULT)(user);
    expectTypeOf(view).toEqualTypeOf<Call.View<bigint, never>>();
    expectTypeOf(view).toExtend<Effect.Effect<bigint, ReadError, Transport.Transport>>();
    expectTypeOf(version.at(VAULT)()).toEqualTypeOf<Call.View<string, never>>();
    const write = deposit.at(VAULT)(100n, user);
    expectTypeOf(write).toEqualTypeOf<Call.Call<bigint, ExceededMaxDeposit>>();
    expectTypeOf(write).not.toExtend<Effect.Effect<any, any, any>>();
    expectTypeOf(wrap.at(VAULT)()).toEqualTypeOf<Call.Call<void, never>>();
  });

  it("a call fails with the errors of its function, and with what any read fails with", () => {
    const read = ownerOf.at(VAULT)(42n);
    expectTypeOf(read).toEqualTypeOf<Call.View<Address.Address, NonexistentToken>>();
    expectTypeOf<Effect.Error<typeof read>>().toEqualTypeOf<NonexistentToken | ReadError>();
    expectTypeOf<Effect.Success<typeof read>>().toEqualTypeOf<Address.Address>();
    expectTypeOf<Effect.Services<typeof read>>().toEqualTypeOf<Transport.Transport>();
    expectTypeOf(Call.read(read, { block: 1n })).toEqualTypeOf<
      Effect.Effect<Address.Address, NonexistentToken | ReadError, Transport.Transport>
    >();
    // @ts-expect-error a write is not read: it is sent
    void (() => Call.read(deposit.at(VAULT)(100n, user)));
  });

  it("several returned values are an object of them, and a struct is its class", () => {
    expectTypeOf<Effect.Success<ReturnType<ReturnType<typeof getReserves.at>>>>().toEqualTypeOf<{
      readonly reserve0: bigint;
      readonly reserve1: bigint;
      readonly blockTimestampLast: number;
    }>();
    expectTypeOf(position.at(VAULT)).returns.toEqualTypeOf<Call.View<Position, never>>();
    expectTypeOf(position.at(VAULT)).parameters.toEqualTypeOf<
      [id: Hex.Hex, user: Address.Address]
    >();
  });

  it("encoding takes the arguments of the function, and decoding gives what it returns", () => {
    expectTypeOf(Fn.encodeInput(deposit, 100n, user)).toEqualTypeOf<
      Effect.Effect<Hex.Hex, AbiError.AbiError>
    >();
    expectTypeOf(Fn.decodeOutput(deposit, data)).toEqualTypeOf<
      Effect.Effect<bigint, AbiError.AbiError>
    >();
    expectTypeOf(Fn.decodeOutput(position, data)).toEqualTypeOf<
      Effect.Effect<Position, AbiError.AbiError>
    >();
    expectTypeOf(Fn.decodeOutput(wrap, data)).toEqualTypeOf<
      Effect.Effect<void, AbiError.AbiError>
    >();
    // @ts-expect-error the arguments are those of the function
    void (() => Fn.encodeInput(deposit, 100n));
    // @ts-expect-error a payment is not an argument
    void (() => Fn.encodeInput(wrap, { value: 1n }));
  });
});

describe("the types of Contract", () => {
  const Vault = Contract.make({
    deposit,
    maxWithdraw,
    getReserves,
    wrap,
    Deposit,
    Transfer,
    ExceededMaxDeposit,
    ExceededMaxWithdraw,
  });
  type VaultError = ExceededMaxDeposit | ExceededMaxWithdraw;

  it("sorts its entries by what each is", () => {
    expectTypeOf<keyof typeof Vault.fn>().toEqualTypeOf<
      "deposit" | "maxWithdraw" | "getReserves" | "wrap"
    >();
    expectTypeOf(Vault.ev).toEqualTypeOf<{
      readonly Deposit: typeof Deposit;
      readonly Transfer: typeof Transfer;
    }>();
    expectTypeOf(Vault.err).toEqualTypeOf<{
      readonly ExceededMaxDeposit: typeof ExceededMaxDeposit;
      readonly ExceededMaxWithdraw: typeof ExceededMaxWithdraw;
    }>();
  });

  it("makes its errors failures of every one of its functions", () => {
    const vault = Vault.at(VAULT);
    expectTypeOf(vault.maxWithdraw(user)).toEqualTypeOf<Call.View<bigint, VaultError>>();
    expectTypeOf(vault.deposit(100n, user)).toEqualTypeOf<Call.Call<bigint, VaultError>>();
    expectTypeOf(Vault.fn.maxWithdraw.at(VAULT)(user)).toEqualTypeOf<
      Call.View<bigint, VaultError>
    >();
    expectTypeOf<Effect.Error<ReturnType<typeof vault.maxWithdraw>>>().toEqualTypeOf<
      VaultError | ReadError
    >();
    // the function it was given is as it was defined
    expectTypeOf(maxWithdraw.at(VAULT)(user)).toEqualTypeOf<Call.View<bigint, never>>();
  });

  it("keeps the arguments of its functions, their names and what they return", () => {
    const vault = Vault.at(VAULT);
    expectTypeOf(vault.deposit).parameters.toEqualTypeOf<
      [assets: bigint, receiver: Address.Address]
    >();
    expectTypeOf(vault.wrap).parameters.toEqualTypeOf<[options?: Fn.Payment]>();
    expectTypeOf(Vault.fn.deposit.name).toEqualTypeOf<"deposit">();
    expectTypeOf(Vault.fn.wrap.mutability).toEqualTypeOf<"payable">();
    // @ts-expect-error a contract has the functions it was given
    void (() => vault.withdraw(1n));
  });

  it("a function that returns nothing returns void, also when it is written in the contract", () => {
    // Written as an entry, a definition is where a type is expected. What it returns is read
    // from what it says and never from that type: it would be `any`, and what is typed from
    // a call, the result of a simulation or of a batch, would be `any` after it.
    const Token = Contract.make({
      mint: Fn.nonpayable<[to: _, value: _]>()("mint", { inputs: [Abi.address, Abi.uint256] }),
      wrap: Fn.payable()("deposit", { inputs: [] }),
      sync: Fn.view()("sync", { inputs: [] }),
      pay: Fn.payable<[to: _]>()("pay", { inputs: [Abi.address], output: Abi.bool }),
      getReserves: Fn.view()("getReserves", {
        inputs: [],
        outputs: { reserve0: Abi.uint112, reserve1: Abi.uint112 },
      }),
      supply: Fn.nonpayable<[assets: _]>()("supply", {
        inputs: [Abi.uint256],
        outputs: { assets: Abi.uint256, shares: Abi.uint256 },
      }),
      position: Fn.view<[id: _]>()("position", { inputs: [Abi.bytes32], output: Position }),
      ExceededMaxDeposit,
    });
    const token = Token.at(VAULT);
    expectTypeOf(token.mint(user, 1n)).toEqualTypeOf<Call.Call<void, ExceededMaxDeposit>>();
    expectTypeOf(token.wrap({ value: 1n })).toEqualTypeOf<Call.Call<void, ExceededMaxDeposit>>();
    expectTypeOf(token.sync()).toEqualTypeOf<Call.View<void, ExceededMaxDeposit>>();
    expectTypeOf(token.pay(user, { value: 1n })).toEqualTypeOf<
      Call.Call<boolean, ExceededMaxDeposit>
    >();
    expectTypeOf(token.getReserves()).toEqualTypeOf<
      Call.View<{ readonly reserve0: bigint; readonly reserve1: bigint }, ExceededMaxDeposit>
    >();
    expectTypeOf(token.supply(1n)).toEqualTypeOf<
      Call.Call<{ readonly assets: bigint; readonly shares: bigint }, ExceededMaxDeposit>
    >();
    expectTypeOf(token.position(data)).toEqualTypeOf<Call.View<Position, ExceededMaxDeposit>>();
    expectTypeOf(Token.fn.mint).toEqualTypeOf<
      Fn.Fn<"mint", [to: Address.Address, value: bigint], void, ExceededMaxDeposit, "nonpayable">
    >();

    // the same functions defined first and given to the contract by name
    const Wrapper = Contract.make({ wrap, getReserves, ExceededMaxDeposit });
    const wrapper = Wrapper.at(VAULT);
    expectTypeOf(wrapper.wrap()).toEqualTypeOf<Call.Call<void, ExceededMaxDeposit>>();
    expectTypeOf<Effect.Success<ReturnType<typeof wrapper.getReserves>>>().toEqualTypeOf<{
      readonly reserve0: bigint;
      readonly reserve1: bigint;
      readonly blockTimestampLast: number;
    }>();

    // and the definitions the tests of the library deploy
    expectTypeOf<
      Returned<ReturnType<ReturnType<typeof Minted.fn.mint.at>>>
    >().toEqualTypeOf<void>();
    expectTypeOf<Returned<ReturnType<ReturnType<typeof Nft.fn.mint.at>>>>().toEqualTypeOf<void>();
  });

  it("a contract without errors adds none", () => {
    const Bare = Contract.make({ maxWithdraw, ownerOf });
    expectTypeOf(Bare.at(VAULT).maxWithdraw(user)).toEqualTypeOf<Call.View<bigint, never>>();
    expectTypeOf(Bare.at(VAULT).ownerOf(1n)).toEqualTypeOf<
      Call.View<Address.Address, NonexistentToken>
    >();
    expectTypeOf(Bare.ev).toEqualTypeOf<{}>();
    expectTypeOf(Bare.err).toEqualTypeOf<{}>();
  });
});

// A contract is one however it was made: written by hand, parsed from signatures, read from a
// JSON ABI. A parsed one can hold a name that several functions share, which is no function.
describe("the types of a parsed contract", () => {
  /** Takes any contract, and gives its functions at an address. */
  const bind = <Fns, Evs, Errs>(
    contract: Contract.Contract<Fns, Evs, Errs>,
    to: Address.Address,
  ): Contract.Bound<Fns> => contract.at(to);
  /** Takes any contract, whatever its three parts. */
  const names = (contract: Contract.Contract<object, object, object>): ReadonlyArray<string> =>
    Object.keys(contract.fn);

  const byHand = Contract.make({ ownerOf, deposit, Transfer, NonexistentToken });
  const parsed = Abi.parse([
    "function ownerOf(uint256 tokenId) view returns (address)",
    "function safeTransferFrom(address from, address to, uint256 tokenId)",
    "function safeTransferFrom(address from, address to, uint256 tokenId, bytes data)",
    "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)",
    "error ERC721NonexistentToken(uint256 tokenId)",
  ]);
  const from = { name: "from", type: "address" } as const;
  const to = { name: "to", type: "address" } as const;
  const tokenId = { name: "tokenId", type: "uint256" } as const;
  const read = Abi.fromJson([
    {
      type: "function",
      name: "ownerOf",
      stateMutability: "view",
      inputs: [tokenId],
      outputs: [{ name: "", type: "address" }],
    },
    {
      type: "function",
      name: "safeTransferFrom",
      stateMutability: "nonpayable",
      inputs: [from, to, tokenId],
      outputs: [],
    },
    {
      type: "function",
      name: "safeTransferFrom",
      stateMutability: "nonpayable",
      inputs: [from, to, tokenId, { name: "data", type: "bytes" }],
      outputs: [],
    },
    { type: "error", name: "ERC721NonexistentToken", inputs: [tokenId] },
  ]);
  const abi: ReadonlyArray<unknown> = [];
  const loose = Abi.fromJson(abi);

  /** The two argument lists of `safeTransferFrom`. */
  type Transfers =
    | [Address.Address, Address.Address, bigint]
    | [Address.Address, Address.Address, bigint, Hex.Hex];

  it("each is a Contract.Contract of its functions, its events and its errors", () => {
    type Parts<C extends { fn: unknown; ev: unknown; err: unknown }> = Contract.Contract<
      C["fn"],
      C["ev"],
      C["err"]
    >;
    expectTypeOf(byHand).toEqualTypeOf<Parts<typeof byHand>>();
    expectTypeOf(parsed).toEqualTypeOf<Parts<typeof parsed>>();
    expectTypeOf(read).toEqualTypeOf<Parts<typeof read>>();
    expectTypeOf(loose).toEqualTypeOf<Parts<typeof loose>>();
  });

  it("a function that takes a contract takes each of them", () => {
    expectTypeOf(bind(byHand, VAULT)).toEqualTypeOf<ReturnType<typeof byHand.at>>();
    expectTypeOf(bind(parsed, VAULT)).toEqualTypeOf<ReturnType<typeof parsed.at>>();
    expectTypeOf(bind(read, VAULT)).toEqualTypeOf<ReturnType<typeof read.at>>();
    expectTypeOf(bind(loose, VAULT)).toEqualTypeOf<ReturnType<typeof loose.at>>();
    expectTypeOf(names(byHand)).toEqualTypeOf<ReadonlyArray<string>>();
    expectTypeOf(names(parsed)).toEqualTypeOf<ReadonlyArray<string>>();
    expectTypeOf(names(read)).toEqualTypeOf<ReadonlyArray<string>>();
    expectTypeOf(names(loose)).toEqualTypeOf<ReadonlyArray<string>>();
    // what it is given keeps its types: a function by hand has the names of its arguments
    expectTypeOf(bind(byHand, VAULT).deposit).parameters.toEqualTypeOf<
      [assets: bigint, receiver: Address.Address]
    >();
  });

  it("a name several functions share is bound as a function is", () => {
    // the name is no function: it has no signature of its own, and it has an `at`
    expectTypeOf(parsed.fn.safeTransferFrom).not.toExtend<Fn.Any>();
    expectTypeOf(parsed.fn.safeTransferFrom.signature).toEqualTypeOf<undefined>();
    expectTypeOf<Contract.Bound<typeof parsed.fn>["safeTransferFrom"]>().not.toBeNever();
    expectTypeOf<Contract.Bound<typeof read.fn>["safeTransferFrom"]>().not.toBeNever();

    for (const nft of [bind(parsed, VAULT), bind(read, VAULT)]) {
      expectTypeOf(nft.safeTransferFrom).parameters.toEqualTypeOf<Transfers>();
      expectTypeOf<Returned<ReturnType<typeof nft.safeTransferFrom>>>().toEqualTypeOf<void>();
      // each of the functions is bound under its signature too
      expectTypeOf(nft["safeTransferFrom(address,address,uint256,bytes)"]).parameters.toEqualTypeOf<
        [Address.Address, Address.Address, bigint, Hex.Hex]
      >();
      expectTypeOf<
        Effect.Success<ReturnType<typeof nft.ownerOf>>
      >().toEqualTypeOf<Address.Address>();
    }
    // @ts-expect-error neither of the two argument lists
    void (() => bind(parsed, VAULT).safeTransferFrom(user, user));
  });

  it("the errors of a parsed contract are failures of its functions, as those of one by hand", () => {
    type Failure<C> = C extends Call.Call<any, infer E> ? E : never;
    const parsedOwner = bind(parsed, VAULT).ownerOf(1n);
    const handOwner = bind(byHand, VAULT).ownerOf(1n);
    expectTypeOf<Failure<typeof parsedOwner>["_tag"]>().toEqualTypeOf<"ERC721NonexistentToken">();
    expectTypeOf<Failure<typeof handOwner>>().toEqualTypeOf<NonexistentToken>();
  });
});

describe("the types of Err", () => {
  it("an error is its fields, its tag, and a failure that can be yielded", () => {
    const error = new ExceededMaxDeposit({ receiver: user, assets: 1n, max: 0n });
    expectTypeOf(error._tag).toEqualTypeOf<"ERC4626ExceededMaxDeposit">();
    expectTypeOf(error.max).toEqualTypeOf<bigint>();
    expectTypeOf(error.receiver).toEqualTypeOf<Address.Address>();
    expectTypeOf(error.message).toEqualTypeOf<string>();
    expectTypeOf(error).toExtend<Cause.YieldableError>();
    expectTypeOf(ExceededMaxDeposit).toExtend<Err.Any>();
    // @ts-expect-error a field is missing
    void (() => new ExceededMaxDeposit({ receiver: user, assets: 1n }));
    // @ts-expect-error a field is named by a Solidity identifier
    void (() => Err.make("Broken", { 0: Abi.uint256 }));
  });

  it("decoding gives one of the errors, or a plain revert", () => {
    expectTypeOf(Err.decode([ExceededMaxDeposit, NonexistentToken], data)).toEqualTypeOf<
      ExceededMaxDeposit | NonexistentToken | Revert.Revert
    >();
    expectTypeOf(Err.decode([], data)).toEqualTypeOf<Revert.Revert>();
  });

  it("the errors of calls are those their functions declare, each a class and its Schema", () => {
    const calls = [deposit.at(VAULT)(1n, user), ownerOf.at(VAULT)(1n), wrap.at(VAULT)()];
    const errors = Err.of(calls);
    expectTypeOf(errors).toEqualTypeOf<
      ReadonlyArray<Err.Declared<ExceededMaxDeposit | NonexistentToken>>
    >();
    expectTypeOf(Schema.Union(errors).Type).toEqualTypeOf<ExceededMaxDeposit | NonexistentToken>();
    expectTypeOf(Err.decode(errors, data)).toEqualTypeOf<
      ExceededMaxDeposit | NonexistentToken | Revert.Revert
    >();
    expectTypeOf(Err.of([wrap.at(VAULT)(), Call.make({})])).toEqualTypeOf<
      ReadonlyArray<Err.Declared<never>>
    >();
  });

  it("the errors of calls that are only known by what they fail with are those", () => {
    // as a step of a plan holds its calls
    const errorsOf = <E>(step: { readonly calls: ReadonlyArray<Call.Call<unknown, E>> }) => {
      const errors: ReadonlyArray<new (value: any) => E> = Err.of(step.calls);
      return errors;
    };
    expectTypeOf(errorsOf({ calls: [deposit.at(VAULT)(1n, user)] })).toEqualTypeOf<
      ReadonlyArray<new (value: any) => ExceededMaxDeposit>
    >();
  });
});

describe("the types of Ev", () => {
  it("an event is its fields, its tag and the log it comes from", () => {
    expectTypeOf<Transfer["_tag"]>().toEqualTypeOf<"Transfer">();
    expectTypeOf<Transfer["value"]>().toEqualTypeOf<bigint>();
    expectTypeOf<Transfer["from"]>().toEqualTypeOf<Address.Address>();
    expectTypeOf<Transfer["log"]>().toEqualTypeOf<Ev.Log>();
    expectTypeOf(Transfer).toExtend<Ev.Any>();
    expectTypeOf<ConstructorParameters<typeof Transfer>>().toEqualTypeOf<
      [
        value: {
          readonly from: Address.Address;
          readonly to: Address.Address;
          readonly value: bigint;
        } & Ev.Emitted,
      ]
    >();
  });

  it("the log of an event is in a block: its place is never null", () => {
    expectTypeOf<Ev.Log["blockNumber"]>().toEqualTypeOf<bigint>();
    expectTypeOf<Ev.Log["blockHash"]>().toEqualTypeOf<Hex.Hex>();
    expectTypeOf<Ev.Log["transactionHash"]>().toEqualTypeOf<Hex.Hex>();
    expectTypeOf<Ev.Log["logIndex"]>().toEqualTypeOf<number>();
    expectTypeOf<Ev.Log["removed"]>().toEqualTypeOf<boolean>();
    expectTypeOf<Ev.Log["address"]>().toEqualTypeOf<Address.Address>();
    expectTypeOf<Ev.Log["topics"]>().toEqualTypeOf<ReadonlyArray<Hex.Hex>>();
    expectTypeOf<Log.Log["blockNumber"]>().toEqualTypeOf<bigint | null>();
    expectTypeOf<Ev.Log>().toExtend<Log.Log>();
  });

  it("decoding gives the events in an array, or sorted under the keys of a record", () => {
    expectTypeOf(Ev.decode(Transfer, logs)).toEqualTypeOf<ReadonlyArray<Transfer>>();
    expectTypeOf(Ev.decode([Transfer, Deposit], logs)).toEqualTypeOf<
      ReadonlyArray<Transfer | Deposit>
    >();
    expectTypeOf(Ev.decode({ transfers: Transfer, deposited: Deposit }, logs)).toEqualTypeOf<{
      readonly transfers: ReadonlyArray<Transfer>;
      readonly deposited: ReadonlyArray<Deposit>;
    }>();
  });

  it("the indexed fields of an event are those marked, with what a filter takes for each", () => {
    expectTypeOf<typeof Transfer.indexed>().toEqualTypeOf<{
      readonly from: Address.Address;
      readonly to: Address.Address;
    }>();
    expectTypeOf<keyof typeof NftTransfer.indexed>().toEqualTypeOf<"from" | "to" | "tokenId">();
    class Ping extends Ev.make("Ping", { at: Abi.uint48 }) {}
    expectTypeOf<keyof typeof Ping.indexed>().toEqualTypeOf<never>();
  });

  it("an indexed field that is stored as its hash is the hash, and its type says so", () => {
    class Named extends Ev.make("Named", {
      id: Abi.indexed(Abi.uint256),
      name: Abi.indexed(Abi.string),
      path: Abi.indexed(Abi.array(Abi.uint8)),
      // a type of one's own built on a string says it with the word
      alias: Abi.indexed(Abi.string.pipe(Schema.brand("Alias")), "hash"),
      label: Abi.string,
    }) {}
    expectTypeOf(Ev.decode(Named, logs)).toEqualTypeOf<ReadonlyArray<Named>>();
    expectTypeOf<Named["id"]>().toEqualTypeOf<bigint>();
    expectTypeOf<Named["name"]>().toEqualTypeOf<Hex.Hex>();
    expectTypeOf<Named["path"]>().toEqualTypeOf<Hex.Hex>();
    expectTypeOf<Named["alias"]>().toEqualTypeOf<Hex.Hex>();
    expectTypeOf<Named["label"]>().toEqualTypeOf<string>();
    // a filter takes what the topic holds: the hash
    expectTypeOf<typeof Named.indexed>().toEqualTypeOf<{
      readonly id: bigint;
      readonly name: Hex.Hex;
      readonly path: Hex.Hex;
      readonly alias: Hex.Hex;
    }>();
  });

  it("an event and an error say what a node knows them by", () => {
    expectTypeOf(Transfer.signature).toEqualTypeOf<string>();
    expectTypeOf(Transfer.topic).toEqualTypeOf<Hex.Hex>();
    expectTypeOf(ExceededMaxDeposit.signature).toEqualTypeOf<string>();
    expectTypeOf(ExceededMaxDeposit.selector).toEqualTypeOf<Hex.Hex>();
    // and are still what any event and any error is
    expectTypeOf(Transfer).toExtend<Ev.Any>();
    expectTypeOf(ExceededMaxDeposit).toExtend<Err.Any>();
  });
});

describe("the types of Call", () => {
  it("a raw call returns bytes, and is not read as a view is", () => {
    const raw = Call.make({ to: VAULT, data, value: 1n });
    expectTypeOf(raw).toEqualTypeOf<Call.Call<Hex.Hex, never>>();
    expectTypeOf(raw).not.toExtend<Effect.Effect<any, any, any>>();
    expectTypeOf(Call.make({})).toEqualTypeOf<Call.Call<Hex.Hex, never>>();
  });

  it("any call is encoded and named, and neither needs a node", () => {
    expectTypeOf(Call.encode(deposit.at(VAULT)(1n, user))).toEqualTypeOf<
      Effect.Effect<Call.Encoded, AbiError.AbiError>
    >();
    expectTypeOf(Call.key(maxWithdraw.at(VAULT)(user))).toEqualTypeOf<string>();
    expectTypeOf(Call.key(Call.make({}))).toEqualTypeOf<string>();
  });

  it("a block for a whole program leaves the program as it is typed", () => {
    const program = ownerOf.at(VAULT)(1n);
    expectTypeOf(program.pipe(Call.withBlock(19_000_000n))).toEqualTypeOf<
      Effect.Effect<Address.Address, NonexistentToken | ReadError, Transport.Transport>
    >();
    // @ts-expect-error a block is a number, a tag or a hash
    void (() => Call.withBlock("newest"));
  });

  it("the options of a read are typed", () => {
    expectTypeOf(Call.read).toBeCallableWith(maxWithdraw.at(VAULT)(user), {
      block: "finalized",
      from: user,
      gas: 1n,
      stateOverride: { [VAULT]: { stateDiff: { "0x01": "0x02" } } },
      blockOverride: { number: 1n },
      batch: false,
    });
    // @ts-expect-error gas is a bigint
    void (() => Call.read(maxWithdraw.at(VAULT)(user), { gas: 1 }));
  });
});
