import { createClient, erc20Abi, http } from "viem";
import { multicall } from "viem/actions";
import { mainnet } from "viem/chains";
import { ACCOUNT, TOKENS, URL } from "../../constants.ts";

const client = createClient({ chain: mainnet, transport: http(URL) });
void multicall(client, {
  contracts: TOKENS.map(
    (address) => ({ address, abi: erc20Abi, functionName: "balanceOf", args: [ACCOUNT] }) as const,
  ),
  allowFailure: false,
}).then(console.log);
