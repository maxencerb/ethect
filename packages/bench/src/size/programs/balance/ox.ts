import { RpcTransport } from "ox";
import { ACCOUNT, URL } from "../../constants.ts";

void RpcTransport.fromHttp(URL)
  .request({ method: "eth_getBalance", params: [ACCOUNT, "latest"] })
  .then((wei) => console.log(BigInt(wei)));
