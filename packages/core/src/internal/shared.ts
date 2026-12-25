import { Effect, type Exit } from "effect";
import * as Now from "./now.ts";
import { asked } from "./together.ts";

/** How long an answer is on its way before the next one asks for itself, in milliseconds. */
export const LATE = 5000;

/**
 * One question that several ask at once, with a place of its own for the answer: see
 * `together.ts`. It gives what waits for the answer, once the question has left.
 *
 * An answer that is late may never come. A server that runs each request apart, as Cloudflare
 * Workers do, stops what a request asked as soon as that request is over, its timers included. So
 * nobody joins a question that left five seconds ago: the next one asks again.
 */
export const shared = <A, E, R>(
  question: Effect.Effect<A, E, R>,
  keeps: (exit: Exit.Exit<A, E>) => boolean,
): Effect.Effect<Effect.Effect<A, E>, never, R> => {
  let answer: Effect.Effect<A, E> | undefined;
  let isAnswered = () => false;
  let since = 0;
  const ask = asked(
    {
      get: () => answer,
      set: (next, isDone = isAnswered) => {
        answer = next;
        isAnswered = isDone;
      },
    },
    question,
    keeps,
  );
  return Effect.flatMap(Now.now, (now) => {
    if (answer === undefined || (!isAnswered() && now - since >= LATE)) {
      answer = undefined;
      since = now;
    }
    return ask;
  });
};
