/** `anvil_` methods that set the state of accounts. */
import { Schema } from "effect";
import * as Address from "../../../primitives/Address.ts";
import * as Hex from "../../../primitives/Hex.ts";
import * as Word from "../../../internal/word.ts";
import type { _ } from "../../../internal/names.ts";
import * as Method from "../../Method.ts";
import * as Quantity from "../../../primitives/Quantity.ts";

const Null = Schema.Null;

/** Sets the balance of an account, in wei. */
export const setBalance = Method.make<[address: _, balance: _]>()(
  "anvil_setBalance",
  [Address.wireSchema, Quantity.schema],
  Null,
);

/** Adds to the balance of an account, in wei. */
export const addBalance = Method.make<[address: _, amount: _]>()(
  "anvil_addBalance",
  [Address.wireSchema, Quantity.schema],
  Null,
);

/** Sets an account's balance of an ERC-20 token: the account, the token, the balance. */
export const dealERC20 = Method.make<[address: _, token: _, balance: _]>()(
  "anvil_dealERC20",
  [Address.wireSchema, Address.wireSchema, Quantity.schema],
  Null,
);

/** {@link dealERC20} under its other name. */
export const setERC20Balance = Method.make<[address: _, token: _, balance: _]>()(
  "anvil_setERC20Balance",
  [Address.wireSchema, Address.wireSchema, Quantity.schema],
  Null,
);

/** Sets an ERC-20 allowance: the owner, the spender, the token, the amount. */
export const setERC20Allowance = Method.make<[owner: _, spender: _, token: _, amount: _]>()(
  "anvil_setERC20Allowance",
  [Address.wireSchema, Address.wireSchema, Address.wireSchema, Quantity.schema],
  Null,
);

/** Sets the code of an account. */
export const setCode = Method.make<[address: _, code: _]>()(
  "anvil_setCode",
  [Address.wireSchema, Hex.schema],
  Null,
);

/** Sets the nonce of an account. */
export const setNonce = Method.make<[address: _, nonce: _]>()(
  "anvil_setNonce",
  [Address.wireSchema, Quantity.numberSchema],
  Null,
);

/** Writes one storage slot of an account: the account, the slot, its value. */
export const setStorageAt = Method.make<[address: _, slot: _, value: _]>()(
  "anvil_setStorageAt",
  [Address.wireSchema, Word.schema, Word.schema],
  Schema.Boolean,
);
