import { Component, Mount } from "effect/ui";
import type { Wallets } from "@ethect/core";
import type { Failure, Waiting } from "../data.ts";
import { Place } from "../following.ts";
import { Art } from "../look/art.ts";
import { Head, Title } from "../look/head.ts";
import { Icon } from "../look/icons.ts";
import {
  Action,
  Copied,
  CopyText,
  Link,
  LinkAction,
  Panel,
  Quiet,
  Said,
  Step,
} from "../look/panel.ts";
import { Asked, Logo } from "../look/picture.ts";
import {
  hasMenu,
  nameOf,
  plain,
  storeOf,
  type Tag,
  tagOf,
  textOf,
  walletOf,
} from "../look/wallets.ts";
import { isKnown } from "../reading.ts";
import type { Told } from "../service.ts";
import type { Texts } from "../text/language.ts";
import { type Key, say, textsOf } from "../text/say.ts";
import { WalletCode } from "./code.ts";
import { WalletListDef, WalletListMessage as Message, type WalletListModel } from "./def.ts";

type Model = typeof WalletListModel.Type;

/** How many wallets the list shows large. The others are in the whole list. */
const FIRST = 6;
/** How many wallets are offered to somebody who has none. */
const OFFERED = 3;

// --- the wallets to pick from ------------------------------------------------------

const tagIcons = { passkey: "key", scan: "qr", app: "mobile" } as const;

const walletRow = WalletListDef.fragment(
  (
    h,
    language: Texts,
    wallet: Wallets.Info,
    tag: Tag | undefined,
    hasTwin: boolean,
    isPressed: boolean,
    loading: "lazy" | undefined,
  ) =>
    h.button
      .key(wallet.id)
      .class("ethect-row")
      .attrs({ type: "button", "aria-busy": isPressed ? "true" : undefined })
      .on("click", Message.ClickedWallet({ id: wallet.id }))
      .children(
        Logo(h, wallet, loading),
        h.span
          .class("ethect-name")
          .children(
            h.bdi(nameOf(wallet)),
            hasTwin && h.bdi.class("ethect-id").attr("dir", "ltr").children(wallet.id),
          ),
        tag !== undefined &&
          h.span
            .class("ethect-tag")
            .attr("data-tag", tag)
            .children(
              tag in tagIcons && Icon(h, tagIcons[tag as keyof typeof tagIcons]),
              h.span(language[textOf(tag)]),
            ),
        Icon(h, "next"),
      ),
);

/**
 * A row for each wallet. Two of them that are reached in one way, and whose names look the same, have
 * their `id` under the name: that one of them was used last does not say which is which.
 */
const walletRows = WalletListDef.fragment(
  (h, model: Model, wallets: ReadonlyArray<Wallets.Info>) => {
    const { device, pressed, state, step } = model;
    const count = new Map<string, number>();
    const rows = wallets.map((wallet) => {
      const tag = pressed === wallet.id ? undefined : tagOf(state, device, wallet);
      const looks = `${plain(nameOf(wallet))} ${wallet.kind}`;
      count.set(looks, (count.get(looks) ?? 0) + 1);
      return { wallet, tag, looks };
    });
    return rows.map(({ looks, tag, wallet }) =>
      h.lazy(
        walletRow,
        textsOf(h.props.language),
        wallet,
        tag,
        count.get(looks)! > 1,
        pressed === wallet.id,
        // There may be hundreds in the whole list, each with a picture on a server.
        step._tag === "AllWallets" ? "lazy" : undefined,
      ),
    );
  },
);

