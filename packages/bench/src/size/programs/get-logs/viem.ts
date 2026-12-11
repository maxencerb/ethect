import { createPublicClient, erc20Abi, http } from "viem";
import { mainnet } from "viem/chains";
import { URL, USDC } from "../constants.ts";

const client = createPublicClient({ chain: mainnet, transport: http(URL) });
const head = await client.getBlockNumber();
const logs = await client.getContractEvents({
  address: USDC,
  abi: erc20Abi,
  eventName: "Transfer",
  fromBlock: head - 100n,
});
console.log(logs.map((log) => [log.args.from, log.args.to, log.args.value]));
