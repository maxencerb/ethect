import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { WalletCode } from "../../headless/WalletCode.ts";
import { said } from "../text/say.ts";
import { Icon } from "./icons.ts";
import type { Base } from "./screen.ts";

/** What a screen asks for, with the name of the screen. */
type Asking = Pick<Base, "action" | "link"> & { readonly _tag: string };

/**
 * View: the one thing to do, as the link that opens the app of the wallet, or as a button. Each screen has its
 * own: when the wallet answers, a button does not turn into another one under the finger, or the focus, that is
 * on it.
 */
export const ToDo = <M>(
  h: Html.H<M>,
  press: View.OptionalPart<"button", []>,
  { _tag, action, link }: Asking,
  {
    autofocus,
    look = "ethect-action",
  }: { readonly autofocus?: ""; readonly look?: "ethect-action" | "ethect-link" } = {},
) => {
  const words = [h.span(said(h, action?.text ?? "")), link !== undefined && Icon(h, "external")];
  const button = press(h.button.key(_tag).class(look).attr("autofocus", autofocus));
  if (button === undefined) return undefined;
  const drawn = button.children(words);
  if (link === undefined) return drawn;
  return WalletCode(h, {
    props: link,
    view: ({ link }) =>
      link(h.a.class(look).attr("autofocus", autofocus))?.children(words) ?? drawn,
  });
};
