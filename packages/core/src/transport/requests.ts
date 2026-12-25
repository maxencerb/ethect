/**
 * What a wallet is asked: the requests of an EIP-1193 provider, without what it pushes. A signer and
 * a connection take this one, and carry no code for subscriptions. `provider.ts` adds them.
 */
import { Cause, Clock, Effect, Exit, identity, LogLevel, Option } from "effect";
import type * as Eip1193 from "./Eip1193.ts";
import { mark } from "../internal/chain.ts";
import { isWire } from "../internal/isWire.ts";
import * as RpcError from "../errors/RpcError.ts";
import * as JsonRpc from "./jsonRpc.ts";
import type { Transport } from "./service.ts";

/** An error that throws while it is read is the wallet's all the same: `fromWire` says so. */
const isRpcError = (error: unknown): error is typeof RpcError.Wire.Type => {
  try {
    return isWire(error);
  } catch {
    return true;
  }
};

/**
 * What became of a request, as a log at the Debug level: the method is the
 * message, and the annotations say how long it took (`ms`), what was sent
 * (`params`), and the answer as the provider gave it (`answer`), what it
 * rejected with (`error`), or that the request was given up (`interrupted`).
 */
const logged =
  (method: string, params: unknown, started: number) => (exit: Exit.Exit<unknown, unknown>) =>
    Effect.flatMap(Clock.currentTimeMillis, (now) =>
      Effect.logDebug(method).pipe(
        Effect.annotateLogs({
          ms: now - started,
          params,
          ...(Exit.isSuccess(exit)
            ? { answer: exit.value }
            : Option.match(Cause.findErrorOption(exit.cause), {
                onSome: (error) => ({ error }),
                onNone: () => ({ interrupted: true }),
              })),
        }),
      ),
    );

// Whether a Debug log would be written, read where the request is made: below that level the
// log, its clock and its annotations are not made at all.
const debugging = LogLevel.isEnabled("Debug");

/** What a wallet is asked with, and nothing it pushes. */
export const requests = (provider: Eip1193.Provider): Transport["Service"] => {
  const sent = (method: string, params: JsonRpc.Params) =>
    Effect.tryPromise({
      try: () => provider.request({ method, params }),
      catch: identity,
    });
  const request: Transport["Service"]["request"] = (method, params) =>
    Effect.flatMap(debugging, (debug) =>
      debug
        ? Effect.flatMap(Clock.currentTimeMillis, (started) =>
            Effect.onExit(sent(method, params), logged(method, params, started)),
          )
        : sent(method, params),
    ).pipe(
      Effect.mapError((error) =>
        isRpcError(error) ? RpcError.fromWire(error) : JsonRpc.malformed(error, error),
      ),
    );
  const transport = { request };
  // on whichever chain the wallet is: a memory of its reads keeps nothing by a rule
  mark(transport);
  return transport;
};
