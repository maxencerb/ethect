import { createClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sendTransaction, waitForTransactionReceipt } from "viem/actions";
import { mainnet } from "viem/chains";
import { KEY, TO, URL } from "../../constants.ts";

const client = createClient({
  account: privateKeyToAccount(KEY),
  chain: mainnet,
  transport: http(URL),
});

const hash = await sendTransaction(client, { to: TO, value: 1n });
const receipt = await waitForTransactionReceipt(client, { hash });
console.log(receipt.blockNumber);
