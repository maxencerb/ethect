import { describe, expectTypeOf, it } from "@effect/vitest";
import { type Cause, Effect, Schema } from "effect";
import {
  Abi,
  Address,
  Call,
  Contract,
  Erc20,
  Erc721,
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
  outputs: Abi.uint256,
  errors: [ExceededMaxDeposit],
});
const maxWithdraw = Fn.view<[owner: _]>()("maxWithdraw", {
  inputs: [Abi.address],
  outputs: Abi.uint256,
});
const ownerOf = Fn.view<[tokenId: _]>()("ownerOf", {
  inputs: [Abi.uint256],
  outputs: Abi.address,
  errors: [NonexistentToken],
});
const getReserves = Fn.view("getReserves", {
  outputs: { reserve0: Abi.uint112, reserve1: Abi.uint112, blockTimestampLast: Abi.uint32 },
});
const position = Fn.view<[id: _, user: _]>()("position", {
  inputs: [Abi.bytes32, Abi.address],
  outputs: Position,
});
const wrap = Fn.payable("deposit");
const version = Fn.pure("version", { outputs: Abi.string });

/** What a read can fail with, beyond the errors of its function. */
type ReadError = Revert.Revert | Abi.Error | Transport.Error;

/** What a read needs: a transport, and the reader its layer gives. */
type Needs = Transport.Transport | Call.Reader;

/** A read as the effect it is: what it gives, fails with and needs. */
type Run<T> = Effect.Effect<Effect.Success<T>, Effect.Error<T>, Effect.Services<T>>;

/** What the data of a function gives. */
type Returned<D> = D extends Fn.Data<infer A, any, any> ? A : never;

/** What the data of a function fails with. */
type Failure<D> = D extends Fn.Data<any, infer E, any> ? E : never;

/** Takes any call: one to send. */
const send = (call: Call.Call<any, any>) => call;

