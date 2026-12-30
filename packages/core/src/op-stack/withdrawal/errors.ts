import { Data } from "effect";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type { Game } from "../Withdrawal.ts";

/** A withdrawal this version of the library does not read. `reason` says what is in the way. */
export class WithdrawalUnsupported extends Data.TaggedError("WithdrawalUnsupported")<{
  /**
   * - `OldPortal`: the portal is older than the dispute games this module reads: it has no
   *   AnchorStateRegistry, which came with version 4
   * - `OtherPortal`: a text was stored, and its withdrawal comes out of another portal than the one
   *   of the chain it is read with: it is of another chain, or was changed
   * - `Unreadable`: a text was stored, and it is no withdrawal: it was cut or edited, or is of
   *   something else
   */
  readonly reason:
    | { readonly _tag: "OldPortal"; readonly portal: Address.Address }
    | {
        readonly _tag: "OtherPortal";
        /** The portal that was read. */
        readonly portal: Address.Address;
        /** The portal of the chain. */
        readonly expected: Address.Address;
      }
    | { readonly _tag: "Unreadable" };
}> {
  override get message(): string {
    const { reason } = this;
    if (reason._tag === "OldPortal") {
      return `The portal at ${reason.portal} has no AnchorStateRegistry: it is older than version 4, and its withdrawals are not read here`;
    }
    return reason._tag === "OtherPortal"
      ? `The withdrawal that was stored comes out of the portal ${reason.portal}, and the one of this chain is ${reason.expected}. Read it with the chain it left. If it says that it left this one, somebody changed it: send nothing for it`
      : "The text that was stored is no withdrawal: it was cut or edited, or is of something else. Keep it. Withdrawal.of finds the withdrawal again, from the receipt of the transaction that started it";
  }
}

/**
 * None of the games can prove the withdrawal: each claims another state than the one the node of
 * the L2 has, or a state the node has not reached. Newer games come: ask for the status again.
 */
export class WithdrawalNoGame extends Data.TaggedError("WithdrawalNoGame")<{
  /** The hash of the withdrawal. */
  readonly withdrawal: Hash.Hash;
  readonly games: ReadonlyArray<Game>;
}> {
  override get message(): string {
    if (this.games.length === 0) {
      return `There is no dispute game to prove the withdrawal ${this.withdrawal} with: Withdrawal.status gives those there are`;
    }
    const tried = this.games.map(({ index }) => index).join(", ");
    return `None of the dispute games ${tried} claims the state the node of the L2 has with the withdrawal ${this.withdrawal}`;
  }
}

/**
 * The L2 undid the withdrawal: a game claims a block later than the one it was in, the node has
 * that very state, and the withdrawal is not there, nor in the latest block. Nothing left the
 * account that started it, and no later game will have it: it is started again.
 */
export class WithdrawalUndone extends Data.TaggedError("WithdrawalUndone")<{
  /** The hash of the withdrawal. */
  readonly withdrawal: Hash.Hash;
  /** The transaction that started it, which the L2 took back. */
  readonly transaction: Hash.Hash;
  /** The block of the L2 that should have it, and is without it. */
  readonly without: bigint;
}> {
  override get message(): string {
    return `The withdrawal ${this.withdrawal} is not on the L2 any more: block ${this.without} is without it, and so is the latest one. The L2 took back the transaction ${this.transaction} that started it, and what it moved is where it was. Start it again`;
  }
}
