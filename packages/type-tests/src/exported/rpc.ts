/**
 * The methods of the JSON-RPC layer: a definition, an overloaded one, a subscription kind, the
 * effect of calling one, and a schema built on a wire type. This file imports the namespace and
 * the wire type it uses. What types them is of a module it does not import, `Method`.
 */
import { Eth, Log } from "@ethect/core/rpc";
import { Schema } from "effect";
import { user } from "./given.js";

export const blockNumber = Eth.blockNumber;
export const getBalance = Eth.getBalance;
// their schemas hold a log, a receipt and a block: fields a node may leave out or send as `null`
export const getLogs = Eth.getLogs;
export const getTransactionReceipt = Eth.getTransactionReceipt;
// overloaded: one variant for each way to ask for the transactions
export const getBlockByNumber = Eth.getBlockByNumber;
export const newHeads = Eth.subscribe.newHeads;
export const newPendingTransactions = Eth.subscribe.newPendingTransactions;

export const head = Eth.blockNumber();
export const balance = Eth.getBalance(user, "latest");
export const logs = Eth.getLogs({ address: user });
export const block = Eth.getBlockByNumber("latest", false);

// a schema of one's own built on a wire type
export const Delivery = Schema.Struct({ id: Schema.String, log: Log.schema });
