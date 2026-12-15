/**
 * The last call to start: a title with its last word in colour, the quick start, why ethect,
 * and the install command again.
 *
 * Styles: `styles/landing/closing.css`.
 */
import type { Html } from "effect/ui/html";

import { Icon } from "#components/Icon";
import { closing } from "#landing/content";
import { Install, type InstallOptions } from "./Install.ts";

const accent = closing.title.lastIndexOf(" ") + 1;

export const Closing = <M>(h: Html.H<M>, install: InstallOptions<M>) =>
  h.section.class("landing-wrap", "closing", "not-content").children(
    h.div(
      h.p.class("landing-kicker").children("Quick start"),
      h.h2
        .class("landing-title")
        .children(closing.title.slice(0, accent), h.span(closing.title.slice(accent))),
      h.p.class("description").children(closing.text),
    ),
    h.div.class("actions").children(
      h.a
        .class("landing-primary")
        .attr("href", "/getting-started/quick-start")
        .children("Open quick start ", Icon(h, "arrow", 19)),
      h.a
        .class("landing-secondary")
        .attr("href", "/getting-started/why-ethect")
        .children(Icon(h, "guide", 18), " Why ethect?"),
      Install(h, install),
    ),
  );
