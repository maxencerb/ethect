import { Command, Component, Mount, Subscription } from "effect/ui";
import type { Connection } from "@ethect/core";
import { CopyCode, focusTitle, Pick as Ask, Tell } from "../internal/commands.ts";
import { anyDevice, start, type State } from "../internal/data.ts";
import { after, onDevice, onState, Place } from "../internal/following.ts";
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
import { lastUsed, walletOf } from "../internal/look/wallets.ts";
import { canGoBack, isInDialog, Panels, PanelsMessage } from "../internal/panels.ts";
import { only, orSays, PICTURE, press, ROOTS, textPart, titlePart } from "../internal/parts.ts";
import { linkTo } from "../internal/phone.ts";
import { askedOf, hasNewLink, isKnown } from "../internal/reading.ts";
import type { Told } from "../internal/service.ts";
import { textOf, textsOf } from "../internal/text/say.ts";
import {
  Step,
  WalletListDef,
  WalletListEvents as Events,
  WalletListMessage as Message,
  type WalletListModel,
} from "./list.def.ts";

export { WalletListEvents, WalletListProps } from "./list.def.ts";

type Model = typeof WalletListModel.Type;

// --- what it shows ---------------------------------------------------------------------------

/** Shows something else. */
const show = (step: Step, change: Partial<Model> = {}) =>
  WalletListDef.update(($) =>
    $.evolve({ step, isBack: false, pressed: null, isLong: false, isCopied: false, ...change }).run(
      focusTitle,
    ),
  );

/** Shows the screen of a wallet. Its arrow goes back to what is there now. */
const showWallet = (id: string) =>
  WalletListDef.update(($) => {
    const { from, step } = $.model;
    return $.combine(
      show(Step.Wallet({ id }), { from: step._tag === "Wallet" ? from : step._tag }),
    );
  });

/** Goes back to where the screen of a wallet was opened from. It gives nothing up. */
const goBack = WalletListDef.update(($) => $.combine(show(Step[$.model.from](), { isBack: true })));

/** The one they used last, then those of the app, in its order. */
const orderOf = ({ connection, wallets }: State): ReadonlyArray<string> => {
  const last = lastUsed(connection);
  const ids = wallets.map(({ id }) => id);
  return [...ids.filter((id) => id === last), ...ids.filter((id) => id !== last)];
};

const connected = ({ accounts, chainId, wallet }: Connection.Connected) =>
  Events.Connected({ wallet, accounts, chainId });

/** Tells the button around it, where there is one, what to do with the panel. */
const tellButton = (message: typeof PanelsMessage.Type) =>
  WalletListDef.update(($) => ($.reads.button === undefined ? $.model : $.send(Panels, message)));

// --- what the service says -------------------------------------------------------------------

/** The list opens: on the screen of the wallet that is asked, if there is one. */
const opened = (state: State) =>
  WalletListDef.update(($) => {
    const id = askedOf(state);
    const next = $.evolve({
      state,
      order: orderOf(state),
      ...(id !== undefined && { step: Step.Wallet({ id }) }),
    });
    // why a wallet did not connect is said as it happens, and not the next time the list opens
    return state.picked?.failure ? next.run(Tell.make({ what: "leave" })) : next;
  });

/** One that comes later is the last: nothing moves under a finger. */
const follow = (state: State) =>
  WalletListDef.update(($) => {
    const { order } = $.model;
    const later = state.wallets.map(({ id }) => id).filter((id) => !order.includes(id));
    return $.evolve({ state, order: [...order, ...later] });
  });

/** Whether it is said how a wallet is doing: it is asked, or did not connect. */
const isAbout = (state: State, id: string) => askedOf(state) === id || state.picked?.wallet === id;

/** What a change says of the wallet that was pressed, or has its screen. */
const answered = (before: State) =>
  WalletListDef.update(($) => {
    const { device, pressed, state, step } = $.model;
    const { connection, picked, waiting } = state;
    const id = pressed ?? (step._tag === "Wallet" ? step.id : undefined);
    // whichever wallet it is, there is nothing left to pick
    if (
      connection._tag === "Connected" &&
      (before.connection._tag === "Disconnected" || askedOf(before) === connection.wallet)
    ) {
      // a dialog closes, and keeps the screen until it is gone
      const isOver = step._tag === "Wallet" && !isInDialog($);
      return $.combine(
        ($) =>
          $.evolve(
            isOver
              ? { pressed: null, step: Step[$.model.from](), isBack: true }
              : { pressed: null },
          ),
        tellButton(PanelsMessage.RequestedClose()),
      ).emit(connected(connection));
    }
    if (id === undefined || !isAbout(before, id)) return $.model;
    // it was given up, or another one took its place
    if (!isAbout(state, id)) {
      return pressed === null ? $.combine(goBack) : $.evolve({ pressed: null });
    }
    const isAsked = waiting?.wallet === id;
    // it said why not, or shows something, before its screen came
    if (pressed !== null) {
      return picked?.failure || (isAsked && waiting.shows !== null)
        ? $.combine(showWallet(pressed))
        : $.model;
    }
    return isAsked && device.system !== "other" && hasNewLink(before, state)
      ? $.run(Tell.make({ what: "openApp" }))
      : $.model;
  });

