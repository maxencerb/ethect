import { Data } from "effect";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type { Game } from "../Withdrawal.ts";

/**
 * The portal is older than the dispute games this module reads: it has no AnchorStateRegistry,
 * which came with version 4.
 */
export class WithdrawalUnsupported extends Data.TaggedError("WithdrawalUnsupported")<{
  readonly portal: Address.Address;
}> {
  override get message(): string {
    return `The portal at ${this.portal} has no AnchorStateRegistry: it is older than version 4, and its withdrawals are not read here`;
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
