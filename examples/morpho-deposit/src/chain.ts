import { Transport } from "@ethect/core";
import { anvil, mainnet } from "@ethect/core/chains";

// `vp dev` runs on a local chain, a build on mainnet. VITE_RPC_URL is your own node.
const network = import.meta.env.DEV ? anvil : mainnet;
const url: string | undefined = import.meta.env["VITE_RPC_URL"];

export const chain = url ? network.pipe(Transport.http(url)) : network;
