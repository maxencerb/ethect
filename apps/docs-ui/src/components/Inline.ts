/**
 * The one piece of Markdown an island attribute can hold: code between backticks.
 *
 *     Inline(h, "`Tx.send(call)`, with a wallet")
 *     // [<code>Tx.send(call)</code>, ", with a wallet"]
 */
import type { Html } from "effect/ui/html";

export const Inline = <M>(h: Html.H<M>, text: string) =>
  text.split("`").map((part, index) => (index % 2 === 1 ? h.code(part) : part));
