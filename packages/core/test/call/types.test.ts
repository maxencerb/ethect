import { describe, expectTypeOf, it } from "@effect/vitest";
import type { Effect, Layer, Result } from "effect";
import {
  Abi,
  type AbiError,
  Address,
  Call,
  Contract,
  Erc20,
  Err,
  Fn,
  type Hash,
  type Hex,
  type Revert,
  type Transport,
  type _,
} from "../../src/index.ts";
import { NonexistentToken } from "../contract/definitions.ts";

const TOKEN = Address.zero;
const user = Address.zero;

const symbol = Fn.view()("symbol", { inputs: [], output: Abi.string });
const balanceOf = Fn.view<[owner: _]>()("balanceOf", {
  inputs: [Abi.address],
  output: Abi.uint256,
});
const ownerOf = Fn.view<[tokenId: _]>()("ownerOf", {
  inputs: [Abi.uint256],
  output: Abi.address,
  errors: [NonexistentToken],
});
const transfer = Fn.nonpayable<[to: _, value: _]>()("transfer", {
  inputs: [Abi.address, Abi.uint256],
  output: Abi.bool,
});
const deposit = Fn.payable()("deposit", { inputs: [] });

class Paused extends Err.make("Paused", {}) {}

/** What any read can fail with, beyond the errors of its function. */
type ReadError = Revert.Revert | AbiError.AbiError | Transport.Error;

// The assertions are checked by `vp check`: what runs here builds values and reads no node.
describe("the types of a call", () => {
  it("has a value only with a payable function, raw data, or no data", () => {
    expectTypeOf({ to: TOKEN, data: deposit(), value: 1n }).toExtend<Call.Call<void>>();
    expectTypeOf({ to: TOKEN, data: "0x" as Hex.Hex, value: 1n }).toExtend<Call.Call>();
    expectTypeOf({ to: TOKEN, value: 1n }).toExtend<Call.Call>();
    // no address: the bytes are the code of a deployment
    expectTypeOf({ data: "0x6080" as Hex.Hex }).toExtend<Call.Call>();
    // any function without one, and a value that is not there may be said
    expectTypeOf({ to: TOKEN, data: transfer(user, 1n) }).toExtend<Call.Call<boolean>>();
    expectTypeOf({ to: TOKEN, data: symbol(), value: undefined }).toExtend<Call.Call<string>>();
    // @ts-expect-error a function that is not payable takes no ether
    const sent: Call.Call<boolean> = { to: TOKEN, data: transfer(user, 1n), value: 1n };
    // @ts-expect-error nor does a view
    const read: Call.Call<string> = { to: TOKEN, data: symbol(), value: 1n };
    void [sent, read];
  });

  it("is what the function returns and the errors it declares", () => {
    expectTypeOf({ to: TOKEN, data: ownerOf(1n) }).toExtend<
      Call.Call<Address.Address, NonexistentToken>
    >();
    expectTypeOf({ to: TOKEN, data: ownerOf(1n) }).toExtend<
      Call.Read<Address.Address, NonexistentToken>
    >();
    expectTypeOf({ to: TOKEN, data: ownerOf(1n) }).not.toExtend<Call.Read<Address.Address>>();
    expectTypeOf({ to: TOKEN, data: transfer(user, 1n) }).not.toExtend<Call.Read<boolean>>();
  });
});

describe("the types of Call.read", () => {
  it("gives what the function returns, and raw bytes as bytes", () => {
    expectTypeOf(Call.read({ to: TOKEN, data: balanceOf(user) })).toEqualTypeOf<
      Effect.Effect<bigint, ReadError, Transport.Transport>
    >();
    expectTypeOf(Call.read({ to: TOKEN, data: "0x70a08231" })).toEqualTypeOf<
      Effect.Effect<Hex.Hex, Call.Error, Transport.Transport>
    >();
    // without an address, the bytes run as the code of a deployment
    expectTypeOf(Call.read({ data: "0x6080" }, { block: 1n })).toEqualTypeOf<
      Effect.Effect<Hex.Hex, Call.Error, Transport.Transport>
    >();
  });

  it("reads only the data of a function that reads, at an address", () => {
    // @ts-expect-error a transfer is sent, not read
    void (() => Call.read({ to: TOKEN, data: transfer(user, 1n) }));
    // @ts-expect-error nor is a payable function
    void (() => Call.read({ to: TOKEN, data: deposit() }));
    // @ts-expect-error the data of a function is read at an address
    void (() => Call.read({ data: balanceOf(user) }));
    // @ts-expect-error a read sends no ether
    void (() => Call.read({ to: TOKEN, data: "0x", value: 1n }));
  });

  it("fails with the errors the function declares, and those of its contract", () => {
    const own = Call.read({ to: TOKEN, data: ownerOf(1n) });
    expectTypeOf<Effect.Error<typeof own>>().toEqualTypeOf<NonexistentToken | ReadError>();
    const Market = Contract.make({ ownerOf, symbol, Paused });
    const both = Call.read({ to: TOKEN, data: Market.ownerOf(1n) });
    expectTypeOf<Effect.Error<typeof both>>().toEqualTypeOf<
      NonexistentToken | Paused | ReadError
    >();
    const contracts = Call.read({ to: TOKEN, data: Market.symbol() });
    expectTypeOf<Effect.Error<typeof contracts>>().toEqualTypeOf<Paused | ReadError>();
    // a standard declares none, and a contract that extends it adds its own
    const standard = Call.read({ to: TOKEN, data: Erc20.balanceOf(user) });
    expectTypeOf<Effect.Error<typeof standard>>().toEqualTypeOf<ReadError>();
    const Token = Contract.extend(Erc20, { Paused });
    const extended = Call.read({ to: TOKEN, data: Token.balanceOf(user) });
    expectTypeOf<Effect.Error<typeof extended>>().toEqualTypeOf<Paused | ReadError>();
    // and one read from an ABI, by the class of its error
    const Parsed = Abi.parse(["function value() view returns (uint256)", "error Halted()"]);
    const parsed = Call.read({ to: TOKEN, data: Parsed.value() });
    expectTypeOf<Effect.Success<typeof parsed>>().toEqualTypeOf<bigint>();
    expectTypeOf<Effect.Error<typeof parsed>>().toEqualTypeOf<
      InstanceType<typeof Parsed.Halted> | ReadError
    >();
  });
});

