import { createClient, erc20Abi, webSocket } from "viem";
import { watchContractEvent } from "viem/actions";
import { mainnet } from "viem/chains";
import { USDC, WSS } from "../../constants.ts";

const client = createClient({ chain: mainnet, transport: webSocket(WSS) });
watchContractEvent(client, {
  address: USDC,
  abi: erc20Abi,
  eventName: "Transfer",
  onLogs: (logs) => logs.forEach((log) => console.log(log.args.value)),
});
