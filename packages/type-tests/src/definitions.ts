/** Functions, errors, events and contracts defined by hand, and the calls they build. */
import {
  Abi,
  type AbiError,
  type Address,
  Call,
  Contract,
  Err,
  Ev,
  Fn,
  type Hex,
  type Revert,
  type Transport,
  type _,
} from "@ethect/core";
import type { Log } from "@ethect/core/rpc";
import { type Cause, Effect, Schema } from "effect";
import { expectType, type Same } from "./assert.js";

declare const VAULT: Address.Address;
declare const user: Address.Address;
declare const logs: ReadonlyArray<Log.Log>;
declare const data: Hex.Hex;

/** What any read can fail with, beyond the errors of its function. */
type ReadError = Revert.Revert | AbiError.AbiError | Transport.Error;

// --- definitions --------------------------------------------------------------
export class ExceededMaxDeposit extends Err.make("ERC4626ExceededMaxDeposit", {
  receiver: Abi.address,
  assets: Abi.uint256,
  max: Abi.uint256,
}) {}

export class NonexistentToken extends Err.make("ERC721NonexistentToken", {
  tokenId: Abi.uint256,
}) {}

export class Transfer extends Ev.make("Transfer", {
  from: Abi.indexed(Abi.address),
  to: Abi.indexed(Abi.address),
  value: Abi.uint256,
}) {}

export class Deposit extends Ev.make("Deposit", {
  sender: Abi.indexed(Abi.address),
  owner: Abi.indexed(Abi.address),
  assets: Abi.uint256,
  shares: Abi.uint256,
}) {}

