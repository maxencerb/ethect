/**
 * The hero's program: a USDC transfer in an editor, and under it the four steps `Tx.send` takes,
 * played once (`motion/transfer.ts`). The mascot on the editor acts each step out.
 *
 * Styles: `styles/landing/transfer.css`.
 */
import type { Html } from "effect/ui/html";

import { Icon } from "#components/Icon";
import { Mark } from "#components/Mark";
import { CodeLines } from "#components/markdown/Code";
import type { Lines } from "#domain/Fence";
import { transferCode, transferGuide, transferSteps } from "#landing/content";
import { PlayTransfer } from "./Play.ts";

export interface TransferOptions<M> {
  /** The program, highlighted at build time. */
  readonly lines: Lines;
  readonly copy: (text: string) => M;
  readonly flash: string | undefined;
}

export const Transfer = <M>(h: Html.H<M>, { lines, copy, flash }: TransferOptions<M>) =>
  h.div
    .class("transfer")
    .onMount(PlayTransfer())
    .children(
      h.div
        .class("sprite")
        .attr("aria-hidden", "true")
        .children(Mark(h, { size: 96 })),
      h.span.class("spark").children(Icon(h, "star", 21)),
      h.span.class("spark").children(Icon(h, "star", 13)),
      h.div.class("editor").children(
        h.div.class("bar").children(
          h.span.class("lights").attr("aria-hidden", "true"),
          h.a
            .attrs({
              href: transferGuide,
              "aria-label": "See the complete transfer in Write to a contract",
            })
            .children("transfer.ts · excerpt ", Icon(h, "arrow", 14)),
          h.button
            .class("copy")
            .attrs({
              type: "button",
              "aria-label": "Copy transfer code",
              "data-copied": flash === undefined ? undefined : "",
            })
            .on("click", copy(transferCode))
            .children(
              Icon(h, "copy", 17),
              h.span
                .class("copy-label")
                .attr("aria-live", "polite")
                .children(flash ?? ""),
            ),
        ),
        h.pre
          .class("code-dark")
          .attrs({ tabindex: "0", "aria-label": "USDC transfer in TypeScript" })
          .children(h.code(CodeLines(h, lines))),
        h.ol.attr("aria-label", "Simulated transfer").children(
          transferSteps.map(({ name, status, at }) =>
            h.li
              .key(name)
              .attrs({ "data-status": status, "data-at": `${at}` })
              .children(name),
          ),
        ),
        h.div.class("result").children(
          h.span.attr("data-result", "").children("✓ Receipt returned"),
          h.button
            .class("replay")
            .attrs({ type: "button", hidden: "" })
            .children(Icon(h, "retry", 14), " Replay"),
        ),
      ),
    );
