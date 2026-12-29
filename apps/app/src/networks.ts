import { Chain, Transport } from "@ethect/core";
import { anvil, base, baseSepolia, mainnet, sepolia } from "@ethect/core/chains";

/** A chain of this machine. `vp dev` says where its node is, and a test finds it at `port`. */
const local = (
  chain: Pick<Chain.Chain, "id" | "name" | "testnet">,
  url = `http://127.0.0.1:${chain.id === 31_337 ? 8545 : 9545}`,
) =>
  Chain.make({
    ...anvil,
    ...chain,
    rpc: { http: [url] },
    explorers: [{ name: "No explorer", url: "https://example.com" }], // for its links to be seen
  });

/** The networks of the page. The button, the actions, the server and its policy take them from here. */
export const networks: ReadonlyArray<Chain.Chain> = import.meta.env.DEV
  ? [
      local({ id: 31_337, name: "First chain" }, import.meta.env["VITE_RPC_URL"]),
      local(
        { id: 31_338, name: "Second chain", testnet: true },
        import.meta.env["VITE_BESIDE_RPC_URL"],
      ),
    ]
  : [base, mainnet, baseSepolia, sepolia];

/** Each over the node that it names. */
export const Nodes = Transport.chains(networks.map((chain) => chain.pipe(Transport.http())));
