/** Several reads as one, the state of the chain as calls, and how batching is tuned. */
import {
  Abi,
  type AbiError,
  type Address,
  Call,
  Err,
  Fn,
  type Hash,
  type Hex,
  type Revert,
  type Transport,
  type _,
} from "@ethect/core";
import { Effect, type Layer, type Result } from "effect";
import { expectType, type Same } from "./assert.js";

declare const TOKEN: Address.Address;
declare const user: Address.Address;
declare const holders: ReadonlyArray<Address.Address>;

/** What any read can fail with, beyond the errors of its function. */
type ReadError = Revert.Revert | AbiError.AbiError | Transport.Error;

class NonexistentToken extends Err.make("ERC721NonexistentToken", { tokenId: Abi.uint256 }) {}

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

// --- Call.all -------------------------------------------------------------------
// a tuple gives a tuple
const tuple = Call.all([
  { to: TOKEN, data: symbol() },
  { to: TOKEN, data: balanceOf(user) },
  Call.blockNumber,
]);
expectType<
  Same<
    typeof tuple,
    Effect.Effect<readonly [string, bigint, bigint], ReadError, Transport.Transport>
  >
>();

// a record gives a record
const record = Call.all({
  symbol: { to: TOKEN, data: symbol() },
  balance: { to: TOKEN, data: balanceOf(user) },
});
expectType<
  Same<Effect.Success<typeof record>, { readonly symbol: string; readonly balance: bigint }>
>();
expectType<Same<Effect.Error<typeof record>, ReadError>>();

// an array gives an array
const array = Call.all(holders.map((holder) => ({ to: TOKEN, data: balanceOf(holder) })));
expectType<Same<Effect.Success<typeof array>, ReadonlyArray<bigint>>>();

// the errors the calls declare are failures of the whole, caught by tag
const owned = Call.all([
  { to: TOKEN, data: symbol() },
  { to: TOKEN, data: ownerOf(1n) },
]);
expectType<Same<Effect.Error<typeof owned>, NonexistentToken | ReadError>>();
const caught = owned.pipe(
  Effect.catchTag("ERC721NonexistentToken", (error) => Effect.succeed(error.tokenId)),
);
expectType<Same<Effect.Error<typeof caught>, ReadError>>();

// mode "result": each call has its own outcome, and only the node fails the whole
const outcomes = Call.all(
  [
    { to: TOKEN, data: symbol() },
    { to: TOKEN, data: ownerOf(1n) },
  ],
  { mode: "result" },
);
expectType<
  Same<
    typeof outcomes,
    Effect.Effect<
      readonly [
        Result.Result<string, Revert.Revert | AbiError.AbiError>,
        Result.Result<Address.Address, NonexistentToken | Revert.Revert | AbiError.AbiError>,
      ],
      Transport.Error,
      Transport.Transport
    >
  >
>();

// raw bytes are read as bytes, beside the rest
declare const data: Hex.Hex;
const mixed = Call.all([{ to: TOKEN, data: symbol() }, { to: TOKEN, data }, Call.blockNumber]);
expectType<Same<Effect.Success<typeof mixed>, readonly [string, Hex.Hex, bigint]>>();
const rawOutcomes = Call.all([{ to: TOKEN, data }], { mode: "result" });
expectType<
  Same<
    Effect.Success<typeof rawOutcomes>,
    readonly [Result.Result<Hex.Hex, Revert.Revert | AbiError.AbiError>]
  >
>();

// the options of a read apply to every call
export const past = Call.all([{ to: TOKEN, data: symbol() }], { block: 19_000_000n });
export const asSender = Call.all({ balance: { to: TOKEN, data: balanceOf(user) } }, { from: user });
// @ts-expect-error a write is sent, not read
export const notRead = () => Call.all([{ to: TOKEN, data: transfer(user, 1n) }]);
// @ts-expect-error the only mode there is to name is "result"
export const noSuchMode = () => Call.all([{ to: TOKEN, data: symbol() }], { mode: "settled" });

// --- the state of the chain -----------------------------------------------------
expectType<Same<typeof Call.blockNumber, Call.Read<bigint>>>();
expectType<Same<typeof Call.timestamp, Call.Read<bigint>>>();
expectType<Same<typeof Call.chainId, Call.Read<number>>>();
expectType<Same<typeof Call.baseFee, Call.Read<bigint>>>();
expectType<Same<typeof Call.gasLimit, Call.Read<bigint>>>();
expectType<Same<typeof Call.balance, (account: Address.Address) => Call.Read<bigint>>>();
expectType<Same<typeof Call.blockHash, (block: bigint) => Call.Read<Hash.Hash>>>();

// each is a call: read alone, or beside others in one eth_call
export const head: Effect.Effect<bigint, ReadError, Transport.Transport> = Call.read(
  Call.blockNumber,
);
// @ts-expect-error a call is data: it is no effect
export const notAnEffect: Effect.Effect<bigint, ReadError, Transport.Transport> = Call.blockNumber;
const state = Call.all({ block: Call.blockNumber, chain: Call.chainId, ether: Call.balance(user) });
expectType<
  Same<
    Effect.Success<typeof state>,
    { readonly block: bigint; readonly chain: number; readonly ether: bigint }
  >
>();
// @ts-expect-error a balance is of an address
export const notAnAccount = () => Call.balance("vitalik.eth");

// --- Call.batching --------------------------------------------------------------
const tuned = Call.batching({ window: "20 millis", maxCalls: 200, maxBytes: 64 * 1024 });
expectType<Same<typeof tuned, Layer.Layer<never>>>();
export const off: Layer.Layer<never> = Call.batching(false);
export const placed = Call.batching({ multicall: "deployless" });
export const elsewhere = Call.batching({ multicall: TOKEN });
// a program reads the same with it: the layer provides no service a read asks for
const provided = tuple.pipe(Effect.provide(tuned));
expectType<Same<Effect.Services<typeof provided>, Transport.Transport>>();
// @ts-expect-error on is the default: batching is tuned, or turned off
export const notOn = () => Call.batching(true);

// --- a reader of one's own ------------------------------------------------------
// `callMany` is optional: a reader without it is given the calls of `Call.all` one by one
export const counting: Call.Reader = { call: (request) => Call.direct.call(request) };
export const unbatched = Effect.provideService(tuple, Call.Reader, Call.direct);
