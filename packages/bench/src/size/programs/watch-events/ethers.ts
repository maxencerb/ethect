import { Contract, WebSocketProvider } from "ethers";
import { USDC, WSS } from "../../constants.ts";

const abi = ["event Transfer(address indexed from, address indexed to, uint256 value)"];
void new Contract(USDC, abi, new WebSocketProvider(WSS)).on("Transfer", (_from, _to, value) =>
  console.log(value),
);
