/** The code of an account that delegates: `0xef0100 ‖ address`, 23 bytes (EIP-7702). */
import { Option } from "effect";
import * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as StateOverride from "../rpc/shapes/execution/StateOverride.ts";

const DELEGATED = /^0xef0100([0-9a-f]{40})$/i;

export const fromCode = (code: Hex.Hex): Option.Option<Address.Address> => {
  const digits = DELEGATED.exec(code)?.[1];
  return digits === undefined
    ? Option.none()
    : Option.some(`0x${digits.toLowerCase()}` as Address.Address);
};

/** Whether it is the code of a contract. An account that delegates has a key, which still signs. */
export const isContract = (code: Hex.Hex): boolean => code !== "0x" && !DELEGATED.test(code);

/** An account that delegates to the zero address has no code again. */
export const toCode = (delegate: Address.Address): Hex.Hex =>
  delegate === Address.zero ? "0x" : `0xef0100${delegate.slice(2).toLowerCase()}`;

/** The state in which an account delegates. Whatever else `under` says of the account stays. */
export const delegatedIn = (
  account: Address.Address,
  delegate: Address.Address,
  under: StateOverride.StateOverride = {},
): StateOverride.StateOverride => ({
  ...under,
  [account]: { ...under[account], code: toCode(delegate) },
});