describe("the types of Call.all", () => {
  it("a tuple of calls gives the tuple of what they return", () => {
    const read = Call.all([
      { to: TOKEN, data: symbol() },
      { to: TOKEN, data: balanceOf(user) },
      Call.blockNumber,
    ]);
    expectTypeOf(read).toEqualTypeOf<
      Effect.Effect<readonly [string, bigint, bigint], ReadError, Transport.Transport>
    >();
  });

  it("a record of calls gives a record of what they return, under the same keys", () => {
    const read = Call.all({
      symbol: { to: TOKEN, data: symbol() },
      balance: { to: TOKEN, data: balanceOf(user) },
    });
    expectTypeOf(read).toEqualTypeOf<
      Effect.Effect<
        { readonly symbol: string; readonly balance: bigint },
        ReadError,
        Transport.Transport
      >
    >();
  });

  it("an array of calls gives an array", () => {
    const calls = [user, user].map((owner) => ({ to: TOKEN, data: balanceOf(owner) }));
    expectTypeOf(Call.all(calls)).toEqualTypeOf<
      Effect.Effect<ReadonlyArray<bigint>, ReadError, Transport.Transport>
    >();
  });

  it("a raw entry gives bytes, in a tuple, in a record, and as a result in mode result", () => {
    const raw = { to: TOKEN, data: "0x70a08231" as Hex.Hex };
    expectTypeOf(Call.all([raw, { to: TOKEN, data: symbol() }])).toEqualTypeOf<
      Effect.Effect<readonly [Hex.Hex, string], ReadError, Transport.Transport>
    >();
    expectTypeOf(Call.all({ raw, symbol: { to: TOKEN, data: symbol() } })).toEqualTypeOf<
      Effect.Effect<
        { readonly raw: Hex.Hex; readonly symbol: string },
        ReadError,
        Transport.Transport
      >
    >();
    expectTypeOf(
      Call.all([raw, { to: TOKEN, data: ownerOf(1n) }], { mode: "result" }),
    ).toEqualTypeOf<
      Effect.Effect<
        readonly [
          Result.Result<Hex.Hex, Revert.Revert | AbiError.AbiError>,
          Result.Result<Address.Address, NonexistentToken | Revert.Revert | AbiError.AbiError>,
        ],
        Transport.Error,
        Transport.Transport
      >
    >();
    // written in place, as bytes
    expectTypeOf(Call.all([{ to: TOKEN, data: "0x18160ddd" }])).toEqualTypeOf<
      Effect.Effect<readonly [Hex.Hex], ReadError, Transport.Transport>
    >();
  });

  it("fails with the errors every call declares", () => {
    const read = Call.all([
      { to: TOKEN, data: symbol() },
      { to: TOKEN, data: ownerOf(1n) },
    ]);
    expectTypeOf<Effect.Error<typeof read>>().toEqualTypeOf<NonexistentToken | ReadError>();
    const named = Call.all({
      owner: { to: TOKEN, data: ownerOf(1n) },
      symbol: { to: TOKEN, data: symbol() },
    });
    expectTypeOf<Effect.Error<typeof named>>().toEqualTypeOf<NonexistentToken | ReadError>();
    const Market = Contract.make({ symbol, Paused });
    const contracts = Call.all([{ to: TOKEN, data: Market.symbol() }, Call.chainId]);
    expectTypeOf<Effect.Error<typeof contracts>>().toEqualTypeOf<Paused | ReadError>();
  });

  it("gives each call its own outcome in mode result, and fails only with the node's failures", () => {
    const read = Call.all(
      [
        { to: TOKEN, data: symbol() },
        { to: TOKEN, data: ownerOf(1n) },
      ],
      { mode: "result" },
    );
    expectTypeOf(read).toEqualTypeOf<
      Effect.Effect<
        readonly [
          Result.Result<string, Revert.Revert | AbiError.AbiError>,
          Result.Result<Address.Address, NonexistentToken | Revert.Revert | AbiError.AbiError>,
        ],
        Transport.Error,
        Transport.Transport
      >
    >();
    const many = Call.all(
      [1n, 2n].map((id) => ({ to: TOKEN, data: ownerOf(id) })),
      { mode: "result" },
    );
    expectTypeOf<Effect.Success<typeof many>>().toEqualTypeOf<
      ReadonlyArray<
        Result.Result<Address.Address, NonexistentToken | Revert.Revert | AbiError.AbiError>
      >
    >();
  });

  it("takes the options of a read, and reads only what can be read", () => {
    const options: Call.ReadOptions = { block: "finalized", from: user, gas: 1n, batch: false };
    expectTypeOf(Call.all([{ to: TOKEN, data: symbol() }], options)).toEqualTypeOf<
      Effect.Effect<readonly [string], ReadError, Transport.Transport>
    >();
    // @ts-expect-error a write is sent, not read
    void (() => Call.all([{ to: TOKEN, data: transfer(user, 1n) }]));
    // @ts-expect-error nor in a record
    void (() => Call.all({ sent: { to: TOKEN, data: transfer(user, 1n) } }));
    // @ts-expect-error the data of a function is read at an address
    void (() => Call.all([{ data: symbol() }]));
    // @ts-expect-error the only mode there is to name is "result"
    void (() => Call.all([{ to: TOKEN, data: symbol() }], { mode: "settled" }));
  });
});

