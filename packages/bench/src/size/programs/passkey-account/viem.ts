import { createPublicClient, http } from "viem";
import {
  createBundlerClient,
  createPaymasterClient,
  createWebAuthnCredential,
  toCoinbaseSmartAccount,
  toWebAuthnAccount,
} from "viem/account-abstraction";
import { mainnet } from "viem/chains";
import { GAS, TO, URL } from "../../constants.ts";

const credential = await createWebAuthnCredential({ name: "alice@example.com" });
const client = createPublicClient({ chain: mainnet, transport: http(URL) });
const bundler = createBundlerClient({
  account: await toCoinbaseSmartAccount({
    client,
    owners: [toWebAuthnAccount({ credential })],
    version: "1.1",
  }),
  client,
  transport: http(GAS),
  paymaster: createPaymasterClient({ transport: http(GAS) }),
});

const hash = await bundler.sendUserOperation({ calls: [{ to: TO, value: 1n }] });
const { receipt } = await bundler.waitForUserOperationReceipt({ hash });
console.log(receipt.blockNumber);
