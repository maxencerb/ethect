/**
 * The illustration of an execution trace (`TraceStage.astro`): the operation label, and the
 * painters of the scenes the stage holds. Each painter's code loads on its own, only on a page
 * whose trace has that scene, and paints the current frame as soon as it arrives.
 */
import { Effect } from "effect";

import type { Draw, Scene } from "./playback.ts";

type Painter = Draw;

/** The painters the stage needs, each as the import that makes it. */
function painters(host: HTMLElement, stage: HTMLElement): ReadonlyArray<() => Promise<Painter>> {
  const demo = stage.querySelector<HTMLElement>("[data-demo]");
  const exchange = stage.querySelector<HTMLElement>("[data-exchange]");
  const guide = stage.querySelector<HTMLElement>("[data-guide]");
  const example = stage.querySelector<HTMLElement>("[data-example]");
  const loaders: Array<() => Promise<Painter>> = [];
  if (demo) loaders.push(() => import("./demo-scene").then(({ demoScene }) => demoScene(demo)));
  if (example)
    loaders.push(() =>
      import("../landing/example-motion").then(({ animateExample }) => {
        const render = animateExample(example.querySelector("svg")!);
        return (index, time) => {
          example.hidden = index !== Number(example.dataset.example);
          if (!example.hidden) render(time);
        };
      }),
    );
  if (stage.dataset.family === "batch")
    loaders.push(() => import("./batch-scene").then(({ batchScene }) => batchScene(host)));
  if (guide) loaders.push(() => import("./guide-scene").then(({ guideScene }) => guideScene(host)));
  if (exchange)
    loaders.push(() =>
      import("./exchange-scene").then(({ exchangeScene }) => exchangeScene(exchange)),
    );
  return loaders;
}

export const traceScene: Scene = (host) =>
  Effect.gen(function* () {
    const stage = host.querySelector<HTMLElement>("[data-trace-stage]")!;
    const operation = stage.querySelector<HTMLElement>(".operation");
    const operations: ReadonlyArray<ReadonlyArray<string>> = JSON.parse(
      stage.dataset.operations ?? "[]",
    );
    const loaded: Array<Painter> = [];
    let last: [path: number, time: number] = [0, 0];

    // Interrupted with the player: a painter that arrives after the element left is dropped.
    yield* Effect.forEach(
      painters(host, stage),
      (load) =>
        Effect.promise(load).pipe(
          Effect.map((paint) => {
            loaded.push(paint);
            paint(...last);
          }),
        ),
      { concurrency: "unbounded", discard: true },
    ).pipe(Effect.forkScoped);

    return (path, time) => {
      if (operation) {
        const labels = operations[path];
        const label = labels[Math.min(labels.length - 1, Math.floor(time / 3))];
        if (operation.textContent !== label) operation.textContent = label;
      }
      last = [path, time];
      for (const paint of loaded) paint(path, time);
    };
  });
