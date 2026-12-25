import { erc20Abi, type Log, parseEventLogs } from "viem";

declare const logs: Array<Log>;

console.log(parseEventLogs({ abi: erc20Abi, eventName: "Transfer", logs }));
