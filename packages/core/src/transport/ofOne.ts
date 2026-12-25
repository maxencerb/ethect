/**
 * A question that one member of a merged transport alone can answer: an operation waits at the
 * bundler that took it, and the others do not know it. A program asks it in a way of its own, as
 * most questions are for any member, and one answer is enough.
 *
 * ```text
 * every member is asked, side by side
 *   one has it                       → its answer, whatever the others say
 *   none has it, and one failed, or  → that failure: it may be the one
 *   said nothing for three seconds
 *   none has it                      → the answer of the first that said so
 *   none knows the method            → the refusal of the first
 * ```
 *
 * One that does not know the method is passed over, and no other: HTTP 401, 402 and 403 are what a
 * member says of a key that was turned off, and it may have taken the operation before.
 */
import { Context, Deferred, Duration, Effect, Result } from "effect";
import { isUnknownMethod } from "../signer/refusals.ts";
import type { Error } from "./service.ts";
import { within } from "./timeout.ts";
import type { Member, Request } from "./Transport.ts";

/** How long each member has: one that hangs holds up what the others say. */
const LIMIT = Duration.seconds(3);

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
  { isThere }: OfOne,
): Result.Result<unknown, Error> | undefined =>
  said.find((one) => Result.isSuccess(one) && isThere(one.success)) ??
  said.find((one) => Result.isFailure(one) && !isUnknownMethod(one.failure)) ??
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
        within({ name: member.name, timeout: LIMIT }, request.method, member.request(request)).pipe(
          Effect.result,
          Effect.tap((said) =>
            Result.isSuccess(said) && question.isThere(said.success)
              ? Deferred.succeed(found, said.success)
              : Effect.void,
          ),
        ),
      { concurrency: "unbounded" },
    );
    return yield* Effect.raceFirst(
      Deferred.await(found),
      Effect.flatMap(all, (said) => Effect.fromResult(together(said, question)!)),
    );
  });
