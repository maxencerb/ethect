/**
 * A program that uses a contract: it imports the contract, the addresses and the verbs that read
 * and send. Everything it exports is typed by modules it does not import: the data of a call, a
 * call, the effect of a read, an address.
 */
import { Call, Fn, Tx } from "@ethect/core";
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

// the data a function gives, and the calls that put it at an address
export const balanceData = balanceOf(user);
export const depositData = deposit(100n, user);
export const wrapData = wrap();
export const read = { to: VAULT, data: balanceOf(user) };
export const owner = { to: VAULT, data: ownerOf(1n) };
export const pooled = { to: VAULT, data: getReserves() };
export const mine = { to: VAULT, data: position(data, user) };
export const write = { to: VAULT, data: deposit(100n, user) };
export const supplied = {
  to: VAULT,
  data: supply({ loanToken: user, oracle: user, lltv: 1n }, 1n, user, data),
};
export const paid = { to: VAULT, data: wrap(), value: 1n };
export const raw = { to: VAULT, data, value: 1n };
export const encoded = Fn.encode(deposit(100n, user));

// the same through the contract
export const vaultRead = { to: VAULT, data: Vault.balanceOf(user) };
export const vaultWrite = { to: VAULT, data: Vault.deposit(100n, user) };
export const minted = { to: VAULT, data: Vault.mint(user, 1n) };
export const asset = { to: VAULT, data: Vault.asset() };

// a read is an effect: what it fails with and what it needs are named too
export const balance = Call.read(vaultRead);
export const ownerRead = Call.read(owner);
export const rawRead = Call.read({ to: VAULT, data });
export const caught = ownerRead.pipe(
  Effect.catchTag("ERC721NonexistentToken", (failure) => Effect.succeed(failure.tokenId)),
);
export const program = Effect.gen(function* () {
  const balance = yield* Call.read({ to: VAULT, data: Vault.balanceOf(user) });
  const { reserve0 } = yield* Call.read({ to: VAULT, data: Vault.getReserves() });
  return { balance, reserve0, call: { to: VAULT, data: Vault.deposit(balance, user) } };
});
export const both = Call.all([vaultRead, Call.blockNumber, { to: VAULT, data }]);
export const sent = Tx.send(write);
export const sentPaid = Tx.send(paid);
export const sentRaw = Tx.send(raw);
