import { Data } from "effect";

/** What goes wrong between a side and its relay. */
export class RelayError extends Data.TaggedError("RelayError")<{
  /**
   * - `Unreachable`: no connection within the `patience` of the relay. It is still being tried.
   * - `ProjectId`: the relay does not know the project id, or does not allow it on this site.
   * - `Refused`: the relay answered with an error, or refused the token: see the message.
   * - `Storage`: the identity this side has at the relay could not be read or kept: see `cause`.
   */
  readonly reason: "Unreachable" | "ProjectId" | "Refused" | "Storage";
  readonly message: string;
  readonly cause?: unknown;
}> {}