export class Position extends Abi.Class<Position>("Position")({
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

// --- a function ---------------------------------------------------------------
expectType<Same<typeof deposit.name, "deposit">>();
expectType<Same<typeof deposit.selector, Hex.Hex>>();
expectType<Same<typeof deposit.mutability, "nonpayable">>();
type DepositArgs = Parameters<ReturnType<typeof deposit.at>>;
expectType<Same<DepositArgs, [assets: bigint, receiver: Address.Address]>>();
expectType<Same<Parameters<ReturnType<typeof getReserves.at>>, []>>();

// a call of a view is an effect, and a write is not
const read = maxWithdraw.at(VAULT)(user);
expectType<Same<typeof read, Call.View<bigint, never>>>();
export const asEffect: Effect.Effect<bigint, ReadError, Transport.Transport> = read;
const write = deposit.at(VAULT)(100n, user);
expectType<Same<typeof write, Call.Call<bigint, ExceededMaxDeposit>>>();
// @ts-expect-error a write is sent, not read: it is no effect
export const notAnEffect: Effect.Effect<unknown, unknown, unknown> = write;
// @ts-expect-error and `Call.read` does not take it
export const notRead = () => Call.read(write);

// a call fails with the errors of its function, and with what any read fails with
const owner = ownerOf.at(VAULT)(42n);
expectType<Same<Effect.Error<typeof owner>, NonexistentToken | ReadError>>();
expectType<Same<Effect.Success<typeof owner>, Address.Address>>();
const caught = owner.pipe(
  Effect.catchTag("ERC721NonexistentToken", (error) => Effect.succeed(error.tokenId)),
);
expectType<Same<Effect.Success<typeof caught>, Address.Address | bigint>>();
expectType<Same<Effect.Error<typeof caught>, ReadError>>();

// only a payable function takes a value
export const paid = wrap.at(VAULT)({ value: 10n ** 18n });
export const unpaid = wrap.at(VAULT)();
// @ts-expect-error a function that is not payable takes no value
export const notPayable = () => deposit.at(VAULT)(100n, user, { value: 1n });
// @ts-expect-error an amount is a bigint
export const notAnAmount = () => deposit.at(VAULT)(100, user);
// @ts-expect-error the names are one for each input
export const misnamed = Fn.view<[owner: _, spender: _]>()("balanceOf", { inputs: [Abi.address] });

// several returned values are an object of them, and a struct is its class
const reserves = getReserves.at(VAULT)();
expectType<
  Same<
    Effect.Success<typeof reserves>,
    { readonly reserve0: bigint; readonly reserve1: bigint; readonly blockTimestampLast: number }
  >
>();
const mine = position.at(VAULT)(data, user);
expectType<Same<typeof mine, Call.View<Position, never>>>();

// encoding and decoding by hand
const input = Fn.encodeInput(deposit, 100n, user);
expectType<Same<typeof input, Effect.Effect<Hex.Hex, AbiError.AbiError>>>();
const output = Fn.decodeOutput(position, data);
expectType<Same<typeof output, Effect.Effect<Position, AbiError.AbiError>>>();
// @ts-expect-error the arguments are those of the function
export const tooFew = () => Fn.encodeInput(deposit, 100n);

// --- a contract ---------------------------------------------------------------
export class ExceededMaxWithdraw extends Err.make("ERC4626ExceededMaxWithdraw", {
  owner: Abi.address,
  assets: Abi.uint256,
  max: Abi.uint256,
}) {}

export const Vault = Contract.make({
  deposit,
  maxWithdraw,
  wrap,
  Deposit,
  Transfer,
  ExceededMaxDeposit,
  ExceededMaxWithdraw,
});
type VaultError = ExceededMaxDeposit | ExceededMaxWithdraw;

expectType<Same<keyof typeof Vault.fn, "deposit" | "maxWithdraw" | "wrap">>();
expectType<
  Same<typeof Vault.ev, { readonly Deposit: typeof Deposit; readonly Transfer: typeof Transfer }>
>();
expectType<Same<keyof typeof Vault.err, "ExceededMaxDeposit" | "ExceededMaxWithdraw">>();

// the errors of a contract are failures of every one of its functions
const vault = Vault.at(VAULT);
const withdrawable = vault.maxWithdraw(user);
expectType<Same<typeof withdrawable, Call.View<bigint, VaultError>>>();
const deposited = vault.deposit(100n, user);
expectType<Same<typeof deposited, Call.Call<bigint, VaultError>>>();
const unbound = Vault.fn.maxWithdraw.at(VAULT)(user);
expectType<Same<typeof unbound, Call.View<bigint, VaultError>>>();
expectType<Same<Parameters<typeof vault.deposit>, [assets: bigint, receiver: Address.Address]>>();
expectType<Same<Parameters<typeof vault.wrap>, [options?: Fn.Payment]>>();
// @ts-expect-error a contract has the functions it was given
export const missing = () => vault.withdraw(1n);

// A function that returns nothing returns `void`, also when it is written in the contract. An
// entry is where a type is expected, and what a function returns is never read from that type:
// it would be `any`, and so would what is typed from its calls.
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
  ExceededMaxDeposit,
});
/** What a call returns. `Same` refuses `any`, where two calls that differ by it are assignable. */
type Returned<C> = C extends Call.Call<infer A, any> ? A : never;
const token = Token.at(VAULT);
const minted = token.mint(user, 1n);
expectType<Same<Returned<typeof minted>, void>>();
expectType<Same<typeof minted, Call.Call<void, ExceededMaxDeposit>>>();
const wrapped = token.wrap({ value: 1n });
expectType<Same<Returned<typeof wrapped>, void>>();
const synced = token.sync();
expectType<Same<Effect.Success<typeof synced>, void>>();
const payment = token.pay(user, { value: 1n });
expectType<Same<Returned<typeof payment>, boolean>>();
const pooled = token.getReserves();
expectType<
  Same<Effect.Success<typeof pooled>, { readonly reserve0: bigint; readonly reserve1: bigint }>
>();
const supplied = token.supply(1n);
expectType<Same<Returned<typeof supplied>, { readonly assets: bigint; readonly shares: bigint }>>();
expectType<Same<Returned<ReturnType<ReturnType<typeof Token.fn.mint.at>>>, void>>();
// defined first and given by name, a payable function that returns nothing is the same
const unpaidThrough = vault.wrap();
expectType<Same<Returned<typeof unpaidThrough>, void>>();

// --- a contract, however it was made ------------------------------------------
// A function that takes a `Contract.Contract` takes one written by hand, one parsed from
// signatures and one read from a JSON ABI. A parsed one can hold a name that several functions
// share: it is no function, and it is bound at an address as a function is.
const bind = <Fns, Evs, Errs>(
  contract: Contract.Contract<Fns, Evs, Errs>,
  to: Address.Address,
): Contract.Bound<Fns> => contract.at(to);
export const namesOf = (contract: Contract.Contract<object, object, object>) =>
  Object.keys(contract.fn);

