import { AbiFunction, RpcTransport } from "ox";
import { POOL, URL } from "../../constants.ts";

const observe = AbiFunction.from(
  "function observe(uint32[] secondsAgos) view returns (int56[] ticks, uint160[] liquidity)",
);
void RpcTransport.fromHttp(URL)
  .request({
    method: "eth_call",
    params: [{ to: POOL, data: AbiFunction.encodeData(observe, [[3600, 0]]) }, "latest"],
  })
  .then((result) => console.log(AbiFunction.decodeResult(observe, result)));
