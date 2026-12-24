import { Data } from "effect";

/**
 * A frame transaction the rules of EIP-8141 refuse, or bytes that are none. `message` names the
 * field and the rule. `new` checks nothing, and never throws.
 */
export class FrameTxInvalid extends Data.TaggedError("FrameTxInvalid")<{
  readonly message: string;
  /** The place in `frames`, when it is about one frame. */
  readonly frame?: number;
}> {}

/** Too much gas for one transaction: fewer calls may go. */
export class FrameTxTooLarge extends FrameTxInvalid {}
