/** The built-in contracts and `extend`, as an application reads a token, a vault and their own contract. */
import {
  Abi,
  type AbiError,
  type Address,
  type Call,
  Contract,
  Erc1155,
  Erc20,
  Erc4626,
  Erc721,
  Ev,
  type Fn,
  type Hex,
  Permit,
  type Revert,
  type Signer,
  type Transport,
  Tx,
  type TypedData,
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
expectType<Same<ReturnType<typeof Erc20.balanceOf>, Fn.Data<bigint, never, "view">>>();
expectType<
  Same<Parameters<typeof Erc20.transferFrom>, [Address.Address, Address.Address, bigint]>
>();
expectType<Same<ReturnType<typeof Erc20.approve>, Fn.Data<boolean, never, "nonpayable">>>();
expectType<Same<ReturnType<typeof Erc4626.deposit>, Fn.Data<bigint, never, "nonpayable">>>();
// a vault is its share token
expectType<Same<typeof Erc4626.balanceOf, typeof Erc20.balanceOf>>();
expectType<Same<typeof Erc4626.Transfer, typeof Erc20.Transfer>>();

// a standard is a contract: given an address, its functions are bound there
export const position = Effect.gen(function* () {
  const vault = Erc4626(VAULT);
  const decimals = yield* Erc20(USDC).decimals();
  const shares = yield* vault.balanceOf(me);
  const assets = yield* vault.convertToAssets(shares);
  expectType<Same<typeof decimals, number>>();
  expectType<Same<typeof assets, bigint>>();
  return {
    decimals,
    assets,
    calls: [Erc20(USDC).approve(VAULT, assets), vault.deposit(assets, me)],
  };
});
expectType<Same<Effect.Error<typeof position>, ReadError>>();
expectType<Same<Effect.Services<typeof position>, Transport.Transport | Call.Reader>>();
// what was read is sent: the calls are plain data
export const deposited = position.pipe(Effect.flatMap(({ calls }) => Tx.send(calls)));
expectType<Same<Effect.Error<typeof deposited>, ReadError | Tx.Failure<never>>>();

// the events of a standard decode logs
const transfers = Ev.decode(Erc20.Transfer, logs);
expectType<Same<(typeof transfers)[number]["value"], bigint>>();
expectType<Same<(typeof transfers)[number]["from"], Address.Address>>();
const deposits = Ev.decode(Erc4626.Deposit, logs);
expectType<Same<(typeof deposits)[number]["owner"], Address.Address>>();

// ERC-721: one name for two functions, both payable, and each under its signature
expectType<Same<ReturnType<typeof Erc721.ownerOf>, Fn.Data<Address.Address, never, "view">>>();
export const nftSent = Tx.send({ to: USDC, data: Erc721.safeTransferFrom(me, me, 1n) });
export const nftPaid = Tx.send({
  to: USDC,
  data: Erc721.safeTransferFrom(me, me, 1n, "0x"),
  value: 1n,
});
expectType<
  Same<
    Parameters<(typeof Erc721)["safeTransferFrom(address,address,uint256,bytes)"]>,
    [Address.Address, Address.Address, bigint, Hex.Hex]
  >
>();
// @ts-expect-error a token id is a bigint
Erc721.safeTransferFrom(me, me, "1");

// ERC-1155: arrays in and out
expectType<
  Same<ReturnType<typeof Erc1155.balanceOfBatch>, Fn.Data<ReadonlyArray<bigint>, never, "view">>
>();
expectType<Same<Parameters<typeof Erc1155.supportsInterface>, [Hex.Hex]>>();

// no standard declares an error
expectType<Same<keyof Contract.Errors<typeof Erc20>, never>>();
expectType<Same<keyof Contract.Errors<typeof Erc1155>, never>>();

// --- extend: what a token adds, and the errors it reverts with -----------------
export const Token = Contract.extend(
  Erc20,
  Abi.parse([
    "function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)",
    "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
  ]),
);
type Insufficient = InstanceType<typeof Token.ERC20InsufficientBalance>;
expectType<Same<ReturnType<typeof Token.balanceOf>, Fn.Data<bigint, Insufficient, "view">>>();
expectType<Same<ReturnType<typeof Token.transfer>, Fn.Data<boolean, Insufficient, "nonpayable">>>();
expectType<Same<ReturnType<typeof Token.permit>, Fn.Data<void, Insufficient, "nonpayable">>>();
expectType<
  Same<keyof Contract.Functions<typeof Token>, keyof Contract.Functions<typeof Erc20> | "permit">
>();
expectType<Same<Contract.Events<typeof Token>, Contract.Events<typeof Erc20>>>();

export const read = Token(USDC)
  .balanceOf(me)
  .pipe(Effect.catchTag("ERC20InsufficientBalance", (failure) => Effect.succeed(failure.needed)));
expectType<
  Same<typeof read, Effect.Effect<bigint, ReadError, Transport.Transport | Call.Reader>>
>();

// with a JSON ABI, and a contract with a contract
export const MyVault = Contract.extend(
  Erc4626,
  Abi.fromJson([
    { type: "function", name: "harvest", stateMutability: "nonpayable", inputs: [], outputs: [] },
    { type: "error", name: "Paused", inputs: [] },
  ] as const),
);
type Paused = InstanceType<typeof MyVault.Paused>;
expectType<Same<ReturnType<typeof MyVault.harvest>, Fn.Data<void, Paused, "nonpayable">>>();
expectType<Same<ReturnType<typeof MyVault.deposit>, Fn.Data<bigint, Paused, "nonpayable">>>();

export const Pool = Contract.extend(
  Abi.parse(["function swap(uint256 amountIn) returns (uint256)"]),
  Token,
);
expectType<Same<ReturnType<typeof Pool.swap>, Fn.Data<bigint, Insufficient, "nonpayable">>>();
expectType<Same<ReturnType<typeof Pool.balanceOf>, Fn.Data<bigint, Insufficient, "view">>>();

// a function of the same name takes the place of the standard's
const Usdt = Contract.extend(Erc20, Abi.parse(["function transfer(address to, uint256 value)"]));
expectType<Same<ReturnType<typeof Usdt.transfer>, Fn.Data<void, never, "nonpayable">>>();
expectType<Same<ReturnType<typeof Usdt.approve>, Fn.Data<boolean, never, "nonpayable">>>();

// the errors of an extension are failures of an overloaded name too
const Nft = Contract.extend(Erc721, Abi.parse(["error ERC721NonexistentToken(uint256 tokenId)"]));
type Nonexistent = InstanceType<typeof Nft.ERC721NonexistentToken>;
const sent = Nft.safeTransferFrom(me, me, 1n);
expectType<Same<typeof sent, Fn.Data<void, Nonexistent, "payable">>>();

// a contract is extended with a contract, a built-in one too: signatures go through `Abi.parse`
// @ts-expect-error a list of signatures is no contract
Contract.extend(Erc20, ["function permit(address owner)"]);
// @ts-expect-error adress is not a type: it is no Solidity type, and no struct of that name is declared
Contract.extend(Erc20, Abi.parse(["function permit(adress owner)"]));

// --- a permit has an end that somebody chose: one, and one only ------------------
declare const allowance: Permit.Allowance;
const permit = Permit.prepare({ ...allowance, expiresIn: "30 minutes" });
expectType<Same<Effect.Success<typeof permit>, Permit.Permit>>();
expectType<
  Same<Effect.Error<typeof permit>, Permit.Unsupported | Permit.DeadlineError | Transport.Error>
>();
Permit.prepare({ ...allowance, deadline: 2n ** 256n - 1n });
// a permit that was prepared is prepared again, with the end it has
declare const prepared: Permit.Permit;
Permit.prepare({ ...prepared, value: 7n });
// @ts-expect-error it has no end
Permit.prepare(allowance);
// @ts-expect-error it has two
Permit.prepare({ ...allowance, expiresIn: "30 minutes", deadline: 1_900_000_000n });
// @ts-expect-error a deadline is a bigint
Permit.prepare({ ...allowance, deadline: 1_900_000_000 });

// the data to sign has its name in both modules
expectType<Same<TypedData.TypedData, Signer.TypedData>>();
