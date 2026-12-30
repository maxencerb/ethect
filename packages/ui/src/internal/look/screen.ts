/** What every screen has, those of a later version too. */
import { Effect } from "effect";
import type { WalletCodeProps } from "../../headless/WalletCode.ts";
import { WalletUi } from "../service.ts";

/** What a press does, for what a screen asks. */
export type Does = "again" | "loadMore" | "openWallet" | "other" | "pick";

/** The one thing that a screen asks for. */
export interface Action {
  /** The words of its button: "Try again", "Open MetaMask". */
  readonly text: string;
  /** `false` for as long as a press on it would do nothing: the link to an app is on its way. */
  readonly isReady: boolean;
  /** What a press does, for a page that is not made with effect/ui. The part `action` does it by itself. */
  readonly run: Effect.Effect<void, never, WalletUi>;
}

/** An action, with what an `update` knows it by. */
export interface Asks extends Action {
  readonly does: Does;
  /** The wallet that it asks. */
  readonly wallet?: string;
}

/** What each screen has. A view that draws these draws a screen that it does not know. */
export interface Base {
  readonly title: string;
  readonly text?: string;
  /** More to say, once it takes some time, or on this device. */
  readonly hint?: string;
  readonly action?: Action;
  /**
   * The link that the action opens, for a view that draws an `<a>`: what `WalletCode` takes. A press on the
   * action does the same.
   */
  readonly link?: WalletCodeProps;
}

export const doing = (
  text: string,
  does: Does,
  run: (ui: WalletUi["Service"]) => Effect.Effect<void>,
  isReady = true,
): Asks => ({ text, does, isReady, run: WalletUi.use(run) });
