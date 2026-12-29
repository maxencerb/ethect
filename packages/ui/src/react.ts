/**
 * The type of `<ethect-wallet>` in JSX, for an app made with React 19. There is no code here:
 * `WalletUi.element` defines the tag.
 *
 * ```tsx
 * import "@ethect/ui/react";
 *
 * const Header = () => (
 *   <header>
 *     <ethect-wallet
 *       show="avatar name balance"
 *       onconnected={({ detail }) => greet(detail.accounts[0])}
 *     />
 *   </header>
 * );
 * ```
 */
import type { DetailedHTMLProps, HTMLAttributes } from "react";
import type { WalletButtonEvents } from "./WalletButton.ts";

/** What the page hears of the button: `detail` is what it reports. */
type Heard<Tag extends WalletButtonEvents["_tag"]> = (
  event: CustomEvent<Extract<WalletButtonEvents, { readonly _tag: Tag }>>,
) => void;

/**
 * The attributes of `<ethect-wallet>`, over what `WalletUi.element` was given. An attribute is text:
 * React leaves out one that is `false`.
 */
export interface EthectWalletAttributes extends DetailedHTMLProps<
  HTMLAttributes<HTMLElement>,
  HTMLElement
> {
  /** One of the `locales` of the app. Default: the language of the page around the tag. */
  readonly locale?: string | undefined;
  /** Any of `avatar`, `name`, `balance` and `network`, with a space between. */
  readonly show?: string | undefined;
  readonly size?: "normal" | "small" | undefined;
  /** The button of the network: its icon alone, its icon and its name, or no button. */
  readonly "network-button"?: "icon" | "name" | "false" | undefined;
  /** Whether the button shows what waits in the wallet. */
  readonly requests?: "true" | "false" | undefined;
  /**
   * There is an account: they connected, or the wallet of the last visit is back. It comes again when
   * the wallet gives other accounts: `accounts[0]` is the one in use.
   */
  readonly onconnected?: Heard<"Connected"> | undefined;
  /** There is none any more. */
  readonly ondisconnected?: Heard<"Disconnected"> | undefined;
  /** The wallet is on another network. */
  readonly onswitchednetwork?: Heard<"SwitchedNetwork"> | undefined;
}

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "ethect-wallet": EthectWalletAttributes;
    }
  }
}
