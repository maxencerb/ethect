import { createClient, erc20Abi, http } from "viem";
import { getBlockNumber, getContractEvents } from "viem/actions";
import { mainnet } from "viem/chains";
import { URL, USDC } from "../constants.ts";

const client = createClient({ chain: mainnet, transport: http(URL) });
const head = await getBlockNumber(client);
const logs = await getContractEvents(client, {
  address: USDC,
  abi: erc20Abi,
  eventName: "Transfer",
  fromBlock: head - 100n,
});
console.log(logs.map((log) => [log.args.from, log.args.to, log.args.value]));
