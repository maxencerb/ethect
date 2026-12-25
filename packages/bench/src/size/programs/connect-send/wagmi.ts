import {
  connect,
  createConfig,
  http,
  sendTransaction,
  waitForTransactionReceipt,
} from "@wagmi/core";
import { mainnet } from "@wagmi/core/chains";
import { TO, URL } from "../../constants.ts";

const config = createConfig({ chains: [mainnet], transports: { [mainnet.id]: http(URL) } });

await connect(config, { connector: config.connectors[0]! });
const hash = await sendTransaction(config, { to: TO, value: 1n });
const receipt = await waitForTransactionReceipt(config, { hash });
console.log(receipt.blockNumber);
