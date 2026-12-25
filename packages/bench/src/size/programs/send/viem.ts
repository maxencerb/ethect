import { createWalletClient, http, publicActions } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { mainnet } from "viem/chains";
import { KEY, TO, URL } from "../../constants.ts";

const client = createWalletClient({
  account: privateKeyToAccount(KEY),
  chain: mainnet,
  transport: http(URL),
}).extend(publicActions);

const hash = await client.sendTransaction({ to: TO, value: 1n });
const receipt = await client.waitForTransactionReceipt({ hash });
console.log(receipt.blockNumber);
