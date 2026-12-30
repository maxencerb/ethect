import { Schema, Struct } from "effect";
import type { Component } from "effect/ui";
import { Html } from "effect/ui/html";
import { Connection } from "@ethect/core";
import { WalletButtonEvents as Events } from "../../headless/button.def.ts";
import type { WalletButton as Headless } from "../../headless/WalletButton.ts";
import { WalletAccount } from "../../WalletAccount.ts";
import { WalletList } from "../../WalletList.ts";
import { WalletNetworks } from "../../WalletNetworks.ts";
import { WalletRequest } from "../../WalletRequest.ts";
import { Chain, ChainIcon, Unsupported } from "../look/chain.ts";
import { Icon } from "../look/icons.ts";
import { part } from "../look/part.ts";
import type { ShownAccount } from "../look/shown.ts";
import { type Look, look } from "../props.ts";
import { tell, textsOf } from "../text/say.ts";

/** What `WalletButton` is given. All of it can be left out. */
export interface WalletButtonProps extends Look {
  /**
   * What the button shows of the account. Default: `["avatar", "name"]`. The avatar alone makes a
   * small square. With none, no button is drawn: the panels are there for `WalletUi.connect` and
   * `WalletUi.open`, and for a button of your own.
   */
  readonly show?: ReadonlyArray<"avatar" | "name" | "balance" | "network">;
  readonly size?: "normal" | "small";
  /**
   * The button of the network, beside the other one: its icon alone, or its icon and its name.
   * Default: `"icon"`. With `false` there is none: the panel of the account changes the network too.
   * It is there once a wallet is connected, when the app has several networks, or when the wallet is on
   * another one. A server does not know the networks: with `initial`, say which button it is, even the
   * default, and the first HTML has it.
   */
  readonly networkButton?: "icon" | "name" | false;
  /** Whether it shows what waits in the wallet, as `WalletRequest` does. Default: `true`. */
  readonly requests?: boolean;
  /**
   * The connection to draw first, before the browser knows better: `Connection.fromCookie` reads it
   * from a request. A server then sends the account in its HTML.
   */
  readonly initial?: Connection.State;
}
export const WalletButtonProps: Schema.Codec<WalletButtonProps, unknown> = Schema.Struct({
  ...look,
  show: Schema.optionalKey(Schema.Array(Schema.Literals(["avatar", "name", "balance", "network"]))),
  size: Schema.optionalKey(Schema.Literals(["normal", "small"])),
  networkButton: Schema.optionalKey(Schema.Literals(["icon", "name", false])),
  requests: Schema.optionalKey(Schema.Boolean),
  initial: Schema.optionalKey(Connection.State),
});

const Def = Html.component({
  name: "WalletButton",
  props: WalletButtonProps,
  model: Schema.Null,
  message: Events,
  events: Events,
});
type Parts = Component.Headless.Parts<typeof Headless>;

// --- the buttons ---------------------------------------------------------------------

/**
 * The end of a button: the arrow of what opens, or the mark that takes its place. They are as wide as
 * each other, so that the header around the button does not move.
 */
const End = Def.fragment((h, isWaiting: boolean, isElsewhere: boolean) =>
  isWaiting
    ? h.span.class("ethect-waits").children()
    : isElsewhere
      ? Unsupported(h, textsOf(h.props.language)["network.unsupported"])
      : Icon(h, "down"),
);

/** The account, as `show` says. */
const shownOf = Def.fragment((h, { avatar, balance }: Parts, account: ShownAccount) => {
  const { show = ["avatar", "name"] } = h.props;
  const { address, name, network, short } = account;
  const amounts =
    balance !== undefined &&
    (balance._tag === "Reading"
      ? h.span.class("ethect-coming").children()
      : balance._tag !== "Unread" && h.bdi.attr("dir", "ltr").children(balance.text));
  const Divider = h.span.class("ethect-divider").children();
  const isNamed = show.includes("avatar") || show.includes("name");
  return [
    show.includes("network") && Chain(h, network),
    show.includes("network") && amounts !== false && Divider,
    amounts,
    (show.includes("network") || amounts !== false) && isNamed && Divider,
    show.includes("avatar") && avatar(h.img.key(address).class("ethect-avatar")),
    show.includes("name") &&
      (name === undefined
        ? h.bdi.class("ethect-name").attr("dir", "ltr").children(short)
        : h.bdi.class("ethect-name").children(name)),
  ];
});

