/**
 * A contract at an address, and a function at an address. `Contract.make`'s and `Abi.parse`'s
 * contracts are called with an address, as the standards are; a function of no contract is put
 * at one with `.at(address)`. The examples of the design "Calls as effects", in a program that
 * emits its declarations, and a function of one's own over any address.
 */
import {
  Abi,
  type Address,
  Call,
  Contract,
  Erc20,
  Err,
  Fn,
  type Signer,
  type Transport,
  Tx,
  type _,
} from "@ethect/core";
import { balanceOf, transfer } from "@ethect/core/Erc20";
import type { Receipt } from "@ethect/core/rpc";
import { Effect } from "effect";
import { expectType, type Same } from "../assert.js";

declare const USDC: Address.Address;
declare const PAIR: Address.Address;
declare const NFT: Address.Address;
declare const me: Address.Address;
declare const friend: Address.Address;
declare const amount: bigint;

// --- a contract of one's own ---------------------------------------------------------------
export class NonexistentToken extends Err.make("ERC721NonexistentToken", {
  tokenId: Abi.uint256,
}) {}
export class Paused extends Err.make("Paused", {}) {}

// By hand, with the errors it reverts with.
export const Nft = Contract.make({
  ownerOf: Fn.view<[tokenId: _]>()("ownerOf", {
    inputs: [Abi.uint256],
    output: Abi.address,
    errors: [NonexistentToken],
  }),
  mint: Fn.payable<[to: _]>()("mint", { inputs: [Abi.address], errors: [Paused] }),
  NonexistentToken,
  Paused,
});

// From signatures.
export const Pair = Abi.parse([
  "function getReserves() view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)",
  "function swap(uint256 amount0Out, uint256 amount1Out, address to, bytes data)",
  "error InsufficientLiquidity()",
]);

export const own = Effect.gen(function* () {
  const { reserve0 } = yield* Pair(PAIR).getReserves();

  // Of a send, the declared error is the reason of TxReverted.
  const minted = yield* Nft(NFT)
    .mint(me)
    .pipe(
      Tx.value(10n ** 16n),
      Tx.send,
      Effect.catchTag("TxReverted", (error) =>
        error.reason._tag === "Paused" ? Effect.succeed(undefined) : Effect.fail(error),
      ),
    );

  // The definitions are on the contract.
  const data = yield* Fn.encode(Nft.ownerOf(1n));
  expectType<Same<typeof reserve0, bigint>>();
  expectType<Same<typeof minted, Receipt.Receipt | undefined>>();
  return { reserve0, minted, data };
});

// --- a function that is in no contract -----------------------------------------------------
const getReserves = Fn.view()("getReserves", {
  inputs: [],
  outputs: { reserve0: Abi.uint112, reserve1: Abi.uint112, blockTimestampLast: Abi.uint32 },
});
const skim = Fn.nonpayable<[to: _]>()("skim", { inputs: [Abi.address] });

export const lone = Effect.gen(function* () {
  // The data of a function, at an address: the same call as a contract's.
  const reserves = yield* getReserves().at(PAIR);
  const receipt = yield* skim(me).at(PAIR).pipe(Tx.send);

  // Options are piped the same way.
  const before = yield* getReserves().at(PAIR).pipe(Call.block(21_000_000n));

  // It goes in a list with the calls of contracts.
  const [pair, usdc] = yield* Call.all([getReserves().at(PAIR), Erc20(USDC).balanceOf(PAIR)]);

  // Without an address it is the data of a call: its bytes.
  const bytes = yield* Fn.encode(skim(me));
  expectType<Same<typeof reserves.reserve0, bigint>>();
  expectType<Same<typeof before, typeof reserves>>();
  expectType<Same<typeof pair, typeof reserves>>();
  expectType<Same<typeof usdc, bigint>>();
  expectType<Same<typeof receipt, Receipt.Receipt>>();
  return { reserves, receipt, before, pair, bytes };
});

