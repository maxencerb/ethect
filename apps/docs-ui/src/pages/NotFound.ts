/**
 * The page for a path with no page. The build writes it to `404.html`, which Cloudflare serves
 * for any unknown path.
 */
import { Schema } from "effect";
import { Head } from "effect/ui";
import { Html } from "effect/ui/html";

export const NotFound = Html.component({
  name: "NotFound",
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => [Head.title("Page not found")],
  view: (h) =>
    h.div
      .class("not-found")
      .children(
        h.h1("Page not found"),
        h.p("This page does not exist, or it moved."),
        h.a.attr("href", "/").children("Back to the start"),
      ),
});
