/**
 * One row of a `Requests` list: who is asked, the method, and what for.
 *
 *     ::Request{to="wallet" method="eth_accounts" note="no prompt"}
 *
 * - `to`: `node` (your node), `wallet`, `signer` (who signs, when the page does not say which),
 *   `program` (nothing is asked: it happens in your program) or `other` (say who with `label`)
 * - `label`: the name to show in place of the usual one: "node of 8453", "Call.Reader"
 * - `method`: the request, as it is sent. Left out for what is done without a request
 * - `note`: what the request is for
 * - `repeat`: how often, for what is asked more than once: "at each new block"
 * - `gives` / `fails`: what the row ends with, or the failure it ends in
 *
 * A request too long for its column takes the width of the list, and its note goes under it.
 */
import type { Html } from "effect/ui/html";

import { Inline } from "../Inline.ts";
import { Outcome } from "./Outcome.ts";

/** Who each `to` is, when the row gives no `label`. */
export const Actors: Readonly<Record<string, string>> = {
  node: "your node",
  wallet: "the wallet",
  signer: "the signer",
  program: "your program",
  other: "",
};

/** Past these lengths, in characters, a row is set on two lines. */
const Wide = { method: 36, note: 64 };

export const Request = <M>(h: Html.H<M>, attributes: Readonly<Record<string, string>>) => {
  const { to = "other", label, method, note = "", repeat, gives, fails } = attributes;
  const bare = note === "" && repeat === undefined && gives === undefined && fails === undefined;
  const wide =
    method !== undefined && (method.length > Wide.method || note.length > Wide.note || bare);
  return h.li
    .class("ethect-rq-row", method === undefined && "is-told", wide && "is-wide")
    .attrs({ "data-to": to, "data-repeat": repeat === undefined ? undefined : "" })
    .children(
      h.span.class("ethect-rq-who").children(label ?? Actors[to] ?? ""),
      method !== undefined && h.span.class("ethect-rq-what").children(h.code(method)),
      h.span
        .class("ethect-rq-note")
        .children(
          Inline(h, note),
          repeat !== undefined && h.span.class("ethect-rq-repeat").children(RepeatIcon(h), repeat),
          Outcome(h, { gives, fails }),
        ),
    );
};

const RepeatIcon = <M>(h: Html.H<M>) =>
  h.svg
    .attrs({
      viewBox: "0 0 12 12",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.25",
      "aria-hidden": "true",
    })
    .children(
      h.path.attrs({ d: "M10 6a4 4 0 1 1-1.2-2.85", "stroke-linecap": "round" }),
      h.path.attrs({ d: "M10.2 1.6v2.2H8", "stroke-linecap": "round", "stroke-linejoin": "round" }),
    );
