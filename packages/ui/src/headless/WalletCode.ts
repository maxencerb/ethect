/**
 * The code of the wallet that is asked, for who draws it: to scan, or the link that opens its app.
 *
 * There is a key in it, and this is the one component that has it in its Model, as a secret. effect/ui
 * writes no Model that holds one: not in the page of a server, not in the history of the browser, and in
 * its log and its devtools there is a mark in its place. The list around it only knows that there is a
 * code, so that a server can send the list.
 */
import { Redacted, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Tell } from "../internal/commands.ts";
import { Code } from "../internal/data.ts";
import { onCode } from "../internal/following.ts";
import { qr } from "../internal/look/drawn.ts";
import { linkTo } from "../internal/phone.ts";
import { type Speaks, speaks } from "../internal/props.ts";
import { only } from "../internal/parts.ts";
import { textsOf } from "../internal/text/say.ts";

const Message = UiSchema.TaggedEnum({
  ChangedCode: { code: Schema.NullOr(Code) },
  FollowedLink: {},
});

/** What a screen gives it, as its `code` or its `link`: pass it on as it is. */
export interface WalletCodeProps extends Speaks {
  /** The request whose code it is. None before it has come. */
  readonly request: number | null;
  /** What a press follows: a link, that of the code, or the code itself, which a phone gives to an app. */
  readonly opens: "link" | "code" | "nothing" | { readonly link: string };
}
export const WalletCodeProps: Schema.Codec<WalletCodeProps> = Schema.Struct({
  ...speaks,
  request: Schema.NullOr(Schema.Number),
  opens: Schema.Union([
    Schema.Literals(["link", "code", "nothing"]),
    Schema.Struct({ link: Schema.String }),
  ]),
});

/**
 * The code of the wallet that is asked: `picture` draws it, and `link` is the one that opens an app on it.
 * It is a component of its own: there is a key in the code, and no other one holds it.
 */
export const WalletCode = Html.component({
  name: "WalletCode",
  props: WalletCodeProps,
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
  parts: (p, model) => {
    const { language, opens, request } = p.props;
    const texts = textsOf(language);
    const code = model.code?.id === request ? model.code : null;
    const drawn = code === null || opens === "link" ? undefined : qr(code.uri);
    const secret = opens === "link" ? code?.link : opens === "code" ? code?.uri : undefined;
    const to = typeof opens === "object" ? opens.link : secret && Redacted.value(secret);
    const link = linkTo(to ?? "");
    return {
      /** What the code says, once it is there: for a drawing of your own. */
      uri: code?.uri,
      /** The code to scan, dark on white. Until it is there, words say that it comes. */
      picture: p.part("img", (b) =>
        b.attrs({
          alt: texts[drawn === undefined ? "screen.preparing" : "qr.alt"],
          src: drawn,
          decoding: "async",
        }),
      ),
      /** The link that opens the app of the wallet. None until there is one, and on a computer. */
      link: only(
        to !== undefined && link.href !== undefined,
        p.part("a", (b) => b.attrs(link).on("click", Message.FollowedLink())),
      ),
    };
  },
});
