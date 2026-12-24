import { anvil, mainnet } from "@ethect/core/chains";
import { node } from "./node.ts";

// `vp dev` runs on a local chain, a build on mainnet. VITE_RPC_URL is your own node.
export const chain = node(import.meta.env.DEV ? anvil : mainnet, import.meta.env["VITE_RPC_URL"]);
