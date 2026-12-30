/** How the wallet over a Safe refuses a request: with the codes of EIP-1193 and EIP-5792. */
import { Effect } from "effect";
import { codes } from "../../internal/rpcCodes.ts";
import type { SafeAppError } from "../../internal/safeAppError.ts";

/** What a request is refused with, as a wallet rejects one. */
export interface Refusal {
  readonly code: number;
  readonly message: string;
  readonly data?: unknown;
}

export const refuse = (code: number, message: string): Effect.Effect<never, Refusal> =>
  Effect.fail({ code, message });

/** What the page around says when its user closes the window. */
const REJECTED = "Transaction was rejected";

/** Whether its user closed the window. */
export const isRejected = ({ reason }: SafeAppError): boolean =>
  reason._tag === "Refused" && reason.answer === REJECTED;

/** What it did not give, as a wallet says it. */
export const refusalOf = (error: SafeAppError): Refusal => {
  const { message, reason } = error;
  if (isRejected(error)) return { code: codes.UserRejectedRequest, message };
  const isAway = reason._tag === "Outside" || reason._tag === "NoAnswer";
  return { code: isAway ? codes.Disconnected : codes.InternalError, message };
};
