/**
 * A branch in a `Requests` list: what follows when the answer above is this one, or when the
 * situation is this one. It hangs from the row before it.
 *
 *     ::Request{to="wallet" method="wallet_switchEthereumChain({ chainId })"}
 *     :::Case{when="4902, and a `Chain` was given"}
 *     ::Request{to="wallet" method="wallet_addEthereumChain(chain)"}
 *     :::
 *     ::Case{when="4001" fails="`SignerRejected`"}
 *     ::Case{when="a local key" note="no request"}
 *
 * - `when`: the condition, in plain words. Backticks make code
 * - `note`: what follows, in one line, when nothing is asked
 * - `gives` / `fails`: what the branch ends with, or the failure it ends in
 *
 * A case that holds rows is a container, and can hold other cases.
 */
import type { Html, Markdown } from "effect/ui/html";

import { Inline } from "../Inline.ts";
import { Outcome } from "./Outcome.ts";

export interface CaseAttributes {
  readonly when: string;
  readonly note?: string;
  readonly gives?: string;
  readonly fails?: string;
}

export const Case = <M, R>(
  h: Html.H<M>,
  { when, note, gives, fails }: CaseAttributes,
  rows: Markdown.InlineContent<M, R>,
) => {
  const ends = { gives, fails };
  const condition = h.span.class("ethect-rq-cond");
  if (rows.length === 0) {
    // A condition that ends a sentence of its own takes no colon before what follows.
    const separator = note === undefined || /[?:.]$/.test(when) ? "" : ":";
    return h.li
      .class("ethect-rq-case")
      .children(
        h.p
          .class("ethect-rq-if")
          .children(
            condition.children(Inline(h, when), separator),
            note !== undefined && h.span.class("ethect-rq-then").children(" ", Inline(h, note)),
            Outcome(h, ends),
          ),
      );
  }
  // What a case that holds rows ends with comes after them, as it happens after them.
  return h.li
    .class("ethect-rq-case")
    .children(
      h.p.class("ethect-rq-if").children(condition.children(Inline(h, when))),
      h.ol(rows),
      (gives !== undefined || fails !== undefined) &&
        h.p.class("ethect-rq-end").children(Outcome(h, ends)),
    );
};
