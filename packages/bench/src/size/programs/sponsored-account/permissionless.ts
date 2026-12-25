import { createSmartAccountClient } from "permissionless";
import { createPimlicoClient } from "permissionless/clients/pimlico";
import { createPublicClient, http } from "viem";
import { entryPoint06Address, toCoinbaseSmartAccount } from "viem/account-abstraction";
import { privateKeyToAccount } from "viem/accounts";
import { mainnet } from "viem/chains";
import { GAS, KEY, TO, URL } from "../../constants.ts";

const client = createPublicClient({ chain: mainnet, transport: http(URL) });
const pimlico = createPimlicoClient({
  transport: http(GAS),
  entryPoint: { address: entryPoint06Address, version: "0.6" },
});
const account = createSmartAccountClient({
  account: await toCoinbaseSmartAccount({
    client,
    owners: [privateKeyToAccount(KEY)],
    version: "1.1",
  }),
  chain: mainnet,
  bundlerTransport: http(GAS),
  paymaster: pimlico,
  userOperation: {
    estimateFeesPerGas: async () => (await pimlico.getUserOperationGasPrice()).fast,
  },
});

const hash = await account.sendTransaction({ to: TO, value: 1n });
const receipt = await client.waitForTransactionReceipt({ hash });
console.log(receipt.blockNumber);
