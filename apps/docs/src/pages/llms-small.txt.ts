// `/llms-small.txt`: the narrative pages only, without the reference (see
// `src/lib/llms.ts`). Of the JSON-RPC layer, of WalletConnect and of the wallet button it keeps the
// guides.
import type { APIRoute } from "astro";

import { llmsDocument, originOf } from "../lib/llms.ts";

export const prerender = true;

export const GET: APIRoute = ({ site }) =>
  llmsDocument(
    originOf(site),
    "The guides of ethect, with those of the JSON-RPC layer, of WalletConnect and of the wallet button. The reference is left out: it is in /llms-full.txt.",
    (slug) => {
      const [part, inside] = slug.split("/");
      if (part === "reference") return false;
      return !["rpc", "walletconnect", "ui"].includes(part!) || inside === "guides";
    },
  );
