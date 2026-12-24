import { Data } from "effect";

/**
 * Error: a chain the program has no node for, or a node that is not on the chain it was given for.
 * Exported as `Transport.UnknownChain`. It is no Schema: `Err.schema(Transport.UnknownChain)` is
 * its Schema. `new` checks nothing, and never throws.
 */
export class TransportUnknownChain extends Data.TaggedError("TransportUnknownChain")<{
  readonly chainId: number;
  readonly message: string;
}> {}
