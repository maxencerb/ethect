import SafeApiKit from "@safe-global/api-kit";
import Safe from "@safe-global/protocol-kit";
import { KEY, SAFE, TO, URL } from "../../constants.ts";

const safe = await Safe.init({ provider: URL, signer: KEY, safeAddress: SAFE });
const { queue } = new SafeApiKit({ apiKey: "an api key" });

const [last] = (
  await queue.getPendingTransactions([{ address: SAFE, chainIds: [1n] }], {
    nonceOrder: "desc",
    limit: 1,
  })
).results;
const transaction = await safe.createTransaction({
  transactions: [{ to: TO, value: "1", data: "0x" }],
  options: { nonce: last === undefined ? await safe.getNonce() : Number(last.nonce) + 1 },
});
const safeTxHash = await safe.getTransactionHash(transaction);
await queue.proposeTransaction({
  chainId: 1n,
  safeAddress: SAFE,
  safeTransactionData: transaction.data,
  signatures: (await safe.signHash(safeTxHash)).data,
});
console.log(safeTxHash);
