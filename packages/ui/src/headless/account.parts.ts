import { Component } from "effect/ui";
import { canOf } from "../internal/capabilities.ts";
import { noLogo, OrElse } from "../internal/look/picture.ts";
import { balanceOf, shownOf } from "../internal/look/shown.ts";
import { canGoBack } from "../internal/panels.ts";
import { only, orSays, press, ROOTS, titlePart, PICTURE } from "../internal/parts.ts";
import { linkTo } from "../internal/phone.ts";
import { nameText, textsOf } from "../internal/text/say.ts";
import { WalletAccountMessage as Message } from "./account.def.ts";
import type { WalletAccountProps } from "./account.def.ts";
import type { WalletAccountModel } from "./account.def.ts";
import type { Html } from "effect/ui/html";
import type { Query } from "effect/ui";
import type { GetBalance } from "../internal/balances.ts";
import type { GetCapabilities } from "../internal/capabilities.ts";
import type { Within } from "../internal/panels.ts";

/** What the parts are made from. */
type P = Component.PartsHelper<Message, WalletAccountProps, Html.Elements> &
  Within & {
    readonly queries: {
      readonly balance: Query.Result<typeof GetBalance>;
      readonly capabilities: Query.Result<typeof GetCapabilities>;
    };
  };

/** The parts of `WalletAccount`, and what it shows. */
export const walletAccountParts = (
  p: P,
  { isCopied, left, state: now }: typeof WalletAccountModel.Type,
) => {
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
};
