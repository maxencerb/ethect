/** What the list has to show at one moment, read of what it knows. */
import type { Wallets } from "@ethect/core";
import type { WalletCodeProps } from "../../headless/WalletCode.ts";
import type { Device, Failure, State } from "../data.ts";
import { type Asks, type Base, doing } from "../look/screen.ts";
import { type ShownWallet, walletsOf } from "../look/shown.ts";
import { hasMenu, nameOf, plain, storeOf, walletOf } from "../look/wallets.ts";
import { isKnown } from "../reading.ts";
import type { Texts } from "../text/language.ts";
import { type Key, nameText, textOf } from "../text/say.ts";

/** What `Headless.WalletList` shows at one moment. */
export interface Screen extends Base {
  /**
   * ```text
   * "Wallets"      the wallets to pick from
   * "AllWallets"   all of them, with a search
   * "NoWallet"     what a wallet is, and where to get one
   *
   * "Confirm"      a wallet is asked: the person answers in its window
   * "Blocked"      the browser refused that window: the action opens it
   * "Scan"         a phone scans `code`
   * "App"          this page is on the phone: the action opens the app of the wallet
   * "Failed"       the wallet did not connect, and `text` says why
   * ```
   *
   * A later version may have others. Each has the fields below, so a `default` draws it.
   */
  readonly _tag:
    | "Wallets"
    | "AllWallets"
    | "NoWallet"
    | "Confirm"
    | "Blocked"
    | "Scan"
    | "App"
    | "Failed"
    | (string & {});
  /** The wallets to pick from here, the one that was used last first. */
  readonly wallets: ReadonlyArray<ShownWallet>;
  /** The wallets to get here, each at its `store`. */
  readonly offers: ReadonlyArray<ShownWallet>;
  /** The wallet that is asked, or did not connect. */
  readonly wallet?: ShownWallet;
  /** The code to scan: what `WalletCode` takes. */
  readonly code?: WalletCodeProps;
  /** Why the wallet did not connect. */
  readonly failure?: Failure;
}

/** How many wallets the list shows first. The others are in the whole list. */
const FIRST = 6;
/** How many wallets are offered to somebody who has none. */
const OFFERED = 3;

/** What each screen is read of. */
export interface Seen {
  readonly texts: Texts;
  readonly device: Device;
  readonly state: State;
  /** The wallets, in the order of the list. */
  readonly wallets: ReadonlyArray<Wallets.Info>;
  readonly pressed: string | null;
}

/** Whether there are wallets that the first screen does not show. */
export const hasMore = ({ state, wallets }: Seen): boolean =>
  state.more !== "none" || wallets.filter(({ kind }) => kind !== "any").length > FIRST;

/** Whether there is a wallet to offer to somebody who has none. */
export const hasOffers = ({ device, wallets }: Seen): boolean =>
  wallets.some((wallet) => wallet.kind === "passkey" || storeOf(wallet, device) !== undefined);

/** The first ones, then those that any wallet can scan. */
export const firstScreen = (seen: Seen): Screen => {
  const { device, pressed, state, texts, wallets } = seen;
  const show = (some: ReadonlyArray<Wallets.Info>) =>
    walletsOf(texts, device, state, some, pressed);
  // a server cannot know it, nor a browser before it has asked for them
  const isEmpty = isKnown(state) && wallets.length === 0 && !hasMore(seen);
  return {
    _tag: "Wallets",
    title: texts["selector.title"],
    ...(isEmpty && { text: texts["selector.empty"], hint: texts["intro.what"] }),
    wallets: [
      ...show(wallets.filter(({ kind }) => kind !== "any").slice(0, FIRST)),
      ...show(wallets.filter(({ kind }) => kind === "any")),
    ],
    offers: [],
  };
};

/** All of them by their names, or those that the search finds. */
export const wholeScreen = (seen: Seen, search: string): Screen => {
  const { device, pressed, state, texts } = seen;
  const { more } = state;
  const { compare } = new Intl.Collator(texts.locale);
  const looked = plain(search.trim());
  const found = state.wallets
    .filter(({ name }) => plain(name).includes(looked))
    .sort((a, b) => compare(a.name, b.name));
  const isNone = found.length === 0 && (looked !== "" || more !== "failed");
  const words = [
    more === "failed" && texts["selector.unread"],
    more === "loading"
      ? texts["screen.preparing"]
      : isNone && texts[looked === "" ? "selector.empty" : "selector.none"],
  ].filter((text) => text !== false);
  return {
    _tag: "AllWallets",
    title: texts["selector.all"],
    ...(words[0] !== undefined && { text: words[0] }),
    ...(words[1] !== undefined && { hint: words[1] }),
    ...(more === "failed" && {
      action: doing(texts["error.again"], "loadMore", (ui) => ui.loadMore),
    }),
    wallets: walletsOf(texts, device, state, found, pressed),
    offers: [],
  };
};

