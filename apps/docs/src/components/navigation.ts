/** The four tabs of the site. `tree` is the part of the sidebar a tab shows. */
export const tabs = [
  { label: "Guides", href: "/guides/contracts/", tree: "guides", icon: "guide" },
  { label: "Reference", href: "/reference/contract/", tree: "reference", icon: "reference" },
  {
    label: "WalletConnect",
    href: "/walletconnect/guides/connect/",
    tree: "walletconnect",
    icon: "phone",
  },
  { label: "Wallet UI", href: "/ui/guides/button/", tree: "ui", icon: "wallet" },
] as const;

/** The tab a page belongs to. The pages that belong to none are the landing page and the 404. */
export function tabFor(id: string): (typeof tabs)[number] | undefined {
  switch (id.split("/")[0]) {
    case "getting-started":
    case "guides":
    case "concepts":
      return tabs[0];
    case "reference":
    case "rpc":
      return tabs[1];
    case "walletconnect":
      return tabs[2];
    case "ui":
      return tabs[3];
    default:
      return undefined;
  }
}
