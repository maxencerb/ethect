/**
 * A contract and its reads, from the modules by their own paths: `Abi`, `Fn` and `Contract`,
 * and never `@ethect/core`. A read needs a transport and fails with what one fails with.
 */
import * as Abi from "@ethect/core/Abi";
import * as Contract from "@ethect/core/Contract";
import * as Fn from "@ethect/core/Fn";
import * as Revert from "@ethect/core/Revert";
import { Effect, Schema } from "effect";

export const Token = Contract.make({
  balanceOf: Fn.view()("balanceOf", { inputs: [Abi.address], output: Abi.uint256 }),
  transfer: Fn.nonpayable()("transfer", { inputs: [Abi.address, Abi.uint256], output: Abi.bool }),
});

type Address = Parameters<typeof Token.at>[0];

export const balanceOf = (token: Address, owner: Address) => Token.at(token).balanceOf(owner);
export const total = (token: Address, owners: ReadonlyArray<Address>) =>
  Effect.map(Effect.all(owners.map((owner) => Token.at(token).balanceOf(owner))), (balances) =>
    balances.reduce((sum, balance) => sum + balance, 0n),
  );
// a function of one's own over any contract
export const bind = <Fns, Evs, Errs>(contract: Contract.Contract<Fns, Evs, Errs>, to: Address) =>
  contract.at(to);
// and one that extends any contract
const Paused = Contract.make({ pause: Fn.nonpayable()("pause", { inputs: [] }) });
export const Pausable = Token.extend(Paused);
export const pausable = <Fns, Evs, Errs>(contract: Contract.Contract<Fns, Evs, Errs>) =>
  contract.extend(Paused);
// a revert that is none of the contract's errors, as a Schema of one's own
export const Reverts = Schema.Union([Revert.Reason, Revert.Panic, Revert.Unknown]);
export const orReverted = <const S extends Schema.Top>(schema: S) =>
  Schema.Union([schema, Revert.Reason, Revert.Panic, Revert.Unknown]);
