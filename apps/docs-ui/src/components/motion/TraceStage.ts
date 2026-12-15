/**
 * The scene of a trace, behind the player's controls: the scenery, then what the trace's family
 * draws. A `demo` trace moves values between devices; the others show the operation of the
 * stage on a sign, with a scene of their own on top (an exchange over a link, a guide's story,
 * a batch). `aria-hidden`: the captions and the transcript say it all.
 *
 * Styles: `styles/motion/stage.css`.
 */
import type { Html } from "effect/ui/html";

import type { Trace } from "#motion/trace";
import { BatchScene } from "./BatchScene.ts";
import { DemoScene } from "./DemoScene.ts";
import { ExampleScene } from "./ExampleScene.ts";
import { ExchangeScene } from "./ExchangeScene.ts";
import { GuideScene } from "./GuideScene.ts";
import { Scenery, Vista } from "./Scenery.ts";

export const TraceStage = <M>(h: Html.H<M>, slug: string, trace: Trace) => {
  const { paths } = trace;
  const family = trace.family ?? "demo";
  const exchanges = paths.map((path) => path.exchange);
  const operations =
    family === "demo"
      ? undefined
      : paths.map((path) => path.steps.map(([, , operation]) => operation));
  return h.div
    .class("trace-stage")
    .attrs({
      "aria-hidden": "true",
      "data-pagefind-ignore": "",
      "data-trace-stage": "",
      "data-operations": operations && JSON.stringify(operations),
      "data-family": family,
    })
    .children(
      Scenery(h),
      Vista(h),
      operations === undefined
        ? DemoScene(
            h,
            paths.flatMap((path) => (path.demo === undefined ? [] : [path.demo])),
          )
        : h.div.class("operation").children(operations[0]?.[0] ?? ""),
      paths.map(
        ({ example }, index) =>
          example !== undefined &&
          h.div
            .attrs({ "data-example": `${index}`, hidden: index === 0 ? undefined : "" })
            .children(ExampleScene(h, example)),
      ),
      exchanges.some(Boolean) && ExchangeScene(h, exchanges),
      family === "guide" && GuideScene(h, slug),
      family === "batch" && BatchScene(h, slug),
    );
};
