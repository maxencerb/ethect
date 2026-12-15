/**
 * The package's entry points, a row each: its import path, what it holds, a few of its names.
 * A summary of the dependencies comes first, styled as the section's own text.
 *
 * Styles: `styles/landing/entries.css`.
 */
import type { Html } from "effect/ui/html";

import { Icon } from "#components/Icon";
import { dependencies, entries, peers } from "#landing/content";

export const Entries = <M>(h: Html.H<M>) =>
  h.div.class("entries").children(
    h.p
      .class("summary")
      .children(
        "Start with the core APIs or import a specific module. The package uses ",
        h.code(dependencies[0] ?? ""),
        " for secp256k1 signatures and ",
        h.code(dependencies[1] ?? ""),
        " for Keccak-256. Its only peer dependency is ",
        h.code(peers.join(", ")),
        ".",
      ),
    h.div.class("catalog").children(
      entries.map((entry) =>
        h.a
          .key(entry.path)
          .attr("href", entry.href)
          .children(
            h.code.attr("translate", "no").children(entry.path),
            h.div(h.strong(entry.title), h.small.attr("translate", "no").children(entry.names)),
            h.span(entry.detail),
            Icon(h, "arrow", 18),
          ),
      ),
    ),
  );
