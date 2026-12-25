// `/llms-small.txt`: the narrative pages only, without the reference (see
// `src/lib/llms.ts`). Of the JSON-RPC layer and of WalletConnect it keeps the guides.
import type { APIRoute } from "astro";

import { llmsDocument, originOf } from "../lib/llms.ts";

export const prerender = true;

export const GET: APIRoute = ({ site }) =>
  llmsDocument(
    originOf(site),
    "The guides of ethect, with those of the JSON-RPC layer and of WalletConnect. The reference is left out: it is in /llms-full.txt.",
    (slug) => {
      const [part, inside] = slug.split("/");
      if (part === "reference") return false;
      return (part !== "rpc" && part !== "walletconnect") || inside === "guides";
    },
  );
