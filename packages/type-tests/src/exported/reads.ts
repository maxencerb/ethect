/** What `Call`, `Err`, `Ev` and `Fn` make of definitions and calls. */
import { Call, Err, Ev, Fn } from "@ethect/core";
import { owner, paid, read, write } from "./calls.js";
import {
  deposit,
  ExceededMaxDeposit,
  Named,
  NonexistentToken,
  position,
  Transfer,
} from "./definitions.js";
import { data, logs, user, VAULT } from "./given.js";

export const input = Fn.encodeInput(deposit, 100n, user);
export const output = Fn.decodeOutput(position, data);

export const error = new ExceededMaxDeposit({ receiver: user, assets: 1n, max: 0n });
export const reverted = Err.decode([ExceededMaxDeposit, NonexistentToken], data);
export const errors = Err.of([write, owner, paid]);

export const transfers = Ev.decode(Transfer, logs);
export const mixed = Ev.decode([Transfer, Named], logs);
export const sorted = Ev.decode({ transfers: Transfer, named: Named }, logs);

export const raw = Call.make({ to: VAULT, data, value: 1n });
export const encodedCall = Call.encode(write);
export const callKey = Call.key(read);
export const past = Call.read(owner, { block: 19_000_000n, from: user });
export const pinned = owner.pipe(Call.withBlock("finalized"));
export const reader = Call.direct;
