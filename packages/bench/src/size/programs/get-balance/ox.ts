// A raw request: no chain check, no decoding beyond the quantity.
import { Hex, RpcTransport } from "ox";
import { ACCOUNT, URL } from "../constants.ts";

const transport = RpcTransport.fromHttp(URL);
void transport
  .request({ method: "eth_getBalance", params: [ACCOUNT, "latest"] })
  .then((balance) => console.log(Hex.toBigInt(balance)));
