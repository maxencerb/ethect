import { Contract, JsonRpcProvider } from "ethers";
import { POOL, URL } from "../../constants.ts";

const pool = new Contract(
  POOL,
  ["function observe(uint32[] secondsAgos) view returns (int56[] ticks, uint160[] liquidity)"],
  new JsonRpcProvider(URL),
);
void pool
  .getFunction("observe")([3600, 0])
  .then(({ ticks }) => console.log(ticks));
