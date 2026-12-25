// The transfers among the logs of a block, as a node or an indexer gives them.
import { Erc20, Ev } from "@ethect/core";

declare const logs: Parameters<typeof Ev.decode>[1];

console.log(Ev.decode(Erc20.Transfer, logs));
