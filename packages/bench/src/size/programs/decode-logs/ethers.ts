import { Interface, type Log } from "ethers";

declare const logs: ReadonlyArray<Log>;

const erc20 = new Interface([
  "event Transfer(address indexed from, address indexed to, uint256 value)",
]);
console.log(logs.map((log) => erc20.parseLog(log)));
