/** What the panel of the networks has to show at one moment, read of what it knows. */
import type { Device, MovingFailure, State } from "../data.ts";
import { accountOf } from "../look/account.ts";
import { hasLeft } from "../look/chain.ts";
import { type Base, doing } from "../look/screen.ts";
import { networkOf, type ShownNetwork } from "../look/shown.ts";
import { nameOf, walletOf } from "../look/wallets.ts";
import { isRequest } from "../reading.ts";
import type { Texts } from "../text/language.ts";
import { type Key, nameText, textOf } from "../text/say.ts";

/** What `Headless.WalletNetworks` shows at one moment. */
export interface NetworkScreen extends Base {
  /**
   * ```text
   * "Networks"   the networks to pick from
   *
   * "Confirm"    the wallet is asked to go to one: the person answers there
   * "Blocked"    the browser refused the window of the wallet: the action opens it
   * "App"        this page is on the phone: the action opens the app of the wallet
   * "Failed"     the wallet did not go there, and `text` says why
   * ```
   *
   * A later version may have others. Each has the fields below, so a `default` draws it.
   */
  readonly _tag: "Networks" | "Confirm" | "Blocked" | "App" | "Failed" | (string & {});
  /** The networks to pick from here. */
  readonly networks: ReadonlyArray<ShownNetwork>;
  /** The network that the wallet is asked to go to. */
  readonly network?: ShownNetwork;
  /** Why the wallet did not go there. */
  readonly failure?: MovingFailure;
}

/** The networks of the app, in its order. */
export const allNetworks = (texts: Texts, state: State): NetworkScreen => {
  const { networks } = state;
  const chainId = accountOf(state)?.chainId;
  return {
    _tag: "Networks",
    title: texts["network.title"],
    ...(chainId !== undefined &&
      hasLeft(networks, chainId) && { text: texts["network.unsupported"] }),
    networks: networks.map(({ id }) => networkOf(texts, state, id)),
  };
};

/** The wallet is asked to go to a network, or it said why it does not. */
export const oneNetwork = (
  texts: Texts,
  device: Device,
  state: State,
  chainId: number,
): NetworkScreen & { readonly network: ShownNetwork } => {
  const { moving, waiting, wallets } = state;
  const failure = moving?.chainId === chainId ? moving.failure : null;
  const why = failure?.reason;
  const wallet = accountOf(state)?.wallet ?? walletOf(wallets, waiting?.wallet ?? "");
  const say = (key: Key) => textOf(texts, key, { wallet: nameOf(wallet) });
  const network = networkOf(texts, state, chainId);
  const base = { title: nameText(texts, network.name), networks: [], network };
  // The change waits in the wallet, or the payment that has to be answered before it. What waits may be of
  // another wallet, which the app asks to connect.
  const isShown = (failure === null || why === "pending") && isRequest(waiting);
  const shows = isShown ? waiting.shows : null;
  const open = doing(say("screen.open"), "openWallet", (ui) => ui.openWallet);
  if (shows?._tag === "Window") {
    return { ...base, _tag: "Blocked", text: say("error.blocked"), action: open };
  }
  const text = say(why === "pending" ? "error.pending" : `network.${why ?? "confirm"}`);
  if (shows?._tag === "App") {
    if (device.system === "other") {
      return { ...base, _tag: "Confirm", text, hint: say("request.phone") };
    }
    const link = { language: texts, request: null, opens: { link: shows.link } };
    return { ...base, _tag: "App", text, action: open, link };
  }
  if (failure === null) return { ...base, _tag: "Confirm", text };
  return {
    ...base,
    _tag: "Failed",
    text,
    failure,
    ...((why === "refused" || why === "unknown") && {
      action: doing(texts["error.again"], "again", (ui) => ui.move(chainId)),
    }),
  };
};
