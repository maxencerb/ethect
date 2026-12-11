import { createPublicClient, erc20Abi, webSocket } from "viem";
import { mainnet } from "viem/chains";
import { USDC, WSS } from "../constants.ts";

const client = createPublicClient({ chain: mainnet, transport: webSocket(WSS) });
client.watchBlocks({ onBlock: (block) => console.log(block.number) });
client.watchContractEvent({
  address: USDC,
  abi: erc20Abi,
  eventName: "Transfer",
  onLogs: (logs) => logs.forEach((log) => console.log(log.args.value)),
});
