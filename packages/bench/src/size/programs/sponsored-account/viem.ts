import { createPublicClient, http } from "viem";
import {
  createBundlerClient,
  createPaymasterClient,
  toCoinbaseSmartAccount,
} from "viem/account-abstraction";
import { privateKeyToAccount } from "viem/accounts";
import { mainnet } from "viem/chains";
import { GAS, KEY, TO, URL } from "../../constants.ts";

const client = createPublicClient({ chain: mainnet, transport: http(URL) });
const bundler = createBundlerClient({
  account: await toCoinbaseSmartAccount({
    client,
    owners: [privateKeyToAccount(KEY)],
    version: "1.1",
  }),
  client,
  transport: http(GAS),
  paymaster: createPaymasterClient({ transport: http(GAS) }),
});

const hash = await bundler.sendUserOperation({ calls: [{ to: TO, value: 1n }] });
const { receipt } = await bundler.waitForUserOperationReceipt({ hash });
console.log(receipt.blockNumber);
