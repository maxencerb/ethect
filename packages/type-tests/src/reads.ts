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
    Effect.Effect<readonly [string, bigint, bigint], ReadError, Transport.Transport | Call.Reader>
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

// a value of a record may be a list, of a known length or not
const lists = Call.all({
  symbol: { to: TOKEN, data: symbol() },
  balances: holders.map((holder) => ({ to: TOKEN, data: balanceOf(holder) })),
  pair: [{ to: TOKEN, data: ownerOf(1n) }, Call.blockNumber],
});
expectType<
  Same<
    Effect.Success<typeof lists>,
    {
      readonly symbol: string;
      readonly balances: ReadonlyArray<bigint>;
      readonly pair: readonly [Address.Address, bigint];
    }
  >
>();
expectType<Same<Effect.Error<typeof lists>, NonexistentToken | ReadError>>();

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
      Transport.Transport | Call.Reader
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

// each is a read: run alone, or beside others in one eth_call
export const head: Effect.Effect<bigint, ReadError, Transport.Transport | Call.Reader> =
  Call.blockNumber;
// @ts-expect-error a read needs the reader: the transport alone does not run it
export const noReader: Effect.Effect<bigint, ReadError, Transport.Transport> = Call.blockNumber;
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
expectType<Same<typeof tuned, Layer.Layer<Call.Reader>>>();
// no batching: each read is a request of its own
expectType<Same<typeof Call.direct, Layer.Layer<Call.Reader>>>();
export const placed = Call.batching({ multicall: "deployless" });
export const elsewhere = Call.batching({ multicall: TOKEN });
// the layer gives the reader: what is left is the transport
const provided = tuple.pipe(Effect.provide(tuned));
expectType<Same<Effect.Services<typeof provided>, Transport.Transport>>();
// @ts-expect-error batching is tuned, or left out with Call.direct
export const notOn = () => Call.batching(true);
// @ts-expect-error Call.batching(false) is Call.direct
export const off = () => Call.batching(false);

// --- a reader of one's own ------------------------------------------------------
declare const ask: (
  request: Call.Request,
) => Effect.Effect<Hex.Hex, Transport.Error, Transport.Transport>;
// `callMany` is optional: a reader without it is given the calls of `Call.all` one by one
export const how: Call.How = { call: ask };
const counting = Call.reader({ call: (request) => ask(request) });
expectType<Same<typeof counting, Layer.Layer<Call.Reader>>>();
// what is read on it needs the transport alone
const unbatched = tuple.pipe(Effect.provide(Call.direct));
expectType<Same<Effect.Services<typeof unbatched>, Transport.Transport>>();

// --- What a read is refused with ---------------------------------------------------

const label = symbol()
  .at(TOKEN)
  .pipe(Effect.catchTag(Call.contractTags, () => Effect.succeed("?")));
// the node is what is left to fail
expectType<Same<Effect.Error<typeof label>, Transport.Error>>();

const owner = ownerOf(1n)
  .at(TOKEN)
  .pipe(Effect.catchTag(Call.contractTags, () => Effect.succeed(undefined)));
// an error the function declares stays until it is named
expectType<Same<Effect.Error<typeof owner>, NonexistentToken | Transport.Error>>();

const none = ownerOf(1n)
  .at(TOKEN)
  .pipe(
    Effect.catchTag([...Call.contractTags, "ERC721NonexistentToken"], () =>
      Effect.succeed(undefined),
    ),
  );
expectType<Same<Effect.Error<typeof none>, Transport.Error>>();

// `message` is the error in words: a field of that name is one when it is a text
class Refused extends Err.make("Refused", { message: Abi.string }) {}
class Wrapped extends Err.make("Wrapped", { message: Abi.bytes }) {}
expectType<Same<Refused["message"], string>>();
expectType<Same<Wrapped["message"], string>>();
expectType<Same<Wrapped["message_"], Hex.Hex>>();
class Both extends Err.make("Both", { message: Abi.bytes, message_: Abi.uint256 }) {}
expectType<Same<Both["message__"], Hex.Hex>>();
expectType<Same<Both["message_"], bigint>>();
// @ts-expect-error: a text is not renamed
export type NotRenamed = Refused["message_"];