// The assertions are checked by `vp check`: what runs here builds values and reads no node.
describe("the types of Fn", () => {
  it("a function takes the arguments its inputs say, under the names it was given", () => {
    expectTypeOf(deposit).parameters.toEqualTypeOf<[assets: bigint, receiver: Address.Address]>();
    expectTypeOf(maxWithdraw).parameters.toEqualTypeOf<[owner: Address.Address]>();
    expectTypeOf(getReserves).parameters.toEqualTypeOf<[]>();
    expectTypeOf(deposit.mutability).toEqualTypeOf<"nonpayable">();
    // @ts-expect-error an amount is a bigint
    void (() => deposit(100, user));
    // @ts-expect-error both arguments are needed
    void (() => deposit(100n));
    // @ts-expect-error the names are one for each input
    void (() => Fn.view<[owner: _, spender: _]>()("balanceOf", { inputs: [Abi.address] }));
  });

  it("a function that takes nothing leaves its inputs out, on its own and in a contract", () => {
    const wrap = Fn.payable("deposit");
    expectTypeOf(wrap).toEqualTypeOf<Fn.Fn<"deposit", readonly [], void, never, "payable">>();
    const { deposit, count } = Contract.make({
      deposit: Fn.payable("deposit"),
      count: Fn.view("count", { outputs: Abi.uint256, cache: { timeToLive: "Infinity" } }),
    });
    expectTypeOf(deposit).toEqualTypeOf(wrap);
    expectTypeOf(count).toEqualTypeOf<Fn.Fn<"count", readonly [], bigint, never, "view">>();
    // @ts-expect-error it takes nothing
    void (() => count(1n));
    // the call that names the inputs may name none
    const named = Fn.payable();
    expectTypeOf(named("deposit")).toEqualTypeOf(wrap);
    // @ts-expect-error the names are those of inputs that are there
    void (() => Fn.view<[owner: _]>()("balanceOf", { inputs: [] }));
    // @ts-expect-error Property 'inputs' is missing: names are those of inputs
    void (() => Fn.view<[owner: _]>()("balanceOf", { outputs: Abi.uint256 }));
    // @ts-expect-error Expected 2 arguments
    void (() => Fn.view<[owner: _]>()("balanceOf"));
    // no names at all are the names of nothing
    const nameless = Fn.payable<[]>();
    expectTypeOf(nameless("deposit").signature).toEqualTypeOf<string>();
    // @ts-expect-error a definition is no list of types
    void (() => Fn.view("balanceOf", [Abi.address]));
  });

  it("what a function returns is what its `outputs` say", () => {
    type Returns<F> = F extends Fn.Fn<any, any, infer A, any, any, any> ? A : never;
    const one = Fn.view("f", { outputs: Abi.uint256 });
    const struct = Fn.view("f", { outputs: Abi.struct({ a: Abi.uint256 }) });
    const named = Fn.view("f", { outputs: { a: Abi.uint256, b: Abi.bool } });
    const listed = Fn.view("f", { outputs: [Abi.uint256, Abi.bool] });
    const alone = Fn.view("f", { outputs: [Abi.uint256] });
    expectTypeOf<Returns<typeof one>>().toEqualTypeOf<bigint>();
    expectTypeOf<Returns<typeof struct>>().toEqualTypeOf<{ readonly a: bigint }>();
    expectTypeOf<Returns<typeof named>>().toEqualTypeOf<{
      readonly a: bigint;
      readonly b: boolean;
    }>();
    expectTypeOf<Returns<typeof listed>>().toEqualTypeOf<readonly [bigint, boolean]>();
    expectTypeOf<Returns<typeof alone>>().toEqualTypeOf<readonly [bigint]>();

    const empty = Fn.view("f", { outputs: [] });
    const nameless = Fn.view("f", { outputs: {} });
    const absent = Fn.view("f", { outputs: undefined });
    expectTypeOf<Returns<typeof empty>>().toEqualTypeOf<void>();
    expectTypeOf<Returns<typeof nameless>>().toEqualTypeOf<void>();
    expectTypeOf<Returns<typeof absent>>().toEqualTypeOf<void>();
  });

  it("`output` is refused by name, in a definition and in a variable", () => {
    // @ts-expect-error It is `outputs`, for one value too
    void (() => Fn.view("f", { output: Abi.uint256 }));
    // @ts-expect-error It is `outputs`, for one value too
    void (() => Fn.view<[owner: _]>()("f", { inputs: [Abi.address], output: Abi.uint256 }));
    // @ts-expect-error It is `outputs`, for one value too
    void (() => Contract.make({ f: Fn.view("f", { output: Abi.uint256 }) }));
    const old = { inputs: [], output: Abi.uint256 } as const;
    // @ts-expect-error It is `outputs`, for one value too
    void (() => Fn.view("f", old));
  });

  it("a function's own name is its name, as it was written", () => {
    expectTypeOf(deposit.name).toEqualTypeOf<"deposit">();
    expectTypeOf(Erc20.transfer.name).toEqualTypeOf<"transfer">();
    expectTypeOf(Minted.transfer.name).toEqualTypeOf<"transfer">();
    expectTypeOf(Abi.parse(["function burn(uint256 value)"]).burn.name).toEqualTypeOf<"burn">();
    expectTypeOf(Erc721.safeTransferFrom.name).toEqualTypeOf<"safeTransferFrom">();
    expectTypeOf(deposit.length).toEqualTypeOf<number>();
  });

  it("its data is plain: the function and the arguments, never an effect", () => {
    expectTypeOf(maxWithdraw(user)).toEqualTypeOf<Fn.Data<bigint, never, "view">>();
    expectTypeOf(version()).toEqualTypeOf<Fn.Data<string, never, "pure">>();
    expectTypeOf(deposit(100n, user)).toEqualTypeOf<
      Fn.Data<bigint, ExceededMaxDeposit, "nonpayable">
    >();
    expectTypeOf(wrap()).toEqualTypeOf<Fn.Data<void, never, "payable">>();
    expectTypeOf(Erc20.balanceOf(user).fn).toExtend<Fn.Any>();
    expectTypeOf(Erc20.balanceOf(user).args).toEqualTypeOf<ReadonlyArray<unknown>>();
    expectTypeOf(maxWithdraw(user)).not.toExtend<Effect.Effect<any, any, any>>();
    expectTypeOf(deposit(100n, user)).not.toExtend<Effect.Effect<any, any, any>>();
    void (() =>
      Effect.gen(function* () {
        // @ts-expect-error data is not an effect: a read of it is, `data.at(to)`
        return yield* Erc20.balanceOf(user);
      }));
  });

  it("a call reads its data at an address: a view's, and never a write's", () => {
    const read = { to: VAULT, data: maxWithdraw(user) };
    expectTypeOf(read).toExtend<Call.View<bigint, never>>();
    const run = read.data.at(VAULT);
    expectTypeOf(run).toEqualTypeOf<Call.Read<bigint>>();
    expectTypeOf<Run<typeof run>>().toEqualTypeOf<Effect.Effect<bigint, ReadError, Needs>>();
    const named = version().at(VAULT);
    expectTypeOf<Run<typeof named>>().toEqualTypeOf<Effect.Effect<string, ReadError, Needs>>();
    const write = { to: VAULT, data: deposit(100n, user) };
    expectTypeOf(write).toExtend<Call.Call<bigint, ExceededMaxDeposit>>();
    expectTypeOf(write).not.toExtend<Call.View<any, any>>();
    expectTypeOf(write.data.at(VAULT)).not.toExtend<Effect.Effect<any, any, any>>();
  });

  it("a call fails with the errors of its function, and with what any read fails with", () => {
    const read = ownerOf(42n).at(VAULT);
    expectTypeOf<Effect.Error<typeof read>>().toEqualTypeOf<NonexistentToken | ReadError>();
    expectTypeOf<Effect.Success<typeof read>>().toEqualTypeOf<Address.Address>();
    expectTypeOf<Effect.Services<typeof read>>().toEqualTypeOf<Needs>();
    expectTypeOf(ownerOf(42n).at(VAULT).pipe(Call.block(1n))).toEqualTypeOf<
      Effect.Effect<Address.Address, NonexistentToken | ReadError, Needs>
    >();
    // @ts-expect-error a write is not read: it is sent
    const sent: Effect.Effect<unknown, unknown, unknown> = deposit(100n, user).at(VAULT);
    void sent;
  });

  it("several returned values are an object of them, and a struct is its class", () => {
    expectTypeOf<Returned<ReturnType<typeof getReserves>>>().toEqualTypeOf<{
      readonly reserve0: bigint;
      readonly reserve1: bigint;
      readonly blockTimestampLast: number;
    }>();
    expectTypeOf(position).returns.toEqualTypeOf<Fn.Data<Position, never, "view">>();
    expectTypeOf(position).parameters.toEqualTypeOf<[id: Hex.Hex, user: Address.Address]>();
  });

  it("a payable function takes no value: the value is the call's, and only a payable one's", () => {
    expectTypeOf(wrap).parameters.toEqualTypeOf<[]>();
    expectTypeOf({ to: VAULT, data: wrap(), value: 1n }).toExtend<Call.Call<void, never>>();
    // @ts-expect-error a value is not an argument
    void (() => wrap({ value: 1n }));
    // @ts-expect-error a function that is not payable takes no value
    void (() => send({ to: VAULT, data: deposit(100n, user), value: 1n }));
    // @ts-expect-error nor does a view
    void (() => send({ to: VAULT, data: maxWithdraw(user), value: 1n }));
  });

  it("encoding takes the data of a function, and decoding gives what it returns", () => {
    expectTypeOf(Fn.encodeCall(deposit(100n, user))).toEqualTypeOf<
      Effect.Effect<Hex.Hex, Abi.Error, never>
    >();
    expectTypeOf(Fn.decodeOutput(deposit, data)).toEqualTypeOf<
      Effect.Effect<bigint, Abi.Error, never>
    >();
    expectTypeOf(Fn.decodeOutput(position, data)).toEqualTypeOf<
      Effect.Effect<Position, Abi.Error>
    >();
    expectTypeOf(Fn.decodeOutput(wrap, data)).toEqualTypeOf<Effect.Effect<void, Abi.Error>>();
    expectTypeOf(Fn.decodeOutput(Erc20.balanceOf, data)).toEqualTypeOf<
      Effect.Effect<bigint, Abi.Error>
    >();
    // neither needs a service
    expectTypeOf<Effect.Services<ReturnType<typeof Fn.encodeCall>>>().toBeNever();
    expectTypeOf<Effect.Services<ReturnType<typeof Fn.decodeOutput>>>().toBeNever();
    // @ts-expect-error the arguments are those of the function
    void (() => Fn.encodeCall(deposit(100n)));
    // @ts-expect-error a payment is not an argument
    void (() => Fn.encodeCall(wrap({ value: 1n })));
    // @ts-expect-error a call is not data: its address is no part of the calldata
    void (() => Fn.encodeCall({ to: VAULT, data: deposit(100n, user) }));
    // @ts-expect-error a name that several functions share is no function: it returns nothing of its own
    void (() => Fn.decodeOutput(Erc721.safeTransferFrom, data));
  });
});

