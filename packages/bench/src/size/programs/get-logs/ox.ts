// Raw requests: the topics are encoded and each log decoded by hand.
import { AbiEvent, Hex, RpcTransport } from "ox";
import { URL, USDC } from "../constants.ts";

const Transfer = AbiEvent.from({
  type: "event",
  name: "Transfer",
  inputs: [
    { name: "from", type: "address", indexed: true },
    { name: "to", type: "address", indexed: true },
    { name: "value", type: "uint256", indexed: false },
  ],
});

const transport = RpcTransport.fromHttp(URL);
const head = Hex.toBigInt(await transport.request({ method: "eth_blockNumber" }));
const { topics } = AbiEvent.encode(Transfer);
const logs = await transport.request({
  method: "eth_getLogs",
  params: [{ address: USDC, topics, fromBlock: Hex.fromNumber(head - 100n) }],
});
console.log(
  logs.map((log) => {
    const args = AbiEvent.decode(Transfer, log);
    return [args.from, args.to, args.value];
  }),
);
