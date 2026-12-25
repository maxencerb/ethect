import { createClient, custom, type EIP1193Provider } from "viem";
import { requestAddresses, sendTransaction, waitForTransactionReceipt } from "viem/actions";
import { mainnet } from "viem/chains";
import { TO } from "../../constants.ts";

declare const ethereum: EIP1193Provider;

const client = createClient({ chain: mainnet, transport: custom(ethereum) });
const [account] = await requestAddresses(client);
const hash = await sendTransaction(client, { account: account!, to: TO, value: 1n });
const receipt = await waitForTransactionReceipt(client, { hash });
console.log(receipt.blockNumber);
