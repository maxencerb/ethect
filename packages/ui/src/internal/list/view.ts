import { Redacted, Schema } from "effect";
import type { Component } from "effect/ui";
import { Html } from "effect/ui/html";
import { WalletListEvents as Events } from "../../headless/list.def.ts";
import { WalletCode, type WalletCodeProps } from "../../headless/WalletCode.ts";
import type { WalletList as Headless } from "../../headless/WalletList.ts";
import { Art } from "../look/art.ts";
import { Code } from "../look/code.ts";
import { Head, Title } from "../look/head.ts";
import { Icon, type IconName } from "../look/icons.ts";
import { Copied, CopyText, Panel, Said, Step } from "../look/panel.ts";
import { insideOf } from "../look/part.ts";
import { Asked, Logo } from "../look/picture.ts";
import type { ShownWallet } from "../look/shown.ts";
import { ToDo } from "../look/todo.ts";
import { type Look, look, type Placed, placed } from "../props.ts";
import { said, say, textsOf } from "../text/say.ts";
import type { Screen } from "./screen.ts";

/** What `WalletList` is given. All of it can be left out. */
export interface WalletListProps extends Look, Placed {}
export const WalletListProps: Schema.Codec<WalletListProps> = Schema.Struct({
  ...look,
  ...placed,
});

const Def = Html.component({
  name: "WalletList",
  props: WalletListProps,
  model: Schema.Null,
  message: Events,
  events: Events,
});
type Parts = Component.Headless.Parts<typeof Headless>;

// --- the wallets to pick from ------------------------------------------------------

const icons: Partial<Record<string, IconName>> = { passkey: "key", scan: "qr", app: "mobile" };

const rowLogo = Def.fragment((h, icon: string | undefined, loading: "lazy" | undefined) =>
  Logo(h, { icon }, loading),
);

const rowName = Def.fragment((h, name: string, id: string | undefined) =>
  h.span.class("ethect-name").children(
    h.bdi(id === undefined ? name : name.slice(0, -id.length - 1)),
    id !== undefined && [
      h.br,
      h.bdi
        .class("ethect-id")
        .attr("dir", "ltr")
        // a line that is too short for it ends after a dot, and leaves no letter alone on the next
        .children(id.split(".").flatMap((part, at) => (at === 0 ? [part] : [".", h.wbr, part]))),
    ],
  ),
);

/** There may be hundreds, and a search draws them at each key: what is the same is not made again. */
const walletRow = Def.fragment((h, parts: Parts, wallet: ShownWallet, loading?: "lazy") => {
  const { id, name, showsId, tag } = wallet;
  const icon = tag && icons[tag._tag];
  return parts.wallet(h.button.key(id).class("ethect-row"), wallet).children(
    h.lazy(rowLogo, wallet.icon, loading),
    h.lazy(rowName, name, showsId ? id : undefined),
    tag !== undefined &&
      h.span
        .class("ethect-tag")
        .attr("data-tag", tag._tag)
        .children(icon && Icon(h, icon), h.span(tag.text)),
    h.lazy(Icon, "next"),
  );
});

/** The top of a screen. A `title` is in it where the screen has none of its own. */
const top = Def.fragment((h, parts: Parts, title?: string, hasArt?: boolean) => {
  const name = title === undefined ? undefined : Title(h, h.props, parts.title, [title]);
  return Head(h, textsOf(h.props.language), {
    back: parts.back,
    close: h.props.canClose === true && parts.close,
    children: [hasArt === true && Art(h), name],
  });
});

const firstWallets = Def.fragment((h, parts: Parts, { hint, text, title, wallets }: Screen) => {
  const { mascot = true } = h.props;
  const texts = textsOf(h.props.language);
  const large = wallets.filter(({ kind }) => kind !== "any");
  const none = parts.none(h.button.class("ethect-link"));
  return Step(h, "Wallets", parts.comes === "back" ? "back" : undefined)
    .class("ethect-selector")
    .children(
      top(h, parts, title, mascot),
      h.div.class("ethect-scroll").children(
        large.length > 0 &&
          h.div
            .class("ethect-options")
            .children(large.map((wallet) => walletRow(h, parts, wallet))),
        text !== undefined && h.p.class("ethect-description").children(text),
        hint !== undefined && h.p.class("ethect-hint").children(hint),
        h.div.class("ethect-more").children(
          parts
            .all(h.button.class("ethect-row"))
            ?.children(
              h.span.class("ethect-tile").children(Icon(h, "grid")),
              h.span.class("ethect-name").children(texts["selector.all"]),
              Icon(h, "next"),
            ),
          wallets.filter(({ kind }) => kind === "any").map((wallet) => walletRow(h, parts, wallet)),
        ),
      ),
      none &&
        h.div
          .class("ethect-foot")
          .children(none.children(h.span(texts["selector.new"]), Icon(h, "forward"))),
    );
});

const allWallets = Def.fragment((h, parts: Parts, screen: Screen) =>
  Step(h, "AllWallets", parts.comes)
    .class("ethect-all")
    .children(
      top(h, parts, screen.title),
      h.div.class("ethect-scroll").children(
        h.label
          .class("ethect-field")
          .children(Icon(h, "search"), parts.search(h.input.class("ethect-input"))),
        // There may be hundreds, each with a picture on a server.
        screen.wallets.map((wallet) => walletRow(h, parts, wallet, "lazy")),
        h.div
          .class("ethect-rest")
          .attr("role", "status")
          .children([screen.text, screen.hint].map((words) => words !== undefined && h.p(words))),
        ToDo(h, parts.action, screen, { look: "ethect-link" }),
      ),
    ),
);