const firstWallets = WalletListDef.fragment((h, model: Model) => {
  const { mascot = true } = h.props;
  const language = textsOf(h.props.language);
  const { device, order, state } = model;
  const known = new Map(state.wallets.map((wallet) => [wallet.id, wallet]));
  const wallets = order.flatMap((id) => known.get(id) ?? []);
  const large = wallets.filter((wallet) => wallet.kind !== "any");
  const hasMore = large.length > FIRST || state.more !== "none";
  const offers = wallets.some(
    (wallet) => wallet.kind === "passkey" || storeOf(wallet, device) !== undefined,
  );
  return Step(h, "Wallets", model.isBack ? "back" : undefined)
    .class("ethect-selector")
    .children(
      Head(h, language, {
        back: h.props.canGoBack === true && Message.ClickedBack(),
        close: h.props.canClose === true && Message.ClickedClose(),
        children: [mascot && Art(h), Title(h, h.props, [language["selector.title"]])],
      }),
      h.div.class("ethect-scroll").children(
        large.length > 0 &&
          h.div.class("ethect-options").children(walletRows(h, model, large.slice(0, FIRST))),
        // a server cannot know it, nor a browser before it has asked for them
        isKnown(state) &&
          wallets.length === 0 &&
          !hasMore && [
            h.p.class("ethect-description").children(language["selector.empty"]),
            h.p.class("ethect-hint").children(language["intro.what"]),
          ],
        h.div.class("ethect-more").children(
          hasMore &&
            h.button
              .class("ethect-row")
              .attr("type", "button")
              .on("click", Message.ClickedAllWallets())
              .children(
                h.span.class("ethect-tile").children(Icon(h, "grid")),
                h.span.class("ethect-name").children(language["selector.all"]),
                Icon(h, "next"),
              ),
          walletRows(
            h,
            model,
            wallets.filter((wallet) => wallet.kind === "any"),
          ),
        ),
      ),
      offers &&
        h.div
          .class("ethect-foot")
          .children(Quiet(h, Message.ClickedNoWallet(), language["selector.new"], "forward")),
    );
});

const allWallets = WalletListDef.fragment((h, model: Model) => {
  const language = textsOf(h.props.language);
  const { search, state } = model;
  const { compare } = new Intl.Collator(language.locale);
  const looked = plain(search.trim());
  const found = state.wallets
    .filter((wallet) => plain(wallet.name).includes(looked))
    .sort((a, b) => compare(a.name, b.name));
  return Step(h, "AllWallets", model.isBack ? "back" : "on")
    .class("ethect-all")
    .children(
      Head(h, language, {
        back: Message.ClickedBack(),
        close: h.props.canClose === true && Message.ClickedClose(),
        children: [Title(h, h.props, [language["selector.all"]])],
      }),
      h.div.class("ethect-scroll").children(
        h.label.class("ethect-field").children(
          Icon(h, "search"),
          h.input
            .class("ethect-input")
            .attrs({
              type: "search",
              "aria-label": language["selector.search"],
              placeholder: language["selector.search"],
              autocomplete: "off",
              autocapitalize: "off",
              spellcheck: "false",
              enterkeyhint: "search",
            })
            .value(search)
            .on("input", ({ value }) => Message.UpdatedSearch({ search: value })),
        ),
        walletRows(h, model, found),
        h.div
          .class("ethect-rest")
          .attr("role", "status")
          .children(
            state.more === "loading" && h.p(language["screen.preparing"]),
            state.more === "failed" && h.p(language["selector.unread"]),
            found.length === 0 &&
              state.more !== "loading" &&
              (looked !== "" || state.more !== "failed") &&
              h.p(language[looked === "" ? "selector.empty" : "selector.none"]),
          ),
        state.more === "failed" && Quiet(h, Message.ClickedLoadAgain(), language["error.again"]),
      ),
    );
});

// --- no wallet yet -------------------------------------------------------------------

const noWallet = WalletListDef.fragment((h, model: Model) => {
  const { mascot = true } = h.props;
  const language = textsOf(h.props.language);
  const { device, state } = model;
  const passkey = state.wallets.find((wallet) => wallet.kind === "passkey");
  const offered = state.wallets
    .flatMap((wallet) => {
      const store = wallet.kind === "extension" ? undefined : storeOf(wallet, device);
      return wallet === passkey || store === undefined ? [] : { wallet, store };
    })
    .slice(0, OFFERED);
  return Step(h, "NoWallet", model.isBack ? "back" : "on")
    .class("ethect-screen")
    .children(
      Head(h, language, {
        back: Message.ClickedBack(),
        close: h.props.canClose === true && Message.ClickedClose(),
        children: [],
      }),
      h.div.class("ethect-center").children(
        mascot && Art(h),
        Title(h, h.props, [language["intro.title"]]),
        h.p.class("ethect-description").children(language["intro.what"]),
        passkey &&
          Action(
            h,
            Message.ClickedWallet({ id: passkey.id }),
            say(h, language, "intro.passkey", { wallet: nameOf(passkey) }),
          ),
        offered.length > 0 &&
          h.div.class("ethect-offered").children(
            offered.map(({ store, wallet }) =>
              Link(h, store)
                .key(wallet.id)
                .class("ethect-row")
                .children(
                  Logo(h, wallet),
                  h.span
                    .class("ethect-name")
                    .children(say(h, language, "screen.get", { wallet: nameOf(wallet) })),
                  Icon(h, "external"),
                ),
            ),
          ),
        Quiet(h, Message.ClickedBack(), language["nav.other"]),
      ),
    );
});

