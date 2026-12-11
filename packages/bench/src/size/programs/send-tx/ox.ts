// By hand: nonce, gas and fees are asked, the envelope signed, the receipt polled.
// Less than the others do: no fee estimation beyond the node's, no nonce manager, no revert decoding.
import { Address, Hex, RpcTransport, Secp256k1, TxEnvelopeEip1559 } from "ox";
import { KEY, TO, URL } from "../constants.ts";

const transport = RpcTransport.fromHttp(URL);
const from = Address.fromPublicKey(Secp256k1.getPublicKey({ privateKey: KEY }));

const [nonce, gas, tip, block] = await Promise.all([
  transport.request({ method: "eth_getTransactionCount", params: [from, "pending"] }),
  transport.request({ method: "eth_estimateGas", params: [{ from, to: TO, value: "0x1" }] }),
  transport.request({ method: "eth_maxPriorityFeePerGas" }),
  transport.request({ method: "eth_getBlockByNumber", params: ["latest", false] }),
]);
const maxPriorityFeePerGas = Hex.toBigInt(tip);
const envelope = TxEnvelopeEip1559.from({
  chainId: 1,
  nonce: Hex.toBigInt(nonce),
  gas: Hex.toBigInt(gas),
  maxPriorityFeePerGas,
  maxFeePerGas: Hex.toBigInt(block!.baseFeePerGas!) * 2n + maxPriorityFeePerGas,
  to: TO,
  value: 1n,
});
const signature = Secp256k1.sign({
  payload: TxEnvelopeEip1559.getSignPayload(envelope),
  privateKey: KEY,
});
const hash = await transport.request({
  method: "eth_sendRawTransaction",
  params: [TxEnvelopeEip1559.serialize(envelope, { signature })],
});
for (;;) {
  const receipt = await transport.request({ method: "eth_getTransactionReceipt", params: [hash] });
  if (receipt !== null) {
    console.log(Hex.toBigInt(receipt.blockNumber));
    break;
  }
  await new Promise((resolve) => setTimeout(resolve, 4_000));
}
