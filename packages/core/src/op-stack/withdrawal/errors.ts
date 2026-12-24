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
    const tried = this.games.map(({ index }) => index).join(", ");
    return `None of the dispute games ${tried} claims the state the node of the L2 has with the withdrawal ${this.withdrawal}`;
  }
}