// --- one wallet is asked ----------------------------------------------------------------

/** What is done first after each failure. The others leave it to the wallet, and then to another try. */
const first: Partial<Record<Failure["reason"] | "noAnswer", readonly [Key, typeof Message.Type]>> =
  {
    refused: ["error.again", Message.ClickedAgain()],
    noAccount: ["error.again", Message.ClickedAgain()],
    expired: ["error.newCode", Message.ClickedAgain()],
    noAnswer: ["error.again", Message.ClickedAgain()],
    unreachable: ["error.again", Message.ClickedAgain()],
    blocked: ["screen.open", Message.ClickedAgain()],
    unsupported: ["nav.other", Message.ClickedBack()],
    notSetUp: ["nav.other", Message.ClickedBack()],
    unknown: ["error.again", Message.ClickedAgain()],
  };

const CopyLink = WalletListDef.fragment(
  (h, isCopied: boolean, isReady: boolean, look: "ethect-action" | "ethect-link") =>
    h.button
      .class(look)
      .attrs({ type: "button", "data-copied": isCopied ? "" : undefined })
      .disabled(!isReady)
      .on("click", Message.ClickedCopyLink())
      .children(
        look === "ethect-action"
          ? CopyText(h, textsOf(h.props.language), "qr", isCopied)
          : h.span(textsOf(h.props.language)[isCopied ? "qr.copied" : "qr.copy"]),
      ),
);

/** An extension, or the wallet that has a passkey: its window is open, or comes. */
const askedScreen = WalletListDef.fragment((h, model: Model, wallet: Wallets.Info) => {
  const language = textsOf(h.props.language);
  const names = { wallet: nameOf(wallet) };
  return [
    Asked(h, wallet),
    Said(h, [
      Title(h, h.props, say(h, language, "screen.confirm", names)),
      h.p
        .class("ethect-description")
        .children(
          say(h, language, wallet.kind === "passkey" ? "screen.passkey" : "screen.window", names),
        ),
      model.isLong &&
        hasMenu(wallet, model.device) &&
        h.p.class("ethect-hint").children(language["screen.lookup"]),
    ]),
    Quiet(h, Message.ClickedBack(), language["nav.other"]),
  ];
});

/** The browser refused the window of the wallet. A press opens it, if it comes soon. */
const windowScreen = WalletListDef.fragment((h, wallet: Wallets.Info) => {
  const language = textsOf(h.props.language);
  const names = { wallet: nameOf(wallet) };
  return [
    Asked(h, wallet, false),
    Said(h, [
      Title(h, h.props, h.bdi(names.wallet)),
      h.p.class("ethect-description").children(say(h, language, "error.blocked", names)),
    ]),
    Action(h, Message.ClickedOpenWindow(), say(h, language, "screen.open", names)),
    Quiet(h, Message.ClickedBack(), language["nav.other"]),
  ];
});

/** The request that waits with a code, by its `id`. */
const withCode = (asked: Waiting | null) => (asked?.shows?._tag === "Code" ? asked.id : null);

/** A code to scan. Its place is there before it is. */
const codeScreen = WalletListDef.fragment(
  (h, model: Model, wallet: Wallets.Info, asked: Waiting | null) => {
    const { mascot = true } = h.props;
    const language = textsOf(h.props.language);
    const { device, isCopied } = model;
    const names = { wallet: nameOf(wallet) };
    const isAny = wallet.kind === "any";
    const request = withCode(asked);
    const parts = [
      WalletCode(h, {
        props: {
          language,
          request,
          wallet: names.wallet,
          ...(wallet.icon !== undefined && { icon: wallet.icon }),
          as: device.system === "android" ? "press" : "scan",
        },
      }),
      CopyLink(h, isCopied, request !== null, "ethect-action"),
    ];
    return [
      mascot && Art(h),
      Said(h, [
        Title(h, h.props, say(h, language, isAny ? "qr.general" : "qr.title", names)),
        h.p
          .class("ethect-description")
          .children(say(h, language, isAny ? "qr.other" : "qr.explain", names)),
      ]),
      // Who reads this on a phone cannot scan it with the same phone.
      ...(device.system === "other" ? parts : parts.reverse()),
      Copied(h, language, "qr", isCopied),
    ];
  },
);

