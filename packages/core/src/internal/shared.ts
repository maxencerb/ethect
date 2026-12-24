import type { Effect, Exit } from "effect";
import { asked } from "./together.ts";

/**
 * One question that several ask at once, with a place of its own for the answer: see
 * `together.ts`. It gives what waits for the answer, once the question has left.
 */
export const shared = <A, E, R>(
  question: Effect.Effect<A, E, R>,
  keeps: (exit: Exit.Exit<A, E>) => boolean,
): Effect.Effect<Effect.Effect<A, E>, never, R> => {
  let answer: Effect.Effect<A, E> | undefined;
  return asked(
    {
      get: () => answer,
      set: (next) => {
        answer = next;
      },
    },
    question,
    keeps,
  );
};
