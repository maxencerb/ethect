import { createPublicClient, erc20Abi, http } from "viem";
import { mainnet } from "viem/chains";
import { ACCOUNT, TOKENS, URL } from "../constants.ts";

const client = createPublicClient({ chain: mainnet, transport: http(URL) });
void client
  .multicall({
    contracts: TOKENS.map(
      (address) =>
        ({ address, abi: erc20Abi, functionName: "balanceOf", args: [ACCOUNT] }) as const,
    ),
    // as `Call.all`: the first failure fails the whole
    allowFailure: false,
  })
  .then(console.log);
