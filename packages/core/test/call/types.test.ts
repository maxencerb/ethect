import { describe, expectTypeOf, it } from "@effect/vitest";
import type { Effect, Layer, Result } from "effect";
import {
  Abi,
  type AbiError,
  Address,
  Call,
  Fn,
  type Hash,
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

/** What any read can fail with, beyond the errors of its function. */
type ReadError = Revert.Revert | AbiError.AbiError | Transport.Error;

// The assertions are checked by `vp check`: what runs here builds values and reads no node.
describe("the types of Call.all", () => {
  it("a tuple of calls gives the tuple of what they return", () => {
    const read = Call.all([symbol.at(TOKEN)(), balanceOf.at(TOKEN)(user), Call.blockNumber]);
    expectTypeOf(read).toEqualTypeOf<
      Effect.Effect<readonly [string, bigint, bigint], ReadError, Transport.Transport>
    >();
  });

  it("a record of calls gives a record of what they return, under the same keys", () => {
    const read = Call.all({ symbol: symbol.at(TOKEN)(), balance: balanceOf.at(TOKEN)(user) });
    expectTypeOf(read).toEqualTypeOf<
      Effect.Effect<
        { readonly symbol: string; readonly balance: bigint },
        ReadError,
        Transport.Transport
      >
    >();
  });

  it("an array of calls gives an array", () => {
    const calls = [user, user].map((owner) => balanceOf.at(TOKEN)(owner));
    expectTypeOf(Call.all(calls)).toEqualTypeOf<
      Effect.Effect<ReadonlyArray<bigint>, ReadError, Transport.Transport>
    >();
  });

  it("fails with the errors every call declares", () => {
    const read = Call.all([symbol.at(TOKEN)(), ownerOf.at(TOKEN)(1n)]);
    expectTypeOf<Effect.Error<typeof read>>().toEqualTypeOf<NonexistentToken | ReadError>();
    const named = Call.all({ owner: ownerOf.at(TOKEN)(1n), symbol: symbol.at(TOKEN)() });
    expectTypeOf<Effect.Error<typeof named>>().toEqualTypeOf<NonexistentToken | ReadError>();
  });

  it("gives each call its own outcome in mode result, and fails only with the node's failures", () => {
    const read = Call.all([symbol.at(TOKEN)(), ownerOf.at(TOKEN)(1n)], { mode: "result" });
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
      [1n, 2n].map((id) => ownerOf.at(TOKEN)(id)),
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
    expectTypeOf(Call.all([symbol.at(TOKEN)()], options)).toEqualTypeOf<
      Effect.Effect<readonly [string], ReadError, Transport.Transport>
    >();
    // @ts-expect-error a write is sent, not read
    void (() => Call.all([transfer.at(TOKEN)(user, 1n)]));
    // @ts-expect-error nor in a record
    void (() => Call.all({ sent: transfer.at(TOKEN)(user, 1n) }));
    // @ts-expect-error the only mode there is to name is "result"
    void (() => Call.all([symbol.at(TOKEN)()], { mode: "settled" }));
  });
});

describe("the types of the state of the chain", () => {
  it("each is a view of what it reads, with no error of its own", () => {
    expectTypeOf(Call.blockNumber).toEqualTypeOf<Call.View<bigint>>();
    expectTypeOf(Call.timestamp).toEqualTypeOf<Call.View<bigint>>();
    expectTypeOf(Call.chainId).toEqualTypeOf<Call.View<number>>();
    expectTypeOf(Call.baseFee).toEqualTypeOf<Call.View<bigint>>();
    expectTypeOf(Call.gasLimit).toEqualTypeOf<Call.View<bigint>>();
    expectTypeOf(Call.balance).toEqualTypeOf<(account: Address.Address) => Call.View<bigint>>();
    expectTypeOf(Call.blockHash).toEqualTypeOf<(block: bigint) => Call.View<Hash.Hash>>();
    expectTypeOf<Effect.Error<typeof Call.blockNumber>>().toEqualTypeOf<ReadError>();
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
