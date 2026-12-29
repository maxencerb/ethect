/** The tag in JSX, as an app made with React writes it. */
import type {} from "@ethect/ui/react";
import type { ReactNode } from "react";

export const Header = ({ title }: { readonly title: string }): ReactNode => (
  <header>
    <h1>{title}</h1>
    <ethect-wallet />
  </header>
);

export const Whole = (): ReactNode => (
  <ethect-wallet
    className="wallet"
    style={{ marginInlineStart: "auto" }}
    ref={(element) => element?.focus()}
    locale="fr"
    show="avatar name balance"
    size="small"
    network-button="false"
    requests="false"
    onconnected={({ detail: { accounts, chainId, wallet } }) => {
      const first: `0x${string}` = accounts[0];
      console.log(first, chainId.toFixed(), wallet.toUpperCase());
    }}
    onswitchednetwork={({ detail }) => console.log(detail.chainId.toFixed())}
    ondisconnected={() => console.log("bye")}
  />
);

export const Wrong = (): ReactNode => (
  <>
    {/* React leaves out an attribute that is `false`: the button of the network would be there. */}
    {/* @ts-expect-error an attribute is text */}
    <ethect-wallet network-button={false} />
    {/* @ts-expect-error there are two sizes */}
    <ethect-wallet size="tiny" />
    {/* @ts-expect-error this event has no account */}
    <ethect-wallet onswitchednetwork={({ detail }) => void detail.accounts} />
  </>
);
