import { AbiEvent, type Log } from "ox";

declare const logs: ReadonlyArray<Log.Log>;

const transfer = AbiEvent.from(
  "event Transfer(address indexed from, address indexed to, uint256 value)",
);
console.log(AbiEvent.extractLogs([transfer], logs));
