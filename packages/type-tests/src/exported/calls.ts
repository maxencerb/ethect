/**
 * A program that uses a contract: it imports the contract and the addresses, and no module of
 * the library. Everything it exports is typed by modules it does not import: a call, the effect
 * of a read, an address.
 */
import { Effect } from "effect";
import {
  balanceOf,
  deposit,
  getReserves,
  ownerOf,
  position,
  supply,
  Vault,
  wrap,
} from "./definitions.js";
import { data, user, VAULT } from "./given.js";

// a function at an address, and the calls it builds
export const balanceAt = balanceOf.at(VAULT);
export const depositAt = deposit.at(VAULT);
export const wrapAt = wrap.at(VAULT);
export const read = balanceOf.at(VAULT)(user);
export const owner = ownerOf.at(VAULT)(1n);
export const pooled = getReserves.at(VAULT)();
export const mine = position.at(VAULT)(data, user);
export const write = deposit.at(VAULT)(100n, user);
export const supplied = supply.at(VAULT)(
  { loanToken: user, oracle: user, lltv: 1n },
  1n,
  user,
  data,
);
export const paid = wrap.at(VAULT)({ value: 1n });

// the same through the contract
export const vault = Vault.at(VAULT);
export const vaultRead = vault.balanceOf(user);
export const vaultWrite = vault.deposit(100n, user);
export const minted = vault.mint(user, 1n);
export const asset = vault.asset();
export const balance = Vault.at(VAULT).balanceOf(user);

// a read is an effect: what it fails with and what it needs are named too
export const caught = owner.pipe(
  Effect.catchTag("ERC721NonexistentToken", (failure) => Effect.succeed(failure.tokenId)),
);
export const program = Effect.gen(function* () {
  const balance = yield* vault.balanceOf(user);
  const { reserve0 } = yield* vault.getReserves();
  return { balance, reserve0, call: vault.deposit(balance, user) };
});
