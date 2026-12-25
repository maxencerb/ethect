/** What `Call`, `Err`, `Ev` and `Fn` make of definitions and calls. */
import { Call, Err, Ev, Fn } from "@ethect/core";
import { owner, paid, read, write } from "./calls.js";
import {
  deposit,
  ExceededMaxDeposit,
  Named,
  NonexistentToken,
  ownerOf,
  position,
  Transfer,
} from "./definitions.js";
import { data, logs, user, VAULT } from "./given.js";

export const input = Fn.encodeCall(deposit(100n, user));
export const output = Fn.decodeOutput(position, data);
export const answer = Fn.encodeOutput(deposit, 100n);
export const answerOf = <A, F>(fn: Fn.Fn<string, any, A, any, any, F>, value: A) =>
  Fn.encodeOutput(fn, value);
export const isFunction = Fn.isFn(deposit);

export const error = new ExceededMaxDeposit({ receiver: user, assets: 1n, max: 0n });
export const reverted = Err.decode([ExceededMaxDeposit, NonexistentToken], data);
export const revertData = Err.encode(error);
export const errors = Err.of([write, owner, paid, { to: VAULT, data, value: 1n }]);

export const transfers = Ev.decode(Transfer, logs);
export const mixed = Ev.decode([Transfer, Named], logs);
export const sorted = Ev.decode({ transfers: Transfer, named: Named }, logs);

export const raw = { to: VAULT, data, value: 1n };
export const encodedCall = Call.encode(write);
export const encodedRaw = Call.encode(raw);
export const callKey = Call.key(read);
export const past = ownerOf(1n).at(VAULT).pipe(Call.block(19_000_000n), Call.from(user));
export const pinned = ownerOf(1n).at(VAULT).pipe(Call.block("finalized"));
export const reader = Call.direct;
