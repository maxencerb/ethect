/**
 * "Under the hood": what is asked, of whom, in the order it happens.
 *
 *     :::::Requests
 *     ::::Phase{when="`Tx.send(call)`, with a wallet"}
 *     ::Request{to="wallet" method="eth_chainId" note="is it on the chain of your node?"}
 *     ::Request{to="wallet" method="eth_sendTransaction" note="the prompt"}
 *     ::Request{to="node" method="eth_getTransactionReceipt" repeat="at each head after the first"}
 *     ::::
 *     :::::
 *
 * The rows are data: a page lists them and draws nothing. A `Phase` groups the rows of one call
 * or one situation, and is optional. A `Case` is a branch: what follows when the answer above is
 * this one. Who is asked has a colour and a shape of its own, the same as in the diagrams.
 *
 * `apart`, on the list or on a phase, is for rows that are not a sequence, one per kind or one
 * per value: no rail is drawn between them. Styles: `styles/requests.css`.
 */
import type { Html, Markdown } from "effect/ui/html";

import { Inline } from "../Inline.ts";

export interface Apart {
  readonly apart?: string;
}

/** The list. Its content is its rows, phases and cases. */
export const Requests = <M, R>(
  h: Html.H<M>,
  { apart }: Apart,
  rows: Markdown.InlineContent<M, R>,
) => h.ol.class("ethect-rq not-content", apart !== undefined && "is-apart").children(rows);

/** The rows of one call or one situation, under what starts them. */
export const Phase = <M, R>(
  h: Html.H<M>,
  { when, apart }: Apart & { readonly when: string },
  rows: Markdown.InlineContent<M, R>,
) =>
  h.li
    .class("ethect-rq-phase", apart !== undefined && "is-apart")
    .children(h.p.class("ethect-rq-when").children(Inline(h, when)), h.ol(rows));
