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
import { type Brand, type Cause, Effect, Schema } from "effect";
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
expectType<Same<Parameters<typeof deposit>, [assets: bigint, receiver: Address.Address]>>();
expectType<Same<Parameters<typeof getReserves>, []>>();

// a function gives its data, and the address is the call's: a read is an effect
const withdrawData = maxWithdraw(user);
expectType<Same<typeof withdrawData, Fn.Data<bigint, never, "view">>>();
const read = withdrawData.at(VAULT);
expectType<Same<typeof read, Call.Read<bigint>>>();
export const asEffect: Effect.Effect<bigint, ReadError, Transport.Transport | Call.Reader> = read;
const byHand = { to: VAULT, data: withdrawData };
// @ts-expect-error the data at an address written by hand is data: it is no effect
export const notAnEffect: Effect.Effect<unknown, unknown, unknown> = byHand;
const write = deposit(100n, user).at(VAULT);
expectType<Same<typeof write, Call.Write<bigint, ExceededMaxDeposit>>>();
expectType<Same<typeof write.data, Fn.Data<bigint, ExceededMaxDeposit, "nonpayable">>>();
// @ts-expect-error a write is sent, not run: it is no effect
export const notRead: Effect.Effect<unknown, unknown, unknown> = write;

// a read fails with the errors of its function, and with what any read fails with
const owner = ownerOf(42n).at(VAULT);
expectType<Same<Effect.Error<typeof owner>, NonexistentToken | ReadError>>();
expectType<Same<Effect.Success<typeof owner>, Address.Address>>();
const caught = owner.pipe(
  Effect.catchTag("ERC721NonexistentToken", (error) => Effect.succeed(error.tokenId)),
);
expectType<Same<Effect.Success<typeof caught>, Address.Address | bigint>>();
expectType<Same<Effect.Error<typeof caught>, ReadError>>();

// a value goes with the data of a payable function, with raw bytes, or alone
export const paid: Call.Call = { to: VAULT, data: wrap(), value: 10n ** 18n };
export const unpaid: Call.Call = { to: VAULT, data: wrap() };
export const rawPaid: Call.Call = { to: VAULT, data, value: 1n };
export const etherAlone: Call.Call = { to: VAULT, value: 1n };
// @ts-expect-error a function that is not payable takes no value
export const notPayable: Call.Call = { to: VAULT, data: deposit(100n, user), value: 1n };
// @ts-expect-error an amount is a bigint
export const notAnAmount = () => deposit(100, user);
// @ts-expect-error the names are one for each input
export const misnamed = Fn.view<[owner: _, spender: _]>()("balanceOf", { inputs: [Abi.address] });

// several returned values are an object of them, and a struct is its class
const reserves = getReserves().at(VAULT);
expectType<
  Same<
    Effect.Success<typeof reserves>,
    { readonly reserve0: bigint; readonly reserve1: bigint; readonly blockTimestampLast: number }
  >
>();
const mine = position(data, user);
expectType<Same<typeof mine, Fn.Data<Position, never, "view">>>();

// encoding and decoding by hand
const input = Fn.encode(deposit(100n, user));
expectType<Same<typeof input, Effect.Effect<Hex.Hex, AbiError.AbiError>>>();
const output = Fn.decode(position, data);
expectType<Same<typeof output, Effect.Effect<Position, AbiError.AbiError>>>();
export const answered = (held: Position) => Fn.encodeOutput(position, held);
expectType<Same<ReturnType<typeof answered>, Effect.Effect<Hex.Hex, AbiError.AbiError>>>();
// @ts-expect-error the value is the one the function returns
export const wrongOutput = () => Fn.encodeOutput(position, 1n);
// @ts-expect-error the arguments are those of the function
export const tooFew = () => deposit(100n);

// calldata read back: one call for each function, told apart by its name
const called = Fn.decodeCall([deposit, ownerOf, wrap], data);
expectType<
  Same<
    typeof called,
    Effect.Effect<
      Fn.Called<typeof deposit> | Fn.Called<typeof ownerOf> | Fn.Called<typeof wrap>,
      AbiError.AbiError
    >
  >
>();
export const received = Effect.map(called, (call) => {
  if (call.name === "ownerOf") {
    expectType<Same<typeof call.args, [tokenId: bigint]>>();
    return call.fn(...call.args);
  }
  return undefined;
});
// a list built at run time: any function, and still a typed failure
declare const functions: ReadonlyArray<Fn.Any>;
const anyCalled = Fn.decodeCall(functions, data);
expectType<Same<Effect.Error<typeof anyCalled>, AbiError.AbiError>>();
// @ts-expect-error an event is no function
export const notCalled = () => Fn.decodeCall([Transfer], data);

