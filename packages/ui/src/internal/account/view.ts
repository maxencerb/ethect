import { type Account, Avatar, accountOf } from "../look/account.ts";
import { Chain, hasLeft, labelled, Unsupported } from "../look/chain.ts";
import { Head, Title } from "../look/head.ts";
import { Icon } from "../look/icons.ts";
import { Copied, CopyText, Link, Panel } from "../look/panel.ts";
import { Logo } from "../look/picture.ts";
import { nameOf } from "../look/wallets.ts";
import { en } from "../text/en.ts";
import { amount, inShort } from "../text/numbers.ts";
import { say, tell } from "../text/say.ts";
import {
  WalletAccountDef,
  WalletAccountMessage as Message,
  type WalletAccountModel,
} from "./def.ts";

type Model = typeof WalletAccountModel.Type;

/** The picture, the name and the address, which is copied by a press on it. */
const user = WalletAccountDef.fragment((h, account: Account, isCopied: boolean) => {
  const { language = en } = h.props;
  const { address, profile } = account;
  return h.div.class("ethect-user").children(
    Avatar(h, account),
    h.div(
      profile?.name !== undefined && h.strong(h.bdi(profile.name)),
      h.button
        .class("ethect-link")
        .attrs({ type: "button", "data-copied": isCopied ? "" : undefined })
        .on("click", Message.ClickedCopyAddress())
        .children(
          h.bdi.attr("dir", "ltr").children(inShort(address)),
          CopyText(h, language, "account", isCopied),
        ),
      Copied(h, language, "account", isCopied),
    ),
  );
});

/** The balance has a place of one height, whatever is known of it. It is never a zero that nobody read. */
const balanceLine = WalletAccountDef.fragment((h, { balance, state }: Model, account: Account) => {
  const { language = en } = h.props;
  const network = state.networks.find((network) => network.id === account.chainId);
  const read =
    balance?.address === account.address && balance.chainId === account.chainId
      ? balance.wei
      : undefined;
  return (
    network &&
    h.div
      .class("ethect-line")
      .children(
        h.span.class("ethect-label").children(language["account.balance"]),
        read === undefined
          ? h.span.class("ethect-coming").attr("aria-busy", "true").children()
          : read === null
            ? h.span.class("ethect-unread").children(language["account.unread"])
            : h.bdi.attr("dir", "ltr").children(amount(language, read, network)),
      )
  );
});

/** What the wallet can do for the account where it is, under its name. */
const abilities = WalletAccountDef.fragment((h, { capabilities }: Model, account: Account) => {
  const { language = en } = h.props;
  const isRead =
    capabilities?.address === account.address && capabilities.chainId === account.chainId;
  return (
    isRead &&
    capabilities.can.length > 0 &&
    h.ul
      .class("ethect-can")
      .attrs({
        // Safari takes a list with no marks for no list
        role: "list",
        "aria-label": tell(language, "account.can", { wallet: nameOf(account.wallet) }),
      })
      .children(
        capabilities.can.map((name) =>
          h.li.key(name).children(Icon(h, "check"), h.span(language[`account.${name}`])),
        ),
      )
  );
});

const details = WalletAccountDef.fragment((h, model: Model, account: Account) => {
  const { language = en } = h.props;
  const { networks } = model.state;
  const isElsewhere = hasLeft(networks, account.chainId);
  const network = [
    h.span.class("ethect-label").children(language["account.network"]),
    h.span
      .class("ethect-held")
      .children(
        Chain(h, labelled(language, networks, account.chainId)),
        isElsewhere && Unsupported(h, language["network.unsupported"]),
      ),
  ];
  return h.div
    .class("ethect-details")
    .children(
      networks.length > 1 || isElsewhere
        ? h.button
            .class("ethect-line")
            .attr("type", "button")
            .on("click", Message.ClickedNetwork())
            .children(network, Icon(h, "next"))
        : h.div.class("ethect-line").children(network),
      balanceLine(h, model, account),
      h.div
        .class("ethect-line")
        .children(
          h.span.class("ethect-label").children(language["account.wallet"]),
          h.span
            .class("ethect-held")
            .children(Logo(h, account.wallet), h.bdi(nameOf(account.wallet))),
        ),
      abilities(h, model, account),
    );
});

export const walletAccountView = WalletAccountDef.view((h, now) => {
  const { language = en } = h.props;
  const model = now.left === null ? now : { ...now, state: now.left };
  const account = accountOf(model.state);
  const explorer = model.state.networks.find(({ id }) => id === account?.chainId)?.explorer;
  return Panel(h, h.props)
    .class("ethect-account")
    .children(
      account && [
        Head(h, language, {
          back: h.props.canGoBack === true && Message.ClickedBack(),
          close: h.props.canClose === true && Message.ClickedClose(),
          children: [Title(h, h.props, language["account.title"])],
        }),
        h.div
          .class("ethect-scroll")
          .children(
            user(h, account, model.isCopied),
            details(h, model, account),
            account.hasOthers &&
              h.p
                .class("ethect-note")
                .children(say(h, language, "account.several", { wallet: nameOf(account.wallet) })),
            explorer !== undefined &&
              Link(h, `${explorer}/address/${account.address}`)
                .class("ethect-row")
                .children(Icon(h, "external"), h.span(language["account.explorer"])),
            !account.isHost &&
              h.button
                .class("ethect-row")
                .attr("type", "button")
                .on("click", Message.ClickedSwitchWallet())
                .children(Icon(h, "swap"), h.span(language["account.change"])),
            h.button
              .class("ethect-row ethect-leave")
              .attr("type", "button")
              .on("click", Message.ClickedDisconnect())
              .children(Icon(h, "leave"), h.span(language["account.leave"])),
          ),
      ],
    );
});
