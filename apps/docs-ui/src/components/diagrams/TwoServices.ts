/**
 * Who is asked what: a program, its two services, and what stands behind each. The program on
 * top, one lane per service under it; what a lane carries is written beside it, and under it
 * when the frame is narrow.
 */
import type { Html } from "effect/ui/html";

import { Frame, node, note, wire } from "./shapes.ts";

const lane = <M>(h: Html.H<M>, service: string, who: string, tone: string, carries: string) =>
  h.div
    .class("ethect-ts-lane")
    .children(
      node(h, service, "ethect-ts-service"),
      wire(h),
      node(h, who, tone, "ethect-ts-who"),
      note(h, carries),
    );

export const TwoServices = <M>(h: Html.H<M>) =>
  Frame(
    h,
    "TwoServices",
    h.div
      .class("ethect-ts")
      .children(
        node(h, "your program"),
        h.div
          .class("ethect-ts-lanes")
          .children(
            lane(h, "Transport", "your node", "ethect-dg-is-node", "reads, simulations, receipts"),
            lane(
              h,
              "Signer",
              "the wallet, or a key",
              "ethect-dg-is-wallet",
              "accounts, signatures",
            ),
          ),
      ),
  );