const Parsed = Abi.parse([
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function safeTransferFrom(address from, address to, uint256 tokenId)",
  "function safeTransferFrom(address from, address to, uint256 tokenId, bytes data)",
  "error ERC721NonexistentToken(uint256 tokenId)",
]);
const tokenId = { name: "tokenId", type: "uint256" } as const;
const sender = { name: "from", type: "address" } as const;
const receiver = { name: "to", type: "address" } as const;
const Read = Abi.fromJson([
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
    inputs: [sender, receiver, tokenId],
    outputs: [],
  },
  {
    type: "function",
    name: "safeTransferFrom",
    stateMutability: "nonpayable",
    inputs: [sender, receiver, tokenId, { name: "data", type: "bytes" }],
    outputs: [],
  },
]);
declare const loaded: ReadonlyArray<unknown>;
const Loose = Abi.fromJson(loaded);

/** A contract as the `Contract.Contract` of its three parts. */
type Parts<C extends { fn: unknown; ev: unknown; err: unknown }> = Contract.Contract<
  C["fn"],
  C["ev"],
  C["err"]
>;
expectType<Same<typeof Vault, Parts<typeof Vault>>>();
expectType<Same<typeof Parsed, Parts<typeof Parsed>>>();
expectType<Same<typeof Read, Parts<typeof Read>>>();
expectType<Same<typeof Loose, Parts<typeof Loose>>>();

const vaultBound = bind(Vault, VAULT);
expectType<Same<typeof vaultBound, ReturnType<typeof Vault.at>>>();
const parsedBound = bind(Parsed, VAULT);
expectType<Same<typeof parsedBound, ReturnType<typeof Parsed.at>>>();
const readBound = bind(Read, VAULT);
expectType<Same<typeof readBound, ReturnType<typeof Read.at>>>();
const looseBound = bind(Loose, VAULT);
expectType<Same<typeof looseBound, ReturnType<typeof Loose.at>>>();
export const names = [namesOf(Vault), namesOf(Parsed), namesOf(Read), namesOf(Loose)];

// the name two functions share takes each of their argument lists, and each is under its signature
type Transfers =
  | [Address.Address, Address.Address, bigint]
  | [Address.Address, Address.Address, bigint, Hex.Hex];
expectType<Same<Parameters<typeof parsedBound.safeTransferFrom>, Transfers>>();
expectType<Same<Parameters<typeof readBound.safeTransferFrom>, Transfers>>();
expectType<Same<Returned<ReturnType<typeof parsedBound.safeTransferFrom>>, void>>();
expectType<Same<Effect.Success<ReturnType<typeof parsedBound.ownerOf>>, Address.Address>>();
expectType<
  Same<
    Parameters<(typeof readBound)["safeTransferFrom(address,address,uint256,bytes)"]>,
    [Address.Address, Address.Address, bigint, Hex.Hex]
  >
>();
// the name itself is no function: it has no signature of its own
expectType<Same<typeof Parsed.fn.safeTransferFrom.signature, undefined>>();
// @ts-expect-error neither of the two argument lists
export const tooFewToTransfer = () => parsedBound.safeTransferFrom(user, user);

// --- errors -------------------------------------------------------------------
const error = new ExceededMaxDeposit({ receiver: user, assets: 1n, max: 0n });
expectType<Same<typeof error._tag, "ERC4626ExceededMaxDeposit">>();
expectType<Same<typeof error.max, bigint>>();
expectType<Same<typeof error.message, string>>();
export const yieldable: Cause.YieldableError = error;

const reverted = Err.decode([ExceededMaxDeposit, NonexistentToken], data);
expectType<Same<typeof reverted, ExceededMaxDeposit | NonexistentToken | Revert.Revert>>();
const declared = Err.of([deposited, owner, paid]);
expectType<
  Same<
    typeof declared,
    ReadonlyArray<Err.Declared<ExceededMaxDeposit | ExceededMaxWithdraw | NonexistentToken>>
  >
>();
// each a class and its Schema: the instances, and what a Schema of them reads
expectType<
  Same<
    InstanceType<(typeof declared)[number]>,
    ExceededMaxDeposit | ExceededMaxWithdraw | NonexistentToken
  >
>();
// @ts-expect-error a field is missing
export const partial = () => new ExceededMaxDeposit({ receiver: user, assets: 1n });

