import { Data } from "effect";

/** What goes wrong between a side and its relay. */
export class RelayError extends Data.TaggedError("RelayError")<{
  /**
   * - `Unreachable`: no connection within the `requestTimeout` of the relay. Nothing was sent.
   * - `Unconfirmed`: the message went out, and the relay never said that it has it, for as long as
   *   the message is good. The other side may have it.
   * - `ProjectId`: the relay does not know the project id, or does not allow it on this site.
   * - `Refused`: the relay answered with an error, or refused the token: see the message.
   * - `TooLong`: the message is longer than a relay takes.
   * - `InvalidOption`: the `requestTimeout` of the relay is no duration, or none above zero. Nothing
   *   was sent.
   * - `Closed`: the layer of the relay is closed: the program that built it is over.
   * - `Storage`: the identity this side has at the relay could not be read or kept: see `cause`.
   */
  readonly reason:
    | { readonly _tag: "Unreachable" }
    | { readonly _tag: "Unconfirmed" }
    | { readonly _tag: "ProjectId" }
    | { readonly _tag: "Refused" }
    | { readonly _tag: "TooLong" }
    | { readonly _tag: "InvalidOption" }
    | { readonly _tag: "Closed" }
    | { readonly _tag: "Storage" };
  readonly message: string;
  readonly cause?: unknown;
}> {}

/** Whether nothing was sent, for a relay that is away: the same may be tried again. */
export const isUnreachable = (
  error: RelayError | { readonly _tag: "WalletConnectError" | "Refusal" },
): boolean => error._tag === "RelayError" && error.reason._tag === "Unreachable";
