import { createWalletClient, erc20Abi, http, publicActions } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { mainnet } from "viem/chains";
import { KEY, TO, URL, USDC } from "../constants.ts";

const client = createWalletClient({
  account: privateKeyToAccount(KEY),
  chain: mainnet,
  transport: http(URL),
}).extend(publicActions);
const hash = await client.writeContract({
  address: USDC,
  abi: erc20Abi,
  functionName: "transfer",
  args: [TO, 1_000_000n],
});
const receipt = await client.waitForTransactionReceipt({ hash });
console.log(receipt.blockNumber);
