import { Data } from "effect";

/** What goes wrong with a connection that is neither the relay's doing nor the person's refusal. */
export class WalletConnectError extends Data.TaggedError("WalletConnectError")<{
  /**
   * - `NoAnswer`: the wallet did not answer. For a code: nobody approved within its five minutes,
   *   show a new one. For a request: the wallet may have it, and may have done it. Look there first.
   * - `Unsupported`: the two sides share no chain, or the wallet cannot do what was asked.
   * - `InvalidUri`: the text is no `wc:` code of version 2, or its five minutes are over.
   * - `InvalidOption`: a `timeout` that is no duration, or none above zero, or no chain at all.
   *   Nobody was asked.
   * - `Ended`: the session is over: disconnected by one side, expired, or lost by the store.
   * - `Closed`: the layer this comes from is closed: the program that built it is over.
   * - `Storage`: the `KeyValueStore` could not be read or written: see `cause`.
   */
  readonly reason:
    | { readonly _tag: "NoAnswer" }
    | { readonly _tag: "Unsupported" }
    | { readonly _tag: "InvalidUri" }
    | { readonly _tag: "InvalidOption" }
    | { readonly _tag: "Ended" }
    | { readonly _tag: "Closed" }
    | { readonly _tag: "Storage" };
  readonly message: string;
  readonly cause?: unknown;
}> {}

export const unsupported = (message: string): WalletConnectError =>
  new WalletConnectError({ reason: { _tag: "Unsupported" }, message });
