/**
 * A program that uses a contract: it imports the contract, the addresses and the verbs that read
 * and send. Everything it exports is typed by modules it does not import: the data of a call, a
 * call, the effect of a read, a contract at an address, an address.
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
export const encoded = Fn.encodeCall(deposit(100n, user));

// the same through the contract
export const vaultRead = { to: VAULT, data: Vault.balanceOf(user) };
export const vaultWrite = { to: VAULT, data: Vault.deposit(100n, user) };
export const minted = { to: VAULT, data: Vault.mint(user, 1n) };
export const asset = { to: VAULT, data: Vault.asset() };

// a contract at an address: its reads are effects, its other calls are data to send
export const vault = Vault(VAULT);
export const boundWrite = Vault(VAULT).deposit(100n, user);
export const boundPaid = Vault(VAULT).wrap().pipe(Tx.value(1n));

// a read is an effect: what it fails with and what it needs are named too
export const balance = Vault(VAULT).balanceOf(user);
export const ownerRead = ownerOf(1n).at(VAULT);
export const rawRead = Call.raw({ to: VAULT, data });
export const caught = ownerRead.pipe(
  Effect.catchTag("ERC721NonexistentToken", (failure) => Effect.succeed(failure.tokenId)),
);
export const program = Effect.gen(function* () {
  const balance = yield* Vault(VAULT).balanceOf(user);
  const { reserve0 } = yield* Vault(VAULT).getReserves();
  return { balance, reserve0, call: Vault(VAULT).deposit(balance, user) };
});
export const both = Call.all([vaultRead, Call.blockNumber, { to: VAULT, data }]);
export const grouped = Call.all({
  block: Call.blockNumber,
  many: [vaultRead, { to: VAULT, data }],
});
export const sent = Tx.send(write);
export const sentPaid = Tx.send(paid);
export const sentRaw = Tx.send(raw);
export const sentBound = Vault(VAULT).deposit(100n, user).pipe(Tx.send);
export const sentBoundPaid = Vault(VAULT).wrap().pipe(Tx.value(1n), Tx.send);
