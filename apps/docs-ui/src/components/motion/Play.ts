/**
 * Starts a player once its element is on the page: the motion code (`motion/start.ts`) loads
 * then, and only on a page that has a player. The player stops when the element goes.
 *
 * The server renders the player whole; until it starts, its controls are hidden
 * (`data-ready`, `styles/motion/playback.css`).
 */
import { Effect, Schema, Stream } from "effect";
import { Mount } from "effect/ui";

export const Player = Schema.Literals(["trace", "portfolio"]);
export type Player = typeof Player.Type;

export const Play = Mount.makeStream(
  "Play",
  { args: { player: Player } },
  (node: HTMLElement, { player }) =>
    Stream.callback<never>(() =>
      Effect.acquireRelease(
        Effect.promise(() => import("#motion/start")).pipe(
          Effect.map((start) => {
            const stop = start[player](node);
            node.dataset.ready = "";
            return stop;
          }),
        ),
        (stop) => Effect.sync(stop),
      ),
    ),
);
