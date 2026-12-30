/** What there is to say of a request that waits in the wallet, read of what the page knows. */
import type { Device, State } from "../data.ts";
import { type Base, doing } from "../look/screen.ts";
import { hasMenu, nameOf, walletOf } from "../look/wallets.ts";
import { opensHere, type Request } from "../reading.ts";
import type { Texts } from "../text/language.ts";
import { type Key, textOf } from "../text/say.ts";

/** What waits in the wallet, and what a person does for it. */
export interface RequestScreen extends Base {
  /**
   * ```text
   * "Wait"      the person answers in the wallet: there is nothing to press on the page
   * "Blocked"   the browser refused the window of the wallet: the action opens it
   * "App"       this page is on the phone: the action opens the app of the wallet
   * ```
   *
   * A later version may have others. Each has the fields below, so a `default` draws it.
   */
  readonly _tag: "Wait" | "Blocked" | "App" | (string & {});
  /** What the wallet is asked for. */
  readonly for: Request["for"] | (string & {});
  readonly wallet: { readonly name: string; readonly icon?: string };
}

const sentences: Record<Request["for"], Key> = {
  Sign: "request.sign",
  Send: "request.send",
  Switch: "request.switch",
  Watch: "request.watch",
};

/** What is said of a request. Nothing for one that may be answered at once: it is not worth a word. */
export const requestScreen = (
  texts: Texts,
  device: Device,
  { wallets }: State,
  { for: what, id, shows, wallet: walletId }: Request,
  { late, long }: { readonly late: number | null; readonly long: number | null },
): RequestScreen | undefined => {
  const info = walletOf(wallets, walletId);
  const wallet = { name: nameOf(info), ...(info.icon !== undefined && { icon: info.icon }) };
  const say = (key: Key) => textOf(texts, key, { wallet: wallet.name });
  const base = { for: what, wallet, title: say(sentences[what]) };
  if (opensHere({ shows }, device.system)) {
    const action = doing(say("screen.open"), "openWallet", (ui) => ui.openWallet);
    if (shows?._tag !== "App") {
      return { ...base, _tag: "Blocked", text: say("error.blocked"), action };
    }
    const link = { language: texts, request: null, opens: { link: shows.link } };
    return { ...base, _tag: "App", action, link };
  }
  if (late !== id) return undefined;
  const text =
    shows?._tag === "App"
      ? say("request.phone")
      : long === id && hasMenu(info, device)
        ? texts["screen.lookup"]
        : undefined;
  return { ...base, _tag: "Wait", ...(text !== undefined && { text }) };
};
