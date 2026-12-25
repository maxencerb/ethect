/** What the tests of the Glamsterdam upgrade share: a node that runs it, and small contracts. */
import { type Address, Erc20, type Hex } from "../../src/index.ts";
import type { AnvilNode } from "../../src/testing.ts";

/** An anvil with the rules of Glamsterdam, which it knows by the name of their execution half. */
export const glamsterdam: AnvilNode.Options = { args: ["--hardfork", "amsterdam"] };

const hex = (value: number, bytes: number) => value.toString(16).padStart(2 * bytes, "0");

/** The creation of a contract with this code, as `deploy` takes it. */
export const creating = (code: string): { readonly creation: Hex.Hex } => {
  const size = hex(code.length / 2, 2);
  return { creation: `0x61${size}600e60003961${size}6000f3${code}` };
};

/**
 * Code that fills some slots and empties them, as approvals used whole would. It needs the price
 * of as many filled slots, and is given it back.
 */
export const takesBack = (slots: number): string =>
  [1, 0]
    .flatMap((value) =>
      Array.from({ length: slots }, (_, slot) => `60${hex(value, 1)}61${hex(slot, 2)}55`),
    )
    .join("");

/** The contract of {@link takesBack}, with eight slots. */
export const TakesBack = creating(takesBack(8));

/** {@link TakesBack} until it is called with data. From then on it reverts. */
export const TakesBackOnce = creating(
  `366070576103e854606c57${takesBack(8)}005b5f5ffd5b60016103e85500`,
);

/** {@link TakesBack}, and a log once the slots are empty. */
export const TakesBackAndSays = creating(`${takesBack(8)}5f5fa0`);

/** Calls a contract, and succeeds whether it did or not. */
export const swallows = (target: Address.Address) =>
  creating(`5f5f5f5f5f73${target.slice(2)}5af150`);

/** Burns a hundredth of the gas it is given: what it uses is never what it used with more. */
export const burns = (burner: Address.Address) =>
  creating(`5f5f5f5f5f73${burner.slice(2)}60645a04f150`);
/** What burns all it is given: an opcode that is none. */
export const Burner = creating("fe");

/** Emits the `Transfer` of a token, of 7, from the caller to itself. It takes ether. */
export const Emits = creating(`60075f5230337f${Erc20.Transfer.topic.slice(2)}60205fa300`);

/** An address no test sends anything to but once, told apart by its last byte. */
export const unused = (last: number): Address.Address =>
  `0x${"7b".repeat(19)}${last.toString(16).padStart(2, "0")}` as Address.Address;
