import { Data } from "effect";

/** What goes wrong with a connection that is neither the relay's doing nor the person's refusal. */
export class WalletConnectError extends Data.TaggedError("WalletConnectError")<{
  /**
   * - `NoAnswer`: the wallet did not answer. For a code: nobody approved within its five minutes,
   *   show a new one. For a request: the wallet may have it, and may have done it. Look there first.
   * - `Unsupported`: the two sides share no chain, or the wallet cannot do what was asked.
   * - `InvalidUri`: the text is no `wc:` code of version 2, or its five minutes are over.
   * - `Ended`: the session is over: disconnected by one side, expired, or lost by the store.
   * - `Closed`: the layer this comes from is closed: the program that built it is over.
   * - `Storage`: the `KeyValueStore` could not be read or written: see `cause`.
   */
  readonly reason: "NoAnswer" | "Unsupported" | "InvalidUri" | "Ended" | "Closed" | "Storage";
  readonly message: string;
  readonly cause?: unknown;
}> {}

export const unsupported = (message: string): WalletConnectError =>
  new WalletConnectError({ reason: "Unsupported", message });
