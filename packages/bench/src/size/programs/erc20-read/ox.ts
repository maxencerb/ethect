// A raw `eth_call`: ox has no ERC-20 ABI, so the one function is written out.
import { AbiFunction, RpcTransport } from "ox";
import { ACCOUNT, URL, USDC } from "../constants.ts";

const balanceOf = AbiFunction.from({
  type: "function",
  name: "balanceOf",
  stateMutability: "view",
  inputs: [{ name: "owner", type: "address" }],
  outputs: [{ name: "", type: "uint256" }],
});

const transport = RpcTransport.fromHttp(URL);
void transport
  .request({
    method: "eth_call",
    params: [{ to: USDC, data: AbiFunction.encodeData(balanceOf, [ACCOUNT]) }, "latest"],
  })
  .then((data) => console.log(AbiFunction.decodeResult(balanceOf, data)));