/** The app of a wallet, on the phone that shows this page: a link opens it. */
const appScreen = WalletListDef.fragment(
  (h, model: Model, wallet: Wallets.Info, asked: Waiting | null) => {
    const language = textsOf(h.props.language);
    const names = { wallet: nameOf(wallet) };
    const store = storeOf(wallet, model.device);
    const shows = asked?.shows;
    const request = withCode(asked);
    return [
      Asked(h, wallet),
      Said(h, [
        Title(h, h.props, say(h, language, "screen.confirm", names)),
        h.p.class("ethect-description").children(language["screen.window"]),
      ]),
      shows?._tag === "App"
        ? LinkAction(
            h,
            { href: shows.link, message: Message.FollowedLink() },
            say(h, language, "screen.open", names),
          )
        : WalletCode(h, { props: { language, request, wallet: names.wallet, as: "link" } }),
      h.div.class("ethect-inline").children(
        store !== undefined &&
          Link(h, store)
            .class("ethect-link")
            .children(h.span(say(h, language, "screen.get", names))),
        shows?._tag !== "App" && CopyLink(h, model.isCopied, request !== null, "ethect-link"),
      ),
      Quiet(h, Message.ClickedBack(), language["nav.other"]),
      Copied(h, language, "qr", model.isCopied),
    ];
  },
);

/** What went wrong, then what to do first. */
const failureScreen = WalletListDef.fragment(
  (h, wallet: Wallets.Info, { reason, words }: Failure, isPhone: boolean) => {
    const language = textsOf(h.props.language);
    const names = { wallet: nameOf(wallet) };
    // A link opened its app on this phone: nobody saw the code that is over.
    const isUnseen = reason === "expired" && isPhone && wallet.kind === "phone";
    const why = isUnseen ? "noAnswer" : reason;
    const [key, message] = first[why] ?? [];
    return [
      Asked(h, wallet, false),
      Said(h, [
        Title(h, h.props, h.bdi(names.wallet)),
        h.p.class("ethect-description").children(say(h, language, `error.${why}`, names)),
      ]),
      reason === "unknown" &&
        words !== undefined &&
        h.details
          .class("ethect-words")
          .children(
            h.summary(h.span(language["error.details"]), Icon(h, "down")),
            h.p.attr("dir", "auto").children(words),
          ),
      key !== undefined && message !== undefined
        ? Action(h, message, say(h, language, key, names))
        : Quiet(h, Message.ClickedAgain(), language["error.again"]),
      key !== "nav.other" && Quiet(h, Message.ClickedBack(), language["nav.other"]),
    ];
  },
);

const walletScreen = WalletListDef.fragment((h, model: Model, id: string) => {
  const language = textsOf(h.props.language);
  const { picked, waiting, wallets } = model.state;
  const wallet = walletOf(wallets, id);
  const failure = picked?.wallet === id ? picked.failure : null;
  const asked = waiting?.wallet === id && waiting.for === "Connect" ? waiting : null;
  const shows = asked?.shows ?? null;
  const isPhone = model.device.system !== "other";
  // What it shows says how it is reached. Before it shows anything, its kind does.
  const isCode =
    shows === null ? wallet.kind === "phone" || wallet.kind === "any" : shows._tag === "Code";
  const isApp =
    shows === null
      ? wallet.kind === "phone"
      : shows._tag === "App" || (shows._tag === "Code" && shows.hasLink);
  return Step(h, `Wallet ${id}`, shows?._tag === "Window" ? undefined : "on")
    .class("ethect-screen")
    .children(
      Head(h, language, {
        back: Message.ClickedBack(),
        close: h.props.canClose === true && Message.ClickedClose(),
        children: [],
      }),
      h.div
        .class("ethect-center")
        .children(
          failure !== null
            ? failureScreen(h, wallet, failure, isPhone)
            : shows?._tag === "Window"
              ? windowScreen(h, wallet)
              : isPhone && isApp
                ? appScreen(h, model, wallet, asked)
                : isCode
                  ? codeScreen(h, model, wallet, asked)
                  : askedScreen(h, model, wallet),
        ),
    );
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

export const walletListView = WalletListDef.view((h, model) =>
  Panel(h, h.props)
    .onMount(Place({ what: "List", open: null }).pipe(Mount.map(told)))
    .children(
      model.step._tag === "Wallets"
        ? firstWallets(h, model)
        : model.step._tag === "AllWallets"
          ? allWallets(h, model)
          : model.step._tag === "NoWallet"
            ? noWallet(h, model)
            : walletScreen(h, model, model.step.id),
    ),
);
