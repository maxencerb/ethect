import { createClient, erc20Abi, http } from "viem";
import { readContract } from "viem/actions";
import { mainnet } from "viem/chains";
import { ACCOUNT, URL, USDC } from "../constants.ts";

const client = createClient({ chain: mainnet, transport: http(URL) });
void readContract(client, {
  address: USDC,
  abi: erc20Abi,
  functionName: "balanceOf",
  args: [ACCOUNT],
}).then(console.log);
