/** Asking the bundler about an operation: what it answers with an error is read as a refusal. */
import { Effect } from "effect";
import { chainOf } from "../../internal/chain.ts";
import type { CodecError } from "../../errors/CodecError.ts";
import { ask } from "../../internal/ask.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { Bundler, ask as toBundler } from "../bundler/service.ts";
import type { On, Unsigned } from "../UserOperation.ts";
import { type About, isRefusal, read, type UserOperationRefused } from "./refused.ts";

/** What the account can pay with, read when a refusal says it is too little. */
type Held<R> = Effect.Effect<bigint | undefined, never, R>;

/**
 * A request about an operation, sent to the bundler.
 *
 * ```text
 * it refuses the operation     → UserOperationRefused. When the account cannot pay, with what it
 *                                holds and what it needs
 * any other answer, or none    → the error, as the transport gives it
 * ```
 *
 * What it needs is a matter of its gas limits. An operation that has none yet comes with
 * `limited`, that finds them.
 */
export const asked = <A, R, L = never>(
  call: Effect.Effect<A, Error | CodecError, Transport>,
  operation: Unsigned,
  on: On,
  held: Held<R>,
  limited: Effect.Effect<Unsigned, never, L> = Effect.succeed(operation),
): Effect.Effect<A, UserOperationRefused | Error, Bundler | R | L> =>
  Effect.catchTag(toBundler(ask(call)), "RpcError", (cause) =>
    Effect.gen(function* () {
      if (!isRefusal(cause)) return yield* cause;
      const { transport } = yield* Bundler;
      const about: About = { ...on, operation, chain: chainOf(transport) };
      const refusal = read(cause, about);
      if (refusal.reason._tag !== "CannotPay") return yield* refusal;
      const [has, needs] = yield* Effect.all([held, limited], { concurrency: "unbounded" });
      return yield* read(cause, { ...about, operation: needs }, has);
    }),
  );
