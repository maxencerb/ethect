/** Addresses as constants at the top of a file, and a function of one's own over the constructor. */
import { Address } from "@ethect/core";

export const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
export const tokens = {
  usdc: USDC,
  weth: Address.makeUnsafe("0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2"),
};
export const constant = <const Text extends string>(text: Text) => Address.makeUnsafe(text);
export const make = Address.makeUnsafe;
