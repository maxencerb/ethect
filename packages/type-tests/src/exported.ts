/**
 * One of each thing a program defines with this library or gets from it, exported. A project
 * that publishes its declarations (`declaration: true`: a library, or a package of a monorepo
 * built with `composite`) has to be able to name the type of everything it exports, through
 * the entry points of the package alone. `tsconfig.declarations.json` compiles this file that
 * way: a type that is only reachable inside the package fails it, with TS2883 or TS4023.
 *
 * Nothing here is annotated: the inferred type is what is being checked.
 *
 * TypeScript names a type in a declaration through what the file imports. So this file imports
 * the namespace of every type its exports mention, also where it does not write the name
 * itself: `AbiError` for what encoding fails with, `Revert` for what a revert decodes to.
 */
import {
  Abi,
  type AbiError,
  type Address,
  Block,
  Call,
  Contract,
  type Eip1193,
  Err,
  Ev,
  Fn,
  type Hex,
  type Revert,
  Signer,
  Transport,
  type _,
} from "@ethect/core";
import type { Log } from "@ethect/core/rpc";
import { Effect, type Redacted, Schema, SchemaGetter } from "effect";

declare const VAULT: Address.Address;
declare const user: Address.Address;
declare const data: Hex.Hex;
declare const logs: ReadonlyArray<Log.Log>;
declare const key: Redacted.Redacted<string>;
declare const provider: Eip1193.Provider;

// --- Abi: the types -----------------------------------------------------------
export const address = Abi.address;
export const bool = Abi.bool;
export const text = Abi.string;
export const bytes = Abi.bytes;
export const word = Abi.bytes32;
export const small = Abi.uint8;
export const amount = Abi.uint256;
export const tick = Abi.int24;

export const amounts = Abi.array(Abi.uint256);
export const pair = Abi.array(Abi.address, 2);
export const reserves = Abi.tuple([Abi.uint112, Abi.uint112, Abi.uint32]);
export const MarketParams = Abi.struct({
  loanToken: Abi.address,
  oracle: Abi.address,
  lltv: Abi.uint256,
});
export const Book = Abi.struct({
  market: MarketParams,
  orders: Abi.array(Abi.tuple([Abi.bool, Abi.int24])),
});

export class Position extends Abi.Class<Position>("Position")({
  supplyShares: Abi.uint256,
  collateral: Abi.uint128,
}) {
  get isEmpty(): boolean {
    return this.supplyShares === 0n && this.collateral === 0n;
  }
}
export const positions = Abi.array(Position);

// a type of one's own: a brand, and a transformation
export const Usdc = Abi.uint256.pipe(Schema.brand("Usdc"));
export const Label = Abi.string.pipe(Schema.brand("Label"));
export const Seconds = Abi.uint48.pipe(
  Schema.decodeTo(Schema.BigInt, {
    decode: SchemaGetter.transform(BigInt),
    encode: SchemaGetter.transform(Number),
  }),
);
export const Payment = Abi.struct({ to: Abi.address, amount: Usdc });

// indexed: a value, a reference type, a type of one's own
export const indexedOwner = Abi.indexed(Abi.address);
export const indexedName = Abi.indexed(Abi.string);
export const indexedIds = Abi.indexed(Abi.array(Abi.uint256));
export const indexedLabel = Abi.indexed(Label, "hash");
export const indexedUsdc = Abi.indexed(Usdc);

// encoding and decoding
export const encoded = Abi.encode(MarketParams, { loanToken: user, oracle: user, lltv: 1n });
export const decoded = Abi.decode(Position, data);
export const several = Abi.decode([Abi.uint256, Abi.string, Position], data);

// --- errors and events --------------------------------------------------------
export class ExceededMaxDeposit extends Err.make("ERC4626ExceededMaxDeposit", {
  receiver: Abi.address,
  assets: Abi.uint256,
  max: Abi.uint256,
}) {}
export class NonexistentToken extends Err.make("ERC721NonexistentToken", {
  tokenId: Abi.uint256,
}) {}
// not extended: the class as `Err.make` gives it
export const Unauthorized = Err.make("Unauthorized", {});

export class Transfer extends Ev.make("Transfer", {
  from: Abi.indexed(Abi.address),
  to: Abi.indexed(Abi.address),
  value: Abi.uint256,
}) {}
export class Named extends Ev.make("Named", {
  id: Abi.indexed(Abi.uint256),
  name: Abi.indexed(Abi.string),
  label: Abi.string,
}) {}
export const Ping = Ev.make("Ping", { at: Abi.uint48 });

