/**
 * Why a wallet did not do what its person asked for, as the page says it.
 *
 * ```text
 * a phone, a popup    the `data` of the error of the wallet has a `reason: { _tag }`. It is read by
 *                     its shape: this package knows nothing of WalletConnect or Coinbase
 * the wallet          its code and its words, which core has already read
 * ```
 *
 * The messages of ethect are in English and for a developer: the page shows none of them. It shows the
 * words of a wallet, for a failure that nothing here knows.
 */
import { Predicate } from "effect";
import type { Signer } from "@ethect/core";
import type { Failure, MovingFailure } from "./data.ts";

/** What a wallet that is no extension says in the `data` of its error, by its `reason`. */
const known: ReadonlyMap<unknown, Failure["reason"]> = new Map([
  // of a code: nobody approved it in time
  ["NoAnswer", "expired"],
  ["Unsupported", "unsupported"],
  ["Unreachable", "unreachable"],
  ["ProjectId", "notSetUp"],
  ["PopupBlocked", "blocked"],
]);

const tagOf = (value: unknown): unknown =>
  Predicate.hasProperty(value, "_tag") ? value._tag : undefined;

/** Whether an error was made by ethect, for a wallet that is no extension, and not by the wallet. */
const isOwn = (data: unknown): boolean =>
  Predicate.hasProperty(data, "sent") ||
  ["WalletConnectError", "RelayError"].includes(tagOf(data) as string);

/** Why a wallet did not connect. */
export const failureOf = (error: Signer.Rejected | Signer.Error): Failure => {
  if (error._tag === "SignerRejected") return { reason: "refused" };
  const { cause, reason } = error;
  const data = cause?._tag === "RpcError" ? cause.data : undefined;
  if (isOwn(data)) {
    const why = Predicate.hasProperty(data, "reason") ? tagOf(data.reason) : undefined;
    return { reason: known.get(why) ?? "unknown" };
  }
  if (reason._tag === "RequestPending") return { reason: "pending" };
  if (reason._tag === "Unauthorized") return { reason: "noAccount" };
  // of an answer that cannot be read, the words are ours
  const words = cause?._tag === "RpcError" ? cause.message.trim() : "";
  return { reason: "unknown", ...(words !== "" && { words }) };
};

/** Why a wallet did not go to another network. */
export const movingFailure = (error: Signer.Rejected | Signer.Error): MovingFailure => {
  if (error._tag === "SignerRejected") return { reason: "refused" };
  const { cause, reason } = error;
  // A session has the networks that its phone approved: for another one, it says so each time.
  if (cause?._tag === "RpcError" && cause.reason._tag === "ChainDisconnected") {
    return { reason: "cannot" };
  }
  switch (reason._tag) {
    case "RequestPending":
      return { reason: "pending" };
    case "UnknownChain":
    case "Unsupported":
      return { reason: "cannot" };
    default:
      return { reason: "unknown" };
  }
};
