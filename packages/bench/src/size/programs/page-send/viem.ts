import { createWalletClient, custom, type EIP1193Provider, publicActions } from "viem";
import { mainnet } from "viem/chains";
import { TO } from "../../constants.ts";

declare const ethereum: EIP1193Provider;

const client = createWalletClient({ chain: mainnet, transport: custom(ethereum) }).extend(
  publicActions,
);
const [account] = await client.requestAddresses();
const hash = await client.sendTransaction({ account: account!, to: TO, value: 1n });
const receipt = await client.waitForTransactionReceipt({ hash });
console.log(receipt.blockNumber);