// a definition is told apart by what it is
declare const anything: Contract.Definition;
export const selector = Fn.is(anything) ? anything.selector : undefined;
expectType<Same<typeof selector, Hex.Hex | undefined>>();
export const emitted = Ev.is(anything) ? Ev.decode(anything, logs) : [];
export const thrown = Err.is(anything) ? Err.decode([anything], data) : undefined;
// @ts-expect-error a name that several functions share has no selector
export const noSelector = () => anything.selector;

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

expectType<Same<keyof Contract.Functions<typeof Vault>, "deposit" | "maxWithdraw" | "wrap">>();
expectType<
  Same<
    Contract.Events<typeof Vault>,
    { readonly Deposit: typeof Deposit; readonly Transfer: typeof Transfer }
  >
>();
expectType<
  Same<keyof Contract.Errors<typeof Vault>, "ExceededMaxDeposit" | "ExceededMaxWithdraw">
>();
expectType<Same<typeof Vault.Transfer, typeof Transfer>>();

// the errors of a contract are failures of every one of its functions
const withdrawable = Vault.maxWithdraw(user);
expectType<Same<typeof withdrawable, Fn.Data<bigint, VaultError, "view">>>();
const deposited = { to: VAULT, data: Vault.deposit(100n, user) };
expectType<Same<typeof deposited.data, Fn.Data<bigint, VaultError, "nonpayable">>>();
// and of the contract at an address
const withdrawn = Vault(VAULT).maxWithdraw(user);
expectType<Same<Effect.Error<typeof withdrawn>, VaultError | ReadError>>();
expectType<Same<Parameters<typeof Vault.deposit>, [assets: bigint, receiver: Address.Address]>>();
expectType<Same<Parameters<typeof Vault.wrap>, []>>();
expectType<Same<typeof Vault.deposit.name, "deposit">>();
// the function alone fails with its own errors
expectType<Same<ReturnType<typeof deposit>, Fn.Data<bigint, ExceededMaxDeposit, "nonpayable">>>();
// @ts-expect-error a contract has the functions it was given
export const missing = () => Vault.withdraw(1n);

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
/** What a function returns. `Same` refuses `any`, where two data that differ by it are assignable. */
type Returned<D> = D extends Fn.Data<infer A, any, any> ? A : never;
const minted = Token.mint(user, 1n);
expectType<Same<Returned<typeof minted>, void>>();
expectType<Same<typeof minted, Fn.Data<void, ExceededMaxDeposit, "nonpayable">>>();
const wrapped = Token.wrap();
expectType<Same<Returned<typeof wrapped>, void>>();
const synced = Token(VAULT).sync();
expectType<Same<Effect.Success<typeof synced>, void>>();
const payment = Token.pay(user);
expectType<Same<Returned<typeof payment>, boolean>>();
const pooled = Token(VAULT).getReserves();
expectType<
  Same<Effect.Success<typeof pooled>, { readonly reserve0: bigint; readonly reserve1: bigint }>
>();
const supplied = Token.supply(1n);
expectType<Same<Returned<typeof supplied>, { readonly assets: bigint; readonly shares: bigint }>>();
expectType<Same<Returned<ReturnType<typeof Token.mint>>, void>>();
// defined first and given by name, a payable function that returns nothing is the same
const unpaidThrough = Vault.wrap();
expectType<Same<Returned<typeof unpaidThrough>, void>>();

// --- a contract, however it was made ------------------------------------------
// A function that takes a `Contract.Any` takes one written by hand, one parsed from signatures
// and one read from a JSON ABI. A parsed one can hold a name that several functions share: it
// is no function of its own, and it gives data as a function does.
export const namesOf = (contract: Contract.Any) => Object.keys(contract);
const functionsOf = <const C extends Contract.Any>(contract: C): Contract.Functions<C> => contract;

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

export const names = [namesOf(Vault), namesOf(Parsed), namesOf(Read), namesOf(Loose)];
const parsedFunctions = functionsOf(Parsed);
expectType<
  Same<
    keyof typeof parsedFunctions,
    | "ownerOf"
    | "safeTransferFrom"
    | "safeTransferFrom(address,address,uint256)"
    | "safeTransferFrom(address,address,uint256,bytes)"
  >
>();
expectType<Same<keyof typeof Parsed, keyof typeof parsedFunctions | "ERC721NonexistentToken">>();

// the name two functions share takes each of their argument lists, and each is under its signature
type Transfers =
  | [Address.Address, Address.Address, bigint]
  | [Address.Address, Address.Address, bigint, Hex.Hex];
