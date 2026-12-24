import { Data } from "effect";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import { L2_MESSENGER } from "../predeploys.ts";

/**
 * There is no deposit to wait for: the receipt that was read holds none to the chain. A deposit
 * is sent on the L1. On the L2 it deposits nothing, even when its transaction succeeds there.
 */
export class DepositMissing extends Data.TaggedError("DepositMissing")<{
  /** The chain nothing was deposited to. */
  readonly chainId: number;
}> {
  override get message(): string {
    return `There is no deposit to chain ${this.chainId} to wait for: the receipt holds none. A deposit is sent on the chain that chain ${this.chainId} settles on`;
  }
}

/**
 * A deposit is in a block of the L2, but the message it carries failed there: a token, or ether
 * sent over the bridge, was not given. It is not lost. The bridge of the L1 holds the tokens, and
 * the messenger of the L2 the ether. When the message only lacked gas, anyone can run it again:
 * `Deposit.retry`. With two tokens that are no pair it fails each time.
 */
export class DepositUndelivered extends Data.TaggedError("DepositUndelivered")<{
  /** What the messenger of the L2 knows the message by. It is the hash of no transaction. */
  readonly messageHash: Hash.Hash;
  /** The receipts of the L2, of every deposit waited for. */
  readonly receipts: ReadonlyArray<Receipt.Receipt>;
}> {
  override get message(): string {
    return `The message ${this.messageHash} of a deposit failed on the L2: nothing was given there. The bridge of the L1 holds the tokens it carries, and the messenger of the L2 the ether. If it only lacked gas, anyone can run it again on the messenger of the L2, ${L2_MESSENGER}: Deposit.retry gives the call`;
  }
}
