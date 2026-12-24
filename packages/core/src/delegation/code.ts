/** The code of an account that delegates: `0xef0100 ‖ address`, 23 bytes (EIP-7702). */
import { Option } from "effect";
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";

const DELEGATED = /^0xef0100([0-9a-f]{40})$/i;

export const fromCode = (code: Hex.Hex): Option.Option<Address.Address> => {
  const digits = DELEGATED.exec(code)?.[1];
  return digits === undefined
    ? Option.none()
    : Option.some(`0x${digits.toLowerCase()}` as Address.Address);
};

export const toCode = (delegate: Address.Address): Hex.Hex =>
  `0xef0100${delegate.slice(2).toLowerCase()}`;
