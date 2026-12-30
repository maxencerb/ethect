import { Schema } from "effect";
import type { Component } from "effect/ui";
import { Html } from "effect/ui/html";
import { WalletAccountEvents as Events } from "../../headless/account.def.ts";
import type { WalletAccount as Headless } from "../../headless/WalletAccount.ts";
import { Chain, Unsupported } from "../look/chain.ts";
import { Head, Title } from "../look/head.ts";
import { Icon } from "../look/icons.ts";
import { Copied, CopyText, Panel } from "../look/panel.ts";
import { insideOf } from "../look/part.ts";
import { Logo } from "../look/picture.ts";
import type { ShownAccount, ShownBalance } from "../look/shown.ts";
import { type Look, look, type Placed, placed } from "../props.ts";
import { say, tell, textsOf } from "../text/say.ts";

/** What `WalletAccount` is given. All of it can be left out. */
export interface WalletAccountProps extends Look, Placed {}
export const WalletAccountProps: Schema.Codec<WalletAccountProps> = Schema.Struct({
  ...look,
  ...placed,
});

const Def = Html.component({
  name: "WalletAccount",
  props: WalletAccountProps,
  model: Schema.Null,
  message: Events,
  events: Events,
});
type Parts = Component.Headless.Parts<typeof Headless>;

/** The picture, the name and the address, which is copied by a press on it, once the wallet gave it. */
const user = Def.fragment((h, parts: Parts, { address, isUnsure, name, short }: ShownAccount) => {
  const texts = textsOf(h.props.language);
  const { isCopied } = parts;
  return h.div
    .class("ethect-user")
    .children(
      parts.avatar(h.img.key(address).class("ethect-avatar")),
      h.div(
        name !== undefined && h.strong(h.bdi(name)),
        parts
          .copy(h.button.class("ethect-link").attr("data-copied", isCopied ? "" : undefined))
          .children(
            h.bdi.attr("dir", "ltr").children(short),
            isUnsure ? h.span(texts["button.checking"]) : CopyText(h, texts, "account", isCopied),
          ),
        Copied(h, texts, "account", isCopied),
      ),
    );
});

/** The balance has a place of one height, whatever is known of it. It is never a zero that nobody read. */
const balanceLine = Def.fragment((h, { _tag, text }: ShownBalance) =>
  h.div
    .class("ethect-line")
    .children(
      h.span.class("ethect-label").children(textsOf(h.props.language)["account.balance"]),
      _tag === "Reading"
        ? h.span.class("ethect-coming").attr("aria-busy", "true").children()
        : _tag === "Unread"
          ? h.span.class("ethect-unread").children(text)
          : h.bdi.attr("dir", "ltr").children(text),
    ),
);

const details = Def.fragment((h, parts: Parts, { network, wallet }: ShownAccount) => {
  const texts = textsOf(h.props.language);
  const { balance, can } = parts;
  const where = [
    h.span.class("ethect-label").children(texts["account.network"]),
    h.span
      .class("ethect-held")
      .children(
        Chain(h, network),
        network.isUnsupported && Unsupported(h, texts["network.unsupported"]),
      ),
  ];
  return h.div.class("ethect-details").children(
    parts.networks(h.button.class("ethect-line"))?.children(where, Icon(h, "next")) ??
      h.div.class("ethect-line").children(where),
    balance && balanceLine(h, balance),
    h.div
      .class("ethect-line")
      .children(
        h.span.class("ethect-label").children(texts["account.wallet"]),
        h.span.class("ethect-held").children(Logo(h, wallet), h.bdi(wallet.name)),
      ),
    // what the wallet can do for the account where it is, under its name
    can.length > 0 &&
      h.ul
        .class("ethect-can")
        .attrs({
          // Safari takes a list with no marks for no list
          role: "list",
          "aria-label": tell(texts, "account.can", { wallet: wallet.name }),
        })
        .children(
          can.map(({ name, text }) => h.li.key(name).children(Icon(h, "check"), h.span(text))),
        ),
  );
});

/** The look of `WalletAccount`, over what it does. */
export const walletAccountOver = (Does: typeof Headless) =>
  Def.make({
    init: () => null,
    update: ($, event) => $.emit(event),
    view: (h) => {
      const texts = textsOf(h.props.language);
      return Does(h, {
        props: insideOf(h.props),
        onEmit: (event) => event,
        view: (parts) => {
          const { account } = parts;
          return parts.root(Panel(h, h.props).class("ethect-account")).children(
            account && [
              Head(h, texts, {
                back: parts.back,
                close: h.props.canClose === true && parts.close,
                children: [Title(h, h.props, parts.title, texts["account.title"])],
              }),
              h.div
                .class("ethect-scroll")
                .children(
                  user(h, parts, account),
                  details(h, parts, account),
                  account.hasOthers &&
                    h.p
                      .class("ethect-note")
                      .children(say(h, texts, "account.several", { wallet: account.wallet.name })),
                  parts
                    .explorer(h.a.class("ethect-row"))
                    ?.children(Icon(h, "external"), h.span(texts["account.explorer"])),
                  parts
                    .wallets(h.button.class("ethect-row"))
                    ?.children(Icon(h, "swap"), h.span(texts["account.change"])),
                  parts
                    .disconnect(h.button.class("ethect-row ethect-leave"))
                    .children(Icon(h, "leave"), h.span(texts["account.leave"])),
                ),
            ],
          );
        },
      });
    },
  });
