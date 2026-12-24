/**
 * A provider that a program makes: an effect for each request, what `Eip1193.make` gives.
 *
 * ```text
 * the effect succeeds       the promise gives the value, and `null` for nothing
 * it fails                  the promise rejects with an Error that has its code, message and data
 * with a TransportError     the same, with -32603 and its message: no node or wallet gave a code
 * it dies                   -32603, with the kind of the defect alone
 * the scope closes          4900 for what is still asked and for all that is asked after
 * ```
 *
 * It has a file of its own, so that a wallet made with it ships none of the code that reads.
 */
import { Cause, Effect, Exit, FiberSet, Option, type Scope } from "effect";
import type * as RpcError from "../errors/RpcError.ts";
import type { TransportError } from "../errors/TransportError.ts";
import * as Emitter from "../internal/emitter.ts";
import { codes } from "../internal/rpcCodes.ts";
import type * as Eip1193 from "./Eip1193.ts";

type Wire = typeof RpcError.Wire.Type;

/** What an answer fails with: a refusal with its code, or a `TransportError`, which gives -32603. */
type Failure = Wire | TransportError;

/** Rejects as a wallet does: with an `Error`, and no `data` when there is none. */
const reject = ({ code, message, data }: Wire): never => {
  throw Object.assign(new Error(message), data === undefined ? { code } : { code, data });
};

/** Why a request has no answer. What a defect says may hold what was being read: it is not told. */
const failureOf = (method: string, cause: Cause.Cause<Failure>): Wire =>
  Option.match(Cause.findErrorOption(cause), {
    onSome: (error) =>
      "code" in error ? error : { code: codes.InternalError, message: error.message },
    onNone: () => {
      const defect = Cause.squash(cause);
      const kind = defect instanceof Error ? defect.name : typeof defect;
      return { code: codes.InternalError, message: `The wallet failed at ${method}: ${kind}` };
    },
  });

const closed: Wire = { code: codes.Disconnected, message: "The wallet is closed" };

export const make = <R = never>(
  answer: (method: string, params: unknown) => Effect.Effect<unknown, Failure, R>,
): Effect.Effect<
  { readonly provider: Eip1193.Provider; readonly emit: Emitter.Emitter["emit"] },
  never,
  R | Scope.Scope
> =>
  Effect.map(FiberSet.makeRuntimePromise<R>(), (run) => {
    const { emit, on, removeListener } = Emitter.make();
    const provider: Eip1193.Provider = {
      on,
      removeListener,
      request: ({ method, params = [] }) =>
        run(Effect.exit(Effect.suspend(() => answer(method, params)))).then(
          Exit.match({
            onSuccess: (value) => value ?? null,
            onFailure: (cause) => reject(failureOf(method, cause)),
          }),
          // the exit of a request is always given, but to one that the scope interrupted
          () => reject(closed),
        ),
    };
    return { provider, emit };
  });
