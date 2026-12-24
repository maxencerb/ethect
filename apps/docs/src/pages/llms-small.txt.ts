// `/llms-small.txt`: the narrative pages only, without the reference (see
// `src/lib/llms.ts`). Of the JSON-RPC layer it keeps the overview and the guides.
import type { APIRoute } from "astro";

import { llmsDocument, originOf } from "../lib/llms.ts";

export const prerender = true;

export const GET: APIRoute = ({ site }) =>
  llmsDocument(
    originOf(site),
    "The ethect introduction, guides and concepts, with the guides of the JSON-RPC layer. The reference is left out: it is in /llms-full.txt.",
    (slug) =>
      !slug.startsWith("reference/") &&
      slug.split("/")[0] !== "walletconnect" &&
      (!slug.startsWith("rpc/") || slug.startsWith("rpc/guides/")),
  );