// --- no wallet yet -------------------------------------------------------------------

/** Where to get a wallet, in the words of its link. */
const get = Def.fragment((h, { name }: ShownWallet) =>
  say(h, textsOf(h.props.language), "screen.get", { wallet: name }),
);

const other = Def.fragment((h, parts: Parts) =>
  parts
    .back(h.button.key("other").class("ethect-link"))
    ?.children(h.span(textsOf(h.props.language)["nav.other"])),
);

const noWallet = Def.fragment((h, parts: Parts, screen: Screen) => {
  const { offers, text, title } = screen;
  return Step(h, "NoWallet", parts.comes)
    .class("ethect-screen")
    .children(
      top(h, parts),
      h.div
        .class("ethect-center")
        .children(
          h.props.mascot !== false && Art(h),
          Title(h, h.props, parts.title, title),
          h.p.class("ethect-description").children(text),
          ToDo(h, parts.action, screen),
          offers.length > 0 &&
            h.div
              .class("ethect-offered")
              .children(
                offers.map((wallet) =>
                  parts
                    .store(h.a.key(wallet.id).class("ethect-row"), wallet)
                    ?.children(
                      Logo(h, wallet),
                      h.span.class("ethect-name").children(get(h, wallet)),
                      Icon(h, "external"),
                    ),
                ),
              ),
          other(h, parts),
        ),
    );
});

// --- one wallet is asked ----------------------------------------------------------------

/** The code to scan, with the logo of its wallet. On some phones a press on it opens an app. */
const code = Def.fragment((h, props: WalletCodeProps, icon: string | undefined) =>
  WalletCode(h, {
    props,
    view: ({ link, uri }) => {
      const text = uri && Redacted.value(uri);
      const picture = Code(h, textsOf(h.props.language), { text, icon });
      return link(h.a.class("ethect-open"))?.children(picture) ?? picture;
    },
  }),
);

const copy = Def.fragment((h, parts: Parts, look: "ethect-action" | "ethect-link") => {
  const texts = textsOf(h.props.language);
  const { isCopied } = parts;
  return parts
    .copy(h.button.class(look).attr("data-copied", isCopied ? "" : undefined))
    ?.children(
      look === "ethect-action"
        ? CopyText(h, texts, "qr", isCopied)
        : h.span(texts[isCopied ? "qr.copied" : "qr.copy"]),
    );
});

/** What a wallet says of its failure, for who can read it. */
const wordsOf = Def.fragment((h, words: string) =>
  h.details
    .class("ethect-words")
    .children(
      h.summary(h.span(textsOf(h.props.language)["error.details"]), Icon(h, "down")),
      h.p.attr("dir", "auto").children(words),
    ),
);

/** What is said of the wallet that is asked, then what to do: a screen of a later version too. */
const walletScreen = Def.fragment((h, parts: Parts, screen: Screen) => {
  const texts = textsOf(h.props.language);
  const { _tag, action, failure, hint, offers, text, title, wallet } = screen;
  const isApp = _tag === "App";
  const scan = screen.code && [code(h, screen.code, wallet?.icon), copy(h, parts, "ethect-action")];
  return Step(h, `Wallet ${wallet?.id}`, _tag === "Blocked" ? undefined : "on")
    .class("ethect-screen")
    .children(
      top(h, parts),
      h.div.class("ethect-center").children(
        scan
          ? h.props.mascot !== false && Art(h)
          : wallet && Asked(h, wallet, _tag === "Confirm" || isApp),
        Said(h, [
          Title(h, h.props, parts.title, said(h, title)),
          text !== undefined && h.p.class("ethect-description").children(said(h, text)),
          hint !== undefined && h.p.class("ethect-hint").children(said(h, hint)),
        ]),
        failure?.words !== undefined && wordsOf(h, failure.words),
        // Who reads this on a phone cannot scan it with the same phone.
        scan && (parts.isPhone ? scan.reverse() : scan),
        // One that has an older request answers that first.
        ToDo(h, parts.action, screen, {
          look: failure?.reason === "pending" ? "ethect-link" : "ethect-action",
        }),
        isApp &&
          h.div.class("ethect-inline").children(
            offers.map((wallet) =>
              parts
                .store(h.a.key(wallet.id).class("ethect-link"), wallet)
                ?.children(h.span(get(h, wallet))),
            ),
            copy(h, parts, "ethect-link"),
          ),
        scan === undefined && action?.text !== texts["nav.other"] && other(h, parts),
        (scan !== undefined || isApp) && Copied(h, texts, "qr", parts.isCopied),
      ),
    );
});

/** The look of `WalletList`, over what it does. */
export const walletListOver = (Does: typeof Headless) =>
  Def.make({
    init: () => null,
    update: ($, event) => $.emit(event),
    view: (h) =>
      Does(h, {
        props: insideOf(h.props),
        onEmit: (event) => event,
        view: (parts) => {
          const { screen } = parts;
          return parts
            .root(Panel(h, h.props))
            .children(
              screen._tag === "Wallets"
                ? firstWallets(h, parts, screen)
                : screen._tag === "AllWallets"
                  ? allWallets(h, parts, screen)
                  : screen._tag === "NoWallet"
                    ? noWallet(h, parts, screen)
                    : walletScreen(h, parts, screen),
            );
        },
      }),
  });
