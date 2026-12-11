import { createPublicClient, erc20Abi, http } from "viem";
import { mainnet } from "viem/chains";
import { ACCOUNT, URL, USDC } from "../constants.ts";

const client = createPublicClient({ chain: mainnet, transport: http(URL) });
void client
  .readContract({ address: USDC, abi: erc20Abi, functionName: "balanceOf", args: [ACCOUNT] })
  .then(console.log);
