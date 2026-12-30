/** The fibers of one program that ask for a key together: one of them asks the signer, for all. */
import { Deferred, Effect, Exit } from "effect";
import { type Alive, alive, stopped } from "../../internal/alive.ts";
import type { Input } from "../../internal/calls.ts";
import { leaves } from "../../internal/limit.ts";
import { limited, timedOut } from "../limited.ts";
import {
  type Asked,
  gaveUp,
  type Needs,
  type Overtaken,
  type Refusal,
  type Service,
} from "./asked.ts";
import { under } from "./asking.ts";
import type { Sent } from "./found.ts";

/** The one that asks for a key. */
interface Asking {
  /** How it ended. Nothing when it gave up: whoever waits looks itself. */
  readonly answer: Deferred.Deferred<Exit.Exit<Sent, Refusal | Overtaken> | undefined>;
  /** Who it is, once it began: it may be stopped with the request of a server that it was in. */
  who?: Alive;
}

/** The answers that are on their way, by service, and by the calls and their key. */
const going = new WeakMap<Service, Map<string, Asking>>();

/** The same for whoever asks for a key while another fiber does: one of them looks and signs. */
export const alone = (
  once: Service,
  options: Asked,
  input: Input,
): Effect.Effect<Sent, Refusal | Overtaken, Needs> =>
  Effect.uninterruptibleMask((restore) =>
    Effect.suspend(() => {
      const all = going.get(once) ?? new Map<string, Asking>();
      going.set(once, all);
      const { contents, left } = options;
      const key = `${contents} ${options.key}`;
      const there = all.get(key);
      if (there !== undefined) {
        const { answer } = there;
        // what the one that was stopped wrote is under the key, as that of another program would be
        const gone = Effect.map(
          Effect.repeat(
            stopped(() => (there.who === undefined ? [] : [there.who])),
            { until: (isStopped) => isStopped },
          ),
          () => {
            if (all.get(key) === there) all.delete(key);
            return undefined;
          },
        );
        // the other one may have it signed after this one gave up
        const heard = Effect.andThen(
          leaves("unnamed"),
          Effect.raceFirst(Deferred.await(answer), gone),
        );
        return Effect.flatMap(left, (left) =>
          restore(limited(heard, left, (reached) => Effect.fail(timedOut(reached)))),
        ).pipe(Effect.flatMap((exit) => exit ?? restore(alone(once, options, input))));
      }
      const mine: Asking = { answer: Deferred.makeUnsafe() };
      all.set(key, mine);
      const asking = alive(under(once, options, input), (who) => {
        mine.who = who;
      });
      return Effect.onExit(restore(asking), (exit) => {
        if (all.get(key) === mine) all.delete(key);
        const isNoAnswer = Exit.isFailure(exit) && gaveUp(exit.cause);
        return Deferred.succeed(mine.answer, isNoAnswer ? undefined : exit);
      });
    }),
  );
