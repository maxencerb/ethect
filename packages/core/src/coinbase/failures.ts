/**
 * What the provider rejects with: an error object of EIP-1193, by its code. The
 * wallet's own errors go through as it sent them.
 */
import { Data } from "effect";
import { isWire } from "../internal/isWire.ts";
import { codes } from "../internal/rpcCodes.ts";
import type * as RpcError from "../errors/RpcError.ts";
import { notSent } from "../signer/refusals.ts";

export type Failure = typeof RpcError.Wire.Type;

/** The person said no, the window closed or the app gave up. A posted payment is still in doubt. */
export const rejected = (message: string): Failure => ({
  code: codes.UserRejectedRequest,
  message,
});

/** No account is connected, or the wallet does not know this page any more. */
export const unauthorized = (message: string): Failure => ({ code: codes.Unauthorized, message });

/** This wallet cannot do what was asked. */
export const unsupported = (message: string): Failure => ({
  code: codes.UnsupportedMethod,
  message,
});

/** Nobody refused, and it did not work. */
export const internal = (message: string): Failure => ({ code: codes.InternalError, message });

/** The same failure, of a payment the wallet was not asked for: whoever reads it may pay again. */
export const unsent = (failure: Failure): Failure => ({ ...failure, data: notSent });

/** No window, so nothing was asked. */
export const unopened = (message: string): Failure => unsent(internal(message));

/**
 * What the wallet itself refused. Its window is its own to close: the page closes it for the rest.
 */
export class Refused extends Data.TaggedError("Refused")<{ readonly failure: Failure }> {}

/**
 * The window closed itself before this was posted in it, as it does once it has answered. Nobody
 * said no: it is asked in another one.
 */
export class Left extends Data.TaggedError("Left") {}

/** An error of the wallet, as it sent it. One without a code or a message gets them. */
export const sent = (error: unknown): Failure =>
  isWire(error) ? error : internal("The wallet answered with an error that cannot be read");
