/**
 * Three sends at once, over time. Six slots from left to right: a send holds the lock for two
 * of them, then waits for its receipt. What a bar means is in the legend under the lanes, so a
 * bar only has to hold its nonce.
 */
import type { Html } from "effect/ui/html";

import { Frame, note } from "./shapes.ts";

type Bar = "is-waits" | "is-lock" | "is-mined";

/** A bar over the slots `from` to `to` (grid lines; the first column holds the lane's name). */
const bar = <M>(h: Html.H<M>, kind: Bar, from: number, to: number, text = "") =>
  h.span.class("ethect-nl-bar", kind).attr("style", `grid-column: ${from} / ${to}`).children(text);

const legend = <M>(h: Html.H<M>, kind: Bar, text: string) =>
  h.li.children(h.i.class("ethect-nl-bar", kind), text);

export const NonceLock = <M>(h: Html.H<M>) =>
  Frame(
    h,
    "NonceLock",
    h.div
      .class("ethect-nl")
      .children(
        h.div
          .class("ethect-nl-lanes")
          .children(
            h.span.class("ethect-dg-title").children("A"),
            bar(h, "is-lock", 2, 4, "nonce 7"),
            bar(h, "is-mined", 4, 8),
            h.span.class("ethect-dg-title").children("B"),
            bar(h, "is-waits", 2, 4),
            bar(h, "is-lock", 4, 6, "nonce 8"),
            bar(h, "is-mined", 6, 8),
            h.span.class("ethect-dg-title").children("C"),
            bar(h, "is-waits", 2, 6),
            bar(h, "is-lock", 6, 8, "nonce 9"),
            note(h, "time", "ethect-nl-time"),
          ),
        h.ul
          .class("ethect-nl-legend")
          .children(
            legend(h, "is-waits", "waits for the lock"),
            legend(h, "is-lock", "holds the lock: a nonce, a signature, the send"),
            legend(h, "is-mined", "waits for its receipt"),
          ),
      ),
  );
