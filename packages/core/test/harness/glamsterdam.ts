/** What the tests of the Glamsterdam upgrade share: a node that runs it, and small contracts. */
import { type Address, Erc20, type Hex } from "../../src/index.ts";
import type { AnvilNode } from "../../src/testing.ts";

/** An anvil with the rules of Glamsterdam, which it knows by the name of their execution half. */
export const glamsterdam: AnvilNode.Options = { args: ["--hardfork", "amsterdam"] };

/** The creation of a contract whose code is under 256 bytes, as `deploy` takes it. */
const creating = (code: string): { readonly creation: Hex.Hex } => {
  const size = (code.length / 2).toString(16).padStart(2, "0");
  return { creation: `0x60${size}600c60003960${size}6000f3${code}` };
};

const slots = [0, 1, 2, 3, 4, 5, 6, 7];

/**
 * Fills eight slots and empties them, as eight approvals used whole would. It needs the price of
 * eight filled slots, and is given it back.
 */
export const TakesBack = creating(
  [1, 0].flatMap((value) => slots.map((slot) => `600${value}600${slot}55`)).join(""),
);

/** Emits the `Transfer` of a token, of 7, from the caller to itself. It takes ether. */
export const Emits = creating(`60075f5230337f${Erc20.Transfer.topic.slice(2)}60205fa300`);

/** An address no test sends anything to but once, told apart by its last byte. */
export const unused = (last: number): Address.Address =>
  `0x${"7b".repeat(19)}${last.toString(16).padStart(2, "0")}` as Address.Address;
