import { Command, Component, Subscription } from "effect/ui";
import type { Connection } from "@ethect/core";
import { CopyCode, focusTitle, Pick as Ask, Tell } from "../internal/commands.ts";
import { anyDevice, start, type State } from "../internal/data.ts";
import { after, onDevice, onState } from "../internal/following.ts";
import { lastUsed, walletOf } from "../internal/look/wallets.ts";
import { isInDialog, Panels, PanelsMessage } from "../internal/panels.ts";
import { askedOf, hasNewLink, isKnown } from "../internal/reading.ts";
import {
  Step,
  WalletListDef,
  WalletListEvents as Events,
  WalletListMessage as Message,
  type WalletListModel,
} from "./list.def.ts";
import { walletListParts } from "./list.parts.ts";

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
    const { waiting } = $.model.state;
    const next = $.evolve({ state, order: [...order, ...later] });
    // The clipboard may answer after another code has taken its place.
    return waiting?.shows?._tag === "Code" &&
      (waiting.id !== state.waiting?.id || state.waiting.shows?._tag !== "Code")
      ? next.evolve({ isCopied: false }).run(Command.interrupt(CopyCode))
      : next;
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
  parts: walletListParts,
});
