/** The methods of the JSON-RPC layer: a definition, and the effect of calling one. */
import { Eth } from "@ethect/core/rpc";
import { user } from "./given.js";

export const blockNumber = Eth.blockNumber;
export const getBalance = Eth.getBalance;
export const head = Eth.blockNumber();
export const balance = Eth.getBalance(user, "latest");