// --- events -------------------------------------------------------------------
const transfers = Ev.decode(Transfer, logs);
expectType<Same<typeof transfers, ReadonlyArray<Transfer>>>();
const mixed = Ev.decode([Transfer, Deposit], logs);
expectType<Same<typeof mixed, ReadonlyArray<Transfer | Deposit>>>();
const sorted = Ev.decode({ transfers: Transfer, deposited: Deposit }, logs);
expectType<
  Same<
    typeof sorted,
    { readonly transfers: ReadonlyArray<Transfer>; readonly deposited: ReadonlyArray<Deposit> }
  >
>();
expectType<Same<Transfer["_tag"], "Transfer">>();
expectType<Same<Transfer["value"], bigint>>();
expectType<Same<Transfer["log"], Ev.Log>>();
// the log of a decoded event is in a block: its place is never null
expectType<Same<Ev.Log["blockNumber"], bigint>>();
expectType<Same<Ev.Log["logIndex"], number>>();
expectType<Same<Ev.Log["removed"], boolean>>();
expectType<Same<Log.Log["blockNumber"], bigint | null>>();
expectType<
  Same<typeof Transfer.indexed, { readonly from: Address.Address; readonly to: Address.Address }>
>();

// an indexed field that Solidity stores as its hash is the hash, and its type says so
const Alias = Abi.string.pipe(Schema.brand("Alias"));
export class Named extends Ev.make("Named", {
  id: Abi.indexed(Abi.uint256),
  name: Abi.indexed(Abi.string),
  path: Abi.indexed(Abi.array(Abi.uint8)),
  // a type of one's own built on a string says it with the word
  alias: Abi.indexed(Alias, "hash"),
  label: Abi.string,
}) {}
expectType<Same<Named["name"], Hex.Hex>>();
expectType<Same<Named["path"], Hex.Hex>>();
expectType<Same<Named["alias"], Hex.Hex>>();
expectType<Same<Named["label"], string>>();
expectType<
  Same<
    typeof Named.indexed,
    {
      readonly id: bigint;
      readonly name: Hex.Hex;
      readonly path: Hex.Hex;
      readonly alias: Hex.Hex;
    }
  >
>();

// a type a topic cannot hold says so in its type, and indexed it is the hash
const text = Abi.string;
expectType<Same<typeof text, Abi.Reference<string>>>();
const hashedText = Abi.indexed(Abi.string);
expectType<Same<typeof hashedText, Abi.Indexed<Hex.Hex>>>();
const hashedPosition = Abi.indexed(Position);
expectType<Same<typeof hashedPosition, Abi.Indexed<Hex.Hex>>>();
const hashedList = Abi.indexed(Abi.array(Abi.address));
expectType<Same<typeof hashedList, Abi.Indexed<Hex.Hex>>>();
const kept = Abi.indexed(Abi.bytes32);
expectType<Same<typeof kept, Abi.Indexed<Hex.Hex>>>();
const keptAddress = Abi.indexed(Abi.address);
expectType<Same<typeof keptAddress, Abi.Indexed<Address.Address>>>();
// a type of one's own, without the word, is typed as its values: it fails where it is used
const unmarked = Abi.indexed(Alias);
expectType<Same<typeof unmarked.Type, typeof Alias.Type>>();

// an event and an error say what a node knows them by
expectType<Same<typeof Transfer.signature, string>>();
expectType<Same<typeof Transfer.topic, Hex.Hex>>();
expectType<Same<typeof ExceededMaxDeposit.signature, string>>();
expectType<Same<typeof ExceededMaxDeposit.selector, Hex.Hex>>();

// --- calls --------------------------------------------------------------------
const raw = Call.make({ to: VAULT, data, value: 1n });
expectType<Same<typeof raw, Call.Call<Hex.Hex, never>>>();
const encoded = Call.encode(deposited);
expectType<Same<typeof encoded, Effect.Effect<Call.Encoded, AbiError.AbiError>>>();
expectType<Same<ReturnType<typeof Call.key>, string>>();
const past = Call.read(owner, { block: 19_000_000n, from: user });
expectType<
  Same<
    typeof past,
    Effect.Effect<Address.Address, NonexistentToken | ReadError, Transport.Transport>
  >
>();
const pinned = owner.pipe(Call.withBlock("finalized"));
expectType<
  Same<
    typeof pinned,
    Effect.Effect<Address.Address, NonexistentToken | ReadError, Transport.Transport>
  >
>();
// @ts-expect-error gas is a bigint
export const notGas = () => Call.read(owner, { gas: 1 });
