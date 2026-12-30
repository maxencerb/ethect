/**
 * The code of the wallet that is asked: to scan, or as the link that opens its app on this phone.
 *
 * There is a key in it, and this is the one component that has it in its Model, as a secret. effect/ui
 * writes no Model that holds one: not in the page of a server, not in the history of the browser, and in
 * its log and its devtools there is a mark in its place. The list around it only knows that there is a
 * code, so that a server can send the list.
 */
import { Redacted, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Tell } from "../commands.ts";
import { Code } from "../data.ts";
import { onCode } from "../following.ts";
import { Code as Picture } from "../look/code.ts";
import { Icon } from "../look/icons.ts";
import { Link, LinkAction } from "../look/panel.ts";
import { Language } from "../props.ts";
import { say, textsOf } from "../text/say.ts";

const Message = UiSchema.TaggedEnum({
  ChangedCode: { code: Schema.NullOr(Code) },
  FollowedLink: {},
});

export const WalletCode = Html.component({
  name: "WalletCode",
  props: Schema.Struct({
    language: Language,
    /** The request whose code it is. With none, or before it has come, there is its place. */
    request: Schema.NullOr(Schema.Number),
    /** The name of the wallet, and its icon. */
    wallet: Schema.String,
    icon: Schema.optionalKey(Schema.String),
    /**
     * ```text
     * "scan"    a code for another phone
     * "press"   the same, and a press opens it: this phone asks which of its apps does
     * "link"    a button that opens the app of the wallet
     * ```
     */
    as: Schema.Literals(["scan", "press", "link"]),
  }),
  model: Schema.Struct({ code: Schema.NullOr(Code) }),
  message: Message,
  restore: false,
}).make({
  init: () => ({ code: null }),
  update: {
    ChangedCode: ($, { code }) => $.evolve({ code }),
    // an app may say yes from now on, whether the page is still there or not
    FollowedLink: ($) => $.run(Tell.make({ what: "handOver" })),
  },
  subscriptions: () => [onCode((code) => Message.ChangedCode({ code }))],
  view: (h, model) => {
    const { as, icon, request, wallet } = h.props;
    const language = textsOf(h.props.language);
    const code = model.code?.id === request ? model.code : undefined;
    if (as === "link") {
      const open = say(h, language, "screen.open", { wallet });
      return code?.link === undefined
        ? h.button
            .class("ethect-action")
            .attr("type", "button")
            .disabled(true)
            .children(h.span(open), Icon(h, "external"))
        : LinkAction(h, { href: Redacted.value(code.link), message: Message.FollowedLink() }, open);
    }
    const text = code && Redacted.value(code.uri);
    const picture = Picture(h, language, { text, icon });
    return as === "press" && text !== undefined
      ? Link(h, text).class("ethect-open").on("click", Message.FollowedLink()).children(picture)
      : picture;
  },
});
