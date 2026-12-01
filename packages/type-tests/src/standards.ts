/** The built-in contracts and `extend`, as an application reads a token, a vault and their own contract. */
import {
  Abi,
  type AbiError,
  type Address,
  type Call,
  Erc1155,
  Erc20,
  Erc4626,
  Erc721,
  Ev,
  type Hex,
  type Revert,
  type Transport,
} from "@ethect/core";
import type { Log } from "@ethect/core/rpc";
import { Effect } from "effect";
import { expectType, type Same } from "./assert.js";

declare const USDC: Address.Address;
declare const VAULT: Address.Address;
declare const me: Address.Address;
declare const logs: ReadonlyArray<Log.Log>;

/** What any read can fail with, beyond the errors of its contract. */
type ReadError = Revert.Revert | AbiError.AbiError | Transport.Error;

// --- a token and a vault, out of the box ----------------------------------------
const usdc = Erc20.at(USDC);
const vault = Erc4626.at(VAULT);

expectType<Same<ReturnType<typeof usdc.balanceOf>, Call.View<bigint, never>>>();
expectType<
  Same<Parameters<typeof usdc.transferFrom>, [Address.Address, Address.Address, bigint]>
>();
expectType<Same<ReturnType<typeof usdc.approve>, Call.Call<boolean, never>>>();
expectType<Same<ReturnType<typeof vault.deposit>, Call.Call<bigint, never>>>();
// a vault is its share token
expectType<Same<typeof vault.balanceOf, typeof usdc.balanceOf>>();
expectType<Same<typeof Erc4626.ev.Transfer, typeof Erc20.ev.Transfer>>();

export const position = Effect.gen(function* () {
  const decimals = yield* usdc.decimals();
  const shares = yield* vault.balanceOf(me);
  const assets = yield* vault.convertToAssets(shares);
  expectType<Same<typeof decimals, number>>();
  expectType<Same<typeof assets, bigint>>();
  return { decimals, assets, calls: [usdc.approve(VAULT, assets), vault.deposit(assets, me)] };
});
expectType<
  Same<
    typeof position,
    Effect.Effect<
      {
        decimals: number;
        assets: bigint;
        calls: Array<Call.Call<boolean, never> | Call.Call<bigint, never>>;
      },
      ReadError,
      Transport.Transport
    >
  >
>();

// the events of a standard decode logs
const transfers = Ev.decode(Erc20.ev.Transfer, logs);
expectType<Same<(typeof transfers)[number]["value"], bigint>>();
expectType<Same<(typeof transfers)[number]["from"], Address.Address>>();
const deposits = Ev.decode(Erc4626.ev.Deposit, logs);
expectType<Same<(typeof deposits)[number]["owner"], Address.Address>>();

// ERC-721: one name for two functions, both payable
const nft = Erc721.at(USDC);
expectType<Same<ReturnType<typeof nft.ownerOf>, Call.View<Address.Address, never>>>();
nft.safeTransferFrom(me, me, 1n);
nft.safeTransferFrom(me, me, 1n, "0x", { value: 1n });
// @ts-expect-error a token id is a bigint
nft.safeTransferFrom(me, me, "1");

// ERC-1155: arrays in and out
const many = Erc1155.at(USDC);
expectType<Same<ReturnType<typeof many.balanceOfBatch>, Call.View<ReadonlyArray<bigint>, never>>>();
expectType<Same<Parameters<typeof many.supportsInterface>, [Hex.Hex]>>();

// no standard declares an error
expectType<Same<keyof typeof Erc20.err, never>>();
expectType<Same<keyof typeof Erc1155.err, never>>();

// --- extend: what a token adds, and the errors it reverts with -----------------
export const Token = Erc20.extend(
  Abi.parse([
    "function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)",
    "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
  ]),
);
type Insufficient = InstanceType<typeof Token.err.ERC20InsufficientBalance>;
const token = Token.at(USDC);
expectType<Same<ReturnType<typeof token.balanceOf>, Call.View<bigint, Insufficient>>>();
expectType<Same<ReturnType<typeof token.transfer>, Call.Call<boolean, Insufficient>>>();
expectType<Same<ReturnType<typeof token.permit>, Call.Call<void, Insufficient>>>();
expectType<Same<keyof typeof Token.fn, keyof typeof Erc20.fn | "permit">>();
expectType<Same<typeof Token.ev, typeof Erc20.ev>>();

export const read = token
  .balanceOf(me)
  .pipe(Effect.catchTag("ERC20InsufficientBalance", (failure) => Effect.succeed(failure.needed)));
expectType<Same<typeof read, Effect.Effect<bigint, ReadError, Transport.Transport>>>();

// with a JSON ABI, and a contract with a contract
export const MyVault = Erc4626.extend(
  Abi.fromJson([
    { type: "function", name: "harvest", stateMutability: "nonpayable", inputs: [], outputs: [] },
    { type: "error", name: "Paused", inputs: [] },
  ] as const),
);
type Paused = InstanceType<typeof MyVault.err.Paused>;
expectType<Same<ReturnType<ReturnType<typeof MyVault.at>["harvest"]>, Call.Call<void, Paused>>>();
expectType<Same<ReturnType<ReturnType<typeof MyVault.at>["deposit"]>, Call.Call<bigint, Paused>>>();

export const Pool = Abi.parse(["function swap(uint256 amountIn) returns (uint256)"]).extend(Token);
const pool = Pool.at(USDC);
expectType<Same<ReturnType<typeof pool.swap>, Call.Call<bigint, Insufficient>>>();
expectType<Same<ReturnType<typeof pool.balanceOf>, Call.View<bigint, Insufficient>>>();

// a function of the same name takes the place of the standard's
const Usdt = Erc20.extend(Abi.parse(["function transfer(address to, uint256 value)"]));
expectType<Same<ReturnType<ReturnType<typeof Usdt.at>["transfer"]>, Call.Call<void, never>>>();
expectType<Same<ReturnType<ReturnType<typeof Usdt.at>["approve"]>, Call.Call<boolean, never>>>();

// the errors of an extension are failures of an overloaded name too
const Nft = Erc721.extend(Abi.parse(["error ERC721NonexistentToken(uint256 tokenId)"]));
type Nonexistent = InstanceType<typeof Nft.err.ERC721NonexistentToken>;
const sent = Nft.at(USDC).safeTransferFrom(me, me, 1n);
expectType<Same<typeof sent, Call.Call<void, Nonexistent>>>();

// a contract is extended with a contract, a built-in one too: signatures go through `Abi.parse`
// @ts-expect-error a list of signatures is no contract
Erc20.extend(["function permit(address owner)"]);
// @ts-expect-error nor is it for a contract that was parsed
Pool.extend(["function permit(address owner)"]);
// @ts-expect-error adress is not a type: it is no Solidity type, and no struct of that name is declared
Erc20.extend(Abi.parse(["function permit(adress owner)"]));
