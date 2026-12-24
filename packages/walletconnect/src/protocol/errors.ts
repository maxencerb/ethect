import { Data } from "effect";

/** What goes wrong with a connection that is neither the relay's doing nor the person's refusal. */
export class WalletConnectError extends Data.TaggedError("WalletConnectError")<{
  /**
   * - `NoAnswer`: no wallet approved within the five minutes a code lasts. Show a new one.
   * - `Unsupported`: the two sides share no chain, or the wallet cannot do what was asked.
   * - `InvalidUri`: the text is no `wc:` code of version 2, or its five minutes are over.
   * - `Ended`: the session is over: disconnected by one side, expired, or lost by the store.
   * - `Storage`: the `KeyValueStore` could not be read or written: see `cause`.
   */
  readonly reason: "NoAnswer" | "Unsupported" | "InvalidUri" | "Ended" | "Storage";
  readonly message: string;
  readonly cause?: unknown;
}> {}