expectType<Same<Parameters<typeof Parsed.safeTransferFrom>, Transfers>>();
expectType<Same<Parameters<typeof Read.safeTransferFrom>, Transfers>>();
expectType<Same<Returned<ReturnType<typeof Parsed.safeTransferFrom>>, void>>();
expectType<Same<Returned<ReturnType<typeof Parsed.ownerOf>>, Address.Address>>();
expectType<
  Same<
    Parameters<(typeof Read)["safeTransferFrom(address,address,uint256,bytes)"]>,
    [Address.Address, Address.Address, bigint, Hex.Hex]
  >
>();
// the name itself is no function: it has no signature of its own
expectType<Same<typeof Parsed.safeTransferFrom.signature, undefined>>();
// @ts-expect-error neither of the two argument lists
export const tooFewToTransfer = () => Parsed.safeTransferFrom(user, user);

// --- errors -------------------------------------------------------------------
const error = new ExceededMaxDeposit({ receiver: user, assets: 1n, max: 0n });
expectType<Same<typeof error._tag, "ERC4626ExceededMaxDeposit">>();
expectType<Same<typeof error.max, bigint>>();
expectType<Same<typeof error.message, string>>();
export const yieldable: Cause.YieldableError = error;
const revertData = Err.encode(error);
expectType<Same<typeof revertData, Effect.Effect<Hex.Hex, AbiError.AbiError>>>();
// what is decoded is encoded again, a plain revert included
export const again = () => Err.encode(Err.decode([ExceededMaxDeposit, NonexistentToken], data));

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
// the log of an event, from a decoded one or from its fields: where it is, is not asked for
export const emittedAgain = (event: Transfer) => Ev.encode(Transfer, event);
expectType<
  Same<
    ReturnType<typeof emittedAgain>,
    Effect.Effect<
      { readonly topics: ReadonlyArray<Hex.Hex>; readonly data: Hex.Hex },
      AbiError.AbiError
    >
  >
>();
// @ts-expect-error a field is missing
export const partialEvent = () => Ev.encode(Transfer, { from: user });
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
// the types of its indexed fields, which encode what a filter is given
expectType<
  Same<
    typeof Transfer.indexed,
    {
      readonly from: Abi.Indexed<Address.Address>;
      readonly to: Abi.Indexed<Address.Address>;
    }
  >
>();

// an indexed field that Solidity stores as its hash is the hash, and its type says so
const Alias = Abi.string.pipe(Abi.schema, Schema.brand("Alias"), Abi.fromSchema);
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
      readonly id: Abi.Indexed<bigint>;
      readonly name: Abi.Indexed<Hex.Hex>;
      readonly path: Abi.Indexed<Hex.Hex>;
      readonly alias: Abi.Indexed<Hex.Hex>;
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
expectType<Same<typeof unmarked, Abi.Indexed<string & Brand.Brand<"Alias">>>>();

// an event and an error say what a node knows them by
expectType<Same<typeof Transfer.signature, string>>();
expectType<Same<typeof Transfer.topic, Hex.Hex>>();
expectType<Same<typeof ExceededMaxDeposit.signature, string>>();
expectType<Same<typeof ExceededMaxDeposit.selector, Hex.Hex>>();

// --- calls --------------------------------------------------------------------
const raw = { to: VAULT, data, value: 1n };
const rawRead = Call.raw({ to: VAULT, data });
expectType<Same<typeof rawRead, Call.RawRead>>();
expectType<Same<Effect.Success<typeof rawRead>, Hex.Hex>>();
expectType<Same<Effect.Error<typeof rawRead>, ReadError>>();
expectType<Same<Effect.Services<typeof rawRead>, Transport.Transport | Call.Reader>>();
const encoded = Call.encode(deposited);
expectType<Same<typeof encoded, Effect.Effect<Call.Encoded, AbiError.AbiError>>>();
const encodedRaw = Call.encode(raw);
expectType<Same<typeof encodedRaw, Effect.Effect<Call.Encoded, AbiError.AbiError>>>();
expectType<Same<ReturnType<typeof Call.key>, string>>();
// the options of a read are piped, each by its word
const past = owner.pipe(Call.block(19_000_000n), Call.from(user));
expectType<
  Same<
    typeof past,
    Effect.Effect<Address.Address, NonexistentToken | ReadError, Transport.Transport | Call.Reader>
  >
>();
const pinned = owner.pipe(Call.block("finalized"));
expectType<Same<typeof pinned, typeof past>>();
// @ts-expect-error gas is a bigint
export const notGas = () => owner.pipe(Call.gas(1));
