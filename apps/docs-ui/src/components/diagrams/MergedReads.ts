/**
 * What merges in a read: the reads of one `Call.all`, gathered into one request, answered by
 * the node at one block. A row when there is room (the reads in a column, a bracket that closes
 * them into one wire), a column when there is not.
 */
import type { Html } from "effect/ui/html";

import { Frame, node, note, wire } from "./shapes.ts";

const stop = <M>(h: Html.H<M>, name: string, says: string, tone?: string) =>
  h.div.class("ethect-mr-stop").children(node(h, name, tone), note(h, says));

export const MergedReads = <M>(h: Html.H<M>) =>
  Frame(
    h,
    "MergedReads",
    h.div
      .class("ethect-mr")
      .children(
        h.div
          .class("ethect-mr-reads")
          .children(
            node(h, "balanceOf(USDC)"),
            node(h, "balanceOf(USDT)"),
            node(h, "balanceOf(DAI)"),
            h.span.class("ethect-dg-note").children("… seventeen more"),
          ),
        h.span.class("ethect-mr-join"),
        wire(h, "ethect-mr-wire"),
        stop(h, "eth_call to Multicall3", "one request"),
        wire(h, "ethect-mr-wire"),
        stop(h, "your node", "one block", "ethect-dg-is-node"),
      ),
  );
