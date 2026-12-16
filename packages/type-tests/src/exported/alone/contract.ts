/**
 * A contract and its reads, from the modules by their own paths: `Abi`, `Call`, `Fn` and
 * `Contract`, and never `@ethect/core`. A read needs a transport and fails with what one fails
 * with.
 */
import * as Abi from "@ethect/core/Abi";
import * as Call from "@ethect/core/Call";
import * as Contract from "@ethect/core/Contract";
import * as Err from "@ethect/core/Err";
import * as Fn from "@ethect/core/Fn";
import * as Revert from "@ethect/core/Revert";
import { Effect, Schema } from "effect";

export const Token = Contract.make({
  balanceOf: Fn.view()("balanceOf", { inputs: [Abi.address], output: Abi.uint256 }),
  transfer: Fn.nonpayable()("transfer", { inputs: [Abi.address, Abi.uint256], output: Abi.bool }),
});

type Address = Call.View["to"];

export const balanceOf = (token: Address, owner: Address) => Token(token).balanceOf(owner);
export const balanceAtBlock = (token: Address, owner: Address, block: bigint) =>
  Token(token).balanceOf(owner).pipe(Call.block(block));
export const total = (token: Address, owners: ReadonlyArray<Address>) =>
  Effect.map(
    Call.all(owners.map((owner) => ({ to: token, data: Token.balanceOf(owner) }))),
    (balances) => balances.reduce((sum, balance) => sum + balance, 0n),
  );
// a function of one's own over any function that reads
export const reading = <A, E>(fn: Fn.Fn<string, [Address], A, E, "view">, to: Address) =>
  fn(to).at(to);
// a contract at an address
export const token = (to: Address) => Token(to);
// and one that extends any contract
const Paused = Contract.make({ pause: Fn.nonpayable()("pause", { inputs: [] }) });
export const Pausable = Contract.extend(Token, Paused);
export const pausable = <const C extends Contract.Any>(contract: C) =>
  Contract.extend(contract, Paused);
// a revert that is none of the contract's errors, as a Schema of one's own
export const Reverts = Schema.Union([
  Err.schema(Revert.Reason),
  Err.schema(Revert.Panic),
  Err.schema(Revert.Unknown),
]);
export const orReverted = <const S extends Schema.Top>(schema: S) =>
  Schema.Union([schema, Err.schema(Revert.Reason), Err.schema(Revert.Panic)]);