// --- what the person does -----------------------------------------------------------------

const clickedWallet = WalletListDef.update("ClickedWallet", ($, { id }) => {
  const { pressed, state } = $.model;
  const { connection, wallets } = state;
  if (connection._tag === "Connected" && connection.wallet === id) {
    return $.combine(tellButton(PanelsMessage.RequestedClose())).emit(connected(connection));
  }
  if (pressed === id) return $.model;
  if (askedOf(state) === id) return $.combine(showWallet(id));
  const { kind } = walletOf(wallets, id);
  const ask = Ask.make({ wallet: id });
  // an extension that knows the site answers at once, with no window: its screen would flash
  return kind === "phone" || kind === "any" || kind === "passkey"
    ? $.combine(showWallet(id)).run(ask)
    : $.evolve({ pressed: id }).run(ask);
});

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

/** What there is to show at this step. */
const screenAt = (seen: Seen, { isLong, search, step }: Model): Screen => {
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

/**
 * The wallets to pick from, then what the picked one asks for: a code to scan, a link to its app, a
 * window to answer in. For a page of your own, or a dialog of your own: {@link WalletButton} has it.
 */
export const WalletList = WalletListDef.make({
  init: ($) =>
    $.set({
      state: start(),
      device: anyDevice,
      step: Step.Wallets(),
      from: "Wallets",
      isBack: false,
      search: "",
      order: [],
      pressed: null,
      isLong: false,
      isCopied: false,
    }),
  update: {
    ChangedState: ($, { state }) => {
      const { state: before } = $.model;
      return isKnown(before)
        ? $.combine(follow(state), answered(before))
        : $.combine(opened(state)).run(...(isInDialog($) ? [focusTitle] : []));
    },
    ChangedDevice: ($, { device }) => $.evolve({ device }),
    ClickedWallet: clickedWallet,
    PassedAtOnce: ($) => {
      const { pressed, state } = $.model;
      return pressed !== null && isAbout(state, pressed)
        ? $.combine(showWallet(pressed))
        : $.evolve({ pressed: null });
    },
    PassedLong: ($) => $.evolve({ isLong: true }),

    ClickedAllWallets: ($) => {
      const { more } = $.model.state;
      const next = $.combine(show(Step.AllWallets(), { search: "" }));
      return more === "available" || more === "failed"
        ? next.run(Tell.make({ what: "loadMore" }))
        : next;
    },
    UpdatedSearch: ($, { search }) => $.evolve({ search }),
    ClickedLoadAgain: ($) => $.run(Tell.make({ what: "loadMore" })),
    ClickedNoWallet: ($) => $.combine(show(Step.NoWallet())),
    ClickedBack: ($) => {
      const { step } = $.model;
      if (step._tag === "Wallets") {
        return $.combine(tellButton(PanelsMessage.RequestedBack())).emit(Events.RequestedBack());
      }
      return $.combine(step._tag === "Wallet" ? goBack : show(Step.Wallets(), { isBack: true }));
    },
    ClickedClose: ($) =>
      $.combine(tellButton(PanelsMessage.RequestedClose())).emit(Events.RequestedClose()),
    RequestedFocus: ($) => $.run(focusTitle),

    ClickedAgain: ($) => {
      const { step } = $.model;
      return step._tag === "Wallet"
        ? $.evolve({ isLong: false }).run(Ask.make({ wallet: step.id }), focusTitle)
        : $.model;
    },
    ClickedOpenWallet: ($) => $.run(Tell.make({ what: "openWallet" }), focusTitle),
    ClickedCopyLink: ($) =>
      $.model.state.waiting?.shows?._tag === "Code"
        ? $.evolve({ isCopied: false }).run(
            Command.map(CopyCode.make(), (isCopied) =>
              isCopied ? Message.CopiedLink() : Component.noop,
            ),
          )
        : $.model,
    CopiedLink: ($) => $.evolve({ isCopied: true }).run(Tell.make({ what: "handOver" })),
    PassedCopied: ($) => $.evolve({ isCopied: false }),
  },
  subscriptions: ({ model: { isCopied, isLong, pressed, state, step } }) => [
    onDevice((device) => Message.ChangedDevice({ device })),
    onState((state) => Message.ChangedState({ state })),
    pressed !== null &&
      Subscription.make("atOnce", pressed, () => after("300 millis", Message.PassedAtOnce())),
    step._tag === "Wallet" &&
      !isLong &&
      askedOf(state) === step.id &&
      Subscription.make("long", step.id, () => after("4 seconds", Message.PassedLong())),
    isCopied && Subscription.make("copied", after("2 seconds", Message.PassedCopied())),
  ],
  parts: (p, model) => {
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
        b.attrs({ ...PICTURE, src: icon }).onMount(OrElse({ instead: noLogo })),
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
        screen.code !== undefined ||
          (screen._tag === "App" && state.waiting?.shows?._tag !== "App"),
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
  },
});
