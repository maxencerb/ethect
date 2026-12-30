/**
 * What a wallet is asked with. `provider.ts` adds what it pushes, its subscriptions: a signer and
 * a connection need none, and ship none.
 */
import { Cause, Clock, Effect, Exit, LogLevel, Option } from "effect";
import * as RpcError from "../errors/RpcError.ts";
import { mark } from "../internal/chain.ts";
import { isWire } from "../internal/isWire.ts";
import type * as Eip1193 from "./Eip1193.ts";
import * as JsonRpc from "./jsonRpc.ts";
import type { Error, Transport } from "./service.ts";

/** An error that throws while it is read is the wallet's all the same: `fromWire` says so. */
const isRpcError = (error: unknown): error is typeof RpcError.Wire.Type => {
  try {
    return isWire(error);
  } catch {
    return true;
  }
};

/**
 * What became of a request, as a log at the Debug level: the method is the message, and the
 * annotations say how long it took (`ms`) and its `outcome`: `answered`, `interrupted`, or `refused`
 * with the `reason` and the `code` of the refusal.
 *
 * What was sent and what came are not in it: they are the URL of a node that is offered to the wallet,
 * a message to sign, a signature.
 */
const logged = (method: string, started: number) => (exit: Exit.Exit<unknown, Error>) =>
  Effect.flatMap(Clock.currentTimeMillis, (now) =>
    Effect.logDebug(method).pipe(
      Effect.annotateLogs({
        ms: now - started,
        ...(Exit.isSuccess(exit)
          ? { outcome: "answered" }
          : Option.match(Cause.findErrorOption(exit.cause), {
              onSome: (error) => ({
                outcome: "refused",
                reason: error.reason._tag,
                ...(error._tag === "RpcError" && { code: error.code }),
              }),
              onNone: () => ({ outcome: "interrupted" }),
            })),
      }),
    ),
  );

// Whether a Debug log would be written, read where the request is made: below that level the
// log, its clock and its annotations are not made at all.
const debugging = LogLevel.isEnabled("Debug");

/** The `Transport` service over an EIP-1193 provider: each request is one of the provider. */
export const requests = (provider: Eip1193.Provider): Transport["Service"] => {
  const sent: Transport["Service"]["request"] = (method, params) =>
    Effect.tryPromise({
      try: () => provider.request({ method, params }),
      catch: (error) =>
        isRpcError(error) ? RpcError.fromWire(error) : JsonRpc.malformed(error, error),
    });
  const transport: Transport["Service"] = {
    request: (method, params) =>
      Effect.flatMap(debugging, (debug) =>
        debug
          ? Effect.flatMap(Clock.currentTimeMillis, (started) =>
              Effect.onExit(sent(method, params), logged(method, started)),
            )
          : sent(method, params),
      ),
  };
  // on whichever chain the wallet is: a memory of its reads keeps nothing by a rule
  mark(transport);
  return transport;
};
