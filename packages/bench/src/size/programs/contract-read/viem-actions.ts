import { createClient, http, parseAbi } from "viem";
import { readContract } from "viem/actions";
import { mainnet } from "viem/chains";
import { POOL, URL } from "../../constants.ts";

const abi = parseAbi([
  "function observe(uint32[] secondsAgos) view returns (int56[] ticks, uint160[] liquidity)",
]);

const client = createClient({ chain: mainnet, transport: http(URL) });
void readContract(client, {
  address: POOL,
  abi,
  functionName: "observe",
  args: [[3600, 0]],
}).then(([ticks]) => console.log(ticks));