/** Asks a wallet to connect. */
const picking = (text: string, does: "again" | "pick", { id }: Wallets.Info): Asks => ({
  ...doing(text, does, (ui) => ui.pick(id)),
  wallet: id,
});

/** For somebody who has no wallet. */
export const noScreen = ({ device, state, texts }: Seen): Screen => {
  const { wallets } = state;
  const passkey = wallets.find(({ kind }) => kind === "passkey");
  const offered = wallets.filter(
    (wallet) =>
      wallet !== passkey && wallet.kind !== "extension" && storeOf(wallet, device) !== undefined,
  );
  return {
    _tag: "NoWallet",
    title: texts["intro.title"],
    text: texts["intro.what"],
    ...(passkey !== undefined && {
      action: picking(textOf(texts, "intro.passkey", { wallet: nameOf(passkey) }), "pick", passkey),
    }),
    wallets: [],
    offers: walletsOf(texts, device, state, offered.slice(0, OFFERED)),
  };
};

/** What is done first after a failure, where it is not to ask again. */
const first: Partial<Record<Failure["reason"], Key>> = {
  expired: "error.newCode",
  blocked: "screen.open",
  unsupported: "nav.other",
  notSetUp: "nav.other",
};

/** The screen of a wallet that is asked, or said why not. */
export const askedScreen = (
  { device, state, texts }: Seen,
  id: string,
  isLong = false,
): Screen & { readonly wallet: ShownWallet } => {
  const { picked, waiting, wallets } = state;
  const info = walletOf(wallets, id);
  const [wallet] = walletsOf(texts, device, state, [info]) as [ShownWallet];
  const names = { wallet: wallet.name };
  const say = (key: Key) => textOf(texts, key, names);
  const isPhone = device.system !== "other";
  const base = { wallet, wallets: [], offers: [] };

  const failure = picked?.wallet === id ? picked.failure : null;
  if (failure !== null) {
    const { reason } = failure;
    // A link opened its app on this phone: nobody saw the code that is over.
    const isUnseen = reason === "expired" && isPhone && info.kind === "phone";
    const key = (isUnseen ? undefined : first[reason]) ?? "error.again";
    return {
      ...base,
      _tag: "Failed",
      title: nameText(texts, wallet.name),
      text: say(`error.${isUnseen ? "noAnswer" : reason}`),
      failure,
      action:
        key === "nav.other"
          ? doing(say(key), "other", (ui) => ui.leave)
          : picking(say(key), "again", info),
    };
  }

  const asked = waiting?.wallet === id && waiting.for === "Connect" ? waiting : undefined;
  const shows = asked?.shows ?? null;
  const open = (isReady: boolean): Asks =>
    doing(say("screen.open"), "openWallet", (ui) => ui.openWallet, isReady);
  if (shows?._tag === "Window") {
    return {
      ...base,
      _tag: "Blocked",
      title: nameText(texts, wallet.name),
      text: say("error.blocked"),
      action: open(true),
    };
  }
  // What it shows says how it is reached. Before it shows anything, its kind does.
  const isApp =
    shows === null
      ? info.kind === "phone"
      : shows._tag === "App" || (shows._tag === "Code" && shows.hasLink);
  const code = {
    language: texts,
    request: asked !== undefined && shows?._tag === "Code" ? asked.id : null,
  };
  if (isPhone && isApp) {
    return {
      ...base,
      _tag: "App",
      title: say("screen.confirm"),
      text: texts["screen.window"],
      action: open(shows !== null),
      link: { ...code, opens: shows?._tag === "App" ? { link: shows.link } : "link" },
      offers: wallet.store === undefined ? [] : [wallet],
    };
  }
  const isAny = info.kind === "any";
  if (shows === null ? isApp || isAny : shows._tag === "Code") {
    return {
      ...base,
      _tag: "Scan",
      title: say(isAny ? "qr.general" : "qr.title"),
      text: say(isAny ? "qr.other" : "qr.explain"),
      code: { ...code, opens: device.system === "android" ? "code" : "nothing" },
    };
  }
  return {
    ...base,
    _tag: "Confirm",
    title: say("screen.confirm"),
    text: say(info.kind === "passkey" ? "screen.passkey" : "screen.window"),
    ...(isLong && hasMenu(info, device) && { hint: texts["screen.lookup"] }),
  };
};
