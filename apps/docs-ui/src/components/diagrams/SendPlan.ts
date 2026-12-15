/**
 * The plan of a send: the same two calls, and the steps `Tx.plan` makes of them for each kind
 * of signer. A box drawn around calls is one step, which is one signature.
 */
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

import { Frame, node, note, title, wire } from "./shapes.ts";

const signer = <M>(h: Html.H<M>, who: string, steps: View.Content<M>, outcome: string) =>
  h.div
    .class("ethect-dg-region", "ethect-sp-signer")
    .children(
      title(h, who),
      steps,
      h.p.class("ethect-dg-note", "ethect-dg-said").children(outcome),
    );

const wallet = "ethect-dg-is-wallet";

export const SendPlan = <M>(h: Html.H<M>) =>
  Frame(
    h,
    "SendPlan",
    h.div
      .class("ethect-sp")
      .children(
        h.div
          .class("ethect-sp-calls")
          .children(note(h, "the calls"), node(h, "approve"), node(h, "deposit")),
        h.div
          .class("ethect-sp-plan")
          .children(
            wire(h, "is-down"),
            h.span.class("ethect-dg-title").children("Tx.plan"),
            note(h, "a box is one step: one signature"),
          ),
        h.div
          .class("ethect-sp-signers")
          .children(
            signer(
              h,
              "a local key",
              h.div
                .class("ethect-sp-steps")
                .children(
                  h.span.class("ethect-sp-step").children(node(h, "approve"), node(h, "deposit")),
                ),
              "two transactions, sent together",
            ),
            signer(
              h,
              "a wallet that batches",
              h.div
                .class("ethect-sp-steps")
                .children(
                  h.span
                    .class("ethect-sp-step", "is-one")
                    .children(node(h, "approve", wallet), node(h, "deposit", wallet)),
                ),
              "one prompt, all or nothing",
            ),
            signer(
              h,
              "a wallet that does not",
              h.div
                .class("ethect-sp-steps", "is-two")
                .children(
                  h.span.class("ethect-sp-step").children(node(h, "approve", wallet)),
                  wire(h, "is-down"),
                  h.span.class("ethect-sp-step").children(node(h, "deposit", wallet)),
                ),
              "two prompts, the second once the first is in a block",
            ),
          ),
      ),
  );
