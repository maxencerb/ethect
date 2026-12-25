import { createPublicClient, http, parseAbi } from "viem";
import { mainnet } from "viem/chains";
import { POOL, URL } from "../../constants.ts";

const abi = parseAbi([
  "function observe(uint32[] secondsAgos) view returns (int56[] ticks, uint160[] liquidity)",
]);

const client = createPublicClient({ chain: mainnet, transport: http(URL) });
void client
  .readContract({ address: POOL, abi, functionName: "observe", args: [[3600, 0]] })
  .then(([ticks]) => console.log(ticks));