export const error = new ExceededMaxDeposit({ receiver: user, assets: 1n, max: 0n });
export const reverted = Err.decode([ExceededMaxDeposit, NonexistentToken], data);
export const transfers = Ev.decode(Transfer, logs);
export const mixed = Ev.decode([Transfer, Named], logs);
export const sorted = Ev.decode({ transfers: Transfer, named: Named }, logs);
export const indexedFields = Transfer.indexed;
export const signature = Transfer.signature;
export const selector = ExceededMaxDeposit.selector;

// --- functions: one of each definer, and each way to say what one returns --------
export const totalAssets = Fn.view()("totalAssets", { inputs: [], output: Abi.uint256 });
export const balanceOf = Fn.view<[owner: _]>()("balanceOf", {
  inputs: [Abi.address],
  output: Abi.uint256,
});
export const ownerOf = Fn.view<[tokenId: _]>()("ownerOf", {
  inputs: [Abi.uint256],
  output: Abi.address,
  errors: [NonexistentToken],
});
export const getReserves = Fn.view()("getReserves", {
  inputs: [],
  outputs: { reserve0: Abi.uint112, reserve1: Abi.uint112, blockTimestampLast: Abi.uint32 },
});
export const position = Fn.view<[id: _, user: _]>()("position", {
  inputs: [Abi.bytes32, Abi.address],
  output: Position,
});
export const mulDiv = Fn.pure<[x: _, y: _, d: _]>()("mulDiv", {
  inputs: [Abi.uint256, Abi.uint256, Abi.uint256],
  output: Abi.uint256,
});
export const deposit = Fn.nonpayable<[assets: _, receiver: _]>()("deposit", {
  inputs: [Abi.uint256, Abi.address],
  output: Abi.uint256,
  errors: [ExceededMaxDeposit],
});
export const supply = Fn.nonpayable<[market: _, assets: _, onBehalf: _, data: _]>()("supply", {
  inputs: [MarketParams, Abi.uint256, Abi.address, Abi.bytes],
  outputs: { assetsSupplied: Abi.uint256, sharesSupplied: Abi.uint256 },
});
export const wrap = Fn.payable()("deposit", { inputs: [] });
export const pay = Fn.payable<[to: _]>()("pay", { inputs: [Abi.address], output: Abi.bool });

// a function at an address, and the calls it builds
export const balanceAt = balanceOf.at(VAULT);
export const depositAt = deposit.at(VAULT);
export const wrapAt = wrap.at(VAULT);
export const read = balanceOf.at(VAULT)(user);
export const owner = ownerOf.at(VAULT)(1n);
export const several_ = getReserves.at(VAULT)();
export const mine = position.at(VAULT)(data, user);
export const write = deposit.at(VAULT)(100n, user);
export const supplied = supply.at(VAULT)(
  { loanToken: user, oracle: user, lltv: 1n },
  1n,
  user,
  data,
);
export const paid = wrap.at(VAULT)({ value: 1n });

export const input = Fn.encodeInput(deposit, 100n, user);
export const output = Fn.decodeOutput(position, data);

// --- a contract ---------------------------------------------------------------
export const Vault = Contract.make({
  totalAssets,
  balanceOf,
  getReserves,
  position,
  deposit,
  supply,
  wrap,
  Transfer,
  Named,
  ExceededMaxDeposit,
  NonexistentToken,
});
export const vault = Vault.at(VAULT);
export const vaultRead = vault.balanceOf(user);
export const vaultWrite = vault.deposit(100n, user);
export const vaultFn = Vault.fn.deposit;
export const vaultEvent = Vault.ev.Transfer;
export const vaultError = Vault.err.ExceededMaxDeposit;

// --- calls --------------------------------------------------------------------
export const raw = Call.make({ to: VAULT, data, value: 1n });
export const encodedCall = Call.encode(write);
export const callKey = Call.key(read);
export const past = Call.read(owner, { block: 19_000_000n, from: user });
export const pinned = owner.pipe(Call.withBlock("finalized"));
export const caught = owner.pipe(
  Effect.catchTag("ERC721NonexistentToken", (failure) => Effect.succeed(failure.tokenId)),
);
export const errors = Err.of([write, owner, paid]);
export const reader = Call.direct;
export const program = Effect.gen(function* () {
  const balance = yield* vault.balanceOf(user);
  const { reserve0 } = yield* vault.getReserves();
  return { balance, reserve0, call: vault.deposit(balance, user) };
});

// --- what a program is run with --------------------------------------------------
export const http = Transport.http("https://rpc.example");
export const chains = Transport.chains({
  1: Transport.http("https://mainnet.example"),
  8453: Transport.http("https://base.example"),
});
export const onBase = read.pipe(Transport.on(8453));
export const local = Signer.privateKey(key);
export const wallet = Signer.wallet(provider);
export const both = Signer.all(Signer.privateKey(key), Signer.wallet(provider));
export const account = Signer.address;
export const signed = Signer.signMessage("hello");
export const heads = Block.watch;
