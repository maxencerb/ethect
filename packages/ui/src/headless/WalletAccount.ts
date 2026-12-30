import { Command, Component, Subscription } from "effect/ui";
import { canOf } from "../internal/capabilities.ts";
import { Copy, focusTitle, Tell } from "../internal/commands.ts";
import { start } from "../internal/data.ts";
import { after, onState } from "../internal/following.ts";
import { accountOf } from "../internal/look/account.ts";
import { noLogo, OrElse } from "../internal/look/picture.ts";
import { balanceOf, shownOf } from "../internal/look/shown.ts";
import { canGoBack, isInDialog, Panels, PanelsMessage } from "../internal/panels.ts";
import { only, orSays, PICTURE, press, ROOTS, titlePart } from "../internal/parts.ts";
import { linkTo } from "../internal/phone.ts";
import { isKnown } from "../internal/reading.ts";
import { nameText, textsOf } from "../internal/text/say.ts";
import {
  WalletAccountDef,
  WalletAccountEvents as Events,
  WalletAccountMessage as Message,
} from "./account.def.ts";

export { WalletAccountEvents, WalletAccountProps } from "./account.def.ts";

/** Tells the button around it, where there is one, what to do with the panel. */
const tellButton = (message: typeof PanelsMessage.Type) =>
  WalletAccountDef.update(($) =>
    $.reads.button === undefined ? $.model : $.send(Panels, message),
  );

/**
 * The account that is connected: its name, its address to copy, its network, its balance, its wallet
 * and what that can do, with the ways to change each and to leave.
 */
export const WalletAccount = WalletAccountDef.make({
  init: () => ({ state: start(), left: null, isCopied: false }),
  update: {
    ChangedState: ($, { state }) => {
      const { state: before } = $.model;
      const had = accountOf(before);
      const has = accountOf(state);
      if (has !== undefined) {
        // the address of another account is not the one that was copied
        const isSame = has.address === had?.address;
        const $next = $.evolve({ state, left: null, isCopied: (isCopied) => isCopied && isSame });
        // its title is drawn with the account, and not before
        return isKnown(before) ? $next : $next.run(...(isInDialog($) ? [focusTitle] : []));
      }
      if (had === undefined && isKnown(before)) return $.evolve({ state });
      const left = had !== undefined && isInDialog($) ? before : null;
      return $.combine(
        ($) => $.evolve({ state, left, isCopied: false }),
        tellButton(PanelsMessage.RequestedClose()),
      ).emit(Events.Disconnected());
    },
    ClickedCopyAddress: ($) => {
      const account = accountOf($.model.state);
      // people pay to what they copy: the page alone says that an address of the last visit is theirs
      return account === undefined || account.isUnsure
        ? $.model
        : $.evolve({ isCopied: false }).run(
            Command.map(Copy.make({ text: account.address }), (isCopied) =>
              isCopied ? Message.CopiedAddress() : Component.noop,
            ),
          );
    },
    CopiedAddress: ($) => $.evolve({ isCopied: true }),
    PassedCopied: ($) => $.evolve({ isCopied: false }),
    PassedLeft: ($) => $.evolve({ left: null }),
    ClickedNetwork: ($) =>
      $.combine(tellButton(PanelsMessage.RequestedPanel({ panel: "networks" }))).emit(
        Events.RequestedNetworks(),
      ),
    ClickedSwitchWallet: ($) =>
      $.combine(tellButton(PanelsMessage.RequestedPanel({ panel: "wallets" }))).emit(
        Events.RequestedWallets(),
      ),
    ClickedClose: ($) =>
      $.combine(tellButton(PanelsMessage.RequestedClose())).emit(Events.RequestedClose()),
    ClickedBack: ($) =>
      $.combine(tellButton(PanelsMessage.RequestedBack())).emit(Events.RequestedBack()),
    ClickedDisconnect: ($) => $.run(Tell.make({ what: "disconnect" })),
  },
  subscriptions: ({ model: { isCopied, left } }) => [
    onState((state) => Message.ChangedState({ state })),
    isCopied && Subscription.make("copied", after("2 seconds", Message.PassedCopied())),
    left !== null && Subscription.make("left", after("1 second", Message.PassedLeft())),
  ],
  parts: (p, { isCopied, left, state: now }) => {
    const texts = textsOf(p.props.language);
    const state = left ?? now;
    const account = shownOf(texts, state);
    const isUnsure = account?.isUnsure === true;
    const explorer = linkTo(account?.explorer ?? "");
    return {
      /** The account. None for a moment as the page opens, and once it is gone. */
      account,
      /** What it has. None on a network that the app does not have. */
      balance: balanceOf(texts, state, p.queries.balance),
      /** What the wallet can do for its person, in words. */
      can: canOf(p.queries.capabilities).map((name) => ({
        name: name as typeof name | (string & {}),
        text: texts[`account.${name}`],
      })),

      root: p.part(ROOTS, (b) => b),
      /** It takes the focus as the panel opens. */
      title: titlePart(p, texts["account.title"]),
      /** The name of the account, or its address in short. */
      name: p.part(["strong", "span", "p", "div", "bdi"], (b) =>
        b
          .attr("dir", account?.name === undefined ? "ltr" : undefined)
          .forward(
            orSays(
              account?.name === undefined ? (account?.short ?? "") : nameText(texts, account.name),
            ),
          ),
      ),
      /**
       * The picture of the account, or the landscape that is drawn from its address. The server of a
       * picture, which the owner of a name chose, is not told which page shows it.
       */
      avatar: p.part("img", (b) => {
        const { landscape: instead = noLogo, picture: src = instead } = account ?? {};
        return b.attrs({ ...PICTURE, src }).onMount(OrElse({ instead }));
      }),
      /** Copies the address, once the wallet has said that it is still the one of the person. */
      copy: press(
        p,
        Message.ClickedCopyAddress(),
        texts[isUnsure ? "button.checking" : isCopied ? "account.copied" : "account.copy"],
        !isUnsure,
      ),
      /** To the networks, where there is another one to go to. */
      networks: only(
        state.networks.length > 1 || account?.network.isUnsupported === true,
        press(p, Message.ClickedNetwork(), nameText(texts, account?.network.name ?? "")),
      ),
      /** To the wallets. None in a page that runs inside a wallet. */
      wallets: only(
        account?.isHost === false,
        press(p, Message.ClickedSwitchWallet(), texts["account.change"]),
      ),
      /** The page of the account on the explorer of its network. */
      explorer: only(
        account?.explorer !== undefined && explorer.href !== undefined,
        p.part("a", (b) => b.attrs(explorer).forward(orSays(texts["account.explorer"]))),
      ),
      disconnect: press(p, Message.ClickedDisconnect(), texts["account.leave"]),
      /** To the panel that opened this one. */
      back: only(canGoBack(p), press(p, Message.ClickedBack(), texts["nav.back"])),
      close: press(p, Message.ClickedClose(), texts["nav.close"]),

      /** The address was just copied. */
      isCopied,
    };
  },
});
