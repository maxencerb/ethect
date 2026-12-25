import { createWalletClient, custom, type EIP1193Provider } from "viem";
import { createSiweMessage } from "viem/siwe";
import { LOGIN } from "../../constants.ts";

declare const ethereum: EIP1193Provider;

const client = createWalletClient({ transport: custom(ethereum) });
const [address] = await client.requestAddresses();
const message = createSiweMessage({ ...LOGIN, address: address!, version: "1" });
const signature = await client.signMessage({ account: address!, message });
console.log({ message, signature });
