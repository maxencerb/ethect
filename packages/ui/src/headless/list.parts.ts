import type { Told } from "../internal/service.ts";
import { Component, Mount } from "effect/ui";
import { Place } from "../internal/following.ts";
import {
  askedScreen,
  firstScreen,
  hasMore,
  hasOffers,
  noScreen,
  type Screen,
  type Seen,
  wholeScreen,
} from "../internal/list/screen.ts";
import { noLogo, OrElse } from "../internal/look/picture.ts";
import type { Asks } from "../internal/look/screen.ts";
import { type ShownWallet, walletsOf } from "../internal/look/shown.ts";
import { canGoBack } from "../internal/panels.ts";
import { only, orSays, press, ROOTS, textPart, titlePart, PICTURE } from "../internal/parts.ts";
import { linkTo } from "../internal/phone.ts";
import { isKnown } from "../internal/reading.ts";
import { textOf, textsOf } from "../internal/text/say.ts";
import { WalletListMessage as Message, type WalletListModel } from "./list.def.ts";
import type { WalletListProps } from "./list.def.ts";
import type { Html } from "effect/ui/html";
import type { Within } from "../internal/panels.ts";

/** What there is to show at this step. */
const screenAt = (seen: Seen, { isLong, search, step }: typeof WalletListModel.Type): Screen => {
  switch (step._tag) {
    case "Wallets":
      return firstScreen(seen);
    case "AllWallets":
      return wholeScreen(seen, search);
    case "NoWallet":
      return noScreen(seen);
    case "Wallet":
      return askedScreen(seen, step.id, isLong);
  }
};

/** What a press on the action of a screen says. */
const messageOf = ({ does, wallet = "" }: Asks) => {
  switch (does) {
    case "again":
      return Message.ClickedAgain();
    case "loadMore":
      return Message.ClickedLoadAgain();
    case "openWallet":
      return Message.ClickedOpenWallet();
    case "other":
      return Message.ClickedBack();
    case "pick":
      return Message.ClickedWallet({ id: wallet });
  }
};

const told = ({ _tag }: Told) => {
  switch (_tag) {
    case "Open":
      return Message.RequestedFocus();
    case "Close":
      return Message.ClickedClose();
    case "Leads":
      return Component.noop;
  }
};

/** What the parts are made from. */
type P = Component.PartsHelper<Message, WalletListProps, Html.Elements> & Within;

/** The parts of `WalletList`, and what it shows. */
export const walletListParts = (p: P, model: typeof WalletListModel.Type) => {
  const texts = textsOf(p.props.language);
  const { device, isBack, isCopied, order, pressed, search, state, step } = model;
  const known = new Map(state.wallets.map((wallet) => [wallet.id, wallet]));
  const wallets = order.flatMap((id) => known.get(id) ?? []);
  const seen: Seen = { texts, device, state, wallets, pressed };
  const screen = screenAt(seen, model);
  const action = screen.action as Asks | undefined;
  const isFirst = step._tag === "Wallets";
  const isAll = step._tag === "AllWallets";
  const shows = step._tag === "Wallet" && state.waiting?.wallet === step.id;
  const hasCode = shows && state.waiting?.shows?._tag === "Code";
  return {
    /** What there is to show: its words, the wallets to pick from, what it asks for. */
    screen,

    root: p.part(ROOTS, (b) =>
      b.onMount(Place({ what: "List", open: null }).pipe(Mount.map(told))),
    ),
    /** It takes the focus each time the screen changes. */
    title: titlePart(p, screen.title),
    /** A screen reader says it as it changes. On the whole list it is there before it says anything. */
    text: textPart(p, screen.text, isAll || screen.text !== undefined),
    /** The one thing that the screen asks for: to open the wallet, to try again. */
    action: only(
      action !== undefined,
      press(p, action && messageOf(action), action?.text ?? "", action?.isReady),
    ),
    /** A wallet to pick: `h.button.key(wallet.id)`. */
    wallet: p.part("button", (b, { id, isPressed }: Pick<ShownWallet, "id" | "isPressed">) =>
      b
        .attrs({ type: "button", "aria-busy": isPressed ? "true" : undefined })
        .on("click", Message.ClickedWallet({ id })),
    ),
    /** The picture of a wallet, which it chose itself, or one that takes its place. */
    icon: p.part("img", (b, { icon = noLogo }: Pick<ShownWallet, "icon">) =>
      b.attrs({ ...PICTURE, src: icon }).onMount(OrElse({ src: icon, instead: noLogo })),
    ),
    /** The page of a wallet to get. */
    store: only(
      ({ store }) => store !== undefined && linkTo(store).href !== undefined,
      p.part("a", (b, { name, store = "" }: Pick<ShownWallet, "name" | "store">) =>
        b.attrs(linkTo(store)).forward(orSays(textOf(texts, "screen.get", { wallet: name }))),
      ),
    ),
    search: only(
      isAll,
      p.part("input", (b) =>
        b
          .attrs({
            type: "search",
            "aria-label": texts["selector.search"],
            placeholder: texts["selector.search"],
            autocomplete: "off",
            autocapitalize: "off",
            spellcheck: "false",
            enterkeyhint: "search",
          })
          .value(search)
          .on("input", ({ value }) => Message.UpdatedSearch({ search: value })),
      ),
    ),
    /** Copies what the code says, for an app on the same device. */
    copy: only(
      screen.code !== undefined || (screen._tag === "App" && state.waiting?.shows?._tag !== "App"),
      press(p, Message.ClickedCopyLink(), texts[isCopied ? "qr.copied" : "qr.copy"], hasCode),
    ),
    /** To all the wallets, where there are more than the first ones. */
    all: only(
      isFirst && hasMore(seen),
      press(p, Message.ClickedAllWallets(), texts["selector.all"]),
    ),
    /** For somebody who has no wallet. */
    none: only(
      isFirst && hasOffers(seen),
      press(p, Message.ClickedNoWallet(), texts["selector.new"]),
    ),
    /** To what was there before. On the first screen, to the panel that opened the list. */
    back: only(!isFirst || canGoBack(p), press(p, Message.ClickedBack(), texts["nav.back"])),
    close: press(p, Message.ClickedClose(), texts["nav.close"]),

    /** All the wallets, in the order to offer them: for a list of your own. */
    wallets: walletsOf(texts, device, state, wallets, pressed),
    /** Whether the wallets are known: a server cannot know them. */
    isKnown: isKnown(state),
    isPhone: device.system !== "other",
    /** The link was just copied. */
    isCopied,
    /** Which way the screen came: on, or back. For a transition. */
    comes: isBack ? ("back" as const) : ("on" as const),
  };
};
