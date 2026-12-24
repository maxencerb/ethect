/**
 * What the provider rejects with: an error object of EIP-1193, by its code. The
 * wallet's own errors go through as it sent them.
 */
import { Cause, Data, Option, Schema } from "effect";
import { codes } from "../internal/rpcCodes.ts";
import * as RpcError from "../errors/RpcError.ts";

export type Failure = typeof RpcError.Wire.Type;

/** The person said no, or closed the window. */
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

/**
 * What ended a request, with a code whatever it is. A defect is told by its kind alone: what it
 * says may hold what was being read.
 */
export const ended = <E>(cause: Cause.Cause<E>): E | Failure =>
  Option.getOrElse(Cause.findErrorOption(cause), () => {
    const defect = Cause.squash(cause);
    const kind = defect instanceof Error ? defect.name : typeof defect;
    return internal(`The page failed while the wallet was asked: ${kind}`);
  });

/** What the wallet itself refused. Its window is its own to close: the page closes it for the rest. */
export class Refused extends Data.TaggedError("Refused")<{ readonly failure: Failure }> {}

const isFailure = Schema.is(RpcError.Wire);

/** An error of the wallet, as it sent it. One without a code or a message gets them. */
export const sent = (error: unknown): Failure =>
  isFailure(error) ? error : internal("The wallet answered with an error that cannot be read");

/** The failure as a provider rejects with it: an `Error` that has the code. */
export const thrown = ({ code, message, data }: Failure): Error =>
  Object.assign(new Error(message), data === undefined ? { code } : { code, data });
