import { createClient, custom, type EIP1193Provider } from "viem";
import { requestAddresses, signMessage } from "viem/actions";
import { createSiweMessage } from "viem/siwe";
import { LOGIN } from "../../constants.ts";

declare const ethereum: EIP1193Provider;

const client = createClient({ transport: custom(ethereum) });
const [address] = await requestAddresses(client);
const message = createSiweMessage({ ...LOGIN, address: address!, version: "1" });
const signature = await signMessage(client, { account: address!, message });
console.log({ message, signature });
