/**
 * A question that one member of a merged transport alone can answer: an operation waits at the
 * bundler that took it, and the others do not know it. A program asks it in a way of its own, as
 * most questions are for any member, and one answer is enough.
 *
 * ```text
 * every member is asked, side by side
 *   one has it                       → its answer, whatever the others say
 *   none has it, and one failed      → that failure: it may be the one
 *   none has it                      → the answer of the first that said so
 *   none takes the question          → the refusal of the first
 * ```
 */
import { Context, Deferred, Effect, Result } from "effect";
import { isUnasked } from "../signer/refusals.ts";
import type { Error } from "./service.ts";
import type { Member, Request } from "./Transport.ts";

interface OfOne {
  readonly method: string;
  /** Whether an answer says that who gave it is the one. */
  readonly isThere: (answer: unknown) => boolean;
}

/** Reference: which question is for one member alone. It is said inside the library only. */
export const OfOne: Context.Reference<OfOne | undefined> = Context.Reference<OfOne | undefined>(
  "@ethect/core/Transport/OfOne",
  { defaultValue: () => undefined },
);

/** What the members say together. */
const together = (
  said: ReadonlyArray<Result.Result<unknown, Error>>,
  { method, isThere }: OfOne,
): Result.Result<unknown, Error> | undefined =>
  said.find((one) => Result.isSuccess(one) && isThere(one.success)) ??
  said.find((one) => Result.isFailure(one) && !isUnasked(one.failure, method)) ??
  said.find(Result.isSuccess) ??
  said[0];

/** Asks every member, until one has it. */
export const askEach = (
  members: ReadonlyArray<Member>,
  request: Request,
  question: OfOne,
): Effect.Effect<unknown, Error> =>
  Effect.gen(function* () {
    const found = yield* Deferred.make<unknown>();
    const all = Effect.forEach(
      members,
      (member) =>
        Effect.tap(Effect.result(member.request(request)), (said) =>
          Result.isSuccess(said) && question.isThere(said.success)
            ? Deferred.succeed(found, said.success)
            : Effect.void,
        ),
      { concurrency: "unbounded" },
    );
    return yield* Effect.raceFirst(
      Deferred.await(found),
      Effect.flatMap(all, (said) => Effect.fromResult(together(said, question)!)),
    );
  });
