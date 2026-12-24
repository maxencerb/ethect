/** What crosses a bridge, whichever way: what a page shows of a deposit or of a withdrawal. */
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";

/** What a deposit or a withdrawal moves from one chain to the other. */
export type Moved = Moved.Ether | Moved.Token | Moved.Message;

export declare namespace Moved {
  interface Ether {
    readonly _tag: "Ether";
    readonly from: Address.Address;
    readonly to: Address.Address;
    readonly amount: bigint;
  }
  /** An ERC-20 token, over the standard bridge. The sender chose both addresses: compare both. */
  interface Token {
    readonly _tag: "Token";
    /** The token on the chain it leaves. */
    readonly token: Address.Address;
    /** The token on the chain it arrives on. */
    readonly remoteToken: Address.Address;
    readonly from: Address.Address;
    readonly to: Address.Address;
    /** How much, in the unit of the token. */
    readonly amount: bigint;
  }
  /** A call on the other chain, or a contract to create there. A bridge of another kind is one. */
  interface Message {
    readonly _tag: "Message";
    readonly from: Address.Address;
    /** What is called. Absent when a contract is created. */
    readonly to?: Address.Address;
    /** The ether that crosses with it. */
    readonly value: bigint;
    readonly data: Hex.Hex;
  }
}

/** A call on the other chain, which is ether and nothing else when it has no data. */
export const callOf = (
  from: Address.Address,
  to: Address.Address,
  value: bigint,
  data: Hex.Hex,
): Moved.Ether | Moved.Message =>
  value > 0n && data === "0x"
    ? { _tag: "Ether", from, to, amount: value }
    : { _tag: "Message", from, to, value, data };
