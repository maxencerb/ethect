/**
 * The pages of an indexer, and a block that is replaced. One grid for both rows, so that the
 * new blocks sit under the ones they replace. A past page covers a range, a page at the head is
 * one block.
 */
import type { Html } from "effect/ui/html";

import { Frame, note, title } from "./shapes.ts";

const page = <M>(h: Html.H<M>, blocks: string, kind?: "is-range" | "is-gone" | "is-new") =>
  h.span.class("ethect-ip-page", kind).children(blocks);

export const IndexerPages = <M>(h: Html.H<M>) =>
  Frame(
    h,
    "IndexerPages",
    h.div
      .class("ethect-ip")
      .children(
        title(h, "the pages you saved", "ethect-ip-label"),
        page(h, "100 to 149", "is-range"),
        page(h, "150 to 199", "is-range"),
        page(h, "200"),
        page(h, "201", "is-gone"),
        page(h, "202", "is-gone"),
        note(h, "the past: one page per range", "ethect-ip-under", "is-past"),
        note(h, "the head: one page per block", "ethect-ip-under", "is-head"),
        title(h, "block 201 is replaced", "ethect-ip-label"),
        note(h, "kept as they are", "ethect-ip-kept"),
        page(h, "201", "is-new"),
        page(h, "202", "is-new"),
        note(
          h,
          "the next page starts at 201, not at 203: it replaces everything from 201 on",
          "ethect-ip-under",
          "is-rule",
        ),
      ),
  );