const accountButton = Def.fragment((h, parts: Parts, hasNetworkButton: boolean) => {
  const { show = ["avatar", "name"] } = h.props;
  const texts = textsOf(h.props.language);
  const { account, waitsFor } = parts;
  const base = parts.button(h.button.key("account").class("ethect-trigger"));
  if (account === undefined) {
    return base
      .attr("data-state", "connect")
      .children(
        waitsFor === undefined ? Icon(h, "wallet") : h.span.class("ethect-waits").children(),
        h.span(texts[waitsFor === undefined ? "button.connect" : "button.connecting"]),
      );
  }
  const words = [
    // Nothing else in the button says what it is.
    !show.includes("name") && texts["button.account"],
    account.isUnsure && texts["button.checking"],
    waitsFor !== undefined && tell(texts, "button.waiting", { wallet: waitsFor }),
  ].filter((words) => words !== false);
  return base
    .attrs({
      "data-state": "account",
      "data-unsure": account.isUnsure ? "" : undefined,
      "data-alone": show.length === 1 && show[0] === "avatar" ? "" : undefined,
    })
    .children(
      shownOf(h, parts, account),
      words.length > 0 && h.span.class("ethect-sr").children(words.join(". ")),
      End(h, waitsFor !== undefined, !hasNetworkButton && account.network.isUnsupported),
    );
});

const networkButton = Def.fragment((h, parts: Parts, { isUnsure, network }: ShownAccount) => {
  const isAlone = (h.props.networkButton ?? "icon") === "icon";
  return parts
    .network(h.button.key("network").class("ethect-trigger"))
    .attrs({
      // An icon is not enough for everybody: a mouse that rests on it is told the name.
      title: isAlone ? network.name : undefined,
      "data-state": "chain",
      "data-alone": isAlone ? "" : undefined,
      "data-unsure": isUnsure ? "" : undefined,
    })
    .children(
      isAlone ? ChainIcon(h, network) : Chain(h, network),
      h.span
        .class("ethect-sr")
        .children(isAlone && `${network.name}. `, textsOf(h.props.language)["network.title"]),
      End(h, false, network.isUnsupported),
    );
});

// --- what they open ------------------------------------------------------------------

/** The panel that is open, in the dialog of `titleId`. The button hears by itself what it says. */
const shownPanel = Def.fragment((h, { canGoBack, comes, panels }: Parts, titleId: string) => {
  const panel = {
    props: { ...Struct.pick(h.props, ["language", "mascot"]), titleId, canClose: true, canGoBack },
    onEmit: () => undefined,
  };
  const drawn = panels(h, {
    wallets: (h) => WalletList(h, panel),
    account: (h) => WalletAccount(h, panel),
    networks: (h) => WalletNetworks(h, panel),
  });
  return drawn && drawn.class("ethect-step").attr("data-comes", comes);
});

/** The look of `WalletButton`, over what it does. */
export const walletButtonOver = (Does: typeof Headless) =>
  Def.make({
    init: () => null,
    update: ($, event) => $.emit(event),
    view: (h) => {
      const { initial, networkButton: wanted, requests = true, show, size } = h.props;
      return Does(h, {
        props: {
          language: textsOf(h.props.language),
          balance: show?.includes("balance") === true,
          ...(initial !== undefined && { initial }),
        },
        onEmit: (event) => event,
        view: (parts) => {
          const { account, hasNetworks, isKnown, isNarrow } = parts;
          const hasNetworkButton =
            wanted !== false &&
            account !== undefined &&
            (isKnown ? hasNetworks || account.network.isUnsupported : wanted !== undefined);
          const titleId = h.id("title");
          const sheet = isNarrow ? "" : undefined;
          return parts
            .root(h.div.class("ethect-part ethect-button"))
            .attrs({ ...part(h.props), "data-size": size === "small" ? "small" : undefined })
            .children(
              show?.length !== 0 && [
                hasNetworkButton && networkButton(h, parts, account),
                accountButton(h, parts, hasNetworkButton),
              ],
              parts.status(h.span.class("ethect-sr")),
              parts.portal(h.div.class("ethect-portal"))?.children(
                parts.backdrop(h.div.class("ethect-backdrop")),
                parts.viewport(h.div.class("ethect-viewport").attr("data-sheet", sheet)).children(
                  parts
                    .popup(
                      h.div.class("ethect-popup").attrs({
                        "aria-labelledby": titleId,
                        "data-sheet": sheet,
                        // A dialog in the middle of a screen is not swiped away.
                        "data-swipe-ignore": isNarrow ? undefined : "",
                      }),
                    )
                    .children(shownPanel(h, parts, titleId)),
                ),
              ),
              requests && WalletRequest(h, { props: Struct.pick(h.props, ["language"]) }),
            );
        },
      });
    },
  });
