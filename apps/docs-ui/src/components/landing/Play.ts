/**
 * The landing page's animations, started once the page has hydrated: their code loads then
 * (`motion/transfer.ts`, `motion/examples.ts`), and stops with the element.
 */
import { Effect, Schema, Stream } from "effect";
import { Component, Mount } from "effect/ui";

/** The hero's transfer, on its root. */
export const PlayTransfer = Mount.makeStream("PlayTransfer", {}, (node: HTMLElement) =>
  Stream.callback<never>(() =>
    Effect.acquireRelease(
      Effect.promise(() => import("#motion/transfer")).pipe(
        Effect.map(({ transfer }) => transfer(node)),
      ),
      (stop) => Effect.sync(stop),
    ),
  ),
);

/** The examples, on their root: `active` is the tab picked, and its scene plays. */
export const PlayExamples = Mount.make(
  "PlayExamples",
  { args: { active: Schema.Number } },
  (node: HTMLElement, _args, changes) =>
    Effect.acquireRelease(
      Effect.promise(() => import("#motion/examples")).pipe(
        Effect.map(({ examples }) => examples(node)),
      ),
      (examples) => Effect.sync(() => examples.stop()),
    ).pipe(
      Effect.flatMap((examples) =>
        Stream.runForEach(changes, ({ active }) => Effect.sync(() => examples.select(active))),
      ),
      Effect.scoped,
      Effect.as(Component.noop),
    ),
);