describe("the types of the state of the chain", () => {
  it("each is a read of what it reads, with no error of its own", () => {
    expectTypeOf(Call.blockNumber).toEqualTypeOf<Call.Read<bigint>>();
    expectTypeOf(Call.timestamp).toEqualTypeOf<Call.Read<bigint>>();
    expectTypeOf(Call.chainId).toEqualTypeOf<Call.Read<number>>();
    expectTypeOf(Call.baseFee).toEqualTypeOf<Call.Read<bigint>>();
    expectTypeOf(Call.gasLimit).toEqualTypeOf<Call.Read<bigint>>();
    expectTypeOf(Call.balance).toEqualTypeOf<(account: Address.Address) => Call.Read<bigint>>();
    expectTypeOf(Call.blockHash).toEqualTypeOf<(block: bigint) => Call.Read<Hash.Hash>>();
    expectTypeOf(Call.read(Call.blockNumber)).toEqualTypeOf<
      Effect.Effect<bigint, ReadError, Transport.Transport>
    >();
    expectTypeOf(Call.read(Call.chainId)).toEqualTypeOf<
      Effect.Effect<number, ReadError, Transport.Transport>
    >();
    expectTypeOf(Call.read(Call.blockHash(1n))).toEqualTypeOf<
      Effect.Effect<Hash.Hash, ReadError, Transport.Transport>
    >();
  });

  it("is read beside other calls, and with the options of a read", () => {
    const read = Call.all({
      block: Call.blockNumber,
      chain: Call.chainId,
      ether: Call.balance(user),
    });
    expectTypeOf<Effect.Success<typeof read>>().toEqualTypeOf<{
      readonly block: bigint;
      readonly chain: number;
      readonly ether: bigint;
    }>();
    const beside = Call.all([
      { to: TOKEN, data: Erc20.balanceOf(user) },
      Call.blockNumber,
      Call.balance(user),
    ]);
    expectTypeOf(beside).toEqualTypeOf<
      Effect.Effect<readonly [bigint, bigint, bigint], ReadError, Transport.Transport>
    >();
    expectTypeOf(Call.read(Call.balance(user), { block: 1n })).toEqualTypeOf<
      Effect.Effect<bigint, ReadError, Transport.Transport>
    >();
  });
});

describe("the types of Call.batching", () => {
  it("is a layer that needs nothing and provides no service: the reader has a default", () => {
    expectTypeOf(Call.batching({})).toEqualTypeOf<Layer.Layer<never>>();
    expectTypeOf(Call.batching(false)).toEqualTypeOf<Layer.Layer<never>>();
    expectTypeOf(Call.batching).toBeCallableWith({
      window: "20 millis",
      maxCalls: 200,
      maxBytes: 64 * 1024,
      multicall: "deployless",
    });
    expectTypeOf(Call.batching).toBeCallableWith({ multicall: TOKEN, window: 0 });
    // @ts-expect-error on is the default: batching is tuned, or turned off
    void (() => Call.batching(true));
    // @ts-expect-error the aggregator is an address, or "deployless"
    void (() => Call.batching({ multicall: "0xca11" }));
  });
});