describe("the types of Fn.isFn, Ev.isEv and Err.isErr", () => {
  it("each narrows a definition of a contract to its kind", () => {
    const sorted = (definition: Contract.Definition) => {
      if (Fn.isFn(definition)) expectTypeOf(definition).toEqualTypeOf<Fn.Any>();
      if (Ev.isEv(definition)) expectTypeOf(definition).toEqualTypeOf<Ev.Any>();
      if (Err.isErr(definition)) {
        expectTypeOf(definition).toExtend<Err.Any>();
        expectTypeOf(definition).not.toExtend<Fn.Any>();
      }
      // to the types, the class of an event is one of an error too: told first, what is left is one
      if (!Ev.isEv(definition) && Err.isErr(definition)) {
        expectTypeOf(definition).toEqualTypeOf<Err.Any>();
      }
      // and what is none of them is a name that several functions share
      if (!Fn.isFn(definition) && !Ev.isEv(definition) && !Err.isErr(definition)) {
        expectTypeOf(definition).toEqualTypeOf<Contract.Overloaded<string, Fn.Any>>();
      }
    };
    void sorted;
  });

  it("each narrows a definition of an ABI known only when the program runs", () => {
    const loose = Abi.fromJson([] as ReadonlyArray<unknown>);
    const poke = loose["poke"];
    expectTypeOf(poke).toExtend<Contract.Definition | undefined>();
    if (Fn.isFn(poke)) {
      expectTypeOf(poke).toExtend<Fn.Any>();
      expectTypeOf(poke.signature).toEqualTypeOf<string>();
      expectTypeOf(poke).parameters.toEqualTypeOf<Array<unknown>>();
      expectTypeOf<Returned<ReturnType<typeof poke>>>().toBeUnknown();
    }
    if (Ev.isEv(poke)) expectTypeOf(poke.indexed).toEqualTypeOf<object>();
    if (Err.isErr(poke)) expectTypeOf(poke).toExtend<Err.Any>();
    // they take anything
    expectTypeOf(Fn.isFn).parameter(0).toBeUnknown();
    expectTypeOf(Ev.isEv).parameter(0).toBeUnknown();
    expectTypeOf(Err.isErr).parameter(0).toBeUnknown();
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

  it("holds each definition under its key, and the kinds are told apart", () => {
    expectTypeOf<keyof typeof Vault>().toEqualTypeOf<
      | "deposit"
      | "maxWithdraw"
      | "getReserves"
      | "wrap"
      | "Deposit"
      | "Transfer"
      | "ExceededMaxDeposit"
      | "ExceededMaxWithdraw"
    >();
    expectTypeOf<keyof Contract.Functions<typeof Vault>>().toEqualTypeOf<
      "deposit" | "maxWithdraw" | "getReserves" | "wrap"
    >();
    expectTypeOf<Contract.Events<typeof Vault>>().toEqualTypeOf<{
      readonly Deposit: typeof Deposit;
      readonly Transfer: typeof Transfer;
    }>();
    expectTypeOf<Contract.Errors<typeof Vault>>().toEqualTypeOf<{
      readonly ExceededMaxDeposit: typeof ExceededMaxDeposit;
      readonly ExceededMaxWithdraw: typeof ExceededMaxWithdraw;
    }>();
    expectTypeOf(Vault).toExtend<Contract.Any>();
    // no part by kind, no address
    expectTypeOf<("fn" | "ev" | "err" | "at" | "extend") & keyof typeof Vault>().toBeNever();
  });

  it("makes its errors failures of every one of its functions", () => {
    expectTypeOf(Vault.maxWithdraw(user)).toEqualTypeOf<Fn.Data<bigint, VaultError, "view">>();
    expectTypeOf(Vault.deposit(100n, user)).toEqualTypeOf<
      Fn.Data<bigint, VaultError, "nonpayable">
    >();
    const read = Vault(VAULT).maxWithdraw(user);
    expectTypeOf<Run<typeof read>>().toEqualTypeOf<
      Effect.Effect<bigint, VaultError | ReadError, Needs>
    >();
    // the function it was given is as it was defined
    expectTypeOf(maxWithdraw(user)).toEqualTypeOf<Fn.Data<bigint, never, "view">>();
  });

  it("keeps the arguments of its functions, their names and what they return", () => {
    expectTypeOf(Vault.deposit).parameters.toEqualTypeOf<
      [assets: bigint, receiver: Address.Address]
    >();
    expectTypeOf(Vault.wrap).parameters.toEqualTypeOf<[]>();
    expectTypeOf(Vault.deposit.name).toEqualTypeOf<"deposit">();
    expectTypeOf(Vault.wrap.name).toEqualTypeOf<"deposit">();
    expectTypeOf(Vault.wrap.mutability).toEqualTypeOf<"payable">();
    // @ts-expect-error a contract has the functions it was given
    void (() => Vault.withdraw(1n));
  });

  it("a function that returns nothing returns void, also when it is written in the contract", () => {
    // Written as an entry, a definition is where a type is expected. What it returns is read
    // from what it says and never from that type: it would be `any`, and what is typed from
    // a call, the result of a simulation or of a batch, would be `any` after it.
    const Token = Contract.make({
      mint: Fn.nonpayable<[to: _, value: _]>()("mint", { inputs: [Abi.address, Abi.uint256] }),
      wrap: Fn.payable("deposit"),
      sync: Fn.view("sync"),
      pay: Fn.payable<[to: _]>()("pay", { inputs: [Abi.address], outputs: Abi.bool }),
      getReserves: Fn.view("getReserves", {
        outputs: { reserve0: Abi.uint112, reserve1: Abi.uint112 },
      }),
      supply: Fn.nonpayable<[assets: _]>()("supply", {
        inputs: [Abi.uint256],
        outputs: { assets: Abi.uint256, shares: Abi.uint256 },
      }),
      position: Fn.view<[id: _]>()("position", { inputs: [Abi.bytes32], outputs: Position }),
      ExceededMaxDeposit,
    });
    expectTypeOf(Token.mint(user, 1n)).toEqualTypeOf<
      Fn.Data<void, ExceededMaxDeposit, "nonpayable">
    >();
    expectTypeOf(Token.wrap()).toEqualTypeOf<Fn.Data<void, ExceededMaxDeposit, "payable">>();
    expectTypeOf(Token.sync()).toEqualTypeOf<Fn.Data<void, ExceededMaxDeposit, "view">>();
    expectTypeOf(Token.pay(user)).toEqualTypeOf<Fn.Data<boolean, ExceededMaxDeposit, "payable">>();
    expectTypeOf(Token.getReserves()).toEqualTypeOf<
      Fn.Data<{ readonly reserve0: bigint; readonly reserve1: bigint }, ExceededMaxDeposit, "view">
    >();
    expectTypeOf(Token.supply(1n)).toEqualTypeOf<
      Fn.Data<
        { readonly assets: bigint; readonly shares: bigint },
        ExceededMaxDeposit,
        "nonpayable"
      >
    >();
    expectTypeOf(Token.position(data)).toEqualTypeOf<
      Fn.Data<Position, ExceededMaxDeposit, "view">
    >();
    expectTypeOf(Token.mint).toEqualTypeOf<
      Fn.Fn<"mint", [to: Address.Address, value: bigint], void, ExceededMaxDeposit, "nonpayable">
    >();

    // the same functions defined first and given to the contract by name
    const Wrapper = Contract.make({ wrap, getReserves, ExceededMaxDeposit });
    expectTypeOf(Wrapper.wrap()).toEqualTypeOf<Fn.Data<void, ExceededMaxDeposit, "payable">>();
    expectTypeOf<Returned<ReturnType<typeof Wrapper.getReserves>>>().toEqualTypeOf<{
      readonly reserve0: bigint;
      readonly reserve1: bigint;
      readonly blockTimestampLast: number;
    }>();

    // and the definitions the tests of the library deploy
    expectTypeOf<Returned<ReturnType<typeof Minted.mint>>>().toEqualTypeOf<void>();
    expectTypeOf<Returned<ReturnType<typeof Nft.mint>>>().toEqualTypeOf<void>();
  });

  it("a contract without errors adds none", () => {
    const Bare = Contract.make({ maxWithdraw, ownerOf });
    expectTypeOf(Bare.maxWithdraw(user)).toEqualTypeOf<Fn.Data<bigint, never, "view">>();
    expectTypeOf(Bare.ownerOf(1n)).toEqualTypeOf<
      Fn.Data<Address.Address, NonexistentToken, "view">
    >();
    expectTypeOf<Contract.Events<typeof Bare>>().toEqualTypeOf<{}>();
    expectTypeOf<Contract.Errors<typeof Bare>>().toEqualTypeOf<{}>();
  });

  it("a definition under then is under its kind and its signature: the record has no then", () => {
    const then = Fn.view<[amount: _]>()("then", { inputs: [Abi.uint256], outputs: Abi.uint256 });
    // oxlint-disable-next-line unicorn/no-thenable
    const Odd = Contract.make({ then, ExceededMaxDeposit });
    expectTypeOf<keyof typeof Odd>().toEqualTypeOf<
      `function then(${string}` | "ExceededMaxDeposit"
    >();
    expectTypeOf<"then" extends keyof typeof Odd ? true : false>().toEqualTypeOf<false>();
    expectTypeOf(Odd).not.toExtend<PromiseLike<unknown>>();
    // under a key of that pattern, it may not be there
    expectTypeOf(Odd["function then(uint256)"]).toEqualTypeOf<
      Fn.Fn<"then", [amount: bigint], bigint, ExceededMaxDeposit, "view"> | undefined
    >();
    // @ts-expect-error nothing is under then
    void (() => Odd.then);
    // whatever its name, and whatever its kind
    expectTypeOf<
      keyof ReturnType<typeof Contract.make<{ then: typeof Erc20.transfer }>>
    >().toEqualTypeOf<`function transfer(${string}`>();
    expectTypeOf<
      keyof ReturnType<typeof Contract.make<{ then: typeof Deposit }>>
    >().toEqualTypeOf<`event ${string}`>();
    expectTypeOf<
      keyof ReturnType<typeof Contract.make<{ then: typeof ExceededMaxDeposit }>>
    >().toEqualTypeOf<`error ${string}`>();
  });
});

describe("the types of Contract.extend", () => {
  const Token = Abi.parse([
    "function balanceOf(address owner) view returns (uint256)",
    "function transfer(address to, uint256 value) returns (bool)",
    "event Transfer(address indexed from, address indexed to, uint256 value)",
    "error InsufficientBalance(uint256 balance, uint256 needed)",
  ]);
  const Permit = Abi.parse([
    "function nonces(address owner) view returns (uint256)",
    "event Permitted(address indexed owner)",
    "error ExpiredSignature(uint256 deadline)",
  ]);
  type Failures =
    | InstanceType<typeof Token.InsufficientBalance>
    | InstanceType<typeof Permit.ExpiredSignature>;

  it("gives the definitions of both, and the errors of both are failures of every function", () => {
    const Both = Contract.extend(Token, Permit);
    expectTypeOf<keyof typeof Both>().toEqualTypeOf<
      | "balanceOf"
      | "transfer"
      | "Transfer"
      | "InsufficientBalance"
      | "nonces"
      | "Permitted"
      | "ExpiredSignature"
    >();
    expectTypeOf(Both.balanceOf(user)).toEqualTypeOf<Fn.Data<bigint, Failures, "view">>();
    expectTypeOf(Both.nonces(user)).toEqualTypeOf<Fn.Data<bigint, Failures, "view">>();
    expectTypeOf(Both.transfer(user, 1n)).toEqualTypeOf<Fn.Data<boolean, Failures, "nonpayable">>();
    const read = Both(VAULT).nonces(user);
    expectTypeOf<Run<typeof read>>().toEqualTypeOf<
      Effect.Effect<bigint, Failures | ReadError, Needs>
    >();
    expectTypeOf(Err.of([{ to: VAULT, data: Both.transfer(user, 1n) }])).toEqualTypeOf<
      ReadonlyArray<Err.Declared<Failures>>
    >();
    expectTypeOf(Both.Permitted).toEqualTypeOf<typeof Permit.Permitted>();
    expectTypeOf(Both).toExtend<Contract.Any>();
  });

  it("what the other declares under a name takes the place of all that was under it", () => {
    // a name a function, an event and an error share: each under its kind and its signature
    const Clash = Abi.parse([
      "function owner() view returns (address)",
      "function Moved() view returns (bool)",
      "event Moved(uint256 amount)",
      "error Moved()",
    ]);
    expectTypeOf<keyof typeof Clash>().toEqualTypeOf<
      "owner" | "function Moved()" | "event Moved(uint256)" | "error Moved()"
    >();
    const One = Contract.extend(Clash, Abi.parse(["event Moved(address to)"]));
    expectTypeOf<keyof typeof One>().toEqualTypeOf<"owner" | "Moved">();
    expectTypeOf(One.Moved).toExtend<Ev.Any>();
    // a name several functions share, and its signatures
    const Overloaded = Abi.parse([
      "function safeTransferFrom(address from, address to, uint256 tokenId)",
      "function safeTransferFrom(address from, address to, uint256 tokenId, bytes data)",
      "function ownerOf(uint256 tokenId) view returns (address)",
    ]);
    const Single = Contract.extend(
      Overloaded,
      Abi.parse(["function safeTransferFrom(address from, address to, uint256[] ids)"]),
    );
    expectTypeOf<keyof typeof Single>().toEqualTypeOf<"ownerOf" | "safeTransferFrom">();
    expectTypeOf(Single.safeTransferFrom.signature).toEqualTypeOf<string>();
    // whatever the kinds: an error where there was an event
    const Paused = Contract.extend(
      Abi.parse(["function pause()", "event Paused(address account)"]),
      Abi.parse(["error Paused()"]),
    );
    expectTypeOf(Paused.Paused).toExtend<Err.Any>();
    expectTypeOf<Failure<ReturnType<typeof Paused.pause>>>().toEqualTypeOf<
      InstanceType<typeof Paused.Paused>
    >();
  });

  it("an error that takes the place of another is a failure of every function", () => {
    const Other = Abi.parse([
      "error InsufficientBalance(address sender, uint256 balance, uint256 needed)",
    ]);
    const Both = Contract.extend(Token, Other);
    expectTypeOf(Both.InsufficientBalance).toEqualTypeOf<typeof Other.InsufficientBalance>();
    expectTypeOf<InstanceType<typeof Other.InsufficientBalance>>().toExtend<
      Failure<ReturnType<typeof Both.transfer>>
    >();
  });

  it("takes a standard's module on either side", () => {
    const Token20 = Contract.extend(
      Erc20,
      Abi.parse([
        "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
      ]),
    );
    type Insufficient = InstanceType<typeof Token20.ERC20InsufficientBalance>;
    expectTypeOf(Token20.transfer(user, 1n)).toEqualTypeOf<
      Fn.Data<boolean, Insufficient, "nonpayable">
    >();
    expectTypeOf(Token20.transfer).parameters.toEqualTypeOf<[to: Address.Address, value: bigint]>();
    expectTypeOf(Token20.Transfer).toEqualTypeOf<typeof Erc20.Transfer>();

    const Token721 = Contract.extend(
      Abi.parse(["error ERC721NonexistentToken(uint256 tokenId)"]),
      Erc721,
    );
    type Nonexistent = InstanceType<typeof Token721.ERC721NonexistentToken>;
    expectTypeOf(Token721.ownerOf(1n)).toEqualTypeOf<
      Fn.Data<Address.Address, Nonexistent, "view">
    >();
    expectTypeOf<
      Failure<ReturnType<typeof Token721.safeTransferFrom>>
    >().toEqualTypeOf<Nonexistent>();
    expectTypeOf(
      Token721["safeTransferFrom(address,address,uint256,bytes)"](user, user, 1n, data),
    ).toEqualTypeOf<Fn.Data<void, Nonexistent, "payable">>();
    expectTypeOf(Token721.safeTransferFrom.signature).toEqualTypeOf<undefined>();
  });
});

// A contract is one however it was made: written by hand, parsed from signatures, read from a
// JSON ABI. A parsed one can hold a name that several functions share, which is no function.
describe("the types of a parsed contract", () => {
  /** Takes any contract, and gives the names it holds. */
  const names = (contract: Contract.Any): ReadonlyArray<string> => Object.keys(contract);
  /** Takes any contract, and gives what it holds under a key, as it is typed. */
  const at = <C extends Contract.Any, K extends keyof C>(contract: C, key: K): C[K] =>
    contract[key];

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
    | [Address.Address, Address.Address, bigint, Hex.Hex]
    | readonly [Address.Address, Address.Address, bigint]
    | readonly [Address.Address, Address.Address, bigint, Hex.Hex];

  it("each is a Contract.Any: definitions under their names", () => {
    expectTypeOf(byHand).toExtend<Contract.Any>();
    expectTypeOf(parsed).toExtend<Contract.Any>();
    expectTypeOf(read).toExtend<Contract.Any>();
    expectTypeOf(loose).toExtend<Contract.Any>();
    // and so is a standard's module
    expectTypeOf(Erc20).toExtend<Contract.Any>();
    expectTypeOf(Erc721).toExtend<Contract.Any>();
  });

  it("a function that takes a contract takes each of them", () => {
    expectTypeOf(names(byHand)).toEqualTypeOf<ReadonlyArray<string>>();
    expectTypeOf(names(parsed)).toEqualTypeOf<ReadonlyArray<string>>();
    expectTypeOf(names(read)).toEqualTypeOf<ReadonlyArray<string>>();
    expectTypeOf(names(loose)).toEqualTypeOf<ReadonlyArray<string>>();
    expectTypeOf(names(Erc20)).toEqualTypeOf<ReadonlyArray<string>>();
    // what it is given keeps its types: a function by hand has the names of its arguments
    expectTypeOf(at(byHand, "deposit")).parameters.toEqualTypeOf<
      [assets: bigint, receiver: Address.Address]
    >();
    expectTypeOf(at(parsed, "ownerOf")).toEqualTypeOf<typeof parsed.ownerOf>();
  });

  it("a function that is no contract is refused, by `make` and by `extend`", () => {
    // @ts-expect-error a function that holds no definition is no contract
    Contract.make(() => 1);
    // @ts-expect-error nor is it on either side of `extend`
    Contract.extend(Erc20, () => 2);
    // @ts-expect-error
    Contract.extend(() => 2, Erc20);
    // a function with definitions on it is one: a contract is
    expectTypeOf(Contract.extend(byHand, parsed).ownerOf).toExtend<Fn.Any>();
  });

  it("a contract at an address is typed through a function that takes any contract", () => {
    const placed = <C extends Contract.Any>(contract: Contract.At<C>, to: Address.Address) =>
      contract(to);
    expectTypeOf(placed(Erc20, Address.zero)).toEqualTypeOf(Erc20(Address.zero));
    expectTypeOf(placed(parsed, Address.zero).ownerOf).toEqualTypeOf(parsed(Address.zero).ownerOf);
  });

  it("a loose contract at an address has a function under any name", () => {
    for (const at of [loose(Address.zero), Abi.parse([] as ReadonlyArray<string>)(Address.zero)]) {
      const one = at["anything"]!;
      expectTypeOf(one).toBeCallableWith(1n, "0x");
      expectTypeOf(one).returns.toExtend<
        | Call.Read<unknown, InstanceType<Err.Any>>
        | Call.Write<unknown, InstanceType<Err.Any>, Fn.Mutability>
      >();
      expectTypeOf(one).returns.not.toBeNever();
    }
  });

  it("a name several functions share is called as a function is", () => {
    // the name is no function: it has no signature of its own
    expectTypeOf(parsed.safeTransferFrom).not.toExtend<Fn.Any>();
    expectTypeOf(parsed.safeTransferFrom.signature).toEqualTypeOf<undefined>();
    expectTypeOf<Contract.Functions<typeof parsed>["safeTransferFrom"]>().not.toBeNever();
    expectTypeOf<Contract.Functions<typeof read>["safeTransferFrom"]>().not.toBeNever();

    for (const nft of [parsed, read]) {
      expectTypeOf(nft.safeTransferFrom).parameters.toExtend<Transfers>();
      expectTypeOf<Returned<ReturnType<typeof nft.safeTransferFrom>>>().toEqualTypeOf<void>();
      // each of the functions is under its signature too
      expectTypeOf(
        nft["safeTransferFrom(address,address,uint256,bytes)"],
      ).parameters.toExtend<Transfers>();
      expectTypeOf<Returned<ReturnType<typeof nft.ownerOf>>>().toEqualTypeOf<Address.Address>();
    }
    // @ts-expect-error neither of the two argument lists
    void (() => parsed.safeTransferFrom(user, user));
  });

  it("the errors of a parsed contract are failures of its functions, as those of one by hand", () => {
    const parsedOwner = parsed.ownerOf(1n);
    const handOwner = byHand.ownerOf(1n);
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

  it("an error or an event with no fields is its name, on its own and in a contract", () => {
    const Paused = Err.make("Paused");
    expectTypeOf(Paused).toEqualTypeOf<Err.Class<"Paused", {}>>();
    expectTypeOf(new Paused()._tag).toEqualTypeOf<"Paused">();
    const Ping = Ev.make("Ping");
    const own = Contract.make({ Ping: Ev.make("Ping"), Paused: Err.make("Paused") });
    expectTypeOf(own.Paused).toEqualTypeOf(Paused);
    expectTypeOf(own.Ping).toEqualTypeOf(Ping);
    expectTypeOf<Ev.Of<typeof Ping>["_tag"]>().toEqualTypeOf<"Ping">();
    // @ts-expect-error one with fields is given their values
    void (() => new ExceededMaxDeposit());
  });

  it("a class and its instance are written with the values the fields hold", () => {
    const TooMuch = Err.make("TooMuch", { asked: Abi.uint256, to: Abi.address });
    type Values = { readonly asked: bigint; readonly to: Address.Address };
    expectTypeOf(TooMuch).toEqualTypeOf<Err.Class<"TooMuch", Values>>();
    const { count } = Contract.make({ count: Fn.view("count"), TooMuch });
    expectTypeOf(count).toEqualTypeOf<
      Fn.Fn<"count", readonly [], void, Err.Instance<"TooMuch", Values>, "view">
    >();
    // a field named as the tag is not one of them
    const Tagged = Err.make("Tagged", { _tag: Abi.uint8, code: Abi.uint8 });
    expectTypeOf(Tagged).toEqualTypeOf<Err.Class<"Tagged", { readonly code: number }>>();
  });

  it("decoding gives one of the errors, or a plain revert", () => {
    expectTypeOf(Err.decode([ExceededMaxDeposit, NonexistentToken], data)).toEqualTypeOf<
      ExceededMaxDeposit | NonexistentToken | Revert.Revert
    >();
    expectTypeOf(Err.decode([], data)).toEqualTypeOf<Revert.Revert>();
  });

  it("the errors of calls are those their functions declare, each a class, and Err.schema their Schemas", () => {
    const calls = [
      { to: VAULT, data: deposit(1n, user) },
      { to: VAULT, data: ownerOf(1n) },
      { to: VAULT, data: wrap() },
    ];
    const errors = Err.of(calls);
    expectTypeOf(errors).toEqualTypeOf<
      ReadonlyArray<Err.Declared<ExceededMaxDeposit | NonexistentToken>>
    >();
    expectTypeOf(Schema.Union(errors.map(Err.schema)).Type).toEqualTypeOf<
      ExceededMaxDeposit | NonexistentToken
    >();
    expectTypeOf(Err.decode(errors, data)).toEqualTypeOf<
      ExceededMaxDeposit | NonexistentToken | Revert.Revert
    >();
    // raw data and ether alone declare none
    expectTypeOf(
      Err.of([{ to: VAULT, data: wrap() }, { to: VAULT, data }, { to: VAULT }]),
    ).toEqualTypeOf<ReadonlyArray<Err.Declared<never>>>();
  });

  it("the errors of calls that are only known by what they fail with are those", () => {
    // as a step of a plan holds its calls
    const errorsOf = <E>(step: { readonly calls: ReadonlyArray<Call.Call<unknown, E>> }) => {
      const errors: ReadonlyArray<new (value: any) => E> = Err.of(step.calls);
      return errors;
    };
    expectTypeOf(errorsOf({ calls: [{ to: VAULT, data: deposit(1n, user) }] })).toEqualTypeOf<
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
      readonly from: Abi.Indexed<Address.Address>;
      readonly to: Abi.Indexed<Address.Address>;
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
      alias: Abi.indexed(
        Abi.string.pipe(Abi.schema, Schema.brand("Alias"), Abi.fromSchema),
        "hash",
      ),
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
      readonly id: Abi.Indexed<bigint>;
      readonly name: Abi.Indexed<Hex.Hex>;
      readonly path: Abi.Indexed<Hex.Hex>;
      readonly alias: Abi.Indexed<Hex.Hex>;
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
  it("a raw call returns bytes, and is plain data", () => {
    const raw = { to: VAULT, data, value: 1n };
    expectTypeOf(raw).toExtend<Call.Call<unknown, never>>();
    expectTypeOf(raw).not.toExtend<Effect.Effect<any, any, any>>();
    expectTypeOf({ to: VAULT }).toExtend<Call.Call<unknown, never>>();
    expectTypeOf({ data }).toExtend<Call.Call<unknown, never>>();
    // ether alone goes to somebody: without `to`, there is code to deploy
    expectTypeOf({ value: 1n }).not.toExtend<Call.Call<any, any, any>>();
    expectTypeOf({ to: undefined, value: 1n }).not.toExtend<Call.Call<any, any, any>>();
    expectTypeOf<{ to?: Address.Address; value: bigint }>().not.toExtend<
      Call.Call<any, any, any>
    >();
    const read = Call.raw({ to: VAULT, data });
    expectTypeOf(read).toEqualTypeOf<Call.RawRead>();
    expectTypeOf<Run<typeof read>>().toEqualTypeOf<Effect.Effect<Hex.Hex, ReadError, Needs>>();
  });

  it("any call is encoded and named, and neither needs a node", () => {
    expectTypeOf(Call.encode({ to: VAULT, data: deposit(1n, user) })).toEqualTypeOf<
      Effect.Effect<Call.Encoded, Abi.Error>
    >();
    expectTypeOf(Call.key({ to: VAULT, data: maxWithdraw(user) })).toEqualTypeOf<string>();
    expectTypeOf(Call.key({ to: VAULT })).toEqualTypeOf<string>();
  });

  it("a block for a whole program leaves the program as it is typed", () => {
    const program = ownerOf(1n).at(VAULT);
    expectTypeOf(program.pipe(Call.block(19_000_000n))).toEqualTypeOf<
      Effect.Effect<Address.Address, NonexistentToken | ReadError, Needs>
    >();
    // @ts-expect-error a block is a number, a tag or a hash
    void (() => Call.block("newest"));
  });

  it("the options of a read are typed, piped one word each, and as the argument of Call.all", () => {
    const read = maxWithdraw(user).at(VAULT);
    expectTypeOf(
      read.pipe(
        Call.block("finalized"),
        Call.from(user),
        Call.gas(1n),
        Call.stateOverride({ [VAULT]: { stateDiff: { "0x01": "0x02" } } }),
        Call.blockOverride({ number: 1n }),
        Call.unbatched,
      ),
    ).toEqualTypeOf<Effect.Effect<bigint, ReadError, Needs>>();
    expectTypeOf(
      Call.all([read], {
        block: "finalized",
        from: user,
        gas: 1n,
        stateOverride: { [VAULT]: { stateDiff: { "0x01": "0x02" } } },
        blockOverride: { number: 1n },
        batch: false,
      }),
    ).toEqualTypeOf<Effect.Effect<readonly [bigint], ReadError, Needs>>();
    // @ts-expect-error gas is a bigint
    void (() => Call.gas(1));
    // @ts-expect-error nor in the options of Call.all
    void (() => Call.all([read], { gas: 1 }));
  });
});