// One function of a standard, imported alone: the program ships that definition only.
export const loneStandard = Effect.gen(function* () {
  const balance = yield* balanceOf(me).at(USDC);
  const receipt = yield* transfer(friend, amount).at(USDC).pipe(Tx.send);
  expectType<Same<typeof balance, bigint>>();
  expectType<Same<typeof receipt, Receipt.Receipt>>();
  return { balance, receipt };
});

// --- each exported on its own: none of them is `any` -------------------------------
/** A standard at an address: its functions, bound there. */
export const usdc = Erc20(USDC);
expectType<Same<typeof usdc, Contract.Bound<typeof Erc20>>>();
expectType<Same<typeof usdc.balanceOf, (owner: Address.Address) => Call.Read<bigint>>>();
expectType<
  Same<
    typeof usdc.transfer,
    (to: Address.Address, value: bigint) => Call.Write<boolean, never, "nonpayable">
  >
>();

/** A contract made by hand, and one from signatures, at an address. */
export const nft = Nft(NFT);
export const pair = Pair(PAIR);
expectType<Same<typeof nft, Contract.Bound<typeof Nft>>>();
expectType<Same<typeof pair, Contract.Bound<typeof Pair>>>();
expectType<
  Same<ReturnType<typeof nft.ownerOf>, Call.Read<Address.Address, NonexistentToken | Paused>>
>();

/** A function of no contract, at an address. */
export const atPair = getReserves().at(PAIR);
expectType<Same<typeof atPair, Call.Read<Effect.Success<typeof atPair>>>>();
export const skimmed = skim(me).at(PAIR);
expectType<Same<typeof skimmed, Call.Write<void, never, "nonpayable">>>();

/** A payable call with ether, and a call sent. */
export const minting = Nft(NFT).mint(me).pipe(Tx.value(1n));
expectType<Same<typeof minting, Call.Write<void, NonexistentToken | Paused, "payable">>>();
export const sent = Erc20(USDC).transfer(friend, amount).pipe(Tx.send);
expectType<Same<Effect.Success<typeof sent>, Receipt.Receipt>>();
expectType<Same<Effect.Error<typeof sent>, Tx.Failure<never>>>();
expectType<Same<Effect.Services<typeof sent>, Signer.Sender | Transport.Transport>>();

// --- a function of one's own over any address ----------------------------------------
/** The balance of `owner` in any token, at the last block: its declaration names public types alone. */
export const balanceAt = <A extends Address.Address>(token: A, owner: Address.Address) =>
  Erc20(token).balanceOf(owner).pipe(Call.block("latest"));

// --- a function of one's own that returns a contract at an address -------------------------
/** Any contract made at an address: its declaration names the contract it is given. */
export const madeAt = <const D extends Contract.Any>(definitions: D, to: Address.Address) =>
  Contract.make(definitions)(to);

/** A standard extended with any contract, at an address. */
export const extendedAt = <const More extends Contract.Any>(more: More, to: Address.Address) =>
  Contract.extend(Erc20, more)(to);

/** Any contract, put at an address. */
export const placedAt = <C extends Contract.Any>(contract: Contract.At<C>, to: Address.Address) =>
  contract(to);

/** The same, of contracts that are known: their declarations name what they give. */
export const pausable = Contract.extend(Erc20, Abi.parse(["error Paused()"]));
export const pausableAt = (to: Address.Address) => pausable(to);
export const nftAt = madeAt(Nft, NFT);
export const pausedAt = extendedAt(Abi.parse(["error Paused()"]), USDC);
export const placedUsdc = placedAt(Erc20, USDC);
expectType<Same<typeof placedUsdc, Contract.Bound<typeof Erc20>>>();
expectType<Same<typeof pausedAt, ReturnType<typeof pausableAt>>>();

// @ts-expect-error a function that gives no object is no contract
Contract.make(() => 1);
// @ts-expect-error on either side of `extend`
Contract.extend(Erc20, () => 2);

/** A contract only known when the program runs, at an address: a function under any name. */
declare const loaded: ReadonlyArray<unknown>;
export const looseAt = Abi.fromJson(loaded)(USDC);
export const anything = looseAt["anything"];
expectType<Same<typeof anything extends undefined ? never : 1, 1>>();
