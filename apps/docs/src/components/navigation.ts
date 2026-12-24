export const sections = [
  { label: "Guides", href: "/guides/contracts/", tree: "guides" },
  { label: "Reference", href: "/reference/contract/", tree: "reference" },
] as const;

export function sectionFor(id: string) {
  switch (id.split("/")[0]) {
    case "getting-started":
    case "guides":
    case "concepts":
      return "Guides";
    case "reference":
      return "Reference";
    case "walletconnect":
      return "WalletConnect";
    case "rpc":
      return "JSON-RPC";
    default:
      return undefined;
  }
}
